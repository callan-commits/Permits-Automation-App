import { describe, expect, it } from 'vitest';
import { ScheduleEngine } from '../src/analysis/schedule';
import { surveyStorageId } from '../src/cad/merge';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import { featureSignature, serviceFingerprints } from '../src/services/fingerprint';
import { ServiceRegister } from '../src/services/register';
import { SaveLog, saveOwnersTypes } from '../src/services/saveLog';
import { ScheduleEdits } from '../src/services/scheduleModel';
import { freshness, FEATURE_FOLDER, SURVEY_FILE } from '../src/survey/folder';

const line = (handle: string, layer: string, name: string, coords: XY[]): CadFeature => ({
  kind: 'line', layer, color: '#f00', entityType: '12D_SUPER', handle, coords, z: coords.map(() => 30), meta: { attributes: { '12d string': name } },
});
const survey = (fileName: string, features: CadFeature[]): CadDrawing => ({
  fileName,
  layers: [...new Set(features.map((f) => f.layer))].map((name) => ({ name, color: '#f00', hiddenInDrawing: false, featureCount: 1 })),
  features, extent: [-50, -50, 50, 50], focusExtent: [-50, -50, 50, 50], skipped: {}, warnings: [],
});
function browser() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
/** Open a survey the way the app does: fingerprints from the schedule engine. */
function open(store: ReturnType<typeof browser>, d: CadDrawing) {
  const log = new SaveLog(store);
  const edits = new ScheduleEdits(log);
  const engine = new ScheduleEngine(d);
  edits.useSurveys([{ id: surveyStorageId(d), prefix: '', fps: serviceFingerprints(engine) }]);
  return { log, edits, register: new ServiceRegister(store, log), engine };
}
const keyOf = (engine: ScheduleEngine, name: string) => engine.runs.find((r) => r.primary.meta?.attributes?.['12d string'] === name)!.key;

// Revision 1, then revision 2: re-exported (every object renumbered), renamed, one service re-surveyed.
const rev1 = () => survey('0008_1.12daz', [
  line('12d-1', 'UT Comms', 'COMMS A', [[0, 0], [20, 0]]),
  line('12d-2', 'UT Gas', 'GAS B', [[0, 5], [20, 5]]),
  line('12d-3', 'UT Elec', 'ELEC C', [[0, 9], [20, 9]]),
]);
const rev2 = () => survey('0008_2.12daz', [
  line('12d-1', 'UT Water', 'NEW WATER', [[0, -5], [20, -5]]),
  line('12d-2', 'UT Comms', 'COMMS A', [[0, 0], [20, 0]]),
  line('12d-3', 'UT Gas', 'GAS B', [[0, 5], [20, 5]]),
  line('12d-4', 'UT Elec', 'ELEC C', [[0, 9.4], [20, 9.4]]),
]);

