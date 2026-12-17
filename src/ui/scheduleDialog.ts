/**
 * Full, editable schedule of services near a work area.
 *
 * Shown in a floating panel that leaves the map usable: drag it by its title bar, resize it from the
 * bottom-right corner (position and size are remembered). "Pop out" moves it into its own browser
 * window, e.g. on a second screen; the map and the window stay in step.
 */
import { ruleLabel } from '../permits/rules';
import { SCHEDULE_RADIUS } from '../analysis/schedule';
import { OWNERS, SERVICE_TYPES } from '../services/dictionary';
import { NEIGHBOUR_GAP } from '../analysis/banks';
import { type ScheduleEdits, type ScheduleRow, describeService, rlText, rowForService, rowKeys } from '../services/scheduleModel';
import type { PermitCheck } from '../permits/evaluate';
import { esc, permitReason } from './panels';

const RL_SOURCE: Record<string, string> = {
  '3D line': 'interpolated',
  elevation: 'from the object’s elevation',
  attribute: 'from an RL attribute',
  label: 'from a nearby RL label',
  edit: 'your edit',
};
/** How the surface was found, in a word or two (the full detail is in the tooltip). */
const SURFACE_METHOD: Record<string, string> = {
  point: 'surveyed point',
  tin: 'interpolated',
  average: 'averaged',
  none: 'not found',
  edit: 'entered',
};

const GEOMETRY_KEY = 'calvillo.schedulePanel.v1';

/** Saving owners and types: the only service data ever saved, and only when the user asks. */
export interface SaveOwnersTypes {
  /** Owner/type entries and layer settings a save would keep now. */
  pending(): { entries: number; layers: number };
  /** Save them (a new dated entry in the save log). */
  save(): { entries: number; layers: number };
  /** The newest save for the surveys shown, if any. */
  saved(): { entries: number; savedAt: string } | null;
  /** Open the Saved data dialog (view and delete saves). */
  openLog(): void;
}
const POPUP_NAME = 'calvillo-schedule';

interface Geometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class ScheduleDialog {
  /** The floating in-page panel (a non-modal dialog, so the map stays usable). */
  private panel: HTMLDialogElement;
  /** The separate browser window, when popped out. */
  private popup: Window | null = null;
  private boxId: number | null = null;
  private geometry: Geometry | null = loadGeometry();
  /** Asking whether to save owners and types. */
  private confirmingSave = false;
  /** Rows ticked for grouping by hand (row keys), for the box showing. */
  private picked = new Set<string>();

  constructor(
    private edits: ScheduleEdits,
    private getRows: (boxId: number) => { name: string; rows: ScheduleRow[]; permits: PermitCheck | null; ruleCount: number; deleted: number } | null,
    private onShowRow: (row: ScheduleRow) => void,
    /** Called when the schedule opens, closes or changes box. */
    private onChange: () => void = () => {},
    private toast: (m: string, isError?: boolean) => void = () => {},
    /** Delete services (keys) from a box's schedule, or bring back all deleted from it. */
    private deletions: { delete(boxId: number, rows: string[][]): void; restore(boxId: number): void } = { delete() {}, restore() {} },
    /** Saving owners and types (the only thing ever saved, and only on request). */
    private saving: SaveOwnersTypes = { pending: () => ({ entries: 0, layers: 0 }), save: () => ({ entries: 0, layers: 0 }), saved: () => null, openLog() {} },
  ) {
    this.panel = document.createElement('dialog');
    this.panel.className = 'services-dialog schedule-dialog schedule-panel';
    document.body.appendChild(this.panel);
    this.panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
    new ResizeObserver(() => {
      if (!this.panel.open) return;
      const r = this.panel.getBoundingClientRect();
      if (r.width && r.height) this.saveGeometry({ left: r.left, top: r.top, width: r.width, height: r.height });
    }).observe(this.panel);
    window.addEventListener('resize', () => {
      if (this.panel.open) this.place();
    });
    // Don't leave an orphaned window behind when the app is closed or reloaded.
    window.addEventListener('pagehide', () => this.popup?.close());
  }

