/** Schedule rows for a work area: geometry (ScheduleEngine) + service info (register) + user edits. */
import { type OwnerType, SaveLog, type SurveySave } from './saveLog';
import { type BankCandidate, findBanks } from '../analysis/banks';
import { type PermitRule, type RuleSubject, ruleApplies, withinTrigger } from '../permits/rules';
import type { SurfaceModel, SurfaceResult } from '../analysis/surface';
import type { RlSource, ScheduleEngine, ScheduleEntry } from '../analysis/schedule';
import { SCHEDULE_RADIUS, formatRl } from '../analysis/schedule';
import type { XY } from '../cad/types';
import { type ServiceInfo, type ServiceRegister, normaliseOwner, normaliseType } from './register';

export interface RowEdit {
  type?: string;
  owner?: string;
  /** Free text replacing the computed RL(s), e.g. "32.10, 32.15". */
  rl?: string;
  /** Left out of the schedule, callouts and permits. */
  excluded?: boolean;
  /** For a service joined from several pieces: schedule the pieces separately instead. */
  split?: boolean;
  /** Ground surface entered by hand for the called-out point (e.g. where the survey has none). */
  surface?: string;
  /** Grouped by hand with the other services carrying the same id (one "Nx" callout). */
  group?: string;
  /** Taken out of an automatically found bank (the bank's id), so it is scheduled on its own. */
  unbanked?: string;
  /** Offset dimension on the printout, set by hand: shown or hidden (else the default applies). */
  offset?: 'show' | 'hide';
}

/**
 * Services deleted from a box's schedule, per box. Deleting only takes the row out of that box's
 * schedule, its callout off the printout and its marker off the map: the service stays in the survey,
 * on the map and in the permit check. Kept for the session, like the boxes themselves.
 */
export class DeletedRows {
  /** Per box, the rows deleted from it: each the keys of the services it stood for (a bank: its members). */
  private byBox = new Map<number, string[][]>();
  private listeners: (() => void)[] = [];

  /** Keys of the services deleted from this box's schedule. */
  of(boxId: number): ReadonlySet<string> {
    return new Set((this.byBox.get(boxId) ?? []).flat());
  }

  /** How many rows have been deleted from this box's schedule. */
  count(boxId: number): number {
    return this.byBox.get(boxId)?.length ?? 0;
  }

  /** Delete rows from a box's schedule: each row given as the keys it stands for. */
  delete(boxId: number, rows: string[][]): void {
    const add = rows.filter((r) => r.length);
    if (!add.length) return;
    this.byBox.set(boxId, [...(this.byBox.get(boxId) ?? []), ...add]);
    this.listeners.forEach((fn) => fn());
  }

  /** Bring back everything deleted from this box's schedule. */
  restore(boxId: number): void {
    if (!this.byBox.delete(boxId)) return;
    this.listeners.forEach((fn) => fn());
  }

  /** Forget the boxes that no longer exist. */
  keepOnly(boxIds: number[]): void {
    for (const id of [...this.byBox.keys()]) if (!boxIds.includes(id)) this.byBox.delete(id);
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }
}

/** Object keys ("F:<handle>:…", "B:<handle>", "J:F:…", "bank:J:F:…") with a survey's prefix on each handle. */
const KEY_HANDLE = /(^|:)(F|B):/g;
function withPrefix(key: string, prefix: string): string {
  return prefix ? key.replace(KEY_HANDLE, `$1$2:${prefix}`) : key;
}
/** A survey shown: its storage id, key prefix, service fingerprints, and (optionally) the loaded drawing, so session edits are kept only while it's the same one. */
export interface ShownSurvey {
  id: string;
  prefix: string;
  fps?: Map<string, string>;
  token?: unknown;
}
export function withoutPrefix(key: string, prefix: string): string {
  return prefix ? key.split(`F:${prefix}`).join('F:').split(`B:${prefix}`).join('B:') : key;
}
/** The survey prefix on a key's (first) handle: '' for the first survey. */
export function prefixOf(key: string): string {
  return /(?:^|:)(?:F|B):(\d+~)?/.exec(key)?.[1] ?? '';
}

/** Offsets within this distance are shown on the printout by default, m. */
export const OFFSET_DEFAULT_WITHIN = 1;

