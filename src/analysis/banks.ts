/**
 * Banks of parallel services: cables or conduits laid together in one trench, called out once as
 * "4x Owner Type".
 *
 * Worked out per work area, for the services within the schedule radius of it (services can share a
 * trench for a while and then part). Two services run together where, walking along one in
 * SAMPLE_STEP steps, the other is within NEIGHBOUR_GAP of it and heading the same way (within
 * MAX_ANGLE) at that spot. Both are measured locally, so services that curve together still match.
 * A pair counts as running together if that holds for at least MIN_TOGETHER metres and for at least
 * MIN_SHARE of the length either has in the zone, so a service that only crosses, touches, or briefly
 * passes close is not grouped.
 *
 * Neighbours chain into a bank (A with B and B with C makes one bank of three), so a bank can be wider
 * than NEIGHBOUR_GAP. As a guard, a bank wider than MAX_BANK_WIDTH is split at its widest gap.
 *
 * The chaining is physical: services of the same type and QL (`group`) chain into a bank whoever owns
 * them, so a trench of VicTrack and unknown-owner cables laid in between each other is found whole.
 * The bank is then called out per owner (`label`): "5x VicTrack Rail" and "7x [insert service] Rail".
 */
import type { XY } from '../cad/types';
import { closestOnSegment, pointInPolygon } from './geometry';

/** Centre-line gap between neighbouring services in a bank, m. */
export const NEIGHBOUR_GAP = 0.15;
/** Largest difference in direction between services running together, degrees. */
export const MAX_ANGLE = 15;
/** Least length two services must run together, m. */
export const MIN_TOGETHER = 2;
/** Least share of the length either service has in the zone that must be together. */
export const MIN_SHARE = 0.8;
/** Widest a bank may be, m (wider: split at the biggest gap). */
export const MAX_BANK_WIDTH = 1.0;
/** Step along a service when comparing, m. */
export const SAMPLE_STEP = 0.5;

export interface BankCandidate {
  key: string;
  /** Only candidates with the same group chain together (same type and QL). */
  group: string;
  /** Within a bank, candidates are called out together only with the same label (owner). */
  label?: string;
  /** The service's line work (each an open polyline). */
  lines: XY[][];
}

interface Sample {
  p: XY;
  /** Unit direction of the line there. */
  d: XY;
  /** Length this sample stands for, m. */
  w: number;
}

interface Prepared {
  key: string;
  group: string;
  label: string;
  samples: Sample[];
  segments: [XY, XY][];
  length: number;
}

/** Distance from a point to a closed ring (0 inside it). */
function distanceToRing(p: XY, ring: XY[]): number {
  if (pointInPolygon(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) best = Math.min(best, closestOnSegment(p, ring[i], ring[i + 1]).distance);
  return best;
}

/** Parameter range [t0, t1] of segment a-b inside the box (t1 <= t0: outside). */
function clipToBox(a: XY, b: XY, x0: number, y0: number, x1: number, y1: number): [number, number] {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [
    [-dx, a[0] - x0],
    [dx, x1 - a[0]],
    [-dy, a[1] - y0],
    [dy, y1 - a[1]],
  ]) {
    if (p === 0) {
      if (q < 0) return [1, 0];
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
  }
  return [t0, t1];
}

function prepare(c: BankCandidate, ring: XY[], radius: number): Prepared {
  const samples: Sample[] = [];
  const segments: [XY, XY][] = [];
  // A little beyond the zone, so neighbours of the zone's last samples are still found.
  const reach = radius + 1;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of ring) [x0, y0, x1, y1] = [Math.min(x0, p[0]), Math.min(y0, p[1]), Math.max(x1, p[0]), Math.max(y1, p[1])];
  [x0, y0, x1, y1] = [x0 - reach, y0 - reach, x1 + reach, y1 + reach];
  for (const line of c.lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      // Quick reject: wholly to one side of the zone's bounding box (services can be kilometres long).
      if ((a[0] < x0 && b[0] < x0) || (a[0] > x1 && b[0] > x1) || (a[1] < y0 && b[1] < y0) || (a[1] > y1 && b[1] > y1)) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-9) continue;
      const d: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      // The part of the segment inside the zone's bounding box, cut into short pieces: each piece is a
      // sample, and a short segment for the neighbour search.
      const [t0, t1] = clipToBox(a, b, x0, y0, x1, y1);
      if (t1 <= t0) continue;
      const span = (t1 - t0) * len;
      const n = Math.max(1, Math.ceil(span / SAMPLE_STEP));
      for (let k = 0; k < n; k++) {
        const ta = t0 + ((t1 - t0) * k) / n;
        const tb = t0 + ((t1 - t0) * (k + 1)) / n;
        const pa: XY = [a[0] + ta * (b[0] - a[0]), a[1] + ta * (b[1] - a[1])];
        const pb: XY = [a[0] + tb * (b[0] - a[0]), a[1] + tb * (b[1] - a[1])];
        const mid: XY = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
        const dz = distanceToRing(mid, ring);
        if (dz > reach) continue;
        segments.push([pa, pb]);
        if (dz <= radius) samples.push({ p: mid, d, w: span / n });
      }
    }
  }
  return { key: c.key, group: c.group, label: c.label ?? '', samples, segments, length: samples.reduce((n, s) => n + s.w, 0) };
}

