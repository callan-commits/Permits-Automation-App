import { beforeEach, describe, expect, it } from 'vitest';
import { mergeSurveys, surveyStorageId } from '../src/cad/merge';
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

  it("saves each survey's schedule edits on their own, so they apply whatever it's shown with", () => {
    const [da, db] = [a(), b()];
    const both = mergeSurveys([
      { prefix: '', drawing: da },
      { prefix: '2~', drawing: db },
    ])!;
    const edits = new ScheduleEdits();
    edits.useSurveys([
      { id: surveyStorageId(da), prefix: '' },
      { id: surveyStorageId(db), prefix: '2~' },
    ]);
    const keyA = `F:12d-1:12D_SUPER`;
    const keyB = `F:2~12d-1:12D_SUPER`;
    expect(both.features.some((f) => `F:${f.handle}:${f.entityType}` === keyB)).toBe(true);
    edits.set(keyA, { owner: 'Telstra' });
    edits.set(keyB, { owner: 'VicTrack', unbanked: 'J:F:2~12d-1:12D_SUPER' });
    // B alone, later (with no prefix): its edit is there, A's isn't.
    const alone = new ScheduleEdits();
    alone.useDrawing(surveyStorageId(db));
    expect(alone.get('F:12d-1:12D_SUPER')).toEqual({ owner: 'VicTrack', unbanked: 'J:F:12d-1:12D_SUPER' });
    // B shown first this time, A second with a prefix: both edits land on the right objects.
    const swapped = new ScheduleEdits();
    swapped.useSurveys([
      { id: surveyStorageId(db), prefix: '' },
      { id: surveyStorageId(da), prefix: '3~' },
    ]);
    expect(swapped.get('F:12d-1:12D_SUPER').owner).toBe('VicTrack');
    expect(swapped.get('F:3~12d-1:12D_SUPER').owner).toBe('Telstra');
  });
});
