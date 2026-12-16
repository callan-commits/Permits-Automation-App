/**
 * The log of saves (Callan, 17 Dec): every press of "Save owners & types…" adds a dated record of the
 * owners and types saved, for each survey shown and for the layer settings (Services…). The newest
 * save for a survey is what's filled in when it's opened again; the newest save of all supplies the
 * layer settings. Saves can be viewed and deleted (one at a time or all) in the Saved data dialog;
 * deleting one makes the previous save for that survey apply again.
 *
 * Everything is kept in this browser only (localStorage): nothing is sent anywhere, survey files are
 * never changed, and other people or browsers have their own saves.
 */

export type OwnerType = { owner?: string; type?: string };

export interface SurveySave {
  /** Survey id: file name and object count (see cad/merge.ts surveyStorageId). */
  id: string;
  /** Owners and types per service key, without the survey's key prefix. */
  edits: Record<string, OwnerType>;
}

export interface SaveRecord {
  id: string;
  savedAt: string;
  surveys: SurveySave[];
  /** Layer owners and types (Services…) at the time of the save. */
  layers: Record<string, OwnerType>;
}

type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem' | 'key'>> & { length?: number };

const LOG_KEY = 'permits.saveLog.v1';
/** Saves no longer in use (replaced by a later save of the same surveys) kept for history. */
export const HISTORY_LIMIT = 30;
/** Keys used before the log (v0.18.0–v0.21.1); moved into it once. */
const OLD_SURVEY_PREFIX = 'permits.savedOwnersTypes.v2:';
const OLD_LAYER_KEY = 'permits.layerOwnersTypes.v2';

/** The survey's file name, from its id ("name|objects"). */
export function surveyName(id: string): string {
  return id.replace(/\|\d+$/, '');
}

function ownerType(e: OwnerType | undefined): OwnerType | null {
  if (!e) return null;
  const out: OwnerType = {};
  if (typeof e.owner === 'string' && e.owner) out.owner = e.owner;
  if (typeof e.type === 'string' && e.type) out.type = e.type;
  return out.owner || out.type ? out : null;
}

function clean(map: Record<string, OwnerType> | undefined): Record<string, OwnerType> {
  const out: Record<string, OwnerType> = {};
  for (const [k, e] of Object.entries(map ?? {})) {
    const v = ownerType(e);
    if (v) out[k] = v;
  }
  return out;
}

export class StorageFullError extends Error {}

export class SaveLog {
  private listeners: (() => void)[] = [];

  /** `storage` defaults to the browser's localStorage, looked up when used. */
  constructor(private readonly store?: Store | null) {}

