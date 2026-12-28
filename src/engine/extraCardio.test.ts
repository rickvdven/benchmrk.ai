import { describe, expect, it } from 'vitest';
import { defaultSchedule, generatePlan, sessionLoad, suggestExtra, type Athlete, type CardioMode, type Profile } from './index';

const athlete: Athlete = {
  name: 'X', sex: 'man', lthr: 170, maxHr: 190, thresholdPaceSec: 300, archetype: 'fast_runner',
  flags: { achilles: false, quad: false, back: false, shin: false },
  stationStars: { skierg: 3, sledPush: 3, sledPull: 3, burpees: 3, row: 3, farmers: 3, lunges: 3, wallballs: 3 }, stationTimes: {},
};
const P: Profile = { athlete, category: 'solo_open', raceName: 'Test', raceDate: '2027-02-20', goalSec: 5100, planStart: '2026-10-12', weekSchedule: defaultSchedule(4) };
const weeks = generatePlan(P, { today: '2026-11-02' });
const restDay = weeks.flatMap((w) => w.sessions).find((s) => s.date >= '2026-11-02' && s.type === 'rest')!.date;
const extra = (cardio?: CardioMode, lang: 'en' | 'nl' = 'en', p = P) =>
  suggestExtra(restDay, 'cardio', { profile: p, weeks, logs: [], morning: {}, today: '2026-11-02', ceiling: 4, weakest: [], lang, cardio }).session;

describe('extra cardio: choose the sport', () => {
  it('keeps the coach choice without a sport', () => {
    expect(extra().sport).toBeUndefined();
  });

  it('running gives a run, also for a fast runner', () => {
    const s = extra('run');
    expect(s.sport).toBeUndefined();
    expect(s.km).toBeGreaterThan(0);
  });

  it('cycling outside and indoor bike / Zwift give a zone-2 ride in minutes', () => {
    const out = extra('bike');
    const ind = extra('bike_indoor');
    expect(out.sport).toBe('bike');
    expect(ind.sport).toBe('bike_indoor');
    for (const s of [out, ind]) {
      expect(s.km).toBeUndefined();
      expect(s.targetPaceSec ?? null).toBeNull();
      expect(s.minutes).toBeGreaterThan(0);
      expect(s.hrCap).toBeGreaterThan(0);
      expect(sessionLoad(s, 300)).toBe(s.minutes);
    }
    expect(ind.title).toMatch(/Zwift/);
    expect(extra('bike_indoor', 'nl').title).toMatch(/Binnenfiets/);
  });

  it('something else gives free zone-2 cardio', () => {
    const s = extra('other');
    expect(s.sport).toBe('other');
    expect(s.description).toMatch(/rower|SkiErg/);
  });

  it('cycling is offered with a running injury instead of the low-impact fallback', () => {
    const hurt = { ...P, athlete: { ...athlete, flags: { ...athlete.flags, injuries: { achilles: 'now' } } } } as Profile;
    expect(extra(undefined, 'en', hurt).type).toBe('recovery');
    expect(extra('bike', 'en', hurt).sport).toBe('bike');
  });
});