/**
 * The horizontal offset from the box outline to a service that doesn't cross it (or lie inside it),
 * for dimensioning on the printout.
 */
export interface RowOffset {
  /** Closest point on the box outline. */
  from: XY;
  /** Closest point on the service. */
  to: XY;
  /** Horizontal distance, m. */
  distance: number;
  /** Whether the printout shows it (the user's choice, else the default). */
  shown: boolean;
  /** Why it is shown by default (e.g. "triggers PTW", "within 1 m"); null if it isn't. */
  reason: string | null;
}

/** A bank of services called out together ("4x VicTrack Comms"). */
export interface RowBank {
  /** Stable id: the group id for a manual group, else the first member's key. */
  id: string;
  /** True when grouped by hand in the schedule; false when found as parallel services. */
  manual: boolean;
  /** The services in the bank (each as its own row would be, without an ID). */
  members: ScheduleRow[];
  /** Index into `members` of the one the callout is taken from (the shallowest). */
  leader: number;
}

export interface RowPoint {
  text: string | null;
  source: RlSource | 'edit' | null;
  at: XY;
  /** Ground surface at the point: undefined when depths aren't being worked out (no feature survey). */
  surface?: { value: number | null; method: SurfaceResult['method'] | 'edit'; detail: string };
  /** Depth of the service below the surface, m (surface − RL); null if either is unknown. */
  depth?: number | null;
}

export interface ScheduleRow {
  /** Label used on the plan and in the schedule, e.g. "S3". */
  id: string;
  key: string;
  entry: ScheduleEntry;
  info: ServiceInfo;
  /**
   * Per point: RL text (formatted, with "~" when approximate) or null where unknown; and, when a feature
   * survey is loaded (or a surface was entered), the ground surface there and the depth (surface − RL).
   */
  rls: RowPoint[];
  excluded: boolean;
  /** What still needs the user's input. */
  needs: { type: boolean; owner: boolean; rl: boolean; surface: boolean };
  /**
   * The one point the printout calls out (index into rls): the shallowest crossing, i.e. the smallest
   * known depth (or, without depths, the highest known RL); the first point if neither is known.
   */
  calloutIndex: number;
  /** A service joined from several pieces: how many (shown so the join can be checked or split). */
  joinedPieces: number;
  /** A piece of a joined service that was split apart: the joined service's key, to re-join it. */
  splitFrom: string | null;
  /** For a bank of parallel services (or a manual group): its members. The row stands for all of them. */
  bank?: RowBank;
  /** A service taken out of an automatic bank: the bank's id, to put it back. */
  unbankedFrom?: string | null;
  /** Offset from the box to the service; null where it crosses the box or lies inside it. */
  offset: RowOffset | null;
}

/** Edits to schedule rows: for the session, except owners and types the user saves (see saveLog.ts). */
export class ScheduleEdits {
  private edits: Record<string, RowEdit> = {};
  private listeners: (() => void)[] = [];

  constructor(private readonly log: SaveLog = new SaveLog()) {}

  /** Surveys whose edits are shown, with the prefix their objects' keys carry (see cad/merge.ts). */
  private surveys: ShownSurvey[] = [];

  /** Switch to the edits for a drawing (identified by file name and object count). */
  useDrawing(id: string | null): void {
    this.useSurveys(id ? [{ id, prefix: '' }] : []);
  }

  /**
   * Switch to the edits for several surveys shown together. Edits last for the session only, except
   * owners and types the user has chosen to save, which are filled in again here from each survey's
   * newest save (see services/saveLog.ts).
   */
  useSurveys(surveys: ShownSurvey[]): void {
    // Edits made this session for surveys still shown, unchanged (the same loaded drawing), are kept
    // when another survey is ticked or one is closed, and win over what's saved.
    const carried: Record<string, RowEdit> = {};
    for (const [k, e] of Object.entries(this.edits)) {
      const was = this.surveys.find((s) => s.prefix === prefixOf(k));
      const now = was?.token !== undefined ? surveys.find((s) => s.token === was.token && s.id === was.id) : undefined;
      if (was && now) carried[withPrefix(withoutPrefix(k, was.prefix), now.prefix)] = e;
    }
    this.surveys = surveys;
    this.edits = {};
    for (const s of surveys) if (s.fps) this.log.backfill(s.id, s.fps);
    this.applySaved();
    for (const [k, e] of Object.entries(carried)) this.edits[k] = { ...this.edits[k], ...e };
  }

