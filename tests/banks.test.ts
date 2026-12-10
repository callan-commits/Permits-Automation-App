import { describe, expect, it } from 'vitest';
import { MAX_BANK_WIDTH, NEIGHBOUR_GAP, findBanks, runTogether } from '../src/analysis/banks';
import { ScheduleEngine } from '../src/analysis/schedule';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import { calloutSpecs } from '../src/print/callouts';
import { ServiceRegister } from '../src/services/register';
import { ScheduleEdits, rowForService, rowKeys, scheduleRows } from '../src/services/scheduleModel';

let n = 0;
function line(layer: string, coords: XY[], z: number[] | undefined, attributes: Record<string, string>): CadFeature {
  return { kind: 'line', layer, color: '#ff0000', entityType: '12D_SUPER', handle: `b${++n}`, coords, z, meta: { attributes } };
}
function drawing(features: CadFeature[]): CadDrawing {
  return { fileName: 't', layers: [], features, extent: [-100, -100, 100, 100], focusExtent: [-100, -100, 100, 100], skipped: {}, warnings: [] };
}
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const BOX: XY[] = [[0, 0], [10, 0], [10, 4], [0, 4], [0, 0]];
const VT = { OWNER: 'VicTrack', TYPE: 'Communications', QUALITY_LEVEL: 'QL-B' };
const UNKNOWN = { TYPE: 'Communications', QUALITY_LEVEL: 'QL-B' };
const GAS = { OWNER: 'Multinet', TYPE: 'Gas', QUALITY_LEVEL: 'QL-B' };
/** A straight cable along the box at y, with a level (higher = shallower). */
const cable = (y: number, data: Record<string, string> = VT, rl = 30, layer = 'Comms') => line(layer, [[-20, y], [30, y]], [rl, rl], data);
const rowsOf = (fs: CadFeature[], edits = new ScheduleEdits()) => scheduleRows(new ScheduleEngine(drawing(fs)), new ServiceRegister(memory()), edits, BOX);
const specsOf = (fs: CadFeature[], edits?: ScheduleEdits) => calloutSpecs(rowsOf(fs, edits), (g) => g, () => '#ff0000');

