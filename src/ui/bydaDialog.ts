/**
 * BYDA dialog: for a box, check SmarterWX for a valid Before You Dig enquiry covering it, and lodge a
 * new one from the box when there isn't one. The API key is asked for when needed and kept in memory
 * for this session only.
 */
import type { ExcavationBox } from '../map/boxTool';
import { BydaError, SmarterWxClient, type ActivityType, type Enquiry } from '../byda/client';
import {
  LOCATIONS_IN_ROAD,
  LOCATION_TYPES,
  LOOKBACK_DAYS,
  PLAN_VALID_DAYS,
  STATES,
  addDays,
  autoRenewLimit,
  boxShape,
  checkBox,
  enquiryBody,
  formatDate,
  isoDate,
  validateForm,
  validity,
  type EnquiryCheck,
  type LodgeForm,
} from '../byda/coverage';
import { esc } from './panels';

/** Enquiries fetched within this long are reused (Check again refreshes). */
const CACHE_MS = 5 * 60_000;

export class BydaDialog {
  private dialog: HTMLDialogElement;
  private box: ExcavationBox | null = null;
  private cache: { at: number; list: Enquiry[] } | null = null;
  /** The last lodge form, reused for the next box this session (never saved). */
  private lastForm: LodgeForm | null = null;
  private activityCache = new Map<boolean, ActivityType[]>();
  private busy = false;

