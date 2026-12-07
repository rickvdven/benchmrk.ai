import { describe, expect, it } from 'vitest';
import { defaultSchedule, generatePlan, restWeeksOf, type Athlete, type Profile } from './index';

const athlete: Athlete = {
  name: 'X', sex: 'man', lthr: 170, maxHr: 190, thresholdPaceSec: 300, archetype: 'hybrid',
  flags: { achilles: false, quad: false, back: false, shin: false },
  stationStars: { skierg: 3, sledPush: 3, sledPull: 3, burpees: 3, row: 3, farmers: 3, lunges: 3, wallballs: 3 }, stationTimes: {},
};
const P: Profile = { athlete, category: 'solo_open', raceName: 'Test', raceDate: '2027-02-20', goalSec: 5100, planStart: '2026-10-12', weekSchedule: defaultSchedule(5) };
const days = (o = {}) => generatePlan(P, { today: '2026-10-21', ...o }).flatMap((w) => w.sessions);

describe('rest week the member accepted', () => {
  const before = days();
  const after = days({ restWeeks: ['2026-10-21'] });
  const at = (list: typeof before, d: string) => list.find((s) => s.date === d)!;

  it('leaves the plan unchanged without a rest week', () => {
    expect(days({ restWeeks: [] })).toEqual(before);
  });

  it('never changes days before the day it was accepted, or after the 7 days', () => {
    for (const s of before) if (s.date < '2026-10-21' || s.date > '2026-10-27') expect(at(after, s.date)).toEqual(s);
  });

  it('makes the 7 days from the start lighter, like a planned deload week', () => {
    const win = after.filter((s) => s.date >= '2026-10-21' && s.date <= '2026-10-27');
    expect(win.length).toBe(7);
    let lower = 0;
    for (const s of win) {
      const b = at(before, s.date);
      expect(s.deload).toBe(true);
      if (s.km != null && b.km != null) {
        expect(s.km).toBeLessThanOrEqual(b.km);
        if (s.km < b.km) lower++;
      }
      if (s.type !== 'rest') expect(s.description).toMatch(/Rest week you chose/);
    }
    expect(lower).toBeGreaterThan(0);
    const thr = win.find((s) => s.type === 'threshold' && !s.benchmark);
    if (thr) expect(thr.title).toContain('4 × 1000 m');
    expect(generatePlan(P, { today: '2026-10-21', restWeeks: ['2026-10-21'] }).find((w) => w.start === '2026-10-19')!.deload).toBe(true);
  });

  it('does not stack on a planned deload or taper week', () => {
    const weeks = generatePlan(P, { today: '2026-10-12' });
    const w = weeks.find((x) => x.deload || x.phase === 'taper')!;
    const again = generatePlan(P, { today: '2026-10-12', restWeeks: [w.start] }).find((x) => x.start === w.start)!;
    expect(again).toEqual(w);
  });

  it('reads start dates from plan changes', () => {
    expect(
      restWeeksOf([
        { kind: 'deload', created_at: '2026-10-21T08:00:00Z', payload: { from: '2026-10-21' } },
        { kind: 'deload', created_at: '2026-11-03T20:00:00Z', payload: { evidence: [] } },
        { kind: 'slow_down', created_at: '2026-11-10T08:00:00Z', payload: { from: '2026-11-10' } },
        { kind: 'deload', created_at: '2026-11-20T08:00:00Z', payload: { from: 'x' } },
      ]),
    ).toEqual(['2026-10-21', '2026-11-03', '2026-11-20']);
  });
});