describe('saved owners carry over to new revisions of a survey', () => {
  it('follows each service by what it is, not its number or the file name; changed linework is left blank', () => {
    const store = browser();
    const one = open(store, rev1());
    for (const n of ['COMMS A', 'GAS B', 'ELEC C']) one.edits.set(keyOf(one.engine, n), { owner: `${n} owner`, rl: '30.1' });
    expect(one.edits.savedInfo()).toBeNull();
    const { record } = saveOwnersTypes(one.log, one.edits, one.register, new Date('2026-12-10T00:00:00Z'));
    // Straight after saving, the schedule says when, and the save is in use.
    expect(one.edits.savedInfo()).toEqual({ entries: 3, savedAt: '2026-12-10T00:00:00.000Z' });
    expect(one.edits.usesSave(record.id)).toBe(true);
    const two = open(store, rev2());
    expect(two.edits.get(keyOf(two.engine, 'COMMS A'))).toEqual({ owner: 'COMMS A owner' });
    expect(two.edits.get(keyOf(two.engine, 'GAS B'))).toEqual({ owner: 'GAS B owner' });
    // Re-surveyed 40 cm away: not assumed to be the same, so nothing is filled in.
    expect(two.edits.get(keyOf(two.engine, 'ELEC C'))).toEqual({});
    expect(two.edits.get(keyOf(two.engine, 'NEW WATER'))).toEqual({});
    // Keys moved (12d-1 → 12d-2), yet the owners followed the services.
    expect(keyOf(two.engine, 'COMMS A')).not.toBe(keyOf(one.engine, 'COMMS A'));
    expect(two.edits.savedInfo()).toEqual({ entries: 2, savedAt: '2026-12-10T00:00:00.000Z' });
  });

  it('a later save of the new revision wins; deleting it brings back the earlier owners', () => {
    const store = browser();
    const one = open(store, rev1());
    one.edits.set(keyOf(one.engine, 'GAS B'), { owner: 'APA' });
    saveOwnersTypes(one.log, one.edits, one.register, new Date('2026-12-10T00:00:00Z'));
    const two = open(store, rev2());
    two.edits.set(keyOf(two.engine, 'GAS B'), { owner: 'AusNet Services' });
    saveOwnersTypes(two.log, two.edits, two.register, new Date('2026-12-20T00:00:00Z'));
    expect(open(store, rev1()).edits.get(keyOf(one.engine, 'GAS B')).owner).toBe('AusNet Services');
    const log = new SaveLog(store);
    expect(log.supplies().get(log.records()[1].id)).toBe(0);
    log.remove(log.records()[0].id);
    expect(open(store, rev2()).edits.get(keyOf(two.engine, 'GAS B')).owner).toBe('APA');
  });

  it('saves made before fingerprints are given them when that survey is opened, then carry over', () => {
    const store = browser();
    const d1 = rev1();
    const e1 = new ScheduleEngine(d1);
    // A v0.22-style save: survey id and keys only.
    new SaveLog(store).add([{ id: surveyStorageId(d1), edits: { [keyOf(e1, 'COMMS A')]: { owner: 'Telstra' } } }], {}, new Date('2026-12-01T00:00:00Z'));
    expect(open(store, rev1()).edits.get(keyOf(e1, 'COMMS A')).owner).toBe('Telstra');
    expect(new SaveLog(store).records()[0].surveys[0].fps).toBeDefined();
    const two = open(store, rev2());
    expect(two.edits.get(keyOf(two.engine, 'COMMS A')).owner).toBe('Telstra');
  });

  it('fingerprints ignore object numbers but not layer, name or position', () => {
    const a = line('12d-1', 'UT Comms', 'X', [[0, 0], [10, 0]]) as Extract<CadFeature, { kind: 'line' }>;
    expect(featureSignature({ ...a, handle: '12d-99' })).toBe(featureSignature(a));
    expect(featureSignature({ ...a, layer: 'UT Gas' })).not.toBe(featureSignature(a));
    expect(featureSignature({ ...a, coords: [[0, 0], [10, 0.02]] })).not.toBe(featureSignature(a));
    expect(featureSignature({ ...a, coords: [[0, 0], [10, 0.004]] })).toBe(featureSignature(a));
  });
});

describe('survey folder', () => {
  it('lists survey files and the feature survey subfolder', () => {
    expect(['a.12daz', 'b.12DA', 'c.dwg', 'd.DXF'].every((n) => SURVEY_FILE.test(n))).toBe(true);
    expect(['notes.txt', 'x.pdf', 'x.12daz.bak'].some((n) => SURVEY_FILE.test(n))).toBe(false);
    expect(['Feature survey', 'feature surveys', 'Feature_Survey'].every((n) => FEATURE_FOLDER.test(n))).toBe(true);
    expect(FEATURE_FOLDER.test('Superseded')).toBe(false);
  });
  it('marks files new or updated since last shown', () => {
    const f = { name: 'a.12daz', size: 1, modified: 2000, kind: 'utility' as const, read: async () => new File([], 'a') };
    expect(freshness(f, {})).toBe('new');
    expect(freshness(f, { 'utility:a.12daz': 2000 })).toBeNull();
    expect(freshness(f, { 'utility:a.12daz': 1000 })).toBe('updated');
  });
});