describe('finding banks of parallel services', () => {
  it(`groups services laid side by side (${NEIGHBOUR_GAP * 1000} mm neighbours, chained) into one callout from the shallowest`, () => {
    // Four conduits 100 mm apart: the bank is 300 mm wide, wider than the neighbour gap.
    const fs = [cable(2.0, VT, 30.1), cable(2.1, VT, 30.4), cable(2.2, VT, 30.2), cable(2.3, VT, 30.3)];
    const rows = rowsOf(fs);
    expect(rows).toHaveLength(1);
    expect(rows[0].bank?.members).toHaveLength(4);
    expect(rows[0].id).toBe('S1');
    const specs = specsOf(fs);
    expect(specs).toHaveLength(1);
    expect(specs[0].lines).toEqual(['4x VicTrack Comms', 'RL: ~30.400 QLB']);
    expect(specs[0].anchor[1]).toBeCloseTo(2.1, 9); // on the shallowest cable
  });

  it('groups services that curve together', () => {
    // Concentric arcs (radius 20, 20.1, 20.2 m) sweeping through the box.
    const arc = (r: number): XY[] => Array.from({ length: 61 }, (_, i) => {
      const a = (-30 + i) * (Math.PI / 180);
      return [5 + r * Math.sin(a), 22 - r * Math.cos(a)] as XY;
    });
    const fs = [20, 20.1, 20.2].map((r) => line('Comms', arc(r), undefined, VT));
    const rows = rowsOf(fs);
    expect(rows).toHaveLength(1);
    expect(rows[0].bank?.members).toHaveLength(3);
  });

  it('never groups different service types, owners or QLs; unknown owners group among themselves', () => {
    // Gas between two comms cables, 80 mm either side: comms are 160 mm apart, so not neighbours.
    expect(rowsOf([cable(2.0), cable(2.08, GAS), cable(2.16)]).filter((r) => r.bank)).toHaveLength(0);
    // Two comms 100 mm apart with gas 50 mm off one of them: the comms bank, the gas stays on its own.
    const mixed = rowsOf([cable(2.0), cable(2.1), cable(2.15, GAS)]);
    expect(mixed.map((r) => (r.bank ? `${r.bank.members.length}x ${r.info.type}` : r.info.type))).toEqual(['2x Comms', 'Gas']);
    // VicTrack and unknown-owner cables interleaved, 100 mm apart (200 mm between cables of one owner):
    // one trench, called out once per owner.
    const specs = specsOf([cable(2.0), cable(2.1, UNKNOWN), cable(2.2), cable(2.3, UNKNOWN)]);
    expect(specs.map((s) => s.lines[0]).sort()).toEqual(['2x VicTrack Comms', '2x [insert service] Comms']);
    expect(specs.find((s) => s.lines[0].includes('insert'))?.needsService).toBe(true);
    // Different QL: kept apart (e.g. QL-A pothole data called out on its own).
    expect(rowsOf([cable(2.0), cable(2.1, { ...VT, QUALITY_LEVEL: 'QL-A' })]).filter((r) => r.bank)).toHaveLength(0);
  });

  it('does not group services that cross, only touch, or part ways', () => {
    const ring = BOX;
    const a = { key: 'a', group: 'g', lines: [[[-20, 2], [30, 2]] as XY[]] };
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[5, -20], [5, 20]]] }, ring, 10)).toBe(false); // crosses
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[3, 2.1], [4, 2.1]]] }, ring, 10)).toBe(false); // 1 m alongside
    // Together for 4 m, then heading off: under 80% of either's length in the zone.
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[-20, 2.1], [4, 2.1], [10, 12]]] }, ring, 10)).toBe(false);
    // A shorter piece fully alongside counts.
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[2, 2.1], [8, 2.1]]] }, ring, 10)).toBe(true);
    // Too far apart / at an angle.
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[-20, 2.2], [30, 2.2]]] }, ring, 10)).toBe(false);
    expect(runTogether(a, { key: 'b', group: 'g', lines: [[[0, 1.4], [10, 2.8]]] }, ring, 10)).toBe(false);
  });

  it(`splits a bank wider than ${MAX_BANK_WIDTH} m`, () => {
    const keys = Array.from({ length: 15 }, (_, i) => ({ key: `k${i}`, group: 'g', lines: [[[-20, 2 + i * 0.1], [30, 2 + i * 0.1]] as XY[]] }));
    const banks = findBanks(keys, BOX, 10);
    expect(banks.length).toBeGreaterThan(1);
    expect(banks.flat().sort()).toEqual(keys.map((k) => k.key).sort());
    for (const b of banks) {
      const ys = b.map((k) => 2 + Number(k.slice(1)) * 0.1);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(MAX_BANK_WIDTH + 1e-9);
    }
  });

  it('only looks within the schedule zone: services that meet far away are not a bank', () => {
    // Parallel only 30+ m away from the box; apart (1 m) near it.
    const fs = [line('Comms', [[-20, 2], [30, 2], [60, 2]], [30, 30, 30], VT), line('Comms', [[-20, 3], [30, 3], [35, 2.1], [60, 2.1]], [30, 30, 30, 30], VT)];
    expect(rowsOf(fs).filter((r) => r.bank)).toHaveLength(0);
  });
});

