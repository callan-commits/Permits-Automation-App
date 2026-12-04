import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { ScheduleEngine } from '../src/analysis/schedule';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import type { PermitRule } from '../src/permits/rules';
import { offsetText, placeOffsets } from '../src/print/offsets';
import { buildPrintoutPdf } from '../src/print/pdf';
import { A3_LANDSCAPE_1_300, frameFor } from '../src/print/sheet';
import { ServiceRegister } from '../src/services/register';
import { DeletedRows, ScheduleEdits, rowKeys, scheduleRows } from '../src/services/scheduleModel';
import { checkPermits } from '../src/permits/evaluate';
import { calloutSpecs } from '../src/print/callouts';

let n = 0;
function line(layer: string, coords: XY[], attributes: Record<string, string>): CadFeature {
  return { kind: 'line', layer, color: '#ff0000', entityType: '12D_SUPER', handle: `o${++n}`, coords, z: coords.map(() => 30), meta: { attributes } };
}
const drawing = (features: CadFeature[]): CadDrawing => ({ fileName: 't', layers: [], features, extent: [-100, -100, 100, 100], focusExtent: [-100, -100, 100, 100], skipped: {}, warnings: [] });
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const BOX: XY[] = [[0, 0], [10, 0], [10, 4], [0, 4], [0, 0]];
const RULES: PermitRule[] = [{ id: 'r1', owner: 'VicTrack', distance: 5, permit: 'PTW' } as PermitRule];
/** A service parallel to the box's top edge, `d` m above it. */
const above = (d: number, owner: string) => line('Comms', [[-5, 4 + d], [15, 4 + d]], { OWNER: owner, TYPE: 'Communications', QUALITY_LEVEL: 'QL-B' });
const rowsOf = (fs: CadFeature[], edits = new ScheduleEdits()) => scheduleRows(new ScheduleEngine(drawing(fs)), new ServiceRegister(memory()), edits, BOX, undefined, null, RULES);

describe('offsets in the schedule', () => {
  it('a service crossing the box has no offset; one nearby has it from the box outline to the service', () => {
    const rows = rowsOf([line('Comms', [[5, -5], [5, 9]], { OWNER: 'Telstra' }), above(3, 'Telstra')]);
    const cross = rows.find((r) => r.entry.relation === 'crosses')!;
    const near = rows.find((r) => r.entry.relation === 'near')!;
    expect(cross.offset).toBeNull();
    expect(near.offset!.distance).toBeCloseTo(3, 9);
    expect(near.offset!.from[1]).toBeCloseTo(4, 9);
    expect(near.offset!.to[1]).toBeCloseTo(7, 9);
  });

  it('is shown by default when the service triggers a permit or is within 1 m; otherwise not', () => {
    const rows = rowsOf([above(3, 'VicTrack'), above(0.8, 'Telstra'), above(6, 'Telstra'), above(7, 'VicTrack')]);
    const by = (d: number) => rows.find((r) => Math.abs(r.offset!.distance - d) < 1e-6)!.offset!;
    expect(by(3)).toMatchObject({ shown: true, reason: 'triggers PTW' });
    expect(by(0.8)).toMatchObject({ shown: true, reason: 'within 1 m' });
    expect(by(6)).toMatchObject({ shown: false, reason: null });
    expect(by(7)).toMatchObject({ shown: false, reason: null }); // VicTrack, but beyond 5 m
  });

  it('the tick in the schedule overrides the default either way', () => {
    const fs = [above(0.5, 'Telstra'), above(6, 'Telstra')];
    const edits = new ScheduleEdits();
    const [a, b] = rowsOf(fs, edits);
    edits.set(a.key, { offset: 'hide' });
    edits.set(b.key, { offset: 'show' });
    expect(rowsOf(fs, edits).map((r) => r.offset!.shown)).toEqual([false, true]);
  });

  it('a bank takes the offset of its nearest member, and its tick applies to all members', () => {
    const fs = [above(0.6, 'Telstra'), above(0.7, 'Telstra')];
    const rows = rowsOf(fs);
    expect(rows).toHaveLength(1);
    expect(rows[0].offset!.distance).toBeCloseTo(0.6, 9);
    expect(rows[0].offset!.shown).toBe(true);
    const edits = new ScheduleEdits();
    edits.setMany(rowKeys(rows[0]), { offset: 'hide' });
    expect(rowsOf(fs, edits)[0].offset!.shown).toBe(false);
  });
});

