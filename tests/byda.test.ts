import { describe, expect, it } from 'vitest';
import { BydaError, SmarterWxClient, errorDetail, type Enquiry } from '../src/byda/client';
import { addMonths, autoRenewLimit, boxShape, checkBox, coverage, enquiryBody, validateForm, validity, type LodgeForm } from '../src/byda/coverage';
import { toLonLat } from '../src/geo/crs';

const CRS = 'EPSG:7855';
type XY = [number, number];
const E = 312_079;
const N = 5_814_407;
const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const box = rect(E - 5, N - 2, E + 5, N + 2);
const shapeOf = (ring: XY[]) => ({ type: 'Polygon' as const, coordinates: [ring.map((p) => toLonLat(CRS, p))] });

describe('BYDA coverage', () => {
  it('a job site enclosing the box covers it all', () => {
    expect(coverage(box, shapeOf(rect(E - 50, N - 50, E + 50, N + 50)), CRS)).toBe('full');
  });
  it('a job site drawn exactly on the box covers it all', () => {
    expect(coverage(box, shapeOf(box), CRS)).toBe('full');
  });
  it('overlapping only part of the box is partial', () => {
    expect(coverage(box, shapeOf(rect(E, N - 50, E + 50, N + 50)), CRS)).toBe('partial');
  });
  it('a job site wholly inside the box is partial', () => {
    expect(coverage(box, shapeOf(rect(E - 1, N - 1, E + 1, N + 1)), CRS)).toBe('partial');
  });
  it('elsewhere is none; a hole over the box is not covered', () => {
    expect(coverage(box, shapeOf(rect(E + 100, N, E + 200, N + 50)), CRS)).toBe('none');
    const withHole = { type: 'Polygon' as const, coordinates: [...shapeOf(rect(E - 50, N - 50, E + 50, N + 50)).coordinates, ...shapeOf(rect(E - 1, N - 1, E + 1, N + 1)).coordinates] };
    expect(coverage(box, withHole, CRS)).toBe('full');
    const holeOverEdge = { type: 'Polygon' as const, coordinates: [...shapeOf(rect(E - 50, N - 50, E + 50, N + 50)).coordinates, ...shapeOf(rect(E + 3, N - 10, E + 10, N + 10)).coordinates] };
    expect(coverage(box, holeOverEdge, CRS)).toBe('partial');
  });
  it('multipolygons: one part covering is enough; no shape is none', () => {
    const multi = { type: 'MultiPolygon' as const, coordinates: [shapeOf(rect(E + 100, N, E + 200, N + 50)).coordinates, shapeOf(rect(E - 20, N - 20, E + 20, N + 20)).coordinates] };
    expect(coverage(box, multi, CRS)).toBe('full');
    expect(coverage(box, null, CRS)).toBe('none');
  });
});

describe('BYDA validity (lodged + 28 days, or auto-renew)', () => {
  it('valid for 28 days after lodgement, through the last day', () => {
    const v = validity({ id: 1, createdAt: '2026-12-01T03:00:00Z' }, '2026-12-16');
    expect(v).toMatchObject({ lodged: '2026-12-01', validUntil: '2026-12-29', valid: true, daysLeft: 13, autoRenewUntil: null });
    expect(validity({ id: 1, createdAt: '2026-12-01' }, '2026-12-29')).toMatchObject({ valid: true, daysLeft: 0 });
    expect(validity({ id: 1, createdAt: '2026-12-01' }, '2026-12-30')).toMatchObject({ valid: false, daysLeft: -1 });
  });
  it('auto-renew extends it; an earlier auto-renew date does not shorten it', () => {
    expect(validity({ id: 1, createdAt: '2026-10-01', autoRenewUntil: '2027-03-01' }, '2026-12-16')).toMatchObject({ validUntil: '2027-03-01', autoRenewUntil: '2027-03-01', valid: true });
    expect(validity({ id: 1, createdAt: '2026-12-01', autoRenewUntil: '2026-12-10' }, '2026-12-16')).toMatchObject({ validUntil: '2026-12-29', autoRenewUntil: null });
  });
  it('checkBox lists valid full cover first and drops enquiries elsewhere', () => {
    const big = shapeOf(rect(E - 50, N - 50, E + 50, N + 50));
    const enqs: Enquiry[] = [
      { id: 'old', createdAt: '2026-10-01', shape: big },
      { id: 'part', createdAt: '2026-12-10', shape: shapeOf(rect(E, N - 50, E + 50, N + 50)) },
      { id: 'away', createdAt: '2026-12-10', shape: shapeOf(rect(E + 100, N, E + 200, N + 50)) },
      { id: 'good', createdAt: '2026-12-05', shape: big },
      { id: 'better', createdAt: '2026-12-12', shape: big },
    ];
    expect(checkBox(box, enqs, CRS, '2026-12-16').map((c) => c.enquiry.id)).toEqual(['better', 'good', 'part', 'old']);
  });
});