  constructor(
    private getBox: (id: number) => ExcavationBox | null,
    private crs: string,
    private toast: (m: string, isError?: boolean) => void,
    private client = new SmarterWxClient(),
    private today: () => string = () => isoDate(new Date()),
  ) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'services-dialog byda-dialog';
    document.body.appendChild(this.dialog);
  }

  open(boxId: number): void {
    this.box = this.getBox(boxId);
    if (!this.box) return;
    if (!this.dialog.open) this.dialog.showModal();
    if (this.client.signedIn) void this.check(false);
    else this.signInForm();
  }

  private frame(body: string, sub = ''): void {
    const signedIn = this.client.signedIn;
    this.dialog.innerHTML = `
      <form method="dialog" class="dlg-head"><h2>BYDA: ${esc(this.box?.name ?? '')}${sub ? ` <span class="muted">· ${sub}</span>` : ''}</h2>
        <div class="dlg-head-actions">${signedIn ? '<button type="button" class="btn small by-signout" title="Forget the API key for this session">Sign out</button>' : ''}<button class="btn small" value="close">✕</button></div></form>
      <div class="dlg-body byda-body">${body}</div>`;
    this.dialog.querySelector('.by-signout')?.addEventListener('click', () => {
      this.client.signOut();
      this.cache = null;
      this.toast('Signed out of SmarterWX');
      this.signInForm();
    });
  }

  private errorHtml(err: unknown): string {
    if (err instanceof BydaError) {
      return `<div class="byda-error"><b>${esc(err.message)}</b>${err.detail ? `<div class="mono">${esc(err.detail)}</div>` : ''}${
        err.kind === 'unreachable' ? '<div>If this keeps happening, SmarterWX is blocking the web app: the app will need a small relay server.</div>' : ''
      }</div>`;
    }
    console.error(err);
    return `<div class="byda-error"><b>Something went wrong.</b> <span class="mono">${esc(String(err))}</span></div>`;
  }

  // ---------- sign in ----------

  private signInForm(err?: unknown): void {
    this.frame(`
      <p>Sign in to SmarterWX with your <b>API key</b> to check Before You Dig enquiries. It's kept only until you close or reload the app, never saved.</p>
      <form class="byda-form by-signin">
        <label>Client ID<input name="clientId" type="text" autocomplete="username" required /></label>
        <label>Client Secret<input name="clientSecret" type="password" autocomplete="current-password" required /></label>
        ${err ? this.errorHtml(err) : ''}
        <div class="box-actions"><button class="btn primary by-signin-go">Sign in and check</button></div>
      </form>
      <details class="byda-help"><summary>Where do I get an API key?</summary>
        <ol>
          <li>BYDA must first approve your account (or your company's email domain) for API access: existing members ask through BYDA's <a href="https://www.byda.com.au/contact/existing-member-enquiry-form/" target="_blank" rel="noopener">member enquiry form</a>.</li>
          <li>In SmarterWX, open the user menu (top left), edit your profile and turn on <b>Developer tools</b>.</li>
          <li>Go to <b>Developer tools → API keys</b>, click <b>Generate API key</b>, and copy the Client ID and Client Secret (the secret is only shown once).</li>
        </ol>
        <p class="muted">Your normal SmarterWX username and password can't be used here. An API key acts as you, so treat it like a password; deleting it in SmarterWX revokes it.</p>
      </details>`);
    const form = this.dialog.querySelector<HTMLFormElement>('.by-signin')!;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (this.busy) return;
      const fd = new FormData(form);
      const clientId = String(fd.get('clientId') ?? '').trim();
      const clientSecret = String(fd.get('clientSecret') ?? '').trim();
      if (!clientId || !clientSecret) return;
      this.busy = true;
      form.querySelector<HTMLButtonElement>('.by-signin-go')!.disabled = true;
      form.querySelector<HTMLButtonElement>('.by-signin-go')!.textContent = 'Signing in…';
      try {
        await this.client.signIn({ clientId, clientSecret });
      } catch (err) {
        this.busy = false;
        return this.signInForm(err);
      }
      this.busy = false;
      void this.check(false);
    });
    form.querySelector('input')?.focus();
  }

  // ---------- check ----------

  private async check(refresh: boolean): Promise<void> {
    const box = this.box;
    if (!box || this.busy) return;
    this.frame('<p class="muted">Checking SmarterWX for enquiries covering this box…</p>');
    let list: Enquiry[];
    try {
      if (!refresh && this.cache && Date.now() - this.cache.at < CACHE_MS) list = this.cache.list;
      else {
        this.busy = true;
        list = await this.client.enquiries(addDays(this.today(), -LOOKBACK_DAYS));
        this.cache = { at: Date.now(), list };
      }
    } catch (err) {
      this.busy = false;
      if (!this.client.signedIn) return this.signInForm(err);
      this.frame(`${this.errorHtml(err)}<div class="box-actions"><button class="btn by-again">Try again</button></div>`);
      return this.bindAgain();
    }
    this.busy = false;
    if (this.box !== box) return;
    this.showResult(checkBox(box.ring, list, this.crs, this.today()), list.length);
  }

  private bindAgain(): void {
    this.dialog.querySelector('.by-again')?.addEventListener('click', () => void this.check(true));
  }

  private showResult(checks: EnquiryCheck[], searched: number): void {
    const covering = checks.filter((c) => c.coverage === 'full' && c.validity.valid);
    const others = checks.filter((c) => !(c.coverage === 'full' && c.validity.valid));
    const head = covering.length
      ? `<div class="byda-verdict ok">✓ Covered by a valid BYDA enquiry, valid until <b>${formatDate(covering[0].validity.validUntil!)}</b>${daysLeft(covering[0].validity.daysLeft)}.</div>`
      : `<div class="byda-verdict none">No valid BYDA enquiry covers this box.</div>`;
    this.frame(`
      ${head}
      ${covering.length ? `<table class="svc-table byda-table">${tableHead()}${covering.map(row).join('')}</table>` : ''}
      ${
        others.length
          ? `<details class="byda-others" ${covering.length ? '' : 'open'}><summary>${others.length} other enquir${others.length === 1 ? 'y' : 'ies'} touching the box (expired, or covering only part of it)</summary>
             <table class="svc-table byda-table">${tableHead()}${others.map(row).join('')}</table></details>`
          : ''
      }
      <p class="muted">Checked ${searched} enquir${searched === 1 ? 'y' : 'ies'} lodged in the last ${LOOKBACK_DAYS} days that your API key can see. Plans are taken as valid for ${PLAN_VALID_DAYS} days after lodgement (or until the auto-renew date); check the validity printed on each asset owner's plans.</p>
      <div class="box-actions">
        <button class="btn ${covering.length ? '' : 'primary'} by-new">Lodge a new enquiry…</button>
        <button class="btn by-again">Check again</button>
      </div>`);
    this.bindAgain();
    this.dialog.querySelector('.by-new')!.addEventListener('click', () => void this.lodgeForm());
  }

  // ---------- lodge ----------

  private defaults(): LodgeForm {
    const today = this.today();
    const base: LodgeForm = this.lastForm ?? {
      isPlanningJob: false,
      activityTypes: [],
      digStartAt: today,
      digEndAt: addDays(today, PLAN_VALID_DAYS),
      locationTypes: [],
      locationsInRoad: [],
      line1: '',
      locality: '',
      state: 'VIC',
      postcode: '',
      otherAuthorityName: '',
      userReference: '',
      notes: '',
      autoRenewUntil: '',
    };
    return {
      ...base,
      digStartAt: base.digStartAt < today ? today : base.digStartAt,
      digEndAt: base.digEndAt < today ? addDays(today, PLAN_VALID_DAYS) : base.digEndAt,
      userReference: this.box?.name ?? base.userReference,
      autoRenewUntil: '',
    };
  }

  private async lodgeForm(f: LodgeForm = this.defaults(), errors: Record<string, string> = {}, apiErr?: unknown): Promise<void> {
    const types = await this.activities(f.isPlanningJob);
    const today = this.today();
    const renewMax = autoRenewLimit(f, today);
    const err = (k: string) => (errors[k] ? `<div class="byda-field-error">${esc(errors[k])}</div>` : '');
    const chk = (name: string, value: string, on: boolean, label = value) =>
      `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''} /> ${esc(label)}</label>`;
    this.frame(
      `
      <p class="muted">The job site is the box outline. This lodges a real Before You Dig enquiry: asset owners will be sent the referral and reply by email.</p>
      ${errors.box ? `<div class="byda-error">${esc(errors.box)}</div>` : ''}
      <form class="byda-form by-lodge" novalidate>
        <fieldset><legend>Enquiry type</legend>
          <label class="check"><input type="radio" name="kind" value="excavation" ${f.isPlanningJob ? '' : 'checked'} /> Excavation</label>
          <label class="check"><input type="radio" name="kind" value="planning" ${f.isPlanningJob ? 'checked' : ''} /> Planning / design</label>
        </fieldset>
        <fieldset><legend>Activities</legend>
          ${types.list.length ? `<div class="byda-checks">${types.list.map((a) => chk('activity', a.code, f.activityTypes.includes(a.code), a.label || a.code)).join('')}</div>` : ''}
          ${types.error ? this.errorHtml(types.error) : ''}${err('activityTypes')}
        </fieldset>
        <div class="byda-grid">
          <label>Job start<input type="date" name="digStartAt" value="${esc(f.digStartAt)}" min="${today}" />${err('digStartAt')}</label>
          <label>Job end<input type="date" name="digEndAt" value="${esc(f.digEndAt)}" min="${today}" />${err('digEndAt')}</label>
          <label><span>Auto-renew until <span class="muted">(optional)</span></span><input type="date" name="autoRenewUntil" value="${esc(f.autoRenewUntil)}" ${renewMax ? `min="${addDays(today, PLAN_VALID_DAYS + 1)}" max="${renewMax}"` : 'disabled'} title="${renewMax ? `Resubmits the enquiry every 28 days until this date (latest ${formatDate(renewMax)})` : 'Only for jobs ending more than 28 days from today'}" />${err('autoRenewUntil')}</label>
        </div>
        <fieldset><legend>Where the work is</legend>
          <div class="byda-checks">${LOCATION_TYPES.map((t) => chk('locationType', t, f.locationTypes.includes(t), t === 'Private' ? 'Private property' : t)).join('')}</div>${err('locationTypes')}
          <div class="byda-checks by-inroad" ${f.locationTypes.includes('Road Reserve') ? '' : 'hidden'}><span class="muted">In the road reserve:</span>${LOCATIONS_IN_ROAD.map((t) => chk('inRoad', t, f.locationsInRoad.includes(t))).join('')}</div>${err('locationsInRoad')}
        </fieldset>
        <fieldset><legend>Job site address <span class="muted">(suburb, state and postcode must match the box)</span></legend>
          <label class="wide">Street, intersection or lot<input type="text" name="line1" value="${esc(f.line1)}" maxlength="200" />${err('line1')}</label>
          <div class="byda-grid">
            <label>Suburb / locality<input type="text" name="locality" value="${esc(f.locality)}" />${err('locality')}</label>
            <label>State<select name="state">${STATES.map((s) => `<option ${s === f.state ? 'selected' : ''}>${s}</option>`).join('')}</select>${err('state')}</label>
            <label>Postcode<input type="text" name="postcode" value="${esc(f.postcode)}" inputmode="numeric" maxlength="4" />${err('postcode')}</label>
          </div>
        </fieldset>
        <div class="byda-grid">
          <label><span>Working on behalf of <span class="muted">(optional)</span></span><input type="text" name="otherAuthorityName" value="${esc(f.otherAuthorityName)}" maxlength="100" />${err('otherAuthorityName')}</label>
          <label><span>Your reference <span class="muted">(optional)</span></span><input type="text" name="userReference" value="${esc(f.userReference)}" maxlength="100" />${err('userReference')}</label>
        </div>
        <label class="wide"><span>Notes for asset owners <span class="muted">(optional, 500 characters)</span></span><textarea name="notes" maxlength="500" rows="2">${esc(f.notes)}</textarea>${err('notes')}</label>
        ${apiErr ? this.errorHtml(apiErr) : ''}
        <div class="box-actions"><button class="btn primary by-lodge-go">Lodge enquiry</button><button type="button" class="btn by-back">Back</button></div>
      </form>`,
      'new enquiry',
    );
    const form = this.dialog.querySelector<HTMLFormElement>('.by-lodge')!;
    // A field's message goes once it's edited.
    const clear = (e: Event) => (e.target as HTMLElement).closest('label:not(.check), fieldset')?.querySelectorAll('.byda-field-error').forEach((m) => m.remove());
    form.addEventListener('input', clear);
    form.addEventListener('change', clear);
    // Switching type reloads the activity list; ticking Road Reserve shows where in the road.
    form.querySelectorAll<HTMLInputElement>('input[name="kind"]').forEach((r) =>
      r.addEventListener('change', () => void this.lodgeForm({ ...this.read(form), activityTypes: [] })),
    );
    form.querySelectorAll<HTMLInputElement>('input[name="locationType"]').forEach((c) =>
      c.addEventListener('change', () => {
        form.querySelector<HTMLElement>('.by-inroad')!.hidden = !this.read(form).locationTypes.includes('Road Reserve');
      }),
    );
    form.querySelector<HTMLInputElement>('input[name="digEndAt"]')!.addEventListener('change', () => {
      const r = form.querySelector<HTMLInputElement>('input[name="autoRenewUntil"]')!;
      const max = autoRenewLimit(this.read(form), this.today());
      r.disabled = !max;
      if (max) {
        r.max = max;
        r.min = addDays(this.today(), PLAN_VALID_DAYS + 1);
      } else r.value = '';
    });
    form.querySelector('.by-back')!.addEventListener('click', () => {
      this.lastForm = this.read(form);
      void this.check(false);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.lodge(this.read(form));
    });
  }

  private async activities(planning: boolean): Promise<{ list: ActivityType[]; error?: unknown }> {
    const cached = this.activityCache.get(planning);
    if (cached) return { list: cached };
    try {
      const list = await this.client.activityTypes(planning);
      if (list.length) this.activityCache.set(planning, list);
      return { list };
    } catch (error) {
      return { list: [], error };
    }
  }

  private read(form: HTMLFormElement): LodgeForm {
    const fd = new FormData(form);
    const s = (k: string) => String(fd.get(k) ?? '');
    return {
      isPlanningJob: s('kind') === 'planning',
      activityTypes: fd.getAll('activity').map(String),
      digStartAt: s('digStartAt'),
      digEndAt: s('digEndAt'),
      locationTypes: fd.getAll('locationType').map(String),
      locationsInRoad: fd.getAll('inRoad').map(String),
      line1: s('line1'),
      locality: s('locality'),
      state: s('state') || 'VIC',
      postcode: s('postcode'),
      otherAuthorityName: s('otherAuthorityName'),
      userReference: s('userReference'),
      notes: s('notes'),
      autoRenewUntil: form.querySelector<HTMLInputElement>('input[name="autoRenewUntil"]')?.disabled ? '' : s('autoRenewUntil'),
    };
  }

  private async lodge(f: LodgeForm): Promise<void> {
    const box = this.box;
    if (!box || this.busy) return;
    this.lastForm = f;
    const today = this.today();
    const errors = validateForm(f, box.ring, today);
    if (Object.keys(errors).length) return this.lodgeForm(f, errors);
    const go = this.dialog.querySelector<HTMLButtonElement>('.by-lodge-go');
    if (go) {
      go.disabled = true;
      go.textContent = 'Checking details…';
    }
    this.busy = true;
    const shape = boxShape(box.ring, this.crs);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let lodged: Enquiry;
    try {
      // Validate first (no enquiry lodged, no credit used), then lodge for real.
      await this.client.lodge(enquiryBody(f, shape, true, tz));
      if (go) go.textContent = 'Lodging…';
      lodged = await this.client.lodge(enquiryBody(f, shape, false, tz));
    } catch (err) {
      this.busy = false;
      if (!this.client.signedIn) return this.signInForm(err);
      return this.lodgeForm(f, {}, err);
    }
    this.busy = false;
    this.cache = null;
    const v = validity({ ...lodged, createdAt: lodged?.createdAt ?? new Date().toISOString(), autoRenewUntil: lodged?.autoRenewUntil ?? (f.autoRenewUntil || null) }, today);
    this.toast(`BYDA enquiry ${lodged?.id ?? ''} lodged`);
    this.frame(
      `<div class="byda-verdict ok">✓ Enquiry <b>${esc(String(lodged?.id ?? '(number not returned)'))}</b> lodged for ${esc(box.name)}.</div>
       <p>Asset owners will email their plans to the address on your SmarterWX account. Taken as valid until <b>${formatDate(v.validUntil!)}</b>${v.autoRenewUntil ? ' (auto-renews)' : ` (${PLAN_VALID_DAYS} days)`}.</p>
       <div class="box-actions"><button class="btn by-again">Check the box again</button></div>`,
      'lodged',
    );
    this.bindAgain();
  }
}

