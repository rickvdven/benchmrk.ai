import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session as AuthSession, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { write } from '../lib/queue';
import {
  restWeeksOf,
  applyBenchmark,
  calibrationOf,
  compliance,
  currentProfile,
  effectiveCoaching,
  evaluate,
  freezeLogged,
  pinsOf,
  planSnapshot,
  raceModel,
  rulesOf,
  seasonWithPins,
  replay,
  teamModel,
  daysBetween,
  executionOf,
  isDoubles,
  todayISO,
  type BenchmarkEntry,
  type Calibration,
  type LoggedSession,
  type Localized,
  type PlanOptions,
  type RuleChange,
  type RulePin,
  type Week,
} from '../engine';
import {
  baselinesFrom,
  isComplete,
  rulesFrom,
  toAthlete,
  toBenchmark,
  toProfile,
  type BenchmarkRow,
  type EntryRow,
  type ProfileRow,
  type TeamRow,
} from './mapping';

// ---------------- auth ----------------
interface AuthCtx {
  session: AuthSession | null;
  user: User | null;
  ready: boolean;
}
const Auth = createContext<AuthCtx>({ session: null, user: null, ready: false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((evt, s) => {
      setSession(s);
      if (evt === 'SIGNED_OUT') qc.clear();
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);
  return <Auth.Provider value={{ session, user: session?.user ?? null, ready }}>{children}</Auth.Provider>;
}
export const useAuth = () => useContext(Auth);

// ---------------- queries ----------------
export function useProfileRow() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['profile', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', user!.id).maybeSingle();
      if (error) throw error;
      return data as ProfileRow | null;
    },
  });
}

export function useEntries(userId?: string | null) {
  const { user } = useAuth();
  const uid = userId ?? user?.id;
  return useQuery({
    queryKey: ['entries', uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from('session_entries').select('*').eq('user_id', uid!).order('date');
      if (error) throw error;
      return (data ?? []) as EntryRow[];
    },
  });
}

export function useBenchmarks(userId?: string | null) {
  const { user } = useAuth();
  const uid = userId ?? user?.id;
  return useQuery({
    queryKey: ['benchmarks', uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from('benchmarks').select('*').eq('user_id', uid!).order('date');
      if (error) throw error;
      return (data ?? []) as BenchmarkRow[];
    },
  });
}

export function useMorning() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['morning', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('morning_checks').select('date,score').eq('user_id', user!.id);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((r) => [r.date, r.score])) as Record<string, number>;
    },
  });
}

export function usePlanChanges() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['changes', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('plan_changes').select('*').eq('user_id', user!.id).order('created_at', { ascending: false }).limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Rest weeks the member accepted in the Cockpit (plan_changes kind 'deload'); generatePlan makes those days lighter. */
export function useRestWeeks() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['changes', user?.id, 'deload'],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('plan_changes').select('kind,created_at,payload').eq('user_id', user!.id).eq('kind', 'deload');
      if (error) throw error;
      return restWeeksOf(data);
    },
  });
}

// ---------------- plan updates ----------------
export interface PlanUpdateRow {
  id: string;
  rule_set_version: number;
  title: Partial<Localized>;
  summary: Partial<Localized>;
  changes: RuleChange[];
  status: 'draft' | 'published';
  published_at: string | null;
  created_at: string;
}
export interface PlanVersionRow {
  id: string;
  user_id: string;
  version_no: number;
  rule_set_version: number;
  plan_snapshot: import('../engine').SnapshotDay[] | null;
  reason: 'start' | 'update' | 'rollback';
  plan_update_id: string | null;
  effective_from: string | null;
  restored_version_no: number | null;
  created_at: string;
}
export interface PlanChoiceRow {
  plan_update_id: string;
  choice: 'applied' | 'dismissed' | 'rolled_back';
  at: string;
}

/** Published plan updates (admins also get drafts), newest first. */
export function usePlanUpdates() {
  return useQuery({
    queryKey: ['plan-updates'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('plan_updates').select('*').order('rule_set_version', { ascending: false });
      if (error) throw error;
      return (data ?? []) as PlanUpdateRow[];
    },
  });
}

export function usePlanVersions(userId?: string | null) {
  const { user } = useAuth();
  const uid = userId ?? user?.id;
  return useQuery({
    queryKey: ['plan-versions', uid],
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_plan_versions').select('*').eq('user_id', uid!).order('version_no');
      if (error) throw error;
      return (data ?? []) as PlanVersionRow[];
    },
  });
}