describe('offset length text on the sheet', () => {
  const measure = (t: string) => t.length * 4;
  it('sits beside the line on a connector from its middle, reading along it and upright', () => {
    // Drawn right to left: turned to run left to right, the text above the line.
    const [o] = placeOffsets([{ key: 'a', from: [600, 400], to: [500, 400], text: offsetText(9.45) }], measure);
    expect(o.text).toBe('9.45 m');
    expect([o.from, o.to]).toEqual([[500, 400], [600, 400]]);
    expect(o.along).toEqual([1, 0]);
    expect(o.mid).toEqual([550, 400]);
    expect(o.lead).toBeGreaterThan(0);
    expect(o.start).toBe(0); // the text runs on from the end of the connector's leg
    expect(o.bounds.y).toBeGreaterThan(400);
    expect(o.bounds.x).toBeCloseTo(550, 9);
    // A vertical line drawn downwards reads bottom to top; its text is to the line's left.
    const [v] = placeOffsets([{ key: 'b', from: [500, 410], to: [500, 400], text: '0.94 m' }], measure);
    expect(v.along).toEqual([0, 1]);
    expect(v.bounds.x + v.bounds.w).toBeLessThan(500);
  });

  it('moves to the other side or direction rather than over another offset\'s text or the legend', () => {
    // Two services measured from the same corner, 2 pt apart.
    const [a, b] = placeOffsets(
      [
        { key: 'a', from: [500, 400], to: [500, 413], text: '1.38 m' },
        { key: 'b', from: [500, 400], to: [502, 414], text: '1.47 m' },
      ],
      measure,
    );
    const ov = (p: typeof a.bounds, q: typeof a.bounds) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
    expect(ov(a.bounds, b.bounds)).toBe(false);
    expect([b.lead, b.start]).not.toEqual([a.lead, a.start]);
    const [c] = placeOffsets([{ key: 'c', from: [500, 400], to: [600, 400], text: '9.45 m' }], measure, [{ x: 520, y: 401, w: 80, h: 30 }]);
    expect(c.lead).toBeLessThan(0); // below the line, clear of the legend above
  });

  it('drops an offset of no length', () => {
    expect(placeOffsets([{ key: 'a', from: [1, 1], to: [1, 1], text: '0.00 m' }], measure)).toHaveLength(0);
  });
});

describe('offsets in the PDF', () => {
  it('are distance measurements at the sheet scale, which editors re-measure when dragged', async () => {
    const frame = frameFor(A3_LANDSCAPE_1_300);
    const area: XY[] = [[500, 350], [700, 350], [700, 500], [500, 500], [500, 350]];
    const offsets = placeOffsets(
      [
        { key: 'long', from: [600, 500], to: [600, 530], text: '3.17 m' },
        { key: 'short', from: [700, 420], to: [705, 420], text: '0.53 m' },
      ],
      (t: string) => t.length * 4,
    );
    const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const bytes = await buildPrintoutPdf({ frame, images: [{ bytes: PNG, type: 'png' }], callouts: [], offsets, workArea: area, workAreaName: 'Box 1', north: [0, 1], title: 't', subtitle: 's', datum: 'd', printedAt: new Date(2026, 11, 3) });
    const doc = await PDFDocument.load(bytes);
    const dicts = doc.getPage(0).node.Annots()!.asArray().map((r) => doc.context.lookup(r) as PDFDict);
    const lines = dicts.filter((d) => d.get(PDFName.of('Subtype'))!.toString() === '/Line');
    expect(lines).toHaveLength(2);
    // No separate label boxes any more.
    expect(dicts.filter((d) => (d.get(PDFName.of('Subj')) as PDFHexString | undefined)?.decodeText() === 'Offset' && d.get(PDFName.of('Subtype'))!.toString() === '/FreeText')).toHaveLength(0);
    const get = (d: PDFDict, k: string) => d.lookup(PDFName.of(k));
    const nums = (a: unknown) => (a as PDFArray).asArray().map((x) => (x as PDFNumber).asNumber());
    for (const [i, text] of ['3.17 m', '0.53 m'].entries()) {
      const l = lines[i];
      expect(String(get(l, 'IT'))).toBe('/LineDimension');
      expect(String(get(l, 'Cap'))).toBe('true');
      expect((get(l, 'Contents') as PDFHexString).decodeText()).toBe(text);
      const m = get(l, 'Measure') as PDFDict;
      expect(String(m.lookup(PDFName.of('Subtype')))).toBe('/RL');
      const x = (m.lookup(PDFName.of('X')) as PDFArray).lookup(0) as PDFDict;
      // 1 pt on the sheet = 1/72 in x 300 on the ground; 2 decimals, in metres.
      expect((x.lookup(PDFName.of('C')) as PDFNumber).asNumber()).toBeCloseTo((0.0254 / 72) * 300, 9);
      expect((x.lookup(PDFName.of('D')) as PDFNumber).asNumber()).toBe(100);
    }
    expect(nums(get(lines[0], 'L'))).toEqual([600, 500, 600, 530]);
    // Pure black, no white backing or halo: the appearance never fills or strokes in white.
    for (const l of lines) {
      const ap = (get(l, 'AP') as PDFDict).lookup(PDFName.of('N')) as unknown as { getContents(): Uint8Array };
      const text = new TextDecoder().decode(ap.getContents());
      expect(text).not.toMatch(/1 1 1 (rg|RG)/);
      expect(text).toMatch(/Tj/); // the length is drawn in the markup itself
    }
    // The caption sits beside the line (/CO), where editors draw it with a connector.
    expect(nums(get(lines[0], 'CO'))[1]).not.toBe(0);
    // The caption matches what a measuring tool would show for the line: 30 pt at 1:300 = 3.175 m.
    expect(((30 * 0.0254) / 72) * 300).toBeCloseTo(3.175, 3);
  });
});