describe('BYDA lodging', () => {
  const form = (o: Partial<LodgeForm> = {}): LodgeForm => ({
    isPlanningJob: false, activityTypes: ['MANUAL_EXCAVATION'], digStartAt: '2026-12-16', digEndAt: '2027-01-10',
    locationTypes: ['Road Reserve'], locationsInRoad: ['Footpath'], line1: '1 Station St', locality: 'Ormond', state: 'VIC', postcode: '3204',
    otherAuthorityName: '', userReference: 'Box 1', notes: '', autoRenewUntil: '', ...o,
  });
  it('the box goes as a closed, anticlockwise lon/lat polygon with a bbox', () => {
    const s = boxShape([...box].reverse(), CRS);
    const ring = s.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    let a = 0;
    for (let i = 1; i < ring.length; i++) a += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
    expect(a).toBeGreaterThan(0);
    expect(ring[0][0]).toBeGreaterThan(144);
    expect(ring[0][0]).toBeLessThan(146);
    expect(ring[0][1]).toBeLessThan(-37);
    expect(s.bbox![0]).toBeLessThan(s.bbox![2]);
    expect(coverage(box, s, CRS)).toBe('full');
  });
  it('checks the form before sending', () => {
    expect(validateForm(form(), box, '2026-12-16')).toEqual({});
    const e = validateForm(form({ activityTypes: [], digStartAt: '2026-12-15', digEndAt: '2026-12-01', locationsInRoad: [], postcode: '32', line1: ' ', autoRenewUntil: '2027-01-05' }), box, '2026-12-16');
    expect(Object.keys(e).sort()).toEqual(['activityTypes', 'autoRenewUntil', 'digEndAt', 'digStartAt', 'line1', 'locationsInRoad', 'postcode']);
    expect(validateForm(form({ locationTypes: ['Private'], locationsInRoad: [] }), box, '2026-12-16')).toEqual({});
  });
  it('auto-renew runs to the job end or 6 months at most', () => {
    expect(autoRenewLimit({ digEndAt: '2027-01-10' }, '2026-12-16')).toBeNull();
    expect(autoRenewLimit({ digEndAt: '2027-03-01' }, '2026-12-16')).toBe('2027-03-01');
    expect(autoRenewLimit({ digEndAt: '2028-01-01' }, '2026-12-16')).toBe('2027-06-16');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(validateForm(form({ digEndAt: '2027-12-01', autoRenewUntil: '2027-07-01' }), box, '2026-12-16').autoRenewUntil).toMatch(/16 June? 2027/);
  });
  it('builds the Direct lodgement body', () => {
    const b = enquiryBody(form({ locationTypes: ['Private', 'Road Reserve'], locationsInRoad: ['Footpath', 'Road'], notes: '  ' }), boxShape(box, CRS), true, 'Australia/Melbourne');
    expect(b).toMatchObject({ source: 'API', isDryRun: true, isPlanningJob: false, locationTypes: ['Road Reserve', 'Private'], locationsInRoad: ['Road', 'Footpath'], userReference: 'Box 1', userTimezone: 'Australia/Melbourne', Address: { line1: '1 Station St', locality: 'Ormond', state: 'VIC', postcode: '3204' } });
    expect(b).not.toHaveProperty('notes');
    expect(enquiryBody(form({ locationTypes: ['Private'] }), boxShape(box, CRS), false)).not.toHaveProperty('locationsInRoad');
  });
});

