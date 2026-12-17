/**
 * Saved data: the log of "Save owners & types…" saves, newest first, with what each holds and what
 * it's still used for. A save can be deleted (the previous save of that survey then applies), or all
 * cleared. Only this browser's saves; survey files are never changed.
 */
import { type SaveRecord, SaveLog, StorageFullError, summarise, surveyName } from '../services/saveLog';
import { esc } from './panels';

export class SaveLogDialog {
  private dialog: HTMLDialogElement;
  private open_ = new Set<string>();
  private confirming: string | 'all' | null = null;

  constructor(
    private log: SaveLog,
    /** Whether owners or types shown now came from a save, to say what a deletion changes on screen. */
    private affectsShown: (recordId: string) => boolean,
    /** Called after saves are deleted that were in use: owners and types shown go back to what's saved. */
    private reapply: () => void,
    private toast: (m: string, isError?: boolean) => void,
  ) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'services-dialog savelog-dialog';
    document.body.appendChild(this.dialog);
    log.onChange(() => {
      if (this.dialog.open) this.render();
    });
  }

  open(): void {
    this.confirming = null;
    this.render();
    if (!this.dialog.open) this.dialog.showModal();
  }

  private render(): void {
    const records = this.log.records();
    const supplies = this.log.supplies(records);
    const fmt = (iso: string) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const rows = records
      .map((r) => {
        const use = this.log.usage(r, records, supplies);
        const entries = r.surveys.reduce((n, s) => n + Object.keys(s.edits).length, 0);
        const layers = Object.keys(r.layers).length;
        const status =
          use.services || use.layers
            ? `<span class="savelog-inuse">In use</span>${use.services ? `<div class="muted">newest save of ${use.services} service${use.services === 1 ? '' : 's'}</div>` : ''}`
            : '<span class="muted">Replaced by later saves</span>';
        const surveys = r.surveys.length ? r.surveys.map((s) => `<div>${esc(surveyName(s.id))}</div>`).join('') : '<span class="muted">(layers only)</span>';
        const confirm =
          this.confirming === r.id
            ? `<tr class="savelog-confirm"><td colspan="6">${this.deleteWarning(r, records)}
                <button type="button" class="btn small danger sl-del-yes" data-id="${esc(r.id)}">Delete save</button>
                <button type="button" class="btn small sl-cancel">Cancel</button></td></tr>`
            : '';
        const details = this.open_.has(r.id) ? `<tr class="savelog-details"><td colspan="6">${this.details(r)}</td></tr>` : '';
        return `<tr data-id="${esc(r.id)}">
          <td>${esc(fmt(r.savedAt))}</td><td>${surveys}</td><td class="num">${entries}</td><td class="num">${layers}</td><td>${status}</td>
          <td class="savelog-actions"><button type="button" class="link-btn sl-details">${this.open_.has(r.id) ? 'Hide' : 'Details'}</button>
            <button type="button" class="link-btn sl-del">Delete</button></td></tr>${details}${confirm}`;
      })
      .join('');
    const allConfirm =
      this.confirming === 'all'
        ? `<div class="sch-save-bar confirm">Delete all ${records.length} save${records.length === 1 ? '' : 's'}? Nothing saved will be filled in when surveys are opened, and owners and types shown now are cleared too (including any entered since your last save). Survey files aren't changed.
            <button type="button" class="btn small danger sl-all-yes">Delete all</button> <button type="button" class="btn small sl-cancel">Cancel</button></div>`
        : '';
    this.dialog.innerHTML = `
      <form method="dialog" class="dlg-head"><h2>Saved data</h2><div class="dlg-head-actions"><button class="btn small" value="close">✕</button></div></form>
      <div class="dlg-body">
        <p class="muted">Each time you press <b>Save owners &amp; types…</b> in a schedule, the owners and types are saved here with the date. When a survey is opened, its newest save is filled in. These are kept in <b>this browser only</b>: nothing is sent anywhere, survey files are never changed, and other people (or other browsers) have their own.</p>
        ${
          records.length
            ? `<table class="svc-table savelog-table"><thead><tr><th>Saved</th><th>Surveys</th><th class="num">Owners / types</th><th class="num">Layer settings</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
            : '<p class="savelog-empty">Nothing saved in this browser.</p>'
        }
        ${allConfirm}
        <div class="box-actions">${records.length ? '<button type="button" class="btn sl-all">Delete all saves…</button>' : ''}
          <span class="muted savelog-size">${records.length ? `${records.length} save${records.length === 1 ? '' : 's'} · ${Math.max(1, Math.round(this.log.size() / 1024))} KB` : ''}</span></div>
      </div>`;
    this.bind();
  }

  /** What deleting a save changes. */
  private deleteWarning(r: SaveRecord, records: SaveRecord[]): string {
    const use = this.log.usage(r, records);
    if (!use.services && !use.layers) return 'Delete this save? Later saves have replaced everything in it, so nothing else changes.';
    const parts: string[] = [];
    if (use.services) {
      const all = this.log.index(records);
      const rest = this.log.index(records.filter((x) => x.id !== r.id));
      let back = 0;
      for (const [fp, hit] of all) if (hit.record.id === r.id && rest.has(fp)) back++;
      const blank = use.services - back;
      parts.push(
        `It's the newest save of ${use.services} service${use.services === 1 ? '' : 's'}: ` +
          [back ? `${back} go${back === 1 ? 'es' : ''} back to an earlier save` : '', blank ? `${blank} will have nothing saved` : ''].filter(Boolean).join(', ') +
          '.',
      );
    }
    if (use.layers) parts.push(records.length > 1 ? 'Layer settings come from the next newest save.' : 'No layer settings will be saved.');
    const onScreen = this.affectsShown(r.id) || use.layers;
    return `Delete this save? ${parts.join(' ')}${onScreen ? ' Owners and types shown now are updated to match (any entered since your last save are replaced).' : ''}`;
  }

  private details(r: SaveRecord): string {
    const line = (label: string, list: [string, number][]) => (list.length ? `<div><span class="muted">${label}:</span> ${list.map(([k, n]) => `${esc(k)} ×${n}`).join(', ')}</div>` : '');
    const surveys = r.surveys
      .map((s) => {
        const sum = summarise(s.edits);
        return `<div class="savelog-survey"><b>${esc(surveyName(s.id))}</b> <span class="muted">(${Object.keys(s.edits).length} services)</span>${line('Owners', sum.owners)}${line('Types', sum.types)}</div>`;
      })
      .join('');
    const layers = Object.entries(r.layers);
    const layerList = layers.length
      ? `<div class="savelog-survey"><b>Layer settings</b>${layers
          .map(([l, e]) => `<div>${esc(l)} <span class="muted">→</span> ${esc([e.owner, e.type].filter(Boolean).join(', '))}</div>`)
          .join('')}</div>`
      : '';
    return surveys + layerList || '<span class="muted">Empty save.</span>';
  }

  private bind(): void {
    const q = (sel: string) => this.dialog.querySelectorAll<HTMLElement>(sel);
    q('.sl-details').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.closest('tr')!.dataset.id!;
        if (this.open_.has(id)) this.open_.delete(id);
        else this.open_.add(id);
        this.render();
      }),
    );
    q('.sl-del').forEach((b) =>
      b.addEventListener('click', () => {
        this.confirming = b.closest('tr')!.dataset.id!;
        this.render();
      }),
    );
    q('.sl-cancel').forEach((b) =>
      b.addEventListener('click', () => {
        this.confirming = null;
        this.render();
      }),
    );
    q('.sl-del-yes').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.id!;
        const records = this.log.records();
        const r = records.find((x) => x.id === id);
        if (!r) return;
        const use = this.log.usage(r, records);
        const onScreen = this.affectsShown(id) || use.layers;
        this.confirming = null;
        try {
          this.log.remove(id);
        } catch (e) {
          return this.toast(e instanceof StorageFullError ? e.message : 'The save could not be deleted.', true);
        }
        if (onScreen) this.reapply();
        this.toast('Save deleted. Survey files are unchanged.');
      }),
    );
    q('.sl-all').forEach((b) =>
      b.addEventListener('click', () => {
        this.confirming = 'all';
        this.render();
      }),
    );
    q('.sl-all-yes').forEach((b) =>
      b.addEventListener('click', () => {
        this.confirming = null;
        this.log.clear();
        this.reapply();
        this.toast('All saves deleted from this browser. Survey files are unchanged.');
      }),
    );
  }
}