  /** The box whose schedule is showing, if any. */
  get openBoxId(): number | null {
    return this.boxId;
  }

  /** Where the in-page panel is on screen, when it is showing. */
  get panelRect(): DOMRect | null {
    return this.panel.open ? this.panel.getBoundingClientRect() : null;
  }

  get isPoppedOut(): boolean {
    return !!this.popup && !this.popup.closed;
  }

  open(boxId: number): void {
    if (boxId !== this.boxId) this.picked.clear();
    this.boxId = boxId;
    if (this.isPoppedOut) {
      this.render();
      this.popup!.focus();
    } else {
      if (!this.panel.open) {
        this.panel.show();
        this.place();
      }
      this.render();
    }
    this.onChange();
  }

  /** Re-render if open (after edits, register changes or box changes). */
  refresh(): void {
    if (this.boxId !== null && (this.panel.open || this.isPoppedOut)) this.render();
  }

  close(): void {
    this.boxId = null;
    if (this.panel.open) this.panel.close();
    if (this.popup && !this.popup.closed) this.popup.close();
    this.popup = null;
    this.onChange();
  }

  /** Move the schedule into its own browser window. */
  popOut(): void {
    const g = this.panel.getBoundingClientRect();
    const w = window.open('', POPUP_NAME, `popup=yes,width=${Math.round(Math.max(900, g.width))},height=${Math.round(Math.max(500, g.height))}`);
    if (!w) {
      this.toast('The browser blocked the pop-out window. Allow pop-ups for this site and try again.', true);
      return;
    }
    const doc = w.document;
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body class="schedule-popout-body"></body></html>');
    doc.close();
    // Same styles as the app (absolute URLs, so they load from the blank window).
    for (const node of document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')) {
      const copy = node.cloneNode(true) as HTMLLinkElement | HTMLStyleElement;
      if (node.tagName === 'LINK') (copy as HTMLLinkElement).href = (node as HTMLLinkElement).href;
      doc.head.appendChild(doc.adoptNode(copy));
    }
    const root = doc.createElement('div');
    root.className = 'services-dialog schedule-dialog schedule-popout';
    doc.body.appendChild(root);
    w.addEventListener('pagehide', () => {
      // The user closed the window: the schedule is closed too.
      if (this.popup === w) {
        this.popup = null;
        this.boxId = null;
        this.onChange();
      }
    });
    this.popup = w;
    if (this.panel.open) this.panel.close();
    this.render();
    w.focus();
  }

  /** Bring the schedule back into the app window. */
  dock(): void {
    const w = this.popup;
    this.popup = null;
    w?.close();
    if (this.boxId === null) return;
    this.panel.show();
    this.place();
    this.render();
  }

  private root(): HTMLElement | null {
    if (this.isPoppedOut) return this.popup!.document.querySelector<HTMLElement>('.schedule-popout');
    return this.panel.open ? this.panel : null;
  }