  private get storage(): Store | null {
    if (this.store !== undefined) return this.store;
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  /** All saves, newest first. */
  records(): SaveRecord[] {
    try {
      const raw = this.storage?.getItem(LOG_KEY);
      const list = raw ? (JSON.parse(raw) as SaveRecord[]) : [];
      return (Array.isArray(list) ? list : [])
        .filter((r) => r && typeof r.id === 'string' && typeof r.savedAt === 'string')
        .map((r) => ({
          id: r.id,
          savedAt: r.savedAt,
          surveys: (Array.isArray(r.surveys) ? r.surveys : []).filter((s) => s && typeof s.id === 'string').map((s) => ({ id: s.id, edits: clean(s.edits) })),
          layers: clean(r.layers),
        }))
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id));
    } catch {
      return [];
    }
  }

  /** The newest save of a survey (what's filled in when it's opened), or null. */
  latestFor(surveyId: string, records = this.records()): { record: SaveRecord; edits: Record<string, OwnerType> } | null {
    for (const r of records) {
      const s = r.surveys.find((x) => x.id === surveyId);
      if (s) return { record: r, edits: s.edits };
    }
    return null;
  }

  /** Layer owners and types from the newest save ({} if none). */
  latestLayers(records = this.records()): Record<string, OwnerType> {
    return records[0]?.layers ?? {};
  }

  /** What a save is still used for: the surveys it's the newest save of, and whether it supplies the layers. */
  usage(record: SaveRecord, records = this.records()): { surveys: string[]; layers: boolean } {
    return {
      surveys: record.surveys.filter((s) => this.latestFor(s.id, records)?.record.id === record.id).map((s) => s.id),
      layers: records[0]?.id === record.id,
    };
  }

  /** Add a save (now). Old saves no longer in use beyond the history limit are dropped. */
  add(surveys: SurveySave[], layers: Record<string, OwnerType>, now = new Date()): SaveRecord {
    const record: SaveRecord = {
      id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      savedAt: now.toISOString(),
      surveys: surveys.map((s) => ({ id: s.id, edits: clean(s.edits) })),
      layers: clean(layers),
    };
    this.write([record, ...this.records()]);
    this.notify();
    return record;
  }

  remove(id: string): void {
    this.write(this.records().filter((r) => r.id !== id));
    this.notify();
  }

  clear(): void {
    try {
      this.storage?.removeItem ? this.storage.removeItem(LOG_KEY) : this.storage?.setItem(LOG_KEY, '[]');
    } catch {
      /* storage unavailable */
    }
    this.notify();
  }

  /** Bytes the log takes in browser storage (roughly). */
  size(): number {
    try {
      return (this.storage?.getItem(LOG_KEY) ?? '').length * 2;
    } catch {
      return 0;
    }
  }

  /**
   * Move saves made before the log (one per survey, plus the layer settings) into it, once. Returns
   * how many records were made.
   */
  migrate(): number {
    const s = this.storage;
    if (!s || typeof s.key !== 'function' || typeof s.length !== 'number') return 0;
    try {
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k && (k.startsWith(OLD_SURVEY_PREFIX) || k === OLD_LAYER_KEY)) keys.push(k);
      }
      if (!keys.length) return 0;
      const layersRaw = s.getItem(OLD_LAYER_KEY);
      const layers = clean(layersRaw ? JSON.parse(layersRaw) : {});
      const made: SaveRecord[] = [];
      for (const k of keys.filter((x) => x.startsWith(OLD_SURVEY_PREFIX))) {
        const old = JSON.parse(s.getItem(k) ?? 'null') as { savedAt?: string; edits?: Record<string, OwnerType> } | null;
        if (!old?.edits) continue;
        const savedAt = typeof old.savedAt === 'string' ? old.savedAt : new Date(0).toISOString();
        made.push({ id: `m-${made.length}-${Date.parse(savedAt).toString(36)}`, savedAt, surveys: [{ id: k.slice(OLD_SURVEY_PREFIX.length), edits: clean(old.edits) }], layers: {} });
      }
      made.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
      // The layer settings were saved alongside the newest survey save (or on their own).
      if (Object.keys(layers).length) {
        if (made[0]) made[0].layers = layers;
        else made.push({ id: 'm-layers', savedAt: new Date().toISOString(), surveys: [], layers });
      }
      this.write([...made, ...this.records()]);
      for (const k of keys) s.removeItem?.(k);
      return made.length;
    } catch {
      return 0;
    }
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  /** Store the log, dropping old saves no longer in use (oldest first) to the limit, or to fit. */
  private write(records: SaveRecord[]): void {
    const sorted = [...records].sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.id.localeCompare(a.id));
    const inUse = (r: SaveRecord) => {
      const u = this.usage(r, sorted);
      return u.layers || u.surveys.length > 0;
    };
    const keep = (list: SaveRecord[], history: number) => {
      let n = 0;
      return list.filter((r) => inUse(r) || n++ < history);
    };
    let history = HISTORY_LIMIT;
    for (;;) {
      const list = keep(sorted, history);
      try {
        if (!this.storage) return;
        this.storage.setItem(LOG_KEY, JSON.stringify(list));
        return;
      } catch {
        if (history === 0) throw new StorageFullError('Browser storage is full: the save could not be kept.');
        history = Math.floor(history / 2);
      }
    }
  }
}

/** Owners and types per service and layer in a save, for showing what it holds. */
export function summarise(entries: Record<string, OwnerType>): { owners: [string, number][]; types: [string, number][] } {
  const owners = new Map<string, number>();
  const types = new Map<string, number>();
  for (const e of Object.values(entries)) {
    if (e.owner) owners.set(e.owner, (owners.get(e.owner) ?? 0) + 1);
    if (e.type) types.set(e.type, (types.get(e.type) ?? 0) + 1);
  }
  const sort = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { owners: sort(owners), types: sort(types) };
}

/** Save the owners and types entered (schedule) and set (layers) as one dated record. */
export function saveOwnersTypes(
  log: SaveLog,
  edits: { ownersTypesBySurvey(): SurveySave[] },
  register: { ownersTypes(): Record<string, OwnerType> },
  now = new Date(),
): { entries: number; layers: number; record: SaveRecord } {
  const surveys = edits.ownersTypesBySurvey();
  const layers = register.ownersTypes();
  const record = log.add(surveys, layers, now);
  return { entries: surveys.reduce((n, s) => n + Object.keys(s.edits).length, 0), layers: Object.keys(layers).length, record };
}