export function usePlanChoices() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['plan-choices', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('user_plan_update_choices').select('plan_update_id,choice,at').eq('user_id', user!.id);
      if (error) throw error;
      return (data ?? []) as PlanChoiceRow[];
    },
  });
}

/** Published updates newer than the member's pin that the member has not chosen on yet (the cockpit notice). */
export function useOpenPlanUpdates(pinned: number | null | undefined) {
  const ups = usePlanUpdates();
  const choices = usePlanChoices();
  return useMemo(() => {
    if (pinned == null || !ups.data || !choices.data) return [];
    const chosen = new Set(choices.data.map((c) => c.plan_update_id));
    return ups.data.filter((u) => u.status === 'published' && u.rule_set_version > pinned && !chosen.has(u.id));
  }, [pinned, ups.data, choices.data]);
}

export function useRulesAndBaselines() {
  return useQuery({
    queryKey: ['rules'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const [r, b] = await Promise.all([
        supabase.from('coaching_rules').select('rule_key,value'),
        supabase.from('station_baselines').select('weight_class,station,seconds'),
      ]);
      return { rules: rulesFrom(r.data ?? []), baselines: baselinesFrom(b.data ?? []) };
    },
  });
}

/** The main-race team, or a specific (season race) team when `override` is given. */
export function useTeam(override?: string | null) {
  const prof = useProfileRow();
  const { user } = useAuth();
  const teamId = override !== undefined ? override : prof.data?.team_id;
  const team = useQuery({
    queryKey: ['team', teamId],
    enabled: !!teamId,
    queryFn: async () => {
      const { data, error } = await supabase.from('teams').select('*').eq('id', teamId!).maybeSingle();
      if (error) throw error;
      return data as TeamRow | null;
    },
  });
  const partnerId = team.data ? (team.data.athlete_1 === user?.id ? team.data.athlete_2 : team.data.athlete_1) : null;
  const partner = useQuery({
    queryKey: ['partner', partnerId],
    enabled: !!partnerId,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', partnerId!).maybeSingle();
      if (error) throw error;
      return data as ProfileRow | null;
    },
  });
  const partnerEntries = useEntries(partnerId ?? undefined);
  return {
    team: team.data ?? null,
    partnerId,
    partner: partner.data ?? null,
    partnerEntries: partnerEntries.data ?? [],
    isCaptain: !!team.data && team.data.captain_id === user?.id,
    loading: team.isLoading || partner.isLoading,
  };
}

export function useSubscription() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['sub', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_subscription');
      if (error) throw error;
      return data as {
        status: string;
        valid_until: string | null;
        bank_reference: string;
        referral_code: string;
        payment_marked_at: string | null;
        referrals: number;
        referral_months: number;
        referrals_paid: number;
        referred_by_name: string | null;
        friend_bonus_given: boolean;
        reward_months: number;
        cap_months: number;
        ambassador: { status: 'applied' | 'approved' | 'rejected' | 'paused'; kind: string; org: string; commission_pct: number } | null;
        commission: { pending: number; approved: number; paid: number } | null;
        min_payout_cents: number;
        paywall_enabled: boolean;
      } | null;
    },
  });
}

export function useIsAdmin() {
  return useAdminQuery().data === true;
}
export function useAdminQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['is-admin', user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async () => (await supabase.rpc('has_role', { _uid: user!.id, _role: 'admin' })).data === true,
  });
}

export interface KnowledgeRow {
  id: string;
  title: string;
  category: string;
  author: string | null;
  source_url: string | null;
}
export function useKnowledge() {
  return useQuery({
    queryKey: ['knowledge'],
    staleTime: 30 * 60_000,
    // archived sources (migration 022) are never shown as the source of a session
    queryFn: async () =>
      (((await supabase.from('knowledge_sources').select('*').order('created_at')).data ?? []) as (KnowledgeRow & { status?: string })[]).filter((k) => k.status !== 'archived'),
  });
}

export function useAppSettings() {
  return useQuery({
    queryKey: ['app-settings'],
    staleTime: 10 * 60_000,
    queryFn: async () => Object.fromEntries(((await supabase.from('app_settings').select('key,value')).data ?? []).map((r) => [r.key, r.value])) as Record<string, unknown>,
  });
}

