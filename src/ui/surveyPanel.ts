/**
 * Surveys (left panel, v1.0.0): the survey folder's files as a ticklist. Utility surveys are ticked to
 * show them together; one feature survey (from the folder's "Feature survey" subfolder) can be picked
 * for depths. Ticks are remembered, so the same surveys load next visit; files changed since they were
 * last shown are marked "Updated" and reloaded.
 */
import {
  type DirHandle,
  type FolderFile,
  type Selection,
  chooseFolder,
  folderPermission,
  folderSupported,
  freshness,
  listFolder,
  loadSelection,
  rememberFolder,
  rememberedFolder,
  storeSelection,
} from '../survey/folder';
import { esc } from './panels';

export interface SurveyActions {
  /** File names of the utility surveys shown now. */
  shownUtility(): string[];
  shownFeature(): string | null;
  /** Show these utility surveys (replacing any of the same name), together with those shown. */
  open(files: File[]): Promise<void>;
  /** Stop showing these utility surveys. */
  remove(names: string[]): void;
  openFeature(file: File): Promise<void>;
  clearFeature(): void;
  toast(message: string, isError?: boolean): void;
}

type State = 'unsupported' | 'none' | 'prompt' | 'denied' | 'ready' | 'error';

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtSize = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export class SurveyPanel {
  private state: State = 'none';
  private dir: DirHandle | null = null;
  private files: FolderFile[] = [];
  private selection: Selection = loadSelection();
  /** Ticks in the list, not yet shown. */
  private ticks = new Set<string>(this.selection.utility);
  private featureTick: string | null = this.selection.feature;
  /** Last-modified time of each file when it was loaded ("kind:name"), to reload changed files. */
  private loaded = new Map<string, number>();
  private busy = false;
  private error = '';

  constructor(
    private el: HTMLElement,
    private actions: SurveyActions,
  ) {}

  /** On start: reopen the remembered folder, and show the remembered surveys if allowed without a click. */
  async init(): Promise<void> {
    if (!folderSupported()) {
      this.state = 'unsupported';
      return this.render();
    }
    this.dir = await rememberedFolder();
    if (!this.dir) {
      this.state = 'none';
      return this.render();
    }
    await this.connect(false);
  }

  /** Use a folder (from the picker, or a test). */
  async useFolder(dir: DirHandle): Promise<void> {
    this.dir = dir;
    try {
      await rememberFolder(dir);
    } catch {
      /* not remembered: works for this visit */
    }
    await this.connect(true, true);
  }

  /** The survey with this name was closed elsewhere (Layers ✕): untick it. */
  untick(name: string): void {
    this.ticks.delete(name);
    this.selection.utility = this.selection.utility.filter((n) => n !== name);
    this.loaded.delete(`utility:${name}`);
    storeSelection(this.selection);
    this.render();
  }

  /** The feature survey was removed elsewhere. */
  untickFeature(): void {
    if (this.selection.feature) this.loaded.delete(`feature:${this.selection.feature}`);
    this.featureTick = null;
    this.selection.feature = null;
    storeSelection(this.selection);
    this.render();
  }

  private async connect(ask: boolean, fresh = false): Promise<void> {
    if (!this.dir) return;
    let perm: PermissionState;
    try {
      perm = await folderPermission(this.dir, ask);
    } catch {
      perm = 'prompt';
    }
    if (perm !== 'granted') {
      this.state = perm === 'denied' ? 'denied' : 'prompt';
      return this.render();
    }
    await this.refresh(false);
    if (this.state !== 'ready') return;
    const updated = this.files.filter((f) => this.isTicked(f) && freshness(f, this.selection.seen) === 'updated');
    if (updated.length) this.actions.toast(`Updated since last shown: ${updated.map((f) => `${f.name} (${fmtDate(f.modified)})`).join(', ')}`);
    if (fresh && !this.ticks.size && !this.featureTick) return;
    if (this.ticks.size || this.featureTick) await this.apply();
  }

  /** Read the folder's file list again. */
  async refresh(render = true): Promise<void> {
    if (!this.dir) return;
    try {
      this.files = await listFolder(this.dir);
      this.state = 'ready';
      this.error = '';
      // Ticked files no longer in the folder are dropped.
      const names = new Set(this.files.filter((f) => f.kind === 'utility').map((f) => f.name));
      for (const t of [...this.ticks]) if (!names.has(t)) this.ticks.delete(t);
      if (this.featureTick && !this.files.some((f) => f.kind === 'feature' && f.name === this.featureTick)) this.featureTick = null;
    } catch (e) {
      this.state = 'error';
      this.error = (e as Error).message;
    }
    if (render) this.render();
    else this.render();
  }

  private isTicked(f: FolderFile): boolean {
    return f.kind === 'utility' ? this.ticks.has(f.name) : this.featureTick === f.name;
  }

  /** Whether the ticks (or a changed file) differ from what's shown. */
  private pending(): boolean {
    const shown = new Set(this.actions.shownUtility());
    const ticked = this.files.filter((f) => f.kind === 'utility' && this.ticks.has(f.name));
    if (ticked.length !== shown.size || ticked.some((f) => !shown.has(f.name))) return true;
    if (ticked.some((f) => this.loaded.get(`utility:${f.name}`) !== f.modified)) return true;
    const feat = this.files.find((f) => f.kind === 'feature' && f.name === this.featureTick) ?? null;
    if ((feat?.name ?? null) !== this.actions.shownFeature()) return true;
    return !!feat && this.loaded.get(`feature:${feat.name}`) !== feat.modified;
  }

  /** Show the ticked surveys: open new or changed ones, close unticked ones. */
  async apply(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await this.refresh(false);
      const utility = this.files.filter((f) => f.kind === 'utility' && this.ticks.has(f.name));
      const keep = new Set(utility.map((f) => f.name));
      const drop = this.actions.shownUtility().filter((n) => !keep.has(n));
      if (drop.length) this.actions.remove(drop);
      for (const n of drop) this.loaded.delete(`utility:${n}`);
      const shown = new Set(this.actions.shownUtility());
      const load = utility.filter((f) => !shown.has(f.name) || this.loaded.get(`utility:${f.name}`) !== f.modified);
      if (load.length) {
        const files: File[] = [];
        for (const f of load) files.push(await f.read());
        await this.actions.open(files);
      }
      const nowShown = new Set(this.actions.shownUtility());
      for (const f of load) if (nowShown.has(f.name)) this.loaded.set(`utility:${f.name}`, f.modified);
      const failed = load.filter((f) => !nowShown.has(f.name));
      for (const f of failed) this.ticks.delete(f.name);

      const feat = this.files.find((f) => f.kind === 'feature' && f.name === this.featureTick) ?? null;
      if (!feat) {
        if (this.actions.shownFeature()) this.actions.clearFeature();
      } else if (this.actions.shownFeature() !== feat.name || this.loaded.get(`feature:${feat.name}`) !== feat.modified) {
        await this.actions.openFeature(await feat.read());
        if (this.actions.shownFeature() === feat.name) this.loaded.set(`feature:${feat.name}`, feat.modified);
        else this.featureTick = null;
      }

      this.selection.utility = [...this.ticks];
      this.selection.feature = this.featureTick;
      for (const f of this.files) if (this.isTicked(f)) this.selection.seen[`${f.kind}:${f.name}`] = f.modified;
      storeSelection(this.selection);
    } catch (e) {
      this.actions.toast(`Couldn't read the survey folder: ${(e as Error).message}`, true);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private async choose(): Promise<void> {
    let dir: DirHandle | null;
    try {
      dir = await chooseFolder();
    } catch (e) {
      return this.actions.toast(`That folder can't be opened: ${(e as Error).message}. Choose the synced survey folder itself.`, true);
    }
    if (dir) await this.useFolder(dir);
  }

  private render(): void {
    const head = '<h2>Surveys</h2>';
    const setup = `<details class="sv-help"><summary>How to set up the survey folder</summary>
      <ol>
        <li>In the job's SharePoint survey folder, click <b>Sync</b> (or <b>Add shortcut to My files</b>), so it appears in File Explorer.</li>
        <li>Click <b>Choose survey folder…</b> and pick that folder.</li>
      </ol>
      <p>Utility surveys go in the folder itself; the feature survey in its <b>Feature survey</b> subfolder. Other subfolders (e.g. Superseded) are ignored. Files are read where they are: nothing is uploaded.</p></details>`;
    let body = '';
    switch (this.state) {
      case 'unsupported':
        body = `<div class="sv-msg">This browser can't open the survey folder. Please use <b>Microsoft Edge</b> or <b>Google Chrome</b>.</div>`;
        break;
      case 'none':
        body = `<p class="muted">Choose the survey folder (the job's SharePoint folder, synced to this computer) to list its surveys.</p>
          <div class="box-actions"><button type="button" class="btn primary sv-choose">Choose survey folder…</button></div>${setup}`;
        break;
      case 'prompt':
      case 'denied':
        body = `<div class="sv-folder">📁 <b>${esc(this.dir?.name ?? '')}</b></div>
          <p class="muted">${this.state === 'denied' ? 'Access to the folder was refused. Allow it to show the surveys.' : 'The browser needs your OK to read the survey folder this visit.'}</p>
          <div class="box-actions"><button type="button" class="btn primary sv-allow">Open surveys</button>
          <button type="button" class="link-btn sv-change">Change folder…</button></div>`;
        break;
      case 'error':
        body = `<div class="sv-folder">📁 <b>${esc(this.dir?.name ?? '')}</b></div>
          <div class="sv-msg">The folder can't be read (${esc(this.error)}). It may have been moved or unsynced.</div>
          <div class="box-actions"><button type="button" class="btn sv-refresh">Try again</button>
          <button type="button" class="btn primary sv-choose">Choose survey folder…</button></div>`;
        break;
      case 'ready': {
        const utility = this.files.filter((f) => f.kind === 'utility');
        const feature = this.files.filter((f) => f.kind === 'feature');
        const badge = (f: FolderFile) => {
          const fr = freshness(f, this.selection.seen);
          return fr === 'updated' ? '<span class="sv-badge upd">Updated</span>' : fr === 'new' ? '<span class="sv-badge">New</span>' : '';
        };
        const row = (f: FolderFile, input: string) =>
          `<label class="sv-file" title="${esc(f.name)}">${input}<span class="sv-name">${esc(f.name)}</span>${badge(f)}<span class="sv-meta">${fmtDate(f.modified)} · ${fmtSize(f.size)}</span></label>`;
        const shownN = this.actions.shownUtility().length;
        const pending = this.pending();
        body = `<div class="sv-folder">📁 <b>${esc(this.dir?.name ?? '')}</b>
            <span class="sv-links"><button type="button" class="link-btn sv-refresh" title="Look for new or changed files">Refresh</button>
            <button type="button" class="link-btn sv-change">Change folder…</button></span></div>
          <div class="sv-group">Utility surveys</div>
          <div class="sv-list">${
            utility.length
              ? utility.map((f) => row(f, `<input type="checkbox" class="sv-tick" value="${esc(f.name)}" ${this.ticks.has(f.name) ? 'checked' : ''} />`)).join('')
              : '<div class="muted">No surveys in this folder (.12daz, .12da, .dwg or .dxf).</div>'
          }</div>
          <div class="sv-group">Feature survey <span class="muted">(for depths)</span></div>
          <div class="sv-list">${
            feature.length
              ? `<label class="sv-file"><input type="radio" name="sv-feature" class="sv-feat" value="" ${this.featureTick ? '' : 'checked'} /><span class="sv-name muted">None</span></label>` +
                feature.map((f) => row(f, `<input type="radio" name="sv-feature" class="sv-feat" value="${esc(f.name)}" ${this.featureTick === f.name ? 'checked' : ''} />`)).join('')
              : '<div class="muted">None: put it in a <b>Feature survey</b> subfolder.</div>'
          }</div>
          <div class="box-actions"><button type="button" class="btn ${pending ? 'primary' : ''} sv-show" ${pending && !this.busy ? '' : 'disabled'}>${this.busy ? 'Loading…' : 'Show ticked surveys'}</button>
          <span class="muted">${shownN ? `${shownN} shown` : 'None shown'}</span></div>`;
        break;
      }
    }
    this.el.innerHTML = head + body;
    const on = (sel: string, ev: string, fn: (e: Event) => void) => this.el.querySelectorAll(sel).forEach((n) => n.addEventListener(ev, fn));
    on('.sv-choose', 'click', () => void this.choose());
    on('.sv-change', 'click', () => void this.choose());
    on('.sv-allow', 'click', () => void this.connect(true));
    on('.sv-refresh', 'click', () => void this.refresh());
    on('.sv-show', 'click', () => void this.apply());
    on('.sv-tick', 'change', (e) => {
      const i = e.target as HTMLInputElement;
      if (i.checked) this.ticks.add(i.value);
      else this.ticks.delete(i.value);
      this.render();
    });
    on('.sv-feat', 'change', (e) => {
      this.featureTick = (e.target as HTMLInputElement).value || null;
      this.render();
    });
  }
}
