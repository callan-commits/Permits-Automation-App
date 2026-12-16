import { describe, expect, it } from 'vitest';
import { ScheduleEngine } from '../src/analysis/schedule';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import { checkPermits } from '../src/permits/evaluate';
import { BUILT_IN_RULES } from '../src/permits/builtInRules';
import { type PermitRule, PermitRules, ownerMatchesRule, ruleApplies, ruleLabel } from '../src/permits/rules';
import { ServiceRegister } from '../src/services/register';
import { ScheduleEdits } from '../src/services/scheduleModel';

// Illustrative rules only (not anyone's real procedure).
const RULES: PermitRule[] = [
  { id: '1', owner: 'MTM/Metro Trains Melbourne', distance: 2, permit: 'PERMIT-A' },
  { id: '2', owner: 'VicTrack', distance: 5, permit: 'PERMIT-B' },
  { id: '3', owner: 'Jemena', distance: 6.4, permit: 'PERMIT-C' },
  { id: '4', owner: 'Zinfra', distance: 6.4, permit: 'PERMIT-C' },
];

describe('built-in permit rules', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('match the cheat sheet', () => {
    expect(BUILT_IN_RULES.map((r) => [r.owner, r.distance, r.permit, r.placement ?? 'any', (r.types ?? []).join()])).toEqual([
      ['MTM/Metro Trains Melbourne', 2, 'NAE', 'any', ''],
      ['VicTrack', 5, 'PTW', 'any', ''],
      ['Jemena', 2, 'VESI', 'underground', 'Elec'],
      ['Jemena', 6.4, 'VESI', 'overhead', ''],
      ['Zinfra', 2, 'VESI', 'underground', 'Elec'],
      ['Zinfra', 6.4, 'VESI', 'overhead', ''],
      ['Powercor', 2, 'VESI', 'underground', 'Elec'],
      ['*', 6.4, 'WVOP', 'overhead', ''],
      ['Melbourne Water', 5, 'PTW', 'any', ''],
      ['APA', 3, 'ATWP', 'any', 'Gas'],
      ['Mobil', 3, 'TPWA', 'any', ''],
      ['AusNet Services', 3, 'PTW', 'any', 'Gas'],
    ]);
  });

  it('are used by default, and edits persist in the browser until reset', () => {
    const s = store();
    const rules = new PermitRules(s);
    expect(rules.isEdited).toBe(false);
    expect(rules.all()).toHaveLength(12);
    expect(rules.maxDistance).toBe(6.4);
    rules.update(rules.all()[1].id, { distance: 7 });
    const reopened = new PermitRules(s);
    expect(reopened.isEdited).toBe(true);
    expect(reopened.all()[1].distance).toBe(7);
    reopened.resetToBuiltIn();
    expect(new PermitRules(s).isEdited).toBe(false);
    expect(new PermitRules(s).all()[1].distance).toBe(5);
  });

  it('ignore rules imported by earlier versions', () => {
    const s = store();
    s.setItem('permits.rules.v1', JSON.stringify([{ id: 'x', owner: 'Old', distance: 1, permit: 'OLD' }]));
    expect(new PermitRules(s).all().map((r) => r.permit)).toEqual(BUILT_IN_RULES.map((r) => r.permit));
  });
});