/** Squared distance from (px, py) to the segment (ax, ay)-(bx, by); no allocation (called a lot). */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = px - ax - t * dx;
  const ey = py - ay - t * dy;
  return ex * ex + ey * ey;
}

interface GridSegment {
  owner: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Unit direction. */
  dx: number;
  dy: number;
  seen: number;
}

/** Line segments of all candidates on a grid, for finding what is near a point quickly. */
class SegmentGrid {
  private cells = new Map<number, GridSegment[]>();
  private stamp = 0;
  /** Per candidate, scratch for `nearest`: best squared distance, its segment, and the query it is for. */
  private best: Float64Array;
  private bestSeg: (GridSegment | null)[];
  private bestStamp: Uint32Array;
  constructor(
    prepared: Prepared[],
    private size: number,
  ) {
    this.best = new Float64Array(prepared.length);
    this.bestSeg = prepared.map(() => null);
    this.bestStamp = new Uint32Array(prepared.length);
    prepared.forEach((c, owner) => {
      for (const [a, b] of c.segments) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const item: GridSegment = { owner, ax: a[0], ay: a[1], bx: b[0], by: b[1], dx: (b[0] - a[0]) / len, dy: (b[1] - a[1]) / len, seen: 0 };
        const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) / size), Math.floor(Math.max(a[0], b[0]) / size)];
        const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) / size), Math.floor(Math.max(a[1], b[1]) / size)];
        for (let x = x0; x <= x1; x++)
          for (let y = y0; y <= y1; y++) {
            const k = this.key(x, y);
            (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(item);
          }
      }
    });
  }
  private key(x: number, y: number): number {
    return (x + 2 ** 25) * 2 ** 26 + (y + 2 ** 25);
  }
  /**
   * The other candidates with line work within `reach` of p: calls `visit` once per candidate with the
   * nearest distance and the direction of its line there.
   */
  nearest(p: XY, reach: number, skip: number, visit: (owner: number, distance: number, dx: number, dy: number) => void): void {
    const stamp = ++this.stamp; // each segment checked once, however many cells it is in
    const r = Math.ceil(reach / this.size);
    const cx = Math.floor(p[0] / this.size);
    const cy = Math.floor(p[1] / this.size);
    const reach2 = reach * reach;
    const found: number[] = [];
    for (let x = cx - r; x <= cx + r; x++)
      for (let y = cy - r; y <= cy + r; y++) {
        const cell = this.cells.get(this.key(x, y));
        if (!cell) continue;
        for (const s of cell) {
          if (s.owner === skip || s.seen === stamp) continue;
          s.seen = stamp;
          const q = segDist2(p[0], p[1], s.ax, s.ay, s.bx, s.by);
          if (q > reach2) continue;
          if (this.bestStamp[s.owner] !== stamp) {
            this.bestStamp[s.owner] = stamp;
            this.best[s.owner] = q;
            this.bestSeg[s.owner] = s;
            found.push(s.owner);
          } else if (q < this.best[s.owner]) {
            this.best[s.owner] = q;
            this.bestSeg[s.owner] = s;
          }
        }
      }
    for (const o of found) visit(o, Math.sqrt(this.best[o]), this.bestSeg[o]!.dx, this.bestSeg[o]!.dy);
  }
}

