/**
 * SmarterWX (Before You Dig Australia) REST API client.
 *
 * Documented at https://help.byda.com.au/article/api-integration/ and
 * https://help.byda.com.au/article/automating-enquiry-lodgement/:
 *  - POST /community/auth/tokens {clientId, clientSecret} → {access_token}; the token goes in the
 *    Authorization header of every later call.
 *  - GET /enquiries (filter, limit, offset, order, fields, include, returnGeometry) → {Info, Enquiries}
 *  - POST /enquiries (Direct lodgement; isDryRun validates without lodging or using a credit)
 *  - GET /system/domains/{ENQ_ACT_EXCAVATE | ENQ_ACT_DESIGN} → [{code, label, sequence}]
 *
 * API access must be approved by BYDA for the user's email or domain; each user generates their own
 * API key (Client ID + Client Secret) under Developer tools → API keys in SmarterWX. Credentials are
 * held in memory only, never saved.
 */
import type { PolygonGeometry } from './coverage';

export const SMARTERWX_API = 'https://smarterwx.byda.com.au/api';

export interface ApiKey {
  clientId: string;
  clientSecret: string;
}

export interface EnquiryAddress {
  line1?: string;
  line2?: string;
  locality?: string;
  state?: string;
  country?: string;
  postcode?: string;
}

/** An enquiry as returned by GET /enquiries (only the fields the app uses). */
export interface Enquiry {
  id: number | string;
  userReference?: string | null;
  digStartAt?: string | null;
  digEndAt?: string | null;
  createdAt?: string | null;
  autoRenewUntil?: string | null;
  isPlanningJob?: boolean;
  shape?: PolygonGeometry | { type: 'MultiPolygon'; coordinates: number[][][][] } | null;
  Address?: EnquiryAddress | null;
}

export interface ActivityType {
  code: string;
  label: string;
  sequence?: number;
}

/** The body of POST /enquiries for Direct lodgement. */
export interface EnquiryBody {
  userReference?: string;
  digStartAt: string;
  digEndAt: string;
  shape: PolygonGeometry;
  isPlanningJob: boolean;
  activityTypes: string[];
  otherAuthorityName?: string;
  notes?: string;
  locationTypes: string[];
  locationsInRoad?: string[];
  source: 'API';
  Address: EnquiryAddress;
  autoRenewUntil?: string;
  userTimezone?: string;
  isDryRun?: boolean;
}

export type BydaErrorKind = 'unreachable' | 'unauthorised' | 'no-credits' | 'invalid' | 'rate-limited' | 'server';

export class BydaError extends Error {
  constructor(
    readonly kind: BydaErrorKind,
    message: string,
    readonly status?: number,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** A readable message from an error response body (whatever shape SmarterWX uses). */
export function errorDetail(body: unknown): string {
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 500);
  if (typeof body !== 'object') return String(body);
  const o = body as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of ['message', 'Message', 'error', 'error_description', 'detail', 'title']) {
    if (typeof o[k] === 'string' && o[k]) parts.push(o[k] as string);
  }
  for (const k of ['errors', 'Errors', 'details', 'validationErrors']) {
    const v = o[k];
    if (Array.isArray(v)) {
      for (const e of v) {
        if (typeof e === 'string') parts.push(e);
        else if (e && typeof e === 'object') {
          const r = e as Record<string, unknown>;
          const field = r.field ?? r.path ?? r.property ?? r.instancePath ?? r.dataPath;
          const msg = r.message ?? r.msg ?? r.error;
          if (msg) parts.push(field ? `${String(field).replace(/^[./]/, '')}: ${String(msg)}` : String(msg));
        }
      }
    } else if (v && typeof v === 'object') {
      for (const [field, msg] of Object.entries(v)) parts.push(`${field}: ${Array.isArray(msg) ? msg.join(', ') : String(msg)}`);
    }
  }
  return [...new Set(parts)].join(' · ') || JSON.stringify(body).slice(0, 500);
}

function tokenFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return typeof body === 'string' && body.length > 20 ? body : null;
  const o = body as Record<string, unknown>;
  for (const k of ['access_token', 'accessToken', 'AccessToken', 'token', 'id_token', 'IdToken']) {
    if (typeof o[k] === 'string' && o[k]) return o[k] as string;
  }
  for (const k of ['data', 'AuthenticationResult', 'result']) {
    const t = o[k] ? tokenFrom(o[k]) : null;
    if (t) return t;
  }
  return null;
}

const UNREACHABLE =
  "Couldn't reach SmarterWX. Either the internet connection is down, or SmarterWX doesn't accept requests from this web app (a browser security setting called CORS).";

