/**
 * Permit rules: "work within X m of <owner>'s assets needs permit P".
 * The built-in cheat sheet is used unless the rules have been edited in the app; edits are kept in
 * this browser only, and "Reset" returns to the built-in rules.
 */
import { normaliseOwner } from '../services/register';
import { BUILT_IN_RULES } from './builtInRules';

/** Which assets a rule applies to: all, or only underground or only overhead ones. */
export type Placement = 'any' | 'underground' | 'overhead';

export interface PermitRule {
  id: string;
  /** Owner as written; "A/B" lists alternative names for the same owner; "*" (or "Any") = any owner, even unknown. */
  owner: string;
  /** Trigger distance, m: a permit is needed when the work area is within this distance (inclusive). */
  distance: number;
  permit: string;
  /** Only underground or only overhead assets (default: both). */
  placement?: Placement;
  /** Only these service types, e.g. ["Elec"] (default: all). A service of unknown type still counts. */
  types?: string[];
}

/** What a rule needs to know about a service. */
export interface RuleSubject {
  owner: string | null;
  type: string | null;
  overhead: boolean;
}

/** Hand edits only. (v1 held rules imported from the cheat sheet; it is no longer read.) */
const STORAGE_KEY = 'permits.rules.v2';
let idCounter = 0;
const newId = () => `r${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/** All names a rule's owner can appear under, normalised for comparison. */
export function ruleOwnerKeys(owner: string): string[] {
  const parts = owner.split('/').map((p) => p.trim()).filter(Boolean);
  const keys = new Set<string>();
  for (const p of [owner, ...parts]) {
    keys.add(p.trim().toLowerCase());
    keys.add(normaliseOwner(p).toLowerCase());
  }
  return [...keys];
}

/**
 * Whether a service at `distance` (m) from the work area is within a rule's trigger distance.
 * Inclusive, and judged on the distance as shown (to the centimetre): a service shown at "2.00 m" always
 * triggers a 2 m rule, even if it is really 2.003 m away. That errs on the side of needing the permit.
 */
export function withinTrigger(distance: number, ruleDistance: number): boolean {
  return Math.round(distance * 100) / 100 <= ruleDistance + 1e-9;
}

/** True for a rule that applies to any owner ("*", "Any" or "Any owner"). */
export function isAnyOwner(owner: string): boolean {
  return /^\s*(\*|any|any owner)\s*$/i.test(owner);
}

export function ownerMatchesRule(serviceOwner: string | null, rule: Pick<PermitRule, 'owner'>): boolean {
  if (isAnyOwner(rule.owner)) return true;
  if (!serviceOwner) return false;
  const keys = ruleOwnerKeys(rule.owner);
  return keys.includes(serviceOwner.trim().toLowerCase()) || keys.includes(normaliseOwner(serviceOwner).toLowerCase());
}

/** Whether a rule applies to a service: its owner, whether it's overhead, and its type. */
export function ruleApplies(subject: RuleSubject, rule: Pick<PermitRule, 'owner' | 'placement' | 'types'>): boolean {
  if (!ownerMatchesRule(subject.owner, rule)) return false;
  if (rule.placement === 'overhead' && !subject.overhead) return false;
  if (rule.placement === 'underground' && subject.overhead) return false;
  const types = (rule.types ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (types.length && subject.type && !types.includes(subject.type.trim().toLowerCase())) return false;
  return true;
}

/** "underground Elec", "overhead", "" … for showing what a rule covers. */
export function ruleScope(rule: Pick<PermitRule, 'placement' | 'types'>): string {
  return [rule.placement && rule.placement !== 'any' ? rule.placement : '', (rule.types ?? []).join('/')].filter(Boolean).join(' ');
}

/** "Jemena (underground Elec)", "Any owner (overhead)", "VicTrack". */
export function ruleLabel(rule: Pick<PermitRule, 'owner' | 'placement' | 'types'>): string {
  const scope = ruleScope(rule);
  return `${isAnyOwner(rule.owner) ? 'Any owner' : rule.owner}${scope ? ` (${scope})` : ''}`;
}

export class PermitRules {
  private rules: PermitRule[] = builtIn();
  private edited = false;
  private listeners: (() => void)[] = [];

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = safeLocalStorage()) {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        this.rules = parsed
          .filter((r) => r && typeof r.owner === 'string' && typeof r.distance === 'number')
          .map((r) => ({
            id: String(r.id ?? newId()),
            owner: r.owner,
            distance: r.distance,
            permit: String(r.permit ?? ''),
            ...(r.placement === 'underground' || r.placement === 'overhead' ? { placement: r.placement } : {}),
            ...(Array.isArray(r.types) && r.types.length ? { types: r.types.map(String) } : {}),
          }));
        this.edited = true;
      }
    } catch {
      this.rules = builtIn();
    }
  }

  /** True when the rules differ from the built-in cheat sheet because they were edited in this browser. */
  get isEdited(): boolean {
    return this.edited;
  }

  /** Go back to the built-in cheat sheet. */
  resetToBuiltIn(): void {
    this.rules = builtIn();
    this.edited = false;
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    this.listeners.forEach((fn) => fn());
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  all(): PermitRule[] {
    return this.rules.map((r) => ({ ...r, ...(r.types ? { types: [...r.types] } : {}) }));
  }

  get maxDistance(): number {
    return this.rules.reduce((m, r) => Math.max(m, r.distance), 0);
  }

  add(rule: Omit<PermitRule, 'id'>): void {
    this.rules.push({ ...rule, id: newId() });
    this.save();
  }

  update(id: string, patch: Partial<Omit<PermitRule, 'id'>>): void {
    this.rules = this.rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    this.save();
  }

  remove(id: string): void {
    this.rules = this.rules.filter((r) => r.id !== id);
    this.save();
  }

  private save() {
    this.edited = true;
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.rules));
    } catch {
      /* session only */
    }
    this.listeners.forEach((fn) => fn());
  }
}

function builtIn(): PermitRule[] {
  return BUILT_IN_RULES.map((r) => ({ ...r, ...(r.types ? { types: [...r.types] } : {}), id: newId() }));
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
