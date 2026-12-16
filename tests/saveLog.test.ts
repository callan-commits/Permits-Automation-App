import { describe, expect, it } from 'vitest';
import { HISTORY_LIMIT, SaveLog, StorageFullError, saveOwnersTypes, summarise, surveyName } from '../src/services/saveLog';
import { ScheduleEdits } from '../src/services/scheduleModel';
import { ServiceRegister } from '../src/services/register';

/** A browser's localStorage (each browser / person has their own). */
function browser(limit = Infinity) {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    m,
  };
}

const A = 'A.12daz|944';
const B = 'B.12daz|120';
const at = (d: string) => new Date(`2026-12-${d}T02:00:00Z`);

function session(store: ReturnType<typeof browser>, surveys = [{ id: A, prefix: '' }]) {
  const log = new SaveLog(store);
  const edits = new ScheduleEdits(log);
  edits.useSurveys(surveys);
  const register = new ServiceRegister(store, log);
  return { log, edits, register, save: (d: string) => saveOwnersTypes(log, edits, register, at(d)) };
}

describe('save log', () => {
  it('every save is logged with its date; the newest save of a survey is what fills in next time', () => {
    const store = browser();
    const s = session(store);
    s.edits.set('F:1', { owner: 'Telstra', rl: '31.2' });
    s.register.setLayer('UT Comms', { owner: 'Telstra', type: 'Comms', overhead: true });
    expect(s.save('10')).toMatchObject({ entries: 1, layers: 1 });
    s.edits.set('F:2', { owner: 'VicTrack', type: 'Signalling' });
    s.save('12');
    const records = s.log.records();
    expect(records.map((r) => r.savedAt)).toEqual(['2026-12-12T02:00:00.000Z', '2026-12-10T02:00:00.000Z']);
    expect(s.log.usage(records[0])).toEqual({ surveys: [A], layers: true });
    expect(s.log.usage(records[1])).toEqual({ surveys: [], layers: false });
    // Only owners and types are kept; nothing about the survey file itself.
    expect(records[1].surveys).toEqual([{ id: A, edits: { 'F:1': { owner: 'Telstra' } } }]);
    expect(records[1].layers).toEqual({ 'UT Comms': { owner: 'Telstra', type: 'Comms' } });
    const next = session(store);
    expect(next.edits.get('F:1')).toEqual({ owner: 'Telstra' });
    expect(next.edits.get('F:2')).toEqual({ owner: 'VicTrack', type: 'Signalling' });
    expect(next.register.layerSetting('UT Comms')).toEqual({ owner: 'Telstra', type: 'Comms' });
  });

  it('deleting the newest save makes the previous one apply again; deleting all leaves nothing', () => {
    const store = browser();
    const s = session(store);
    s.edits.set('F:1', { owner: 'Telstra' });
    s.save('10');
    s.edits.set('F:1', { owner: 'Jemena', rl: '30.0' });
    s.save('12');
    expect(session(store).edits.get('F:1').owner).toBe('Jemena');
    s.log.remove(s.log.records()[0].id);
    expect(session(store).edits.get('F:1').owner).toBe('Telstra');
    // The open session is brought into line; other edits (the RL) stay.
    s.edits.reapplySaved();
    expect(s.edits.get('F:1')).toEqual({ owner: 'Telstra', rl: '30.0' });
    s.log.clear();
    expect(s.log.records()).toEqual([]);
    s.edits.reapplySaved();
    expect(s.edits.get('F:1')).toEqual({ rl: '30.0' });
    expect(session(store).edits.get('F:1')).toEqual({});
  });

  it('each survey keeps its own newest save, whatever else is open', () => {
    const store = browser();
    const both = session(store, [{ id: A, prefix: '' }, { id: B, prefix: '2~' }]);
    both.edits.set('F:1', { owner: 'Telstra' });
    both.edits.set('F:2~1', { owner: 'APA' });
    both.save('10');
    const onlyB = session(store, [{ id: B, prefix: '' }]);
    onlyB.edits.set('F:1', { owner: 'AusNet Services' });
    onlyB.save('12');
    const r = session(store, [{ id: A, prefix: '' }, { id: B, prefix: '2~' }]);
    expect(r.edits.get('F:1').owner).toBe('Telstra');
    expect(r.edits.get('F:2~1').owner).toBe('AusNet Services');
    const first = r.log.records()[1];
    expect(r.log.usage(first).surveys).toEqual([A]);
  });

  it('keeps every save in use, and a limited history of replaced ones', () => {
    const store = browser();
    const s = session(store);
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      s.edits.set('F:1', { owner: `Owner ${i}` });
      saveOwnersTypes(s.log, s.edits, s.register, new Date(Date.UTC(2026, 10, 1, i)));
    }
    const b = session(store, [{ id: B, prefix: '' }]);
    b.edits.set('F:9', { owner: 'APA' });
    saveOwnersTypes(b.log, b.edits, b.register, new Date(Date.UTC(2026, 9, 1)));
    const records = s.log.records();
    expect(records.length).toBe(HISTORY_LIMIT + 2);
    expect(records.some((r) => r.surveys[0].id === B)).toBe(true);
  });

  it('when browser storage is full, old history goes first; a save that cannot fit says so', () => {
    const store = browser(4000);
    const s = session(store);
    for (let i = 0; i < 60; i++) {
      s.edits.set(`F:${i % 5}`, { owner: `Owner ${i}` });
      saveOwnersTypes(s.log, s.edits, s.register, new Date(Date.UTC(2026, 10, 1, i)));
    }
    expect(s.log.records()[0].surveys[0].edits['F:4'].owner).toBe('Owner 59');
    const tiny = session(browser(10));
    tiny.edits.set('F:1', { owner: 'Telstra' });
    expect(() => tiny.save('10')).toThrow(StorageFullError);
  });

  it('saves made before the log become its first entries, once', () => {
    const store = browser();
    store.setItem(`permits.savedOwnersTypes.v2:${A}`, JSON.stringify({ savedAt: '2026-12-11T01:00:00.000Z', edits: { 'F:1': { owner: 'Telstra', rl: 'x' } } }));
    store.setItem(`permits.savedOwnersTypes.v2:${B}`, JSON.stringify({ savedAt: '2026-12-09T01:00:00.000Z', edits: { 'F:7': { type: 'Gas' } } }));
    store.setItem('permits.layerOwnersTypes.v2', JSON.stringify({ 'UT Comms': { owner: 'Telstra' } }));
    store.setItem('permits.imagery', 'site');
    expect(new SaveLog(store).migrate()).toBe(2);
    expect(new SaveLog(store).migrate()).toBe(0);
    expect([...store.m.keys()].sort()).toEqual(['permits.imagery', 'permits.saveLog.v1']);
    const s = session(store);
    expect(s.edits.get('F:1')).toEqual({ owner: 'Telstra' });
    expect(s.register.layerSetting('UT Comms')).toEqual({ owner: 'Telstra' });
    expect(s.log.records().map((r) => r.savedAt)).toEqual(['2026-12-11T01:00:00.000Z', '2026-12-09T01:00:00.000Z']);
  });

  it("one person's saves don't affect another's (each browser has its own storage)", () => {
    const mine = browser();
    const theirs = browser();
    const me = session(mine);
    me.edits.set('F:1', { owner: 'Telstra' });
    me.save('10');
    expect(session(theirs).edits.get('F:1')).toEqual({});
    expect(new SaveLog(theirs).records()).toEqual([]);
  });

  it('summarises a save and names surveys', () => {
    expect(summarise({ a: { owner: 'Telstra', type: 'Comms' }, b: { owner: 'Telstra' }, c: { type: 'Gas' } })).toEqual({
      owners: [['Telstra', 2]],
      types: [['Comms', 1], ['Gas', 1]],
    });
    expect(surveyName('MA1-0008.12daz|944')).toBe('MA1-0008.12daz');
  });
});