  /** Position and size the panel: as last left, else docked in the bottom-right corner of the window. */
  private place(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(this.geometry?.width ?? Math.min(900, vw * 0.55), vw - 16);
    const height = Math.min(this.geometry?.height ?? Math.min(400, vh * 0.4), vh - 16);
    const left = clamp(this.geometry?.left ?? vw - width - 16, 8 - width + 120, vw - 120);
    const top = clamp(this.geometry?.top ?? vh - height - 16, 0, vh - 44);
    Object.assign(this.panel.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  private saveGeometry(g: Geometry): void {
    this.geometry = g;
    try {
      localStorage.setItem(GEOMETRY_KEY, JSON.stringify(g));
    } catch {
      /* ignore */
    }
  }

  /** Drag the panel by its title bar. */
  private enableDrag(head: HTMLElement): void {
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, a, select')) return;
      const start = this.panel.getBoundingClientRect();
      const dx = e.clientX - start.left;
      const dy = e.clientY - start.top;
      head.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const left = clamp(ev.clientX - dx, 8 - start.width + 120, window.innerWidth - 120);
        const top = clamp(ev.clientY - dy, 0, window.innerHeight - 44);
        this.panel.style.left = `${left}px`;
        this.panel.style.top = `${top}px`;
      };
      const up = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        head.removeEventListener('pointercancel', up);
        const r = this.panel.getBoundingClientRect();
        this.saveGeometry({ left: r.left, top: r.top, width: r.width, height: r.height });
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
      head.addEventListener('pointercancel', up);
      e.preventDefault();
    });
  }

  private render(): void {
    const data = this.boxId !== null ? this.getRows(this.boxId) : null;
    const target = this.root();
    if (!data || !target) {
      this.close();
      return;
    }
    const popped = this.isPoppedOut;
    if (popped) this.popup!.document.title = `${data.name}: services schedule – GPP Automation System`;
    const { name, rows, permits, ruleCount, deleted: deletedCount } = data;
    const needing = rows.filter((r) => !r.excluded && (r.needs.type || r.needs.owner || r.needs.rl)).length;
    for (const k of [...this.picked]) if (!rows.some((r) => r.key === k)) this.picked.delete(k);
    const scrollTop = target.querySelector('.dlg-body')?.scrollTop ?? 0;
    // Keep bank member lists open across re-renders.
    const openBanks = new Set([...target.querySelectorAll<HTMLDetailsElement>('tr[data-key] details.bank-members[open]')].map((d) => d.closest('tr')!.dataset.key!));
    target.innerHTML = `
      <div class="dlg-head" title="${popped ? '' : 'Drag to move. Resize from the bottom-right corner.'}">
        <h2>${esc(name)}: services within ${SCHEDULE_RADIUS} m</h2>
        <span class="dlg-head-actions">
          ${
            popped
              ? '<button type="button" class="btn small sch-dock" title="Put the schedule back in the app window">↙ Back to app</button>'
              : '<button type="button" class="btn small sch-popout" title="Open the schedule in its own window (e.g. on a second screen)">⧉ Pop out</button>'
          }
          <button type="button" class="btn small sch-close" aria-label="Close">✕</button>
        </span>
      </div>
      <div class="dlg-body">
      <p class="muted dlg-intro">Fill in <b class="needs">highlighted</b> cells${needing ? ` (${needing} service${needing === 1 ? '' : 's'})` : ''}; click an ID to show it on the map; <i>Offset</i> adds the distance to the printout.</p>
      ${this.permits(permits, ruleCount, rows)}${
        rows.length
          ? `<div class="sch-group-bar"><button type="button" class="btn small sch-group" ${this.picked.size > 1 ? '' : 'disabled'} title="Call the ticked services out together, e.g. “3x Telstra Comms”">Group ticked${this.picked.size ? ` (${this.picked.size})` : ''}</button>
            <button type="button" class="btn small sch-delete" ${this.picked.size ? '' : 'disabled'} title="Remove the ticked rows from this schedule, their callouts from the printout and their markers from the map. The services stay in the survey and the permit check.">Delete ticked${this.picked.size ? ` (${this.picked.size})` : ''}</button>
            ${deletedCount ? `<button type="button" class="btn small sch-restore" title="Bring back the rows deleted from this box's schedule">Restore deleted (${deletedCount})</button>` : ''}
            <span class="muted">Tick services to group them into one callout, or to delete them.</span></div>
          <table class="svc-table sched-table">
          <thead><tr><th>ID</th><th>Service type</th><th>Owner</th><th>QL</th><th class="num">Distance</th><th title="Show the offset from the box on the printout">Offset</th><th>RL</th><th>Surface / depth</th><th>Include</th><th>Details / layer</th></tr></thead>
          <tbody>${rows.map((r) => this.row(r)).join('')}</tbody></table>`
          : `<p class="muted">No services within this distance of the box.${deletedCount ? ` <button type="button" class="btn small sch-restore">Restore deleted (${deletedCount})</button>` : ''}</p>`
      }${this.saveBar()}</div>
      <datalist id="sched-type-options">${SERVICE_TYPES.map((t) => `<option value="${esc(t.name)}">`).join('')}</datalist>
      <datalist id="sched-owner-options">${OWNERS.map((o) => `<option value="${esc(o.name)}">`).join('')}</datalist>`;
    const body = target.querySelector<HTMLElement>('.dlg-body')!;
    for (const k of openBanks) body.querySelector<HTMLDetailsElement>(`tr[data-key="${CSS.escape(k)}"] details.bank-members`)?.setAttribute('open', '');
    body.scrollTop = scrollTop;
    target.querySelector('.sch-close')!.addEventListener('click', () => this.close());
    target.querySelector('.sch-popout')?.addEventListener('click', () => this.popOut());
    target.querySelector('.sch-dock')?.addEventListener('click', () => this.dock());
    if (!popped) this.enableDrag(target.querySelector<HTMLElement>('.dlg-head')!);
    target.querySelector('.sch-group')?.addEventListener('click', () => {
      const chosen = rows.filter((r) => this.picked.has(r.key));
      if (chosen.length < 2) return;
      // A new group id; banks ticked bring all their members.
      const id = `M${Date.now().toString(36)}`;
      this.picked.clear();
      this.edits.setMany(chosen.flatMap(rowKeys), { group: id });
    });
    target.querySelector('.sch-delete')?.addEventListener('click', () => {
      const chosen = rows.filter((r) => this.picked.has(r.key));
      if (!chosen.length) return;
      this.picked.clear();
      // A bank goes with all its members.
      if (this.boxId !== null) this.deletions.delete(this.boxId, chosen.map(rowKeys));
    });
    target.querySelector('.sch-restore')?.addEventListener('click', () => {
      if (this.boxId !== null) this.deletions.restore(this.boxId);
    });
    // Saving owners and types: asks first.
    target.querySelector('.sch-save')?.addEventListener('click', () => {
      this.confirmingSave = true;
      this.render();
    });
    target.querySelector('.sch-save-cancel')?.addEventListener('click', () => {
      this.confirmingSave = false;
      this.render();
    });
    target.querySelector('.sch-save-yes')?.addEventListener('click', () => {
      this.confirmingSave = false;
      let n: { entries: number; layers: number };
      try {
        n = this.saving.save();
      } catch (e) {
        this.toast((e as Error).message || 'The save could not be kept.', true);
        return this.render();
      }
      this.toast(`Saved ${n.entries} owner/type entr${n.entries === 1 ? 'y' : 'ies'}${n.layers ? ` and ${n.layers} layer setting${n.layers === 1 ? '' : 's'}` : ''} in this browser.`);
      this.render();
    });
    target.querySelector('.sch-save-log')?.addEventListener('click', () => this.saving.openLog());
    for (const tr of body.querySelectorAll<HTMLTableRowElement>('tr[data-key]')) {
      const key = tr.dataset.key!;
      const row = rows.find((r) => r.key === key)!;
      // A bank's owner, type and Include apply to all its members; its RL and surface to the one called out.
      const keys = rowKeys(row);
      const calledKey = row.bank ? row.bank.members[row.bank.leader].key : key;
      tr.querySelector<HTMLInputElement>('.sch-pick')!.addEventListener('change', (e) => {
        if ((e.target as HTMLInputElement).checked) this.picked.add(key);
        else this.picked.delete(key);
        this.render();
      });
      tr.querySelector<HTMLInputElement>('.sch-type')!.addEventListener('change', (e) => {
        const v = (e.target as HTMLInputElement).value.trim();
        this.edits.setMany(keys, { type: v || undefined });
      });
      tr.querySelector<HTMLInputElement>('.sch-owner')!.addEventListener('change', (e) => {
        const v = (e.target as HTMLInputElement).value.trim();
        this.edits.setMany(keys, { owner: v || undefined });
      });
      tr.querySelector<HTMLInputElement>('.sch-rl')!.addEventListener('change', (e) => {
        const v = (e.target as HTMLInputElement).value.trim();
        const computed = rlText(row);
        this.edits.set(calledKey, { rl: v && v !== computed ? v : undefined });
      });
      tr.querySelector<HTMLInputElement>('.sch-use')!.addEventListener('change', (e) =>
        this.edits.setMany(keys, { excluded: !(e.target as HTMLInputElement).checked }),
      );
      tr.querySelector<HTMLButtonElement>('.sch-show')!.addEventListener('click', () => this.onShowRow(row));
      // Offset on the printout: a tick that matches the default clears the override.
      tr.querySelector<HTMLInputElement>('.sch-offset')?.addEventListener('change', (e) => {
        const on = (e.target as HTMLInputElement).checked;
        const byDefault = row.offset!.reason !== null;
        this.edits.setMany(keys, { offset: on === byDefault ? undefined : on ? 'show' : 'hide' });
      });
      tr.querySelector<HTMLInputElement>('.sch-surface')?.addEventListener('change', (e) => {
        const v = (e.target as HTMLInputElement).value.trim();
        this.edits.set(calledKey, { surface: v && Number.isFinite(parseFloat(v)) ? String(parseFloat(v)) : undefined });
      });
      tr.querySelector('.sch-surface-clear')?.addEventListener('click', () => this.edits.set(calledKey, { surface: undefined }));
      // Banks: split an automatic bank / ungroup a manual one; take one member out; put a split bank back.
      tr.querySelector('.sch-unbank')?.addEventListener('click', () => {
        const b = row.bank!;
        if (b.manual) this.edits.setMany(keys, { group: undefined });
        else this.edits.setMany(keys, { unbanked: b.id });
      });
      for (const btn of tr.querySelectorAll<HTMLButtonElement>('.sch-member-out')) {
        btn.addEventListener('click', () => {
          const b = row.bank!;
          const m = btn.dataset.member!;
          this.edits.set(m, b.manual ? { group: undefined } : { unbanked: b.id });
        });
      }
      tr.querySelector('.sch-rebank')?.addEventListener('click', () => {
        if (row.unbankedFrom) this.edits.setMany(this.edits.keysWhere('unbanked', row.unbankedFrom), { unbanked: undefined });
      });
      tr.querySelector('.sch-split')?.addEventListener('click', () => this.edits.set(key, { split: true }));
      tr.querySelector('.sch-rejoin')?.addEventListener('click', () => row.splitFrom && this.edits.set(row.splitFrom, { split: undefined }));
    }
  }

  private permits(check: PermitCheck | null, ruleCount: number, rows: ScheduleRow[]): string {
    if (!ruleCount) return '<div class="permit-section"><h3>Permits</h3><span class="muted">No permit rules: open <b>Permit rules</b> in the toolbar to restore them.</span></div>';
    if (!check) return '';
    const idOf = (key: string) => {
      const r = rowForService(rows, key);
      return r && !r.excluded ? r.id : undefined;
    };
    const ids = (key: string) => (idOf(key) ? ` (${idOf(key)})` : '');
    const required = check.required.length
      ? `<ul>${check.required
          .map((p) => `<li><span class="permit-chip">${esc(p.permit)}</span> ${esc(permitReason(p.triggers))}${p.triggers.map((t) => ids(t.runKey)).join('')}</li>`)
          .join('')}</ul>`
      : '<div class="muted">No permits required by the current rules.</div>';
    const table = `<details><summary class="muted">All rules checked</summary><table class="svc-table"><thead><tr><th>Owner</th><th class="num">Trigger</th><th>Permit</th><th>Nearest asset</th><th>Required</th></tr></thead><tbody>${check.byRule
      .map(
        (b) => `<tr><td>${esc(ruleLabel(b.rule))}</td><td class="num">${b.rule.distance} m</td><td>${esc(b.rule.permit)}</td>
          <td>${b.nearest ? `${esc(b.nearest.layer)}${ids(b.nearest.runKey)} at ${b.nearest.distance === 0 ? '0 m' : `${b.nearest.distance.toFixed(2)} m`}` : '<span class="muted">none nearby</span>'}</td>
          <td>${b.required ? '<b>Yes</b>' : 'No'}</td></tr>`,
      )
      .join('')}</tbody></table></details>`;
    return `<div class="permit-section"><h3>Permits</h3>${required}${table}</div>`;
  }

  /** Surface and depth at the called-out point, with how the surface was found; the surface can be typed in. */
  private surfaceCell(r: ScheduleRow): string {
    if (r.info.overhead) return '<td><span class="muted">– (overhead)</span></td>';
    const p = r.rls[r.calloutIndex];
    const s = p?.surface;
    if (!s) {
      return `<td><input class="sch-surface" value="" placeholder="Enter, or load a feature survey" /><div class="src">No feature survey loaded</div></td>`;
    }
    const value = s.value === null ? '' : s.value.toFixed(3);
    // One line: depth and how the surface was found; the full explanation is in the tooltip.
    const depth =
      p.depth === null || p.depth === undefined
        ? 'Depth –'
        : p.depth < 0
          ? `<b class="svc-unknown" title="Service above the surface: check">Depth ${p.depth.toFixed(3)}</b>`
          : `<b>Depth ${p.depth.toFixed(3)}</b>`;
    return `<td class="${r.needs.surface && !r.excluded ? 'needs-input' : ''}"><input class="sch-surface" value="${esc(value)}" placeholder="Not found: enter" title="Ground surface at the called-out point" />
      <div class="src sch-surface-note" title="${esc(s.detail)}">${depth} · ${SURFACE_METHOD[s.method] ?? esc(s.method)}${s.method === 'edit' ? ' <button type="button" class="btn small sch-surface-clear" title="Go back to the feature survey">Clear</button>' : ''}</div></td>`;
  }

  /**
   * The quiet line at the foot of the schedule: edits are for this session only; owners and types can be
   * saved (after confirming) so they're filled in next time this survey is opened in this browser.
   */
  private saveBar(): string {
    const pending = this.saving.pending();
    const saved = this.saving.saved();
    const what = `${pending.entries} owner/type entr${pending.entries === 1 ? 'y' : 'ies'}${pending.layers ? ` and ${pending.layers} layer setting${pending.layers === 1 ? '' : 's'}` : ''}`;
    if (this.confirmingSave)
      return `<div class="sch-save-bar confirm">Save ${what} for this survey in this browser? They'll be filled in next time it's opened here, and the save is listed with its date in Saved data. Nothing else is saved (RLs, surfaces, Include, offsets, splits, banks and groups never are).
        <button type="button" class="btn small primary sch-save-yes">Save</button> <button type="button" class="btn small sch-save-cancel">Cancel</button></div>`;
    const when = saved ? new Date(saved.savedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    return `<div class="sch-save-bar">Edits are for this session only.
      <button type="button" class="link-btn sch-save" ${pending.entries + pending.layers ? '' : 'disabled'} title="Keep the owners and types entered (and nothing else) for next time this survey is opened in this browser">Save owners &amp; types…</button>${
        saved ? ` · Last saved ${esc(when)}` : ''
      } · <button type="button" class="link-btn sch-save-log" title="See every save, what it holds, and delete saves">Saved data…</button></div>`;
  }

  /** Details of a bank: how it was formed, its members (each can be taken out), and Split / Ungroup. */
  private bankCell(r: ScheduleRow): string {
    const b = r.bank!;
    const how = b.manual ? 'grouped by hand' : `parallel, within ${NEIGHBOUR_GAP * 1000} mm`;
    const members = b.members
      .map((m, k) => {
        const rl = m.rls[m.calloutIndex]?.text ?? 'no RL';
        return `<tr><td>${esc(describeService(m.info))}${m.info.ql ? ` QL${esc(m.info.ql)}` : ''}</td><td class="mono">${esc(rl)}${k === b.leader ? ' <b>(callout)</b>' : ''}</td>
          <td class="src">${esc(m.entry.run.layer)}</td>
          <td><button type="button" class="btn small sch-member-out" data-member="${esc(m.key)}" title="Schedule this service on its own">Take out</button></td></tr>`;
      })
      .join('');
    return `<b>Bank of ${b.members.length}</b> <span class="src">(${how})</span>
      <button type="button" class="btn small sch-unbank" title="${b.manual ? 'Undo the grouping' : 'Schedule these services separately'}">${b.manual ? 'Ungroup' : 'Split'}</button>
      <details class="bank-members"><summary class="src">Members</summary><table class="svc-table">${members}</table></details>`;
  }

  private row(r: ScheduleRow): string {
    const i = r.info;
    const rl = rlText(r);
    const rlMissing = r.needs.rl && !r.excluded;
    const bank = r.bank;
    const called = r.rls[r.calloutIndex];
    const rlSrc = bank
      ? `Shallowest of the ${bank.members.length}${called?.source ? `, ${called.source === 'edit' ? RL_SOURCE.edit : RL_SOURCE[called.source]}` : ''}`
      : r.rls[0]?.source === 'edit'
        ? RL_SOURCE.edit
        : [...new Set(r.rls.map((x) => (x.source ? RL_SOURCE[x.source] : 'no RL found')))].join('; ');
    const cell = (cls: string, list: string, value: string | null, missing: boolean) =>
      `<td class="${missing && !r.excluded ? 'needs-input' : ''}"><input class="${cls}" list="${list}" value="${esc(value ?? '')}" placeholder="Unknown: fill in" /></td>`;
    const run = r.entry.run;
    return `<tr data-key="${esc(r.key)}" class="${r.excluded ? 'ignored' : ''}">
      <td class="sch-id"><input type="checkbox" class="sch-pick" title="Tick to group with other services" ${this.picked.has(r.key) ? 'checked' : ''} /><button type="button" class="btn small sch-show" title="Show on map">${esc(r.id)}</button></td>
      ${cell('sch-type', 'sched-type-options', i.type, r.needs.type)}
      ${cell('sch-owner', 'sched-owner-options', i.owner, r.needs.owner)}
      <td>${i.ql ? `QL${esc(i.ql)}` : '<span class="muted">–</span>'}</td>
      <td class="num">${r.entry.distance === 0 ? '0.00 m' : `${r.entry.distance.toFixed(2)} m`}</td>
      <td class="oh-cell">${
        r.offset
          ? `<input type="checkbox" class="sch-offset" ${r.offset.shown ? 'checked' : ''} title="${esc(`Show the ${r.offset.distance.toFixed(2)} m offset on the printout${r.offset.reason ? ` (ticked by default: ${r.offset.reason})` : ''}`)}" />`
          : '<span class="muted" title="Crosses the box or lies inside it: no offset">–</span>'
      }</td>
      <td class="${rlMissing ? 'needs-input' : ''}"><input class="sch-rl" value="${esc(rl)}" placeholder="No RL found: enter" /><div class="src">${esc(rlSrc)}${
        !bank && r.rls.length > 1 && r.rls[r.calloutIndex]?.text ? `<br>Printout: ${esc(r.rls[r.calloutIndex].text!)} (shallowest)` : ''
      }</div></td>
      ${this.surfaceCell(r)}
      <td class="oh-cell"><input type="checkbox" class="sch-use" ${r.excluded ? '' : 'checked'} /></td>
      <td>${bank ? this.bankCell(r) : `${i.description ? `${esc(i.description)}<br>` : ''}<span class="src">${esc(run.layer)}${run.block ? ` · ${esc(run.block)}` : ''}${i.overhead ? ' · <b>overhead</b>' : ''}</span>`}${
        r.unbankedFrom
          ? `<div class="src">Taken out of a bank <button type="button" class="btn small sch-rebank" title="Put the services split from this bank back together">Re-group</button></div>`
          : ''
      }${
        r.joinedPieces > 1
          ? `<div class="src">Joined from ${r.joinedPieces} pieces${run.bridged ? ` (over ${run.bridged} section${run.bridged === 1 ? '' : 's'} of another QL, scheduled separately)` : ''} <button type="button" class="btn small sch-split" title="Schedule the pieces separately">Split</button></div>`
          : r.splitFrom
            ? `<div class="src">Piece of a split service <button type="button" class="btn small sch-rejoin" title="Join the pieces back into one service">Re-join</button></div>`
            : ''
      }</td>
    </tr>`;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function loadGeometry(): Geometry | null {
  try {
    const g = JSON.parse(localStorage.getItem(GEOMETRY_KEY) ?? 'null');
    return g && [g.left, g.top, g.width, g.height].every((n) => typeof n === 'number' && Number.isFinite(n)) ? g : null;
  } catch {
    return null;
  }
}
