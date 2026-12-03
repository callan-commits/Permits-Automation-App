import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { ScheduleEngine } from '../src/analysis/schedule';
import type { CadDrawing, CadFeature, XY } from '../src/cad/types';
import type { PermitRule } from '../src/permits/rules';
import { layoutOffsets, offsetText } from '../src/print/offsets';
import { buildPrintoutPdf } from '../src/print/pdf';
import { A3_LANDSCAPE_1_300, frameFor } from '../src/print/sheet';
import { ServiceRegister } from '../src/services/register';
import { ScheduleEdits, rowKeys, scheduleRows } from '../src/services/scheduleModel';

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

describe('offset labels on the sheet', () => {
  const frame = { x: 0, y: 0, w: 1000, h: 800 };
  const measure = (t: string) => t.length * 4;
  it('puts the label just inside the work area, in line with the dimension', () => {
    // Box edge at y = 400, service 10 pt above it.
    const [o] = layoutOffsets([{ key: 'a', from: [500, 400], to: [500, 410], text: offsetText(1.06) }], frame, measure);
    expect(o.text).toBe('1.06 m');
    expect(o.label.y + o.label.h).toBeLessThan(400); // below the edge, i.e. inside the box
    expect(o.label.x + o.label.w / 2).toBeCloseTo(500, 9);
  });

  it('at a corner of the work area, moves the label beside the line so it sits wholly inside', () => {
    const area: XY[] = [[500, 300], [700, 300], [700, 400], [500, 400], [500, 300]];
    // From the top-left corner straight up to a service.
    const [o] = layoutOffsets([{ key: 'a', from: [500, 400], to: [500, 413], text: '1.38 m' }], frame, measure, [], area);
    expect(o.label.x).toBeGreaterThan(500);
    expect(o.label.y + o.label.h).toBeLessThan(400);
    expect(o.label.x).toBeLessThan(510); // right beside the line
  });

  it('never overlaps two labels, or a keep-clear area', () => {
    const specs = Array.from({ length: 6 }, (_, i) => ({ key: `k${i}`, from: [500 + i * 3, 400] as XY, to: [500 + i * 3, 405] as XY, text: '0.53 m' }));
    const keep = [{ x: 480, y: 360, w: 10, h: 10 }];
    const placed = layoutOffsets(specs, frame, measure, keep);
    expect(placed).toHaveLength(6);
    for (let i = 0; i < placed.length; i++) {
      expect(placed[i].label.x + placed[i].label.w <= keep[0].x || placed[i].label.x >= keep[0].x + keep[0].w || placed[i].label.y >= keep[0].y + keep[0].h || placed[i].label.y + placed[i].label.h <= keep[0].y).toBe(true);
      for (let j = i + 1; j < placed.length; j++) {
        const [a, b] = [placed[i].label, placed[j].label];
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
      }
    }
  });
});

describe('offsets in the PDF', () => {
  it('adds a dimension line and an editable label for each offset', async () => {
    const frame = frameFor(A3_LANDSCAPE_1_300);
    const area: XY[] = [[500, 350], [700, 350], [700, 500], [500, 500], [500, 350]];
    const offsets = layoutOffsets(
      [
        { key: 'long', from: [600, 500], to: [600, 530], text: '3.17 m' },
        { key: 'short', from: [700, 420], to: [705, 420], text: '0.53 m' },
      ],
      { x: 0, y: frame.spec.pageH - frame.frameH, w: frame.frameW, h: frame.frameH },
      (t) => t.length * 4,
    );
    const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const bytes = await buildPrintoutPdf({ frame, images: [{ bytes: PNG, type: 'png' }], callouts: [], offsets, workArea: area, workAreaName: 'Box 1', north: [0, 1], title: 't', subtitle: 's', datum: 'd', printedAt: new Date(2026, 11, 3) });
    const doc = await PDFDocument.load(bytes);
    const dicts = doc.getPage(0).node.Annots()!.asArray().map((r) => doc.context.lookup(r) as PDFDict);
    const lines = dicts.filter((d) => d.get(PDFName.of('Subtype'))!.toString() === '/Line');
    expect(lines).toHaveLength(2);
    const ends = (d: PDFDict) => (d.get(PDFName.of('LE')) as PDFArray).asArray().map(String);
    expect(ends(lines[0])).toEqual(['/ClosedArrow', '/ClosedArrow']); // 30 pt: room for arrows
    expect(ends(lines[1])).toEqual(['/Butt', '/Butt']); // 5 pt: ticks
    expect((lines[0].get(PDFName.of('L')) as PDFArray).asArray().map((x) => (x as PDFNumber).asNumber())).toEqual([600, 500, 600, 530]);
    const labels = dicts.filter((d) => (d.get(PDFName.of('Subj')) as PDFHexString | undefined)?.decodeText() === 'Offset' && d.get(PDFName.of('Subtype'))!.toString() === '/FreeText');
    expect(labels.map((d) => (d.get(PDFName.of('Contents')) as PDFHexString).decodeText())).toEqual(['3.17 m', '0.53 m']);
  });
});