describe('rule scope: underground / overhead, service type, any owner', () => {
  const ug = { owner: 'Jemena', placement: 'underground' as const, types: ['Elec'] };
  const oh = { owner: 'Jemena', placement: 'overhead' as const };
  const any = { owner: '*', placement: 'overhead' as const };
  it('applies underground rules to underground assets of the type, or of unknown type', () => {
    expect(ruleApplies({ owner: 'Jemena', type: 'Elec', overhead: false }, ug)).toBe(true);
    expect(ruleApplies({ owner: 'Jemena', type: null, overhead: false }, ug)).toBe(true);
    expect(ruleApplies({ owner: 'Jemena', type: 'Gas', overhead: false }, ug)).toBe(false);
    expect(ruleApplies({ owner: 'Jemena', type: 'Elec', overhead: true }, ug)).toBe(false);
    expect(ruleApplies({ owner: 'Jemena', type: 'Elec', overhead: true }, oh)).toBe(true);
    expect(ruleApplies({ owner: 'Jemena', type: 'Elec', overhead: false }, oh)).toBe(false);
  });
  it('"*" applies to any owner, even unknown', () => {
    expect(ruleApplies({ owner: null, type: null, overhead: true }, any)).toBe(true);
    expect(ruleApplies({ owner: 'Telstra', type: 'Comms', overhead: true }, any)).toBe(true);
    expect(ruleApplies({ owner: 'Telstra', type: 'Comms', overhead: false }, any)).toBe(false);
    expect(ruleApplies({ owner: 'Telstra', type: null, overhead: false }, { owner: 'Any owner' })).toBe(true);
    expect(ruleLabel(any)).toBe('Any owner (overhead)');
    expect(ruleLabel(ug)).toBe('Jemena (underground Elec)');
  });
  it('owner aliases still match (AusNet, Mobil, Powercor)', () => {
    expect(ruleApplies({ owner: 'AUSNET', type: 'Gas', overhead: false }, { owner: 'AusNet Services', types: ['Gas'] })).toBe(true);
    expect(ruleApplies({ owner: 'AusNet Services', type: 'Elec', overhead: false }, { owner: 'AusNet Services', types: ['Gas'] })).toBe(false);
    expect(ruleApplies({ owner: 'ExxonMobil', type: 'Fuel', overhead: false }, { owner: 'Mobil' })).toBe(true);
    expect(ruleApplies({ owner: 'PCOR', type: 'Elec', overhead: false }, { owner: 'Powercor', placement: 'underground', types: ['Elec'] })).toBe(true);
  });
});

describe('owner matching', () => {
  it('matches any of the slash-separated names and known abbreviations', () => {
    expect(ownerMatchesRule('Metro Trains Melbourne', RULES[0])).toBe(true);
    expect(ownerMatchesRule('MTM', RULES[0])).toBe(true);
    expect(ownerMatchesRule('metro', RULES[0])).toBe(true);
    expect(ownerMatchesRule('VicTrack', RULES[0])).toBe(false);
    expect(ownerMatchesRule('victrack', RULES[1])).toBe(true);
    expect(ownerMatchesRule(null, RULES[1])).toBe(false);
  });
});

// 10 x 10 m area
const E0 = 327900;
const N0 = 5805900;
const P = (x: number, y: number): XY => [E0 + x, N0 + y];
const AREA: XY[] = [P(0, 0), P(10, 0), P(10, 10), P(0, 10), P(0, 0)];
let h = 0;
/** Horizontal line `gap` m north of the area, owned (via data) by `owner`. */
const lineAt = (layer: string, gap: number, owner?: string): CadFeature =>
  ({ kind: 'line', layer, color: '#fff', entityType: 'LINE', handle: `H${++h}`, coords: [P(-5, 10 + gap), P(15, 10 + gap)], ...(owner ? { meta: { fields: { OWNER: owner } } } : {}) }) as CadFeature;
const drawing = (features: CadFeature[]): CadDrawing => ({
  fileName: 't',
  layers: [...new Set(features.map((f) => f.layer))].map((name) => ({ name, color: '#fff', hiddenInDrawing: false, featureCount: 1 })),
  features,
  extent: [E0 - 50, N0 - 50, E0 + 60, N0 + 60],
  focusExtent: [E0 - 50, N0 - 50, E0 + 60, N0 + 60],
  skipped: {},
  warnings: [],
});
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const run = (features: CadFeature[], register = new ServiceRegister(memory()), edits = new ScheduleEdits()) =>
  checkPermits(new ScheduleEngine(drawing(features)), register, edits, AREA, RULES);

