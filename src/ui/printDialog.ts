/** Printout dialog: choose services / overheads plan, generate the A3 PDFs and download them. */
import type { ExcavationBox } from '../map/boxTool';
import type { PlanKind, PrintoutResult } from '../print/printout';
import { fitsOnSheet, rowsForPlan } from '../print/planRules';
import type { ScheduleRow } from '../services/scheduleModel';
import { esc } from './panels';
import { INSERT_RL } from '../print/callouts';

export class PrintDialog {
  private dialog: HTMLDialogElement;
  private urls: string[] = [];

  constructor(
    private getBox: (id: number) => { box: ExcavationBox; rows: ScheduleRow[] } | null,
    private rotation: () => number,
    private generate: (kind: PlanKind, box: ExcavationBox, rows: ScheduleRow[], stage: (s: string) => void) => Promise<PrintoutResult>,
  ) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'services-dialog print-dialog';
    document.body.appendChild(this.dialog);
    this.dialog.addEventListener('close', () => this.revoke());
  }

  open(boxId: number): void {
    const data = this.getBox(boxId);
    if (!data) return;
    const { box, rows } = data;
    const oh = rowsForPlan(rows, 'overheads');
    const fit = fitsOnSheet(box.ring, this.rotation());
    this.dialog.innerHTML = `
      <form method="dialog" class="dlg-head"><h2>A3 printout: ${esc(box.name)}</h2><button class="btn small" value="close">✕</button></form>
      <div class="dlg-body print-body">
        ${fit.fits ? '' : `<p class="svc-unknown">⚠ The box is bigger than one A3 sheet at 1:300, so parts of it will be cut off. Try Align to box, or split the box.</p>`}
        <label class="check"><input type="checkbox" class="pk-services" checked /> Services plan</label>
        <label class="check"><input type="checkbox" class="pk-overheads" ${oh.length ? 'checked' : 'disabled'} /> Overheads plan${oh.length ? '' : ' <span class="muted">(none within 10 m)</span>'}</label>
        <div class="box-actions"><button type="button" class="btn primary pk-go">Create PDF${oh.length ? 's' : ''}</button></div>
        <div class="pk-status muted"></div>
        <div class="pk-results"></div>
      </div>`;
    this.dialog.querySelector('.pk-go')!.addEventListener('click', () => this.run(box, rows));
    if (!this.dialog.open) this.dialog.showModal();
  }

  private async run(box: ExcavationBox, rows: ScheduleRow[]): Promise<void> {
    const go = this.dialog.querySelector<HTMLButtonElement>('.pk-go')!;
    const status = this.dialog.querySelector<HTMLElement>('.pk-status')!;
    const results = this.dialog.querySelector<HTMLElement>('.pk-results')!;
    const kinds: PlanKind[] = [];
    if (this.dialog.querySelector<HTMLInputElement>('.pk-services')!.checked) kinds.push('services');
    if (this.dialog.querySelector<HTMLInputElement>('.pk-overheads')!.checked) kinds.push('overheads');
    if (!kinds.length) return;
    go.disabled = true;
    this.revoke();
    results.innerHTML = '';
    try {
      for (const kind of kinds) {
        const res = await this.generate(kind, box, rows, (s) => (status.textContent = `${kind === 'overheads' ? 'Overheads' : 'Services'} plan: ${s}`));
        const url = URL.createObjectURL(new Blob([res.bytes as BlobPart], { type: 'application/pdf' }));
        this.urls.push(url);
        const crowded = res.callouts.filter((c) => c.crowded).length;
        const noRl = res.callouts.filter((c) => c.missingRl).length;
        const toComplete = res.callouts.filter((c) => c.needsService || c.needsSurface).length;
        const notes = [
          `${res.callouts.length} callout${res.callouts.length === 1 ? '' : 's'}`,
          toComplete ? `<span class="svc-unknown">${toComplete} to complete (highlighted yellow)</span>` : '',
          noRl ? `<span class="svc-unknown">${noRl} without an RL (shown as ${INSERT_RL})</span>` : '',
          crowded ? `<span class="svc-unknown">${crowded} placed in a crowded spot: tidy them in your PDF editor</span>` : '',
          res.tilesFailed ? `<span class="svc-unknown">${res.tilesFailed} imagery tiles failed to load</span>` : '',
          res.timedOut ? '<span class="svc-unknown">imagery was still loading when the page was made</span>' : '',
          `${(res.bytes.length / 1e6).toFixed(1)} MB`,
        ].filter(Boolean);
        results.insertAdjacentHTML(
          'beforeend',
          `<div class="pk-result"><a class="btn primary" href="${url}" download="${esc(res.fileName)}">⬇ ${esc(res.fileName)}</a>
           <a class="btn small" href="${url}" target="_blank" rel="noopener">Open</a><div class="muted">${notes.join(' · ')}</div></div>`,
        );
      }
      status.textContent = 'Done.';
    } catch (err) {
      console.error(err);
      status.innerHTML = `<span class="error">Could not create the printout: ${esc((err as Error).message)}</span>`;
    } finally {
      go.disabled = false;
    }
  }

  private revoke() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
  }
}
