/**
 * BYDA enquiries against a box: does an enquiry's job site cover the box, and is it still valid?
 * Also builds and checks the Direct lodgement body for a new enquiry from the box.
 */
import { fromLonLat, toLonLat } from '../geo/crs';
import type { Enquiry, EnquiryBody } from './client';

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: number[][][];
  bbox?: number[];
}

type XY = [number, number];

/** Plans are typically valid 28 days after the enquiry (Callan: show lodged + 28 days). */
export const PLAN_VALID_DAYS = 28;
/** BYDA's job site limit. */
export const MAX_SITE_AREA_M2 = 20e6;
/** Auto-renew runs at most 6 months from lodgement. */
export const AUTO_RENEW_MAX_MONTHS = 6;
/** Enquiries lodged longer ago than this can't still be valid (6-month auto-renew limit, plus margin). */
export const LOOKBACK_DAYS = 200;
/** Tolerance for a box edge lying exactly on the enquiry outline. */
const EDGE_TOLERANCE_M = 0.05;
/** Spacing of the points checked along the box outline. */
const SAMPLE_STEP_M = 0.5;

const DAY = 86_400_000;

// ---------- dates ----------

/** Local calendar date as YYYY-MM-DD. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const out = new Date(y, m - 1 + months, d);
  // 31 Aug + 6 months → 28/29 Feb, not 3 Mar.
  if (out.getDate() !== d) out.setDate(0);
  return isoDate(out);
}

/** A date-only or date-time string as a local calendar date (YYYY-MM-DD). */
export function calendarDate(s: string | null | undefined): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = new Date(s);
  return Number.isNaN(t.getTime()) ? null : isoDate(t);
}

export function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

export interface Validity {
  lodged: string | null;
  /** The last day the plans are taken to be valid (lodged + 28 days, or the auto-renew date if later). */
  validUntil: string | null;
  /** Set when the enquiry auto-renews and that extends it. */
  autoRenewUntil: string | null;
  valid: boolean;
  /** Whole days left, counting today (0 on the last day; negative once expired). */
  daysLeft: number | null;
}

export function validity(enq: Enquiry, today: string): Validity {
  const lodged = calendarDate(enq.createdAt);
  const renew = calendarDate(enq.autoRenewUntil);
  if (!lodged) return { lodged: null, validUntil: null, autoRenewUntil: renew, valid: false, daysLeft: null };
  const plans = addDays(lodged, PLAN_VALID_DAYS);
  const autoRenewUntil = renew && renew > plans ? renew : null;
  const validUntil = autoRenewUntil ?? plans;
  const daysLeft = Math.round((dateValue(validUntil) - dateValue(today)) / DAY);
  return { lodged, validUntil, autoRenewUntil, valid: validUntil >= today, daysLeft };
}

function dateValue(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

// ---------- geometry ----------

/** The enquiry's outline rings (outer then holes, per polygon), in projected metres. */
function polygonsOf(shape: Enquiry['shape'], crs: string): XY[][][] {
  if (!shape || !Array.isArray(shape.coordinates)) return [];
  const polys = shape.type === 'MultiPolygon' ? (shape.coordinates as number[][][][]) : shape.type === 'Polygon' ? [shape.coordinates as number[][][]] : [];
  return polys.map((rings) => rings.map((ring) => ring.map((c) => fromLonLat(crs, [c[0], c[1]]))));
}

function insideRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToRing(p: XY, ring: XY[]): number {
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy)));
  }
  return best;
}

function insidePolygons(p: XY, polys: XY[][][]): boolean {
  return polys.some((rings) => {
    const [outer, ...holes] = rings;
    if (!outer || outer.length < 4) return false;
    const onEdge = rings.some((r) => distToRing(p, r) <= EDGE_TOLERANCE_M);
    if (onEdge) return true;
    return insideRing(p, outer) && !holes.some((h) => insideRing(p, h));
  });
}

/** Points every 0.5 m around a closed ring, including its corners. */
function samples(ring: XY[]): XY[] {
  const out: XY[] = [];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE_STEP_M));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

export type Coverage = 'full' | 'partial' | 'none';

/** How much of the box (closed ring, projected metres) the enquiry's job site covers. */
export function coverage(boxRing: XY[], shape: Enquiry['shape'], crs: string): Coverage {
  const polys = polygonsOf(shape, crs);
  if (!polys.length) return 'none';
  const pts = samples(boxRing);
  const inside = pts.filter((p) => insidePolygons(p, polys)).length;
  if (inside === pts.length) return 'full';
  if (inside > 0) return 'partial';
  // The enquiry may lie wholly inside the box.
  const someInside = polys.some((rings) => rings[0]?.some((p) => insideRing(p, boxRing)));
  return someInside ? 'partial' : 'none';
}

export interface EnquiryCheck {
  enquiry: Enquiry;
  coverage: Coverage;
  validity: Validity;
}

/** Enquiries touching the box: fully covering and valid first (longest-lasting first), then the rest. */
export function checkBox(boxRing: XY[], enquiries: Enquiry[], crs: string, today: string): EnquiryCheck[] {
  const rank = (c: EnquiryCheck) => (c.validity.valid ? 0 : 2) + (c.coverage === 'full' ? 0 : 1);
  return enquiries
    .map((enquiry) => ({ enquiry, coverage: coverage(boxRing, enquiry.shape, crs), validity: validity(enquiry, today) }))
    .filter((c) => c.coverage !== 'none')
    .sort((a, b) => rank(a) - rank(b) || (b.validity.validUntil ?? '').localeCompare(a.validity.validUntil ?? ''));
}