function daysLeft(n: number | null): string {
  if (n === null) return '';
  return n === 0 ? ' (last day)' : n > 0 ? ` (${n} day${n === 1 ? '' : 's'} left)` : '';
}

function tableHead(): string {
  return '<tr><th>Enquiry</th><th>Reference</th><th>Lodged</th><th>Valid until</th><th>Job dates</th><th>Covers box</th></tr>';
}

function row(c: EnquiryCheck): string {
  const e = c.enquiry;
  const v = c.validity;
  const until = v.validUntil
    ? `${formatDate(v.validUntil)}${v.autoRenewUntil ? ' <span class="muted">(auto-renew)</span>' : ''}${v.valid ? '' : ' <span class="svc-unknown">expired</span>'}`
    : '<span class="muted">unknown</span>';
  const job = [e.digStartAt, e.digEndAt].map((d) => (d ? formatDate(d.slice(0, 10)) : '?')).join(' – ');
  const addr = e.Address ? [e.Address.line1, e.Address.locality].filter(Boolean).join(', ') : '';
  return `<tr class="${v.valid && c.coverage === 'full' ? '' : 'muted'}">
    <td class="mono">${esc(String(e.id))}${addr ? `<div class="muted">${esc(addr)}</div>` : ''}</td>
    <td>${esc(e.userReference ?? '')}</td>
    <td>${v.lodged ? formatDate(v.lodged) : '?'}</td>
    <td>${until}</td>
    <td>${job}</td>
    <td>${c.coverage === 'full' ? 'All' : '<span class="svc-unknown">Part</span>'}</td></tr>`;
}