  /**
   * Fill in saved owners and types (over what's there): for each service, from the newest save that
   * has it, matched by fingerprint, so saves carry over to new revisions of a survey (and to a
   * renamed file). Without fingerprints (tests), by survey and key.
   */
  private applySaved(): void {
    const records = this.log.records();
    const index = this.log.index(records);
    let entries = 0;
    let savedAt = '';
    this.sources = new Set();
    for (const s of this.surveys) {
      const found: [string, OwnerType, { id: string; savedAt: string }][] = [];
      if (s.fps) {
        for (const [k, fp] of s.fps) {
          const hit = index.get(fp) ?? index.get(`${s.id}#${k}`);
          if (hit) found.push([k, hit.value, hit.record]);
        }
      } else {
        for (const [id, hit] of index) if (id.startsWith(`${s.id}#`)) found.push([id.slice(s.id.length + 1), hit.value, hit.record]);
        const latest = this.log.latestFor(s.id, records);
        for (const [k, v] of Object.entries(latest?.edits ?? {})) if (!found.some((f) => f[0] === k)) found.push([k, v, latest!.record]);
      }
      for (const [k, e, from] of found) {
        const at = from.savedAt;
        this.sources.add(from.id);
        const key = withPrefix(k, s.prefix);
        const next: RowEdit = { ...this.edits[key] };
        if (e.owner) next.owner = e.owner;
        if (e.type) next.type = e.type;
        this.edits[key] = next;
        entries++;
        if (at > savedAt) savedAt = at;
      }
    }
    this.saved = savedAt ? { entries, savedAt } : null;
  }

  /** Owners and types filled in from saves for the surveys shown: how many, and the newest save's date. */
  private saved: { entries: number; savedAt: string } | null = null;
  /** The saves that owners and types shown now came from. */
  private sources = new Set<string>();

  /** Whether owners or types shown now came from this save. */
  usesSave(recordId: string): boolean {
    return this.sources.has(recordId);
  }

  /**
   * After a save is deleted: owners and types go back to what's now saved (other edits, such as RLs,
   * stay). Owners and types entered since the last save are replaced.
   */
  reapplySaved(): void {
    for (const [k, e] of Object.entries(this.edits)) {
      const { owner: _o, type: _t, ...rest } = e;
      if (Object.keys(rest).length) this.edits[k] = rest;
      else delete this.edits[k];
    }
    this.applySaved();
    this.listeners.forEach((fn) => fn());
  }

  /** After a save: everything shown now comes from it, so "Last saved" and Saved data's status update. */
  noteSaved(record: { id: string; savedAt: string }, entries: number): void {
    this.saved = entries ? { entries, savedAt: record.savedAt } : null;
    this.sources = entries ? new Set([record.id]) : new Set();
  }

  /** Survey ids shown. */
  surveyIds(): string[] {
    return this.surveys.map((s) => s.id);
  }

  /** Owner and type entries for the surveys shown (what Save would keep). */
  ownersTypesCount(): number {
    return Object.values(this.edits).filter((e) => e.owner || e.type).length;
  }

  /** Owners and types filled in from saves for the surveys shown, and the newest save's date; null if none. */
  savedInfo(): { entries: number; savedAt: string } | null {
    return this.saved;
  }