describe('SmarterWX client', () => {
  type Call = { url: string; init: RequestInit };
  const json = (status: number, body: unknown) => new Response(body === undefined ? '' : JSON.stringify(body), { status });
  function fake(handler: (c: Call, n: number) => Response) {
    const calls: Call[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const c = { url, init };
      calls.push(c);
      return handler(c, calls.length);
    }) as unknown as typeof fetch;
    return { f, calls };
  }

  it('signs in with the API key and sends the token; works out Bearer if needed', async () => {
    const { f, calls } = fake((c) => {
      if (c.url.endsWith('/auth/tokens')) return json(200, { access_token: 'tok123456789012345678901' });
      const h = (c.init.headers as Record<string, string>).Authorization;
      return h === 'Bearer tok123456789012345678901' ? json(200, { Info: {}, Enquiries: [{ id: 7 }] }) : json(401, { message: 'Unauthorized' });
    });
    const c = new SmarterWxClient(f, 'https://x/api');
    await c.signIn({ clientId: ' id ', clientSecret: 'sec ' });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ clientId: 'id', clientSecret: 'sec' });
    expect((await c.enquiries('2026-06-01')).map((e) => e.id)).toEqual([7]);
    const q = new URL(calls[2].url).searchParams;
    expect(q.get('filter')).toBe('digStartAfter:2026-06-01');
    expect(q.get('returnGeometry')).toBe('true');
    await c.enquiries('2026-06-01');
    expect((calls[3].init.headers as Record<string, string>).Authorization).toBe('Bearer tok123456789012345678901');
  });

  it('pages through enquiries', async () => {
    const { f } = fake((c) => {
      if (c.url.endsWith('/auth/tokens')) return json(200, { access_token: 'tok' });
      const off = Number(new URL(c.url).searchParams.get('offset'));
      return json(200, { Enquiries: off < 4 ? [{ id: off }, { id: off + 1 }] : [{ id: off }] });
    });
    const c = new SmarterWxClient(f, 'https://x/api');
    await c.signIn({ clientId: 'a', clientSecret: 'b' });
    expect((await c.enquiries('2026-06-01', 2)).map((e) => e.id)).toEqual([0, 1, 2, 3, 4]);
  });

  it('a wrong key or unapproved account is reported, and the key forgotten', async () => {
    const { f } = fake(() => json(401, { message: 'Invalid client' }));
    const c = new SmarterWxClient(f, 'https://x/api');
    await expect(c.signIn({ clientId: 'a', clientSecret: 'b' })).rejects.toMatchObject({ kind: 'unauthorised', detail: 'Invalid client' });
    expect(c.signedIn).toBe(false);
  });

  it('signs in again when the token expires', async () => {
    let tokens = 0;
    const { f } = fake((c) => {
      if (c.url.endsWith('/auth/tokens')) return json(200, { access_token: `t${++tokens}` });
      const h = (c.init.headers as Record<string, string>).Authorization;
      return h === 't2' ? json(200, []) : json(401, {});
    });
    const c = new SmarterWxClient(f, 'https://x/api');
    await c.signIn({ clientId: 'a', clientSecret: 'b' });
    expect(await c.activityTypes(false)).toEqual([]);
    expect(tokens).toBe(2);
  });

  it('reports lodgement errors, no credits, and an unreachable server', async () => {
    const { f } = fake((c) => {
      if (c.url.endsWith('/auth/tokens')) return json(200, { access_token: 'tok' });
      if (c.url.endsWith('/enquiries')) return json(400, { errors: [{ field: 'Address.postcode', message: 'does not match the job site' }] });
      return json(403, { message: 'no available CREATE_ENQUIRY transactions' });
    });
    const c = new SmarterWxClient(f, 'https://x/api');
    await c.signIn({ clientId: 'a', clientSecret: 'b' });
    await expect(c.lodge({} as never)).rejects.toMatchObject({ kind: 'invalid', detail: 'Address.postcode: does not match the job site' });
    await expect(c.activityTypes(true)).rejects.toMatchObject({ kind: 'no-credits' });
    const down = new SmarterWxClient((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch, 'https://x/api');
    const err = await down.signIn({ clientId: 'a', clientSecret: 'b' }).catch((e) => e);
    expect(err).toBeInstanceOf(BydaError);
    expect(err.kind).toBe('unreachable');
    expect(errorDetail({ message: 'm', errors: { postcode: ['bad'] } })).toBe('m · postcode: bad');
  });
});