function ringArea(ring: XY[]): number {
  let a = 0;
  for (let i = 1; i < ring.length; i++) a += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
  return a / 2;
}

/** The box as a GeoJSON Polygon in lon/lat (anticlockwise, closed, with a bbox), for SmarterWX. */
export function boxShape(boxRing: XY[], crs: string): PolygonGeometry {
  let ring = boxRing.slice();
  const [f, l] = [ring[0], ring[ring.length - 1]];
  if (f[0] !== l[0] || f[1] !== l[1]) ring.push(f);
  if (ringArea(ring) < 0) ring = ring.reverse();
  const ll = ring.map((p) => toLonLat(crs, p).map((v) => Math.round(v * 1e8) / 1e8) as XY);
  const xs = ll.map((p) => p[0]);
  const ys = ll.map((p) => p[1]);
  return { type: 'Polygon', coordinates: [ll], bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

// ---------- lodging ----------

export const LOCATION_TYPES = ['Road Reserve', 'Private'] as const;
export const LOCATIONS_IN_ROAD = ['Road', 'Nature Strip', 'Footpath'] as const;
export const STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT'] as const;

export interface LodgeForm {
  isPlanningJob: boolean;
  activityTypes: string[];
  digStartAt: string;
  digEndAt: string;
  locationTypes: string[];
  locationsInRoad: string[];
  line1: string;
  locality: string;
  state: string;
  postcode: string;
  otherAuthorityName: string;
  userReference: string;
  notes: string;
  /** '' for no auto-renew. */
  autoRenewUntil: string;
}

/** Problems with the form, by field, before anything is sent. */
export function validateForm(f: LodgeForm, boxRing: XY[], today: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.activityTypes.length) e.activityTypes = 'Choose at least one activity.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.digStartAt)) e.digStartAt = 'Enter the job start date.';
  else if (f.digStartAt < today) e.digStartAt = 'The start date cannot be before today.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.digEndAt)) e.digEndAt = 'Enter the job end date.';
  else if (f.digStartAt && f.digEndAt < f.digStartAt) e.digEndAt = 'The end date cannot be before the start date.';
  if (!f.locationTypes.length) e.locationTypes = 'Choose road reserve, private property, or both.';
  if (f.locationTypes.includes('Road Reserve') && !f.locationsInRoad.length) e.locationsInRoad = 'Choose where in the road reserve.';
  if (!f.line1.trim()) e.line1 = 'Enter the street, intersection or lot.';
  if (!f.locality.trim()) e.locality = 'Enter the suburb or locality.';
  if (!(STATES as readonly string[]).includes(f.state)) e.state = 'Choose the state.';
  if (!/^\d{4}$/.test(f.postcode.trim())) e.postcode = 'Enter the 4-digit postcode.';
  if (f.otherAuthorityName.length > 100) e.otherAuthorityName = 'At most 100 characters.';
  if (f.userReference.length > 100) e.userReference = 'At most 100 characters.';
  if (f.notes.length > 500) e.notes = 'At most 500 characters.';
  if (f.autoRenewUntil) {
    const latest = autoRenewLimit(f, today);
    if (!latest) e.autoRenewUntil = 'Auto-renew is only for jobs ending more than 28 days from today.';
    else if (f.autoRenewUntil > latest) e.autoRenewUntil = `Auto-renew can run until ${formatDate(latest)} at the latest.`;
    else if (f.autoRenewUntil <= addDays(today, PLAN_VALID_DAYS)) e.autoRenewUntil = 'Choose a date more than 28 days from today.';
  }
  if (Math.abs(ringArea(boxRing)) > MAX_SITE_AREA_M2) e.box = 'The box is bigger than BYDA allows (20 km²).';
  return e;
}

/** The latest auto-renew date (the earlier of the job end and 6 months), or null if auto-renew doesn't apply. */
export function autoRenewLimit(f: Pick<LodgeForm, 'digEndAt'>, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.digEndAt) || f.digEndAt <= addDays(today, PLAN_VALID_DAYS)) return null;
  const six = addMonths(today, AUTO_RENEW_MAX_MONTHS);
  return f.digEndAt < six ? f.digEndAt : six;
}

/** Country code sent in the address. The docs show a `country` field without its format. */
export const ADDRESS_COUNTRY = 'AUS';

export function enquiryBody(f: LodgeForm, shape: PolygonGeometry, dryRun: boolean, timezone?: string): EnquiryBody {
  const inRoad = f.locationTypes.includes('Road Reserve');
  return {
    ...(f.userReference.trim() ? { userReference: f.userReference.trim() } : {}),
    digStartAt: f.digStartAt,
    digEndAt: f.digEndAt,
    shape,
    isPlanningJob: f.isPlanningJob,
    activityTypes: [...new Set(f.activityTypes)],
    ...(f.otherAuthorityName.trim() ? { otherAuthorityName: f.otherAuthorityName.trim() } : {}),
    ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
    locationTypes: LOCATION_TYPES.filter((t) => f.locationTypes.includes(t)),
    ...(inRoad ? { locationsInRoad: LOCATIONS_IN_ROAD.filter((t) => f.locationsInRoad.includes(t)) } : {}),
    source: 'API',
    Address: { line1: f.line1.trim(), locality: f.locality.trim(), state: f.state, country: ADDRESS_COUNTRY, postcode: f.postcode.trim() },
    ...(f.autoRenewUntil ? { autoRenewUntil: f.autoRenewUntil } : {}),
    ...(timezone ? { userTimezone: timezone } : {}),
    isDryRun: dryRun,
  };
}