describe('banks in the schedule', () => {
  it('deleting a row does not regroup the others: a bank chained through a deleted cable stays one bank', () => {
    // VicTrack and unknown cables interleaved: the unknown ones only chain through the VicTrack ones.
    const fs = [cable(2.0), cable(2.1, UNKNOWN), cable(2.2), cable(2.3, UNKNOWN), cable(2.4), cable(2.5, UNKNOWN)];
    const engine = new ScheduleEngine(drawing(fs));
    const register = new ServiceRegister(memory());
    const rows = scheduleRows(engine, register, new ScheduleEdits(), BOX);
    expect(rows.map((r) => r.bank?.members.length)).toEqual([3, 3]);
    const vt = rows.find((r) => r.info.owner === 'VicTrack')!;
    const left = scheduleRows(engine, register, new ScheduleEdits(), BOX, undefined, null, [], new Set(rowKeys(vt)));
    expect(left.map((r) => [r.info.owner, r.bank?.members.length])).toEqual([[null, 3]]);
    // Deleting one member of a bank of two leaves a single service row.
    const two = [cable(2.0), cable(2.1)];
    const e2 = new ScheduleEngine(drawing(two));
    const bank = scheduleRows(e2, register, new ScheduleEdits(), BOX)[0];
    const one = scheduleRows(e2, register, new ScheduleEdits(), BOX, undefined, null, [], new Set([bank.bank!.members[0].key]));
    expect(one.map((r) => [r.id, Boolean(r.bank)])).toEqual([['S1', false]]);
  });

  it('a bank can be split, a member taken out, and put back', () => {
    const fs = [cable(2.0), cable(2.1), cable(2.2)];
    const edits = new ScheduleEdits();
    const bank = rowsOf(fs, edits)[0].bank!;
    // Take one out: the other two stay a bank.
    edits.set(bank.members[0].key, { unbanked: bank.id });
    let rows = rowsOf(fs, edits);
    expect(rows.map((r) => r.bank?.members.length ?? 1).sort()).toEqual([1, 2]);
    expect(rows.find((r) => !r.bank)?.unbankedFrom).toBe(bank.id);
    // Split it all, then re-group.
    edits.setMany(bank.members.map((m) => m.key), { unbanked: bank.id });
    rows = rowsOf(fs, edits);
    expect(rows.filter((r) => r.bank)).toHaveLength(0);
    expect(rows.map((r) => r.id)).toEqual(['S1', 'S2', 'S3']);
    edits.setMany(edits.keysWhere('unbanked', bank.id), { unbanked: undefined });
    expect(rowsOf(fs, edits)).toHaveLength(1);
  });

  it('services can be grouped by hand (any services), shown as one callout, and ungrouped', () => {
    // Not parallel: a cable and a pit-less crossing duct.
    const fs = [cable(2.0), line('Comms', [[5, -20], [5, 20]], [30.5, 30.5], VT), cable(3.5, GAS)];
    const edits = new ScheduleEdits();
    const rows = rowsOf(fs, edits);
    expect(rows).toHaveLength(3);
    const two = rows.filter((r) => r.info.type === 'Comms');
    edits.setMany(two.flatMap(rowKeys), { group: 'M1' });
    const grouped = rowsOf(fs, edits);
    expect(grouped).toHaveLength(2);
    const g = grouped.find((r) => r.bank)!;
    expect(g.bank!.manual).toBe(true);
    expect(calloutSpecs(grouped, (p) => p, () => '#ff0000').find((s) => s.key.startsWith('bank:'))?.lines).toEqual(['2x VicTrack Comms', 'RL: ~30.500 QLB']);
    expect(rowForService(grouped, two[0].key)).toBe(g);
    // Mixed owners in a manual group: owner left for the engineer.
    edits.setMany(grouped.flatMap(rowKeys), { group: 'M2' });
    const all = rowsOf(fs, edits);
    expect(all).toHaveLength(1);
    expect(all[0].needs.owner).toBe(true);
    edits.setMany(rowKeys(all[0]), { group: undefined });
    expect(rowsOf(fs, edits)).toHaveLength(3);
  });

  it("a bank's owner can be filled in for all members, after which it joins a bank of that owner", () => {
    const fs = [cable(2.0), cable(2.05, UNKNOWN), cable(2.1), cable(2.15, UNKNOWN)];
    const edits = new ScheduleEdits();
    const unknown = rowsOf(fs, edits).find((r) => r.needs.owner)!;
    edits.setMany(rowKeys(unknown), { owner: 'VicTrack' });
    const rows = rowsOf(fs, edits);
    expect(rows).toHaveLength(1);
    expect(rows[0].bank?.members).toHaveLength(4);
  });

  it('leaving a bank off the plan does not split it, even when it chains through other cables', () => {
    const fs = [cable(2.0), cable(2.1, UNKNOWN), cable(2.2), cable(2.3, UNKNOWN), cable(2.4), cable(2.5, UNKNOWN)];
    const edits = new ScheduleEdits();
    const unknown = rowsOf(fs, edits).find((r) => !r.info.owner)!;
    edits.setMany(rowKeys(unknown), { excluded: true });
    const rows = rowsOf(fs, edits);
    expect(rows.map((r) => [r.info.owner, r.excluded, r.bank?.members.length]).sort()).toEqual([[null, true, 3], ['VicTrack', false, 3]]);
  });

  it('a bank left off the plan is one excluded row with no callout', () => {
    const fs = [cable(2.0), cable(2.1)];
    const edits = new ScheduleEdits();
    edits.setMany(rowKeys(rowsOf(fs, edits)[0]), { excluded: true });
    const rows = rowsOf(fs, edits);
    expect(rows).toHaveLength(1);
    expect(rows[0].excluded).toBe(true);
    expect(calloutSpecs(rows, (p) => p, () => '#ff0000')).toHaveLength(0);
  });
});