describe('permit triggers at exactly the rule distance', () => {
  it('an MTM service exactly 2.0 m from the box triggers the 2 m NAE rule, and offsets default on', () => {
    const MTM_RULES: PermitRule[] = [{ id: 'm', owner: 'MTM/Metro Trains Melbourne', distance: 2, permit: 'NAE' } as PermitRule];
    for (const owner of ['MTM', 'Metro Trains Melbourne', 'METRO']) {
      // Slightly over 2 m in floating point, as survey arithmetic gives: still "2.00 m".
      for (const d of [2, 2 + 1e-9, 2.004]) {
        const fs = [line('Comms', [[-5, 4 + d], [15, 4 + d]], { OWNER: owner, TYPE: 'Communications' })];
        const engine = new ScheduleEngine(drawing(fs));
        const register = new ServiceRegister(memory());
        const check = checkPermits(engine, register, new ScheduleEdits(), BOX, MTM_RULES);
        expect(check.required.map((p) => p.permit), `${owner} at ${d}`).toEqual(['NAE']);
        expect(scheduleRows(engine, register, new ScheduleEdits(), BOX, undefined, null, MTM_RULES)[0].offset!.reason).toBe('triggers NAE');
      }
      // 2.01 m does not.
      const far = new ScheduleEngine(drawing([line('Comms', [[-5, 6.01], [15, 6.01]], { OWNER: owner })]));
      expect(checkPermits(far, new ServiceRegister(memory()), new ScheduleEdits(), BOX, MTM_RULES).required).toEqual([]);
    }
  });
});

describe('deleting rows from a box\'s schedule', () => {
  it('drops the row (and its callout and offset) but not the service: other boxes and permits still see it', () => {
    const fs = [above(0.5, 'VicTrack'), above(3, 'Telstra')];
    const engine = new ScheduleEngine(drawing(fs));
    const register = new ServiceRegister(memory());
    const all = scheduleRows(engine, register, new ScheduleEdits(), BOX, undefined, null, RULES);
    const vt = all.find((r) => r.info.owner === 'VicTrack')!;
    const deleted = new DeletedRows();
    deleted.delete(1, [rowKeys(vt)]);
    expect(deleted.count(1)).toBe(1);
    const rows = scheduleRows(engine, register, new ScheduleEdits(), BOX, undefined, null, RULES, deleted.of(1));
    expect(rows.map((r) => r.info.owner)).toEqual(['Telstra']);
    expect(rows.map((r) => r.id)).toEqual(['S1']); // renumbered
    expect(calloutSpecs(rows, (p) => p, () => '#f00')).toHaveLength(1);
    // Another box is unaffected, and so are the permits.
    expect(scheduleRows(engine, register, new ScheduleEdits(), BOX, undefined, null, RULES, deleted.of(2))).toHaveLength(2);
    expect(checkPermits(engine, register, new ScheduleEdits(), BOX, RULES).required.map((p) => p.permit)).toEqual(['PTW']);
    deleted.restore(1);
    expect(deleted.of(1).size).toBe(0);
  });
});