  /** The owners and types entered, per survey shown, without the surveys' key prefixes (for a save). */
  ownersTypesBySurvey(): SurveySave[] {
    return this.surveys.map((sv) => {
      const own: Record<string, OwnerType> = {};
      for (const [k, e] of Object.entries(this.edits)) {
        if (prefixOf(k) !== sv.prefix || !(e.owner || e.type)) continue;
        own[withoutPrefix(k, sv.prefix)] = { ...(e.owner ? { owner: e.owner } : {}), ...(e.type ? { type: e.type } : {}) };
      }
      if (!sv.fps) return { id: sv.id, edits: own };
      const fps: Record<string, string> = {};
      for (const k of Object.keys(own)) {
        const fp = sv.fps.get(k);
        if (fp) fps[k] = fp;
      }
      return { id: sv.id, edits: own, fps };
    });
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  get(key: string): RowEdit {
    return this.edits[key] ?? {};
  }

  /** Keys of the services whose edit has `field` set to `value`. */
  keysWhere<K extends keyof RowEdit>(field: K, value: RowEdit[K]): string[] {
    return Object.keys(this.edits).filter((k) => this.edits[k][field] === value);
  }

  /** Apply the same change to several services at once (one change notification). */
  setMany(keys: string[], patch: RowEdit): void {
    const quiet = this.listeners;
    this.listeners = [];
    try {
      for (const k of keys) this.set(k, patch);
    } finally {
      this.listeners = quiet;
    }
    this.listeners.forEach((fn) => fn());
  }

  set(key: string, patch: RowEdit): void {
    const next: RowEdit = { ...this.edits[key], ...patch };
    if (next.owner) next.owner = normaliseOwner(next.owner);
    if (next.type) next.type = normaliseType(next.type);
    for (const k of Object.keys(next) as (keyof RowEdit)[]) {
      if (next[k] === undefined || next[k] === '' || next[k] === false) delete next[k];
    }
    if (Object.keys(next).length) this.edits[key] = next;
    else delete this.edits[key];
    // Not saved: edits last for this session unless the user saves owners and types.
    this.listeners.forEach((fn) => fn());
  }
}

export function scheduleRows(
  engine: ScheduleEngine,
  register: ServiceRegister,
  edits: ScheduleEdits,
  ring: XY[],
  radius = SCHEDULE_RADIUS,
  /** The feature survey's surface, when one is loaded: gives surface levels and depths. */
  surface: SurfaceModel | null = null,
  /** Permit rules: offsets of services that trigger a permit are shown on the printout by default. */
  rules: PermitRule[] = [],
  /** Services deleted from this box's schedule (keys): no row, no callout, no marker on the map. */
  removed: ReadonlySet<string> = new Set(),
): ScheduleRow[] {
  const entries = engine.compute(
    ring,
    radius,
    (run) => register.isService(run.layer),
    (key) => Boolean(edits.get(key).split),
  );
  const rows = entries.map((entry): ScheduleRow => {
    const edit = edits.get(entry.run.key);
    const info = register.resolve(entry.run.primary, { type: edit.type, owner: edit.owner });
    const rls: RowPoint[] = edit.rl
      ? [{ text: edit.rl, source: 'edit' as const, at: entry.points[0].at }]
      : entry.points.map((p) => ({ text: p.rl ? formatRl(p.rl.value, info.ql) : null, source: p.rl?.source ?? null, at: p.at }));
    const excluded = Boolean(edit.excluded);
    // Depths: underground services only (an overhead wire's level is above the ground).
    const manual = edit.surface !== undefined && Number.isFinite(parseFloat(edit.surface)) ? parseFloat(edit.surface) : null;
    if (!info.overhead && (surface || manual !== null)) {
      for (const p of rls) {
        const s = surface ? surface.at(p.at) : { value: null, method: 'none' as const, detail: 'No feature survey loaded' };
        p.surface = { value: s.value, method: s.method, detail: s.detail };
        p.depth = depthOf(p);
      }
    }
    let calloutIndex = shallowest(rls);
    if (manual !== null && rls[calloutIndex]) {
      const p = rls[calloutIndex];
      p.surface = { value: manual, method: 'edit', detail: 'Entered by hand' };
      p.depth = depthOf(p);
      calloutIndex = shallowest(rls);
    }
    const called = rls[calloutIndex];
    return {
      id: '',
      key: entry.run.key,
      entry,
      info,
      rls,
      excluded,
      needs: {
        type: !info.type,
        owner: !info.owner,
        rl: rls.some((r) => r.text === null),
        surface: Boolean(called?.surface && (called.surface.value === null || (called.depth ?? 0) < 0)),
      },
      calloutIndex,
      joinedPieces: entry.run.pieces?.length ?? 1,
      splitFrom: entry.run.parentKey ?? null,
      unbankedFrom: edit.unbanked ?? null,
      offset: offsetOf(entry, info, edit, rules),
    };
  });
  // Services deleted from this box's schedule are left out after banks are found, so deleting a row
  // never regroups the others (a bank chained through a deleted cable stays one bank).
  const grouped = groupBanks(rows, edits, ring, radius, removed);
  let n = 0;
  for (const r of grouped) r.id = r.excluded ? '–' : `S${++n}`;
  return grouped;
}

/**
 * Replace services that are called out together with one bank row each: groups made by hand in the
 * schedule, and banks of parallel services found automatically (same owner, type and QL; see
 * analysis/banks). A bank row stands where its first member was in the list.
 */
function groupBanks(rows: ScheduleRow[], edits: ScheduleEdits, ring: XY[], radius: number, removed: ReadonlySet<string>): ScheduleRow[] {
  const sets: { id: string; manual: boolean; keys: string[] }[] = [];
  // By hand: services sharing a group id.
  const manual = new Map<string, string[]>();
  for (const r of rows) {
    const g = edits.get(r.key).group;
    if (g) (manual.get(g) ?? manual.set(g, []).get(g)!).push(r.key);
  }
  for (const [id, keys] of manual) if (keys.length > 1) sets.push({ id, manual: true, keys });
  const inManual = new Set(sets.flatMap((s) => s.keys));
  // Automatically: parallel line services of the same owner, type and QL (unknown owners together).
  const candidates: BankCandidate[] = [];
  for (const r of rows) {
    const run = r.entry.run;
    if (inManual.has(r.key) || r.unbankedFrom || run.block || !r.info.type || r.rls.length === 0) continue;
    const lines = run.features.filter((f) => f.kind === 'line').map((f) => (f as { coords: XY[] }).coords);
    if (!lines.length || lines.length !== run.features.length) continue;
    // Chained by type and QL (the physical bank), then called out per owner (unknown owners together).
    // Included or not, a cable is still part of the physical bank (so leaving some out doesn't split
    // the rest); only those included alike, of one owner, are called out together.
    const group = [r.info.type, r.info.ql ?? '', r.info.overhead ? 'oh' : ''].join('\u0001');
    candidates.push({ key: r.key, group, label: `${r.excluded ? 'x' : ''}\u0001${r.info.owner ?? ''}`, lines });
  }
  if (candidates.length > 1) for (const keys of findBanks(candidates, ring, radius)) sets.push({ id: keys[0], manual: false, keys });
  const kept = rows.filter((r) => !removed.has(r.key));
  if (!sets.length) return kept;

  const byKey = new Map(rows.map((r) => [r.key, r]));
  const bankOf = new Map<string, ScheduleRow>();
  for (const found of sets) {
    // Deleted members leave the bank; a bank left with one member is just that service.
    const set = { ...found, keys: found.keys.filter((k) => !removed.has(k)) };
    if (set.keys.length < 2) continue;
    const bank = bankRow(set.id, set.manual, set.keys.map((k) => byKey.get(k)!));
    for (const k of set.keys) bankOf.set(k, bank);
  }
  const out: ScheduleRow[] = [];
  const placed = new Set<ScheduleRow>();
  for (const r of kept) {
    const bank = bankOf.get(r.key);
    if (!bank) out.push(r);
    else if (!placed.has(bank)) {
      placed.add(bank);
      out.push(bank);
    }
  }
  return out;
}

/**
 * Offset of a service that doesn't cross the box or lie inside it: shown on the printout by default
 * when the service triggers a permit (its owner has a rule and it is within the rule's distance) or
 * is within OFFSET_DEFAULT_WITHIN; the user's tick in the schedule overrides that.
 */
function offsetOf(entry: ScheduleRow['entry'], service: RuleSubject, edit: RowEdit, rules: PermitRule[]): RowOffset | null {
  if (entry.relation !== 'near' || !entry.points[0]) return null;
  const p = entry.points[0];
  const d = entry.distance;
  const trigger = rules.find((r) => r.owner.trim() && r.permit.trim() && Number.isFinite(r.distance) && ruleApplies(service, r) && withinTrigger(d, r.distance));
  const reason = trigger ? `triggers ${trigger.permit.trim()}` : d <= OFFSET_DEFAULT_WITHIN + 1e-6 ? `within ${OFFSET_DEFAULT_WITHIN} m` : null;
  const shown = edit.offset === 'show' ? true : edit.offset === 'hide' ? false : reason !== null;
  return { from: p.onBox, to: p.at, distance: d, shown, reason };
}

/** One row standing for a bank: callout from the shallowest member, with the members' shared details. */
function bankRow(id: string, manual: boolean, members: ScheduleRow[]): ScheduleRow {
  // Each member's own called-out point; the bank's callout is the shallowest of them.
  const rls = members.map((m) => m.rls[m.calloutIndex] ?? m.rls[0]).filter(Boolean);
  const leader = shallowest(rls);
  const lead = members[leader];
  const shared = <T>(get: (m: ScheduleRow) => T): T | null => (members.every((m) => get(m) === get(members[0])) ? get(members[0]) : null);
  const info = { ...lead.info, owner: shared((m) => m.info.owner), type: shared((m) => m.info.type) };
  const point = lead.entry.points.find((p) => p.at === rls[leader]?.at) ?? lead.entry.points[0];
  const relation = members.some((m) => m.entry.relation === 'crosses') ? 'crosses' : members.some((m) => m.entry.relation === 'inside') ? 'inside' : 'near';
  const called = rls[leader];
  return {
    id: '',
    key: `bank:${id}`,
    entry: { run: lead.entry.run, relation, distance: Math.min(...members.map((m) => m.entry.distance)), points: [{ ...point, at: called?.at ?? point.at }] },
    info,
    rls,
    excluded: members.every((m) => m.excluded),
    needs: {
      type: !info.type,
      owner: !info.owner,
      rl: rls.some((r) => r.text === null),
      surface: Boolean(called?.surface && (called.surface.value === null || (called.depth ?? 0) < 0)),
    },
    calloutIndex: leader,
    joinedPieces: 1,
    splitFrom: null,
    bank: { id, manual, members, leader },
    // Offset to the nearest member, if none of them crosses the box or lies inside it.
    offset: members.every((m) => m.offset) ? members.reduce((a, b) => (b.offset!.distance < a.offset!.distance ? b : a)).offset : null,
  };
}

/** The keys a row's edits apply to: a bank's members, else the row itself. */
export function rowKeys(row: ScheduleRow): string[] {
  return row.bank ? row.bank.members.map((m) => m.key) : [row.key];
}

/** The row showing a service (the service's own row, or the bank it is in). */
export function rowForService(rows: ScheduleRow[], key: string): ScheduleRow | undefined {
  return rows.find((r) => r.key === key || r.bank?.members.some((m) => m.key === key));
}

/** Numeric value of an RL text ("~32.088" → 32.088), or NaN. */
export function rlValue(text: string | null): number {
  return text === null ? NaN : parseFloat(text.replace(/[^0-9.\-]/g, ''));
}

function depthOf(p: RowPoint): number | null {
  const rl = rlValue(p.text);
  return p.surface?.value != null && Number.isFinite(rl) ? p.surface.value - rl : null;
}

/**
 * Index of the shallowest point: the smallest known depth; without depths, the highest known RL;
 * 0 if neither is known.
 */
export function shallowest(rls: { text: string | null; depth?: number | null }[]): number {
  const withDepth = rls.map((r, i) => [r.depth, i] as const).filter(([d]) => typeof d === 'number' && Number.isFinite(d));
  if (withDepth.length) return withDepth.reduce((a, b) => (b[0]! < a[0]! ? b : a))[1];
  let best = 0;
  let bestValue = -Infinity;
  rls.forEach((r, i) => {
    const v = rlValue(r.text);
    if (Number.isFinite(v) && v > bestValue) [best, bestValue] = [i, v];
  });
  return best;
}

/**
 * RLs as one editable string: "~32.311, ~32.256"; "?" marks a missing one; empty if none are known.
 * For a bank, the RL called out.
 */
export function rlText(row: ScheduleRow): string {
  // A bank: the level called out (its shallowest member's).
  if (row.bank) return row.rls[row.calloutIndex]?.text ?? '';
  return row.rls.some((r) => r.text) ? row.rls.map((r) => r.text ?? '?').join(', ') : '';
}

/** One-line description for lists: "Telstra Comms" / "Unknown Gas" / "Unknown". */
export function describeService(info: ServiceInfo): string {
  if (!info.owner && !info.type) return 'Unknown';
  return [info.owner ?? 'Unknown', info.type].filter(Boolean).join(' ');
}