describe('permit check', () => {
  it('requires a permit within the trigger distance, inclusive of the exact distance', () => {
    expect(run([lineAt('A', 1.5, 'MTM')]).required.map((p) => p.permit)).toEqual(['PERMIT-A']);
    expect(run([lineAt('A', 2.0, 'Metro Trains Melbourne')]).required.map((p) => p.permit)).toEqual(['PERMIT-A']);
    expect(run([lineAt('A', 2.01, 'MTM')]).required).toEqual([]);
  });

  it('reports the nearest asset for every rule, required or not', () => {
    const res = run([lineAt('V', 7, 'VicTrack')]);
    const v = res.byRule.find((r) => r.rule.owner === 'VicTrack')!;
    expect(v.required).toBe(false);
    expect(v.nearest!.distance).toBeCloseTo(7, 9);
    expect(res.byRule.find((r) => r.rule.owner === 'Jemena')!.nearest).toBeNull();
  });

  it('groups rules that give the same permit, nearest trigger first', () => {
    const res = run([lineAt('Z', 6.4, 'Zinfra'), lineAt('J', 3, 'Jemena')]);
    expect(res.required).toHaveLength(1);
    expect(res.required[0].permit).toBe('PERMIT-C');
    expect(res.required[0].triggers.map((t) => [t.owner, Math.round(t.distance * 10) / 10])).toEqual([
      ['Jemena', 3],
      ['Zinfra', 6.4],
    ]);
  });

  it('uses owners guessed from layer names and the user’s row edits', () => {
    expect(run([lineAt('VICTRACK COMMS', 4)]).required.map((p) => p.permit)).toEqual(['PERMIT-B']);
    const edits = new ScheduleEdits();
    const f = lineAt('UNKNOWN', 1);
    edits.set(`F:${f.handle}:LINE`, { owner: 'mtm' });
    expect(run([f], undefined, edits).required.map((p) => p.permit)).toEqual(['PERMIT-A']);
  });

  it('flags services of unknown owner within the largest rule distance', () => {
    const res = run([lineAt('MYSTERY', 6.0), lineAt('FAR MYSTERY', 6.5)]);
    expect(res.unknownOwners.map((u) => u.layer)).toEqual(['MYSTERY']);
  });

  it('ignores layers marked "not a service"', () => {
    const register = new ServiceRegister(memory());
    register.setLayer('A', { ignore: true });
    expect(run([lineAt('A', 1, 'MTM')], register).required).toEqual([]);
  });

  it('counts a service inside or crossing the area as 0 m', () => {
    const crossing = { ...lineAt('X', 0, 'VicTrack'), coords: [P(5, -5), P(5, 15)] } as CadFeature;
    const res = run([crossing]);
    expect(res.required.map((p) => p.permit)).toEqual(['PERMIT-B']);
    expect(res.required[0].triggers[0].distance).toBe(0);
  });
});

describe('built-in rules: VESI underground 2 m / overhead 6.4 m, WVOP for any overhead (16 Dec)', () => {
  const builtIn = new PermitRules(null).all();
  const check = (features: CadFeature[], setup: (r: ServiceRegister) => void = () => {}) => {
    const register = new ServiceRegister(memory());
    setup(register);
    return checkPermits(new ScheduleEngine(drawing(features)), register, new ScheduleEdits(), AREA, builtIn).required.map((p) => p.permit);
  };
  const elec = (layer: string, overhead = false) => (r: ServiceRegister) => r.setLayer(layer, { type: 'Elec', overhead });

  it('underground Jemena power: VESI within 2 m only', () => {
    expect(check([lineAt('J', 2.0, 'Jemena')], elec('J'))).toEqual(['VESI']);
    expect(check([lineAt('J', 3.0, 'Jemena')], elec('J'))).toEqual([]);
  });
  it('underground Jemena gas: no VESI', () => {
    expect(check([lineAt('J', 1.0, 'Jemena')], (r) => r.setLayer('J', { type: 'Gas' }))).toEqual([]);
  });
  it('overhead Zinfra within 6.4 m: VESI and WVOP', () => {
    expect(check([lineAt('Z', 6.4, 'Zinfra')], elec('Z', true))).toEqual(['VESI', 'WVOP']);
    expect(check([lineAt('Z', 6.5, 'Zinfra')], elec('Z', true))).toEqual([]);
  });
  it('any overhead (even of unknown owner) within 6.4 m: WVOP', () => {
    expect(check([lineAt('OH', 5, 'Telstra')], (r) => r.setLayer('OH', { overhead: true }))).toEqual(['WVOP']);
    expect(check([lineAt('MYSTERY OH', 5)], (r) => r.setLayer('MYSTERY OH', { overhead: true }))).toEqual(['WVOP']);
  });
  it('Powercor underground power within 2 m: VESI', () => {
    expect(check([lineAt('P', 1.5, 'Powercor')], elec('P'))).toEqual(['VESI']);
  });
  it('gas transmission and fuel pipelines within 3 m', () => {
    expect(check([lineAt('A', 3, 'APA')])).toEqual(['ATWP']);
    expect(check([lineAt('M', 2, 'Mobil')])).toEqual(['TPWA']);
    expect(check([lineAt('G', 3, 'AusNet')], (r) => r.setLayer('G', { type: 'Gas' }))).toEqual(['PTW']);
    expect(check([lineAt('E', 3, 'AusNet')], elec('E'))).toEqual([]);
    expect(check([lineAt('A', 3.01, 'APA')])).toEqual([]);
  });
});