export class SmarterWxClient {
  private key: ApiKey | null = null;
  private token: string | null = null;
  /** Whether the token is sent as "Bearer <token>" (the docs don't say; worked out on first use). */
  private bearer: boolean | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    readonly base = SMARTERWX_API,
  ) {}

  get signedIn(): boolean {
    return this.token !== null;
  }

  /** Forget the API key and token (this session's only copy). */
  signOut(): void {
    this.key = null;
    this.token = null;
    this.bearer = null;
  }

  async signIn(key: ApiKey): Promise<void> {
    const clientId = key.clientId.trim();
    const clientSecret = key.clientSecret.trim();
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/community/auth/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ clientId, clientSecret }),
      });
    } catch {
      throw new BydaError('unreachable', UNREACHABLE);
    }
    const body = await readBody(res);
    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new BydaError(
          'unauthorised',
          'SmarterWX did not accept this API key. Check the Client ID and Client Secret, and that BYDA has approved your account for API access.',
          res.status,
          errorDetail(body),
        );
      }
      throw failure(res.status, body);
    }
    const token = tokenFrom(body);
    if (!token) throw new BydaError('server', 'SmarterWX signed in but sent no access token.', res.status, errorDetail(body));
    this.key = { clientId, clientSecret };
    this.token = token;
    this.bearer = null;
  }

  /** Enquiries visible to this API key, with their outlines, newest first. */
  async enquiries(digStartAfter: string, pageSize = 1000, maxPages = 5): Promise<Enquiry[]> {
    const out: Enquiry[] = [];
    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({
        filter: `digStartAfter:${digStartAfter}`,
        limit: String(pageSize),
        offset: String(page * pageSize),
        order: '-createdAt',
        fields: '*',
        include: 'Address',
        returnGeometry: 'true',
      });
      const body = (await this.call('GET', `/enquiries?${q}`)) as { Enquiries?: Enquiry[]; enquiries?: Enquiry[] } | Enquiry[] | null;
      const list = Array.isArray(body) ? body : (body?.Enquiries ?? body?.enquiries ?? []);
      out.push(...list);
      if (list.length < pageSize) break;
    }
    return out;
  }

  async activityTypes(planning: boolean): Promise<ActivityType[]> {
    const body = await this.call('GET', `/system/domains/${planning ? 'ENQ_ACT_DESIGN' : 'ENQ_ACT_EXCAVATE'}`);
    const list = (Array.isArray(body) ? body : []) as ActivityType[];
    return list.filter((a) => a && a.code).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  }

  /** Lodge an enquiry (Direct). With isDryRun it's only validated: nothing is lodged and no credit used. */
  async lodge(body: EnquiryBody): Promise<Enquiry> {
    return (await this.call('POST', '/enquiries', body)) as Enquiry;
  }

  private async call(method: string, path: string, json?: unknown): Promise<unknown> {
    if (!this.token || !this.key) throw new BydaError('unauthorised', 'Sign in to SmarterWX first.');
    let res = await this.send(method, path, json, this.bearer ?? false);
    if (res.status === 401 && this.bearer === null) {
      // The docs don't say whether the header is the bare token or "Bearer <token>": try the other.
      res = await this.send(method, path, json, true);
      if (res.status !== 401) this.bearer = true;
    } else if (res.ok) this.bearer ??= false;
    if (res.status === 401) {
      // Tokens are short-lived: sign in again once with the same key.
      try {
        await this.signIn(this.key);
        res = await this.send(method, path, json, this.bearer ?? false);
        if (res.status === 401 && this.bearer === null) {
          res = await this.send(method, path, json, true);
          if (res.status !== 401) this.bearer = true;
        }
      } catch (e) {
        if (e instanceof BydaError && e.kind === 'unauthorised') this.token = null;
        throw e;
      }
    }
    const body = await readBody(res);
    if (!res.ok) {
      if (res.status === 401) this.token = null;
      throw failure(res.status, body);
    }
    return body;
  }

  private async send(method: string, path: string, json: unknown, bearer: boolean): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: bearer ? `Bearer ${this.token}` : this.token!,
          ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: json === undefined ? undefined : JSON.stringify(json),
      });
    } catch {
      throw new BydaError('unreachable', UNREACHABLE);
    }
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function failure(status: number, body: unknown): BydaError {
  const detail = errorDetail(body);
  if (status === 401) return new BydaError('unauthorised', 'SmarterWX refused access. BYDA may not have approved your account for API access, or the API key was deleted.', status, detail);
  if (status === 403) return new BydaError('no-credits', 'SmarterWX refused: your account may have no API enquiry credits left, or lacks permission for this.', status, detail);
  if (status === 429) return new BydaError('rate-limited', 'Too many requests to SmarterWX. Wait a few minutes and try again.', status, detail);
  if (status === 400 || status === 422) return new BydaError('invalid', 'SmarterWX rejected the enquiry details.', status, detail);
  return new BydaError('server', `SmarterWX error (HTTP ${status}).`, status, detail);
}
