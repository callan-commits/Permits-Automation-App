import { SaveLog, saveOwnersTypes } from '../src/services/saveLog';
import { beforeEach, describe, expect, it } from 'vitest';
import { mergeSurveys, surveyStorageId } from '../src/cad/merge';
import { freshStartOnce } from '../src/services/freshStart';
import { ScheduleEngine } from '../src/analysis/schedule';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import { ServiceRegister } from '../src/services/register';
import { ScheduleEdits, scheduleRows } from '../src/services/scheduleModel';

const line = (handle: string, layer: string, coords: XY[], attributes: Record<string, string>): CadFeature => ({ kind: 'line', layer, color: '#f00', entityType: '12D_SUPER', handle, coords, z: coords.map(() => 30), meta: { attributes } });
const survey = (fileName: string, features: CadFeature[], extent: [number, number, number, number]): CadDrawing => ({
  fileName,
  layers: [...new Set(features.map((f) => f.layer))].map((name) => ({ name, color: '#f00', hiddenInDrawing: false, featureCount: features.filter((f) => f.layer === name).length })),
  features,
  extent,
  focusExtent: extent,
  skipped: {},
  warnings: [],
});
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
const BOX: XY[] = [[0, 0], [10, 0], [10, 4], [0, 4], [0, 0]];
// Two 12d files whose handles repeat ("12d-1"), as separate 12d exports do.
const a = () => survey('A.12daz', [line('12d-1', 'UT Comms', [[-5, 1], [15, 1]], { TYPE: 'Communications' })], [-5, 1, 15, 1]);
const b = () => survey('B.12daz', [line('12d-1', 'UT Comms', [[-5, 3], [15, 3]], { TYPE: 'Communications' }), line('12d-2', 'UT Gas', [[5, -5], [5, 9]], { OWNER: 'Multinet' })], [-5, -5, 15, 9]);

beforeEach(() => {
  (globalThis as unknown as { localStorage: unknown }).localStorage = memory();
});