// ---------------- realtime ----------------
export function useRealtime() {
  const { user } = useAuth();
  const qc = useQueryClient();
  useEffect(() => {
    if (!user) return;
    const ch = supabase.channel(`rox-${user.id}`);
    const inv = (key: string) => () => qc.invalidateQueries({ queryKey: [key] });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'session_entries' }, inv('entries'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'morning_checks', filter: `user_id=eq.${user.id}` }, inv('morning'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'benchmarks' }, inv('benchmarks'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
        qc.invalidateQueries({ queryKey: ['profile'] });
        qc.invalidateQueries({ queryKey: ['partner'] });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, inv('team'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_changes', filter: `user_id=eq.${user.id}` }, inv('changes'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_updates' }, inv('plan-updates'))
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user, qc]);
}

export interface MyGym {
  id: string;
  name: string;
  city: string;
  code: string;
  equipment: 'hyrox' | 'gym' | 'home';
  protocol: import('../engine').SimProtocol | null;
}
export function useMyGym() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['gym', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_gym');
      if (error) throw error;
      return (data ?? null) as MyGym | null;
    },
  });
}

/** Gyms this account manages (accounts labelled 'gym'). Admins manage every gym from the admin screens instead. */
export interface ManagedGym {
  id: string;
  name: string;
  city: string;
  code: string;
}
export function useManagedGyms() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['managed-gyms', user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_managed_gyms');
      if (error) throw error;
      return (data ?? []) as ManagedGym[];
    },
  });
}
/** True for accounts with the 'gym' label, or that manage at least one gym. */
export function useIsGymAccount() {
  const { user } = useAuth();
  const gyms = useManagedGyms();
  const role = useQuery({
    queryKey: ['is-gym-role', user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => (await supabase.rpc('has_role', { _uid: user!.id, _role: 'gym' })).data === true,
  });
  return { isGym: role.data === true || (gyms.data ?? []).length > 0, loading: gyms.isLoading || role.isLoading };
}

// ---------------- derived coach state ----------------
/** Completed entries as input for the adaptive rules and the session analysis. */
export function logsOf(byDate: Record<string, EntryRow>): LoggedSession[] {
  return Object.values(byDate)
    .filter((e) => e.completed && e.planned)
    .map((e) => ({
      date: e.date,
      type: String((e.planned as { type?: string }).type),
      targetPaceSec: (e.planned as { targetPaceSec?: number }).targetPaceSec,
      hrCap: (e.planned as { hrCap?: number }).hrCap,
      actualPaceSec: e.actual_pace_sec,
      avgHr: e.avg_hr,
      rpe: e.rpe,
    }));
}

export function useCoach(lang: import('../engine').Lang) {
  const prof = useProfileRow();
  const entries = useEntries();
  const morning = useMorning();
  const rb = useRulesAndBaselines();
  const restWeeks = useRestWeeks();
  const today = todayISO();
  // the doubles team that belongs to the race the forecast is about (main race or a season race)
  const targetTeamId = useMemo(() => {
    const r = prof.data;
    if (!isComplete(r)) return (r as ProfileRow | null | undefined)?.team_id ?? null;
    const full = toProfile(r);
    const cur = currentProfile(full, today);
    if (cur.raceDate === full.raceDate) return r.team_id ?? null;
    return (full.season ?? []).find((x) => x.date === cur.raceDate)?.teamId ?? null;
  }, [prof.data, today]);
  const team = useTeam(targetTeamId);
  const gym = useMyGym();
  const versions = usePlanVersions();
  return useMemo(() => {
    const raw = prof.data;
    // follow the gym's sim template unless the athlete saved an own build-up
    const row = raw && !raw.sim_protocol && gym.data?.protocol ? { ...raw, sim_protocol: gym.data.protocol } : raw;
    if (!isComplete(row)) return { ready: !prof.isLoading, row, profile: null } as const;
    // the member's pinned rule set; coaching_rules from the database apply where no later version changed them
    const profile = toProfile(row);
    const rs = rulesOf(profile);
    const rules = rb.data ? effectiveCoaching(rs, rb.data.rules) : undefined;
    const baselines = rb.data?.baselines;
    const flare = morning.data ?? {};
    const planOpts: PlanOptions = {
      lang,
      // the raw database values: generatePlan mixes them with the rule set of each day's version
      rules: rb.data?.rules,
      baselines,
      flare,
      today,
      sharedSimDow: team.team?.shared_sim_dow ?? null,
      placeByDate: Object.fromEntries((entries.data ?? []).filter((e) => e.place).map((e) => [e.date, e.place!])),
      restWeeks: restWeeks.data ?? [],
    };
    // every day follows the rule set that was pinned on that date: an applied update never rewrites the past
    const pins: RulePin[] = pinsOf(versions.data, row.rule_set_version ?? 1);
    const plan = seasonWithPins(profile, planOpts, pins);
    const byDate: Record<string, EntryRow> = Object.fromEntries((entries.data ?? []).map((e) => [e.date, e]));
    // completed sessions show their frozen snapshot, so history is never rewritten
    const weeks = freezeLogged(plan, byDate);
    const completed = Object.fromEntries((entries.data ?? []).filter((e) => e.completed).map((e) => [e.date, true]));
    // forecast and countdown follow the next A race once the main race is behind you
    const logs = logsOf(byDate);
    const comp = compliance(weeks, completed, today, row.created_at.slice(0, 10));
    // the log feeds the chance: skipped sessions and missed target paces lower it, hitting them raises it
    const cur = { ...currentProfile(profile, today), adherence: comp == null || daysBetween(row.created_at.slice(0, 10), today) < 14 ? null : comp / 100, execution: executionOf(logs, today) };
    const model = raceModel(cur, today, baselines);
    const adjust = evaluate(logs, flare, today, (rules ?? rs.coaching).achillesStiffnessCeiling);
    const tm =
      team.partner && isComplete(team.partner) && isDoubles(cur.category)
        ? teamModel(toAthlete(row), toAthlete(team.partner), cur.category, cur.goalSec, cur.raceDate, today, baselines, rs)
        : null;
    return {
      ready: true,
      row,
      profile: cur,
      fullProfile: profile,
      weeks,
      byDate,
      completed,
      compliance: comp,
      model,
      teamModel: tm,
      rules: rules!,
      baselines: baselines!,
      morning: flare,
      today,
      team,
      logs,
      adjust,
      planOpts,
      pins,
      versions: versions.data ?? null,
    } as const;
  }, [prof.data, prof.isLoading, entries.data, morning.data, rb.data, restWeeks.data, team, gym.data, versions.data, lang, today]);
}

// ---------------- mutations ----------------
export function useMutations() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.id;

  const patchEntries = (date: string, patch: Partial<EntryRow>) =>
    qc.setQueryData<EntryRow[]>(['entries', uid], (old = []) => {
      const i = old.findIndex((e) => e.date === date);
      const base: EntryRow = { user_id: uid!, date, completed: false, planned: null, actual_pace_sec: null, avg_hr: null, max_hr: null, rpe: null, notes: null, wod: null };
      const next = { ...(i >= 0 ? old[i] : base), ...patch };
      return i >= 0 ? old.map((e, k) => (k === i ? next : e)) : [...old, next];
    });

  const afterPinChange = async (message: string, payload: Record<string, unknown>) => {
    await supabase.from('plan_changes').insert({ user_id: uid, kind: 'plan_update', message, payload });
    await Promise.all(['profile', 'plan-versions', 'plan-choices', 'changes'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };

  const api = {
    async saveEntry(date: string, patch: Partial<EntryRow>) {
      const cur = (qc.getQueryData<EntryRow[]>(['entries', uid]) ?? []).find((e) => e.date === date);
      patchEntries(date, patch);
      const row = { ...(cur ?? {}), ...patch, user_id: uid, date, updated_at: new Date().toISOString() };
      delete (row as { id?: string }).id;
      await write(`entry:${date}`, { kind: 'upsert', table: 'session_entries', row, onConflict: 'user_id,date' });
    },
    async setMorning(date: string, score: number) {
      qc.setQueryData<Record<string, number>>(['morning', uid], (old = {}) => ({ ...old, [date]: score }));
      await write(`morning:${date}`, { kind: 'upsert', table: 'morning_checks', row: { user_id: uid, date, score }, onConflict: 'user_id,date' });
    },
    async updateProfile(patch: Partial<ProfileRow>) {
      qc.setQueryData<ProfileRow | null>(['profile', uid], (old) => (old ? { ...old, ...patch } : old));
      const { error } = await supabase.from('profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', uid!);
      if (error) {
        qc.invalidateQueries({ queryKey: ['profile'] });
        throw error;
      }
    },
    async addChange(kind: string, message: string, payload?: unknown) {
      await supabase.from('plan_changes').insert({ user_id: uid, kind, message, payload });
      qc.invalidateQueries({ queryKey: ['changes'] });
    },
    /** Saves a benchmark and recalibrates the athlete by replaying all benchmarks over the intake baseline. */
    async saveBenchmark(row: ProfileRow, b: BenchmarkEntry, allRows: BenchmarkRow[]) {
      const baseline = (row.baseline as Calibration | null) ?? calibrationOf(toAthlete(row));
      const since = (row.baseline as { since?: string } | null)?.since ?? '0000';
      const others = allRows.filter((x) => x.id !== b.id && x.date >= since).map(toBenchmark);
      const before = replay(baseline, others);
      const effect = applyBenchmark(before, b);
      const after = replay(baseline, [...others, b]);
      const { error } = await supabase.from('benchmarks').upsert({
        id: b.id,
        user_id: uid,
        number: b.number,
        date: b.date,
        pace_sec: b.paceSec,
        avg_hr: b.avgHr,
        rpe: b.rpe ?? null,
        new_lt_pace_sec: b.newLtPaceSec ?? null,
        new_lthr: b.newLthr ?? null,
        new_vo2: b.newVo2 ?? null,
        station_splits: b.stationSplits ?? null,
        run_splits: b.runSplits ?? null,
        effect: { before: effect.before, after: effect.after, notes: effect.notes },
      });
      if (error) throw error;
      await api.updateProfile({
        baseline: baseline as unknown as Record<string, unknown>,
        threshold_pace_sec: after.thresholdPaceSec,
        lthr: after.lthr,
        vo2max: after.vo2max,
        compromised_ratio: after.compromisedRatio,
        station_times: after.stationTimes,
        decay_sec: after.decaySec,
      });
      qc.invalidateQueries({ queryKey: ['benchmarks'] });
      return effect;
    },
    /** "Apply": store the current plan, pin the update's rule set from today, store the new plan, register the choice. */
    async applyPlanUpdate(update: PlanUpdateRow, today: string, before: Week[], after: Week[], message: string) {
      const { error } = await supabase.rpc('plan_apply_update', { _update: update.id, _from: today, _before: planSnapshot(before, today), _after: planSnapshot(after, today) });
      if (error) throw error;
      await afterPinChange(message, { plan_update_id: update.id, rule_set_version: update.rule_set_version });
    },
    /** "Roll back": a new plan version with the rule set of an earlier version, from today. */
    async rollbackPlan(version: PlanVersionRow, today: string, before: Week[], after: Week[], message: string) {
      const { error } = await supabase.rpc('plan_rollback', { _version: version.id, _from: today, _before: planSnapshot(before, today), _after: planSnapshot(after, today) });
      if (error) throw error;
      await afterPinChange(message, { restored_version_no: version.version_no, rule_set_version: version.rule_set_version });
    },
    /** "Not now": the plan stays as it is; the update stays available on its page. */
    async dismissPlanUpdate(update: PlanUpdateRow) {
      const { error } = await supabase.rpc('plan_dismiss_update', { _update: update.id });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['plan-choices'] });
    },
    /** Stores the future plan with the newest plan version once (the start version of existing members has none). */
    async recordPlanSnapshot(weeks: Week[], today: string) {
      const { error } = await supabase.rpc('plan_record_snapshot', { _snapshot: planSnapshot(weeks, today) });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['plan-versions'] });
    },
    async deleteBenchmark(row: ProfileRow, id: string, allRows: BenchmarkRow[]) {
      const baseline = (row.baseline as Calibration | null) ?? calibrationOf(toAthlete(row));
      const since = (row.baseline as { since?: string } | null)?.since ?? '0000';
      const rest = allRows.filter((x) => x.id !== id && x.date >= since).map(toBenchmark);
      const after = replay(baseline, rest);
      const { error } = await supabase.from('benchmarks').delete().eq('id', id);
      if (error) throw error;
      await api.updateProfile({
        threshold_pace_sec: after.thresholdPaceSec,
        lthr: after.lthr,
        vo2max: after.vo2max,
        compromised_ratio: after.compromisedRatio,
        station_times: after.stationTimes,
        decay_sec: after.decaySec,
      });
      qc.invalidateQueries({ queryKey: ['benchmarks'] });
    },
  };
  return api;
}