const COS_MAX = Math.cos((MAX_ANGLE * Math.PI) / 180);
const median = (v: number[]) => {
  if (!v.length) return Infinity;
  const s = [...v].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

/**
 * For every candidate, the length of it (in the zone) running together with each other candidate of its
 * group, and the mean offset over that length.
 */
function togetherAll(prepared: Prepared[], grid: SegmentGrid): Map<number, { length: number; offset: number }>[] {
  return prepared.map((a, ai) => {
    const out = new Map<number, { length: number; offset: number }>();
    for (const s of a.samples)
      grid.nearest(s.p, NEIGHBOUR_GAP + 1e-9, ai, (bi, distance, dx, dy) => {
        if (prepared[bi].group !== a.group) return;
        if (Math.abs(s.d[0] * dx + s.d[1] * dy) < COS_MAX) return;
        const t = out.get(bi) ?? out.set(bi, { length: 0, offset: 0 }).get(bi)!;
        t.length += s.w;
        t.offset += distance * s.w; // summed here; the mean below
      });
    for (const t of out.values()) t.offset /= t.length;
    return out;
  });
}

/** Whether two services run together in the zone (see the file header). */
export function runTogether(a: BankCandidate, b: BankCandidate, ring: XY[], radius: number): boolean {
  return findBanks([a, b], ring, radius).length > 0;
}

/**
 * Banks among the candidates (each a list of keys, two or more, in the order given). Candidates in no
 * bank are not listed.
 */
export function findBanks(candidates: BankCandidate[], ring: XY[], radius: number): string[][] {
  const prepared = candidates.map((c) => prepare(c, ring, radius));
  const grid = new SegmentGrid(prepared, 0.2);
  const tog = togetherAll(prepared, grid);
  const edges: { a: number; b: number; offset: number }[] = [];
  for (let i = 0; i < prepared.length; i++)
    for (const [j, ab] of tog[i]) {
      if (j <= i) continue;
      const ba = tog[j].get(i);
      if (!ba || ab.length < MIN_TOGETHER || ba.length < MIN_TOGETHER) continue;
      if (Math.max(ab.length / prepared[i].length, ba.length / prepared[j].length) < MIN_SHARE) continue;
      edges.push({ a: i, b: j, offset: Math.min(ab.offset, ba.offset) });
    }
  if (!edges.length) return [];
  // Chain neighbours into banks.
  const parent = prepared.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const e of edges) parent[find(e.a)] = find(e.b);
  const linked = new Set(edges.flatMap((e) => [e.a, e.b]));
  const groups = new Map<number, number[]>();
  for (const i of linked) (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(i);
  const banks: number[][] = [];
  for (const members of groups.values())
    for (const physical of limitWidth(members, edges, prepared)) {
      // One callout per owner within the bank.
      const byLabel = new Map<string, number[]>();
      for (const i of physical) (byLabel.get(prepared[i].label) ?? byLabel.set(prepared[i].label, []).get(prepared[i].label)!).push(i);
      banks.push(...byLabel.values());
    }
  return banks.filter((b) => b.length > 1).map((b) => b.sort((x, y) => x - y).map((i) => prepared[i].key));
}

/**
 * Width of a bank, m: across cross-sections at a few places along its longest member, the spread of
 * the members' positions either side of it (the median over the cross-sections).
 */
function bankWidth(members: number[], prepared: Prepared[]): number {
  const ref = members.reduce((x, y) => (prepared[y].length > prepared[x].length ? y : x));
  const samples = prepared[ref].samples;
  const stations = samples.length <= 9 ? samples : Array.from({ length: 9 }, (_, k) => samples[Math.floor(((k + 0.5) * samples.length) / 9)]);
  const widths: number[] = [];
  for (const st of stations) {
    const across: number[] = [];
    for (const m of members) {
      let best = Infinity;
      let side = 0;
      for (const [a, b] of prepared[m].segments) {
        if (Math.min(a[0], b[0]) - st.p[0] > best || st.p[0] - Math.max(a[0], b[0]) > best || Math.min(a[1], b[1]) - st.p[1] > best || st.p[1] - Math.max(a[1], b[1]) > best) continue;
        const q = closestOnSegment(st.p, a, b);
        if (q.distance < best) {
          best = q.distance;
          side = Math.sign(st.d[0] * (q.point[1] - st.p[1]) - st.d[1] * (q.point[0] - st.p[0]));
        }
      }
      // Members that don't reach this cross-section don't count towards its width.
      if (best <= 2 * MAX_BANK_WIDTH) across.push(side * best);
    }
    if (across.length > 1) widths.push(Math.max(...across) - Math.min(...across));
  }
  return widths.length ? median(widths) : 0;
}

/** Split a bank wider than MAX_BANK_WIDTH at its biggest gap (repeatedly), along its chain of neighbours. */
function limitWidth(members: number[], edges: { a: number; b: number; offset: number }[], prepared: Prepared[]): number[][] {
  if (members.length < 3 || bankWidth(members, prepared) <= MAX_BANK_WIDTH) return [members];
  // Spanning tree of the neighbour links (closest first); cut its widest link.
  const inBank = new Set(members);
  const local = edges.filter((e) => inBank.has(e.a) && inBank.has(e.b)).sort((x, y) => x.offset - y.offset);
  const parent = new Map(members.map((i) => [i, i]));
  const find = (i: number): number => (parent.get(i) === i ? i : find(parent.get(i)!));
  const tree: typeof local = [];
  for (const e of local) {
    const [ra, rb] = [find(e.a), find(e.b)];
    if (ra === rb) continue;
    parent.set(ra, rb);
    tree.push(e);
  }
  if (!tree.length) return [members];
  const partsWithout = (cut: (typeof tree)[number]) => {
    const p2 = new Map(members.map((i) => [i, i]));
    const f2 = (i: number): number => (p2.get(i) === i ? i : f2(p2.get(i)!));
    for (const e of tree) if (e !== cut) p2.set(f2(e.a), f2(e.b));
    const parts = new Map<number, number[]>();
    for (const i of members) (parts.get(f2(i)) ?? parts.set(f2(i), []).get(f2(i))!).push(i);
    return [...parts.values()];
  };
  // The widest gap; where gaps are much the same (evenly spaced), the one nearest the middle.
  const widest = Math.max(...tree.map((e) => e.offset));
  let best: number[][] | null = null;
  for (const e of tree) {
    if (e.offset < widest - 0.02) continue;
    const parts = partsWithout(e);
    if (!best || Math.min(...parts.map((p) => p.length)) > Math.min(...best.map((p) => p.length))) best = parts;
  }
  if (!best || best.length < 2) return [members];
  return best.flatMap((p) => limitWidth(p, edges, prepared));
}