describe('several surveys shown together', () => {
  it('combines their objects, layers and extents, keeping object keys unique', () => {
    const d = mergeSurveys([
      { prefix: '', drawing: a() },
      { prefix: '2~', drawing: b() },
    ])!;
    expect(d.fileName).toBe('A.12daz, B.12daz');
    expect(d.features.map((f) => f.handle)).toEqual(['12d-1', '2~12d-1', '2~12d-2']);
    expect(d.features.map((f) => f.meta?.survey)).toEqual(['A.12daz', 'B.12daz', 'B.12daz']);
    expect(d.layers.map((l) => [l.name, l.featureCount])).toEqual([['UT Comms', 2], ['UT Gas', 1]]);
    expect(d.extent).toEqual([-5, -5, 15, 9]);
    // The schedule sees services from both surveys.
    const rows = scheduleRows(new ScheduleEngine(d), new ServiceRegister(memory()), new ScheduleEdits(), BOX);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  it('a single survey is shown as it is', () => {
    const one = a();
    expect(mergeSurveys([{ prefix: '', drawing: one }])!.features[0].handle).toBe('12d-1');
    expect(mergeSurveys([])).toBeNull();
  });

  it("saves nothing by default; Save keeps each survey's owners and types (only) on their own, for any combination", () => {
    const [da, db] = [a(), b()];
    const edits = new ScheduleEdits();
    edits.useSurveys([
      { id: surveyStorageId(da), prefix: '' },
      { id: surveyStorageId(db), prefix: '2~' },
    ]);
    const keyA = `F:12d-1:12D_SUPER`;
    const keyB = `F:2~12d-1:12D_SUPER`;
    edits.set(keyA, { owner: 'Telstra', rl: '31.2', excluded: true, offset: 'show' });
    edits.set(keyB, { owner: 'VicTrack', type: 'Comms', surface: '33.1', split: true, unbanked: 'J:F:2~12d-1:12D_SUPER', group: 'M1' });
    // Nothing saved by default.
    const fresh = new ScheduleEdits();
    fresh.useDrawing(surveyStorageId(db));
    expect(fresh.get('F:12d-1:12D_SUPER')).toEqual({});
    expect(fresh.savedInfo()).toBeNull();
    // Save: owners and types only.
    expect(edits.ownersTypesCount()).toBe(2);
    expect(saveOwnersTypes(new SaveLog(), edits, { ownersTypes: () => ({}) }, new Date('2026-12-10T02:30:00Z')).entries).toBe(2);
    const alone = new ScheduleEdits();
    alone.useDrawing(surveyStorageId(db));
    expect(alone.get('F:12d-1:12D_SUPER')).toEqual({ owner: 'VicTrack', type: 'Comms' });
    expect(alone.savedInfo()).toEqual({ entries: 1, savedAt: '2026-12-10T02:30:00.000Z' });
    // Shown the other way round: each survey's owner lands on its own objects.
    const swapped = new ScheduleEdits();
    swapped.useSurveys([
      { id: surveyStorageId(db), prefix: '' },
      { id: surveyStorageId(da), prefix: '3~' },
    ]);
    expect(swapped.get('F:12d-1:12D_SUPER')).toEqual({ owner: 'VicTrack', type: 'Comms' });
    expect(swapped.get('F:3~12d-1:12D_SUPER')).toEqual({ owner: 'Telstra' });
    // Edits made after saving aren't saved until Save is pressed again.
    swapped.set('F:12d-1:12D_SUPER', { owner: 'Jemena' });
    const again = new ScheduleEdits();
    again.useDrawing(surveyStorageId(db));
    expect(again.get('F:12d-1:12D_SUPER').owner).toBe('VicTrack');
    // Clear saved.
    new SaveLog().clear();
    const cleared = new ScheduleEdits();
    cleared.useDrawing(surveyStorageId(db));
    expect(cleared.get('F:12d-1:12D_SUPER')).toEqual({});
  });

  it('session edits stay while a survey stays shown, as others are ticked or closed; not once it is reloaded', () => {
    const [da, db] = [a(), b()];
    const edits = new ScheduleEdits();
    edits.useSurveys([{ id: surveyStorageId(da), prefix: '', token: da }]);
    edits.set('F:12d-1:12D_SUPER', { owner: 'Telstra', rl: '31.2' });
    // Tick B: A's unsaved edits are kept.
    edits.useSurveys([
      { id: surveyStorageId(da), prefix: '', token: da },
      { id: surveyStorageId(db), prefix: '2~', token: db },
    ]);
    expect(edits.get('F:12d-1:12D_SUPER')).toEqual({ owner: 'Telstra', rl: '31.2' });
    edits.set('F:2~12d-1:12D_SUPER', { owner: 'VicTrack' });
    // Close A: B's edit is kept.
    edits.useSurveys([{ id: surveyStorageId(db), prefix: '2~', token: db }]);
    expect(edits.get('F:2~12d-1:12D_SUPER')).toEqual({ owner: 'VicTrack' });
    expect(edits.get('F:12d-1:12D_SUPER')).toEqual({});
    // B reloaded (a new revision of the file): its numbering may have moved, so nothing unsaved carries.
    const db2 = b();
    edits.useSurveys([{ id: surveyStorageId(db2), prefix: '2~', token: db2 }]);
    expect(edits.get('F:2~12d-1:12D_SUPER')).toEqual({});
  });
});

describe('fresh start on the first run of v0.18.0', () => {
  it('wipes service data saved by earlier versions once, keeping display preferences', () => {
    const keys = ['permits.scheduleEdits.v1:A.12daz|944', 'permits.serviceRegister.v1', 'permits.rules.v2', 'calvillo.featureLayers.F.dwg', 'permits.imagery', 'calvillo.schedulePanel.v1'];
    const m = new Map(keys.map((k) => [k, 'x']));
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } } as unknown as Storage;
    expect(freshStartOnce(storage)).toBe(4);
    expect([...m.keys()].filter((k) => !k.startsWith('permits.freshStart'))).toEqual(['permits.imagery', 'calvillo.schedulePanel.v1']);
    // Only once: data saved afterwards (with Save) stays.
    m.set('permits.serviceRegister.v1', 'y');
    expect(freshStartOnce(storage)).toBe(0);
    expect(m.get('permits.serviceRegister.v1')).toBe('y');
  });
});
