import TileLayer from 'ol/layer/Tile';
import XYZ from 'ol/source/XYZ';
import TileGrid from 'ol/tilegrid/TileGrid';

/**
 * Background imagery.
 *
 * The project's own aerial captures are listed in a manifest, public/imagery/imagery.json, so a new
 * capture is added without changing app code: cut it into tiles with scripts/tile_site_imagery.py
 * (which also adds it to the manifest), commit, and the app picks it up on the next load.
 *
 * Each capture is a tile pyramid in GDA2020 / MGA zone 55 (no reprojection): 512 px JPEG tiles at
 * {z}/{y}/{x}.jpg (libvips "google" layout: level 0 is the whole image in one tile, maxZoom the full
 * resolution, padded with black past the image's right and bottom edges). Wholly black tiles
 * (outside the flight area) aren't stored; the capture's tiles.json lists the ones that are, so no
 * missing tile is requested. A capture's `url` may point elsewhere (another site or storage bucket)
 * so the tiles don't have to live in this repo.
 *
 * Menu ids: "site" = the latest capture (follows new captures), "site:<id>" = one capture,
 * "esri-imagery", "none".
 */
export type BasemapId = string;

export interface ImageryCapture {
  /** Folder-safe id, normally the capture date (YYYY-MM-DD). */
  id: string;
  /** Capture date, YYYY-MM-DD. */
  date: string;
  /** Who flew it / the dataset name, for the attribution. */
  source?: string;
  /** Tile folder: relative to imagery.json, or an absolute https:// URL. Ends with "/". */
  url: string;
  width: number;
  height: number;
  /** Pixel size, m. */
  pixel: number;
  /** Top-left corner of the top-left pixel (MGA zone 55). */
  left: number;
  top: number;
  tileSize: number;
  maxZoom: number;
}

export interface ImageryManifest {
  /** Capture shown for "Site imagery (latest)"; the newest date if not set. */
  default?: string;
  captures: ImageryCapture[];
}

/** Where the manifest is, relative to the app. */
export const MANIFEST_PATH = 'imagery/imagery.json';

/** The imagery shown unless the user picks another. */
export const DEFAULT_BASEMAP: BasemapId = 'site';

const ESRI = { id: 'esri-imagery', label: 'Esri World Imagery' };
const NONE = { id: 'none', label: 'None (dark background)' };

let manifest: { captures: (ImageryCapture & { base: string })[]; latest: string | null } = { captures: [], latest: null };
let manifestLoading: Promise<void> | null = null;
let manifestError: string | null = null;

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** The usable captures of a manifest, with problems reported (bad entries are skipped). */
export function parseManifest(raw: unknown, manifestUrl: string): { captures: (ImageryCapture & { base: string })[]; latest: string | null; problems: string[] } {
  const problems: string[] = [];
  const list = raw && typeof raw === 'object' && Array.isArray((raw as ImageryManifest).captures) ? (raw as ImageryManifest).captures : null;
  if (!list) return { captures: [], latest: null, problems: ['imagery.json has no "captures" list'] };
  const seen = new Set<string>();
  const captures: (ImageryCapture & { base: string })[] = [];
  for (const c of list) {
    const id = c && typeof c.id === 'string' ? c.id : '';
    const bad = !id
      ? 'a capture has no id'
      : seen.has(id)
        ? `capture ${id} is listed twice`
        : !/^\d{4}-\d{2}-\d{2}$/.test(String(c.date))
          ? `capture ${id} has no date (YYYY-MM-DD)`
          : typeof c.url !== 'string' || !c.url
            ? `capture ${id} has no url`
            : ![c.width, c.height, c.pixel, c.left, c.top, c.tileSize, c.maxZoom].every(isNum) || c.pixel <= 0 || c.maxZoom < 0
              ? `capture ${id} is missing its size or position`
              : null;
    if (bad) {
      problems.push(bad);
      continue;
    }
    seen.add(id);
    const url = c.url.endsWith('/') ? c.url : `${c.url}/`;
    captures.push({ ...c, url, base: new URL(url, manifestUrl).href });
  }
  captures.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const wanted = (raw as ImageryManifest).default;
  const latest = captures.find((c) => c.id === wanted)?.id ?? captures[0]?.id ?? null;
  if (wanted && latest !== wanted) problems.push(`default capture ${wanted} isn't in the list`);
  return { captures, latest, problems };
}

/** Load the imagery manifest (once). Resolves even if it fails: then only Esri and None are offered. */
export function loadImagery(): Promise<void> {
  manifestLoading ??= (async () => {
    const url = new URL(`${import.meta.env.BASE_URL}${MANIFEST_PATH}`, location.href).href;
    try {
      // Revalidate, so a newly added capture shows on the next load.
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const parsed = parseManifest(await r.json(), url);
      manifest = parsed;
      if (parsed.problems.length) console.warn(`Imagery manifest: ${parsed.problems.join('; ')}`);
      if (!parsed.captures.length) manifestError = 'No site imagery is listed.';
    } catch (e) {
      manifestError = `The site imagery list couldn't be loaded (${(e as Error).message}).`;
      console.warn(manifestError);
    }
  })();
  return manifestLoading;
}

/** Why there's no site imagery, if there isn't. */
export function imageryProblem(): string | null {
  return manifestError;
}

function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The capture a menu id stands for ("site" = latest), or null. */
export function captureFor(id: BasemapId): (ImageryCapture & { base: string }) | null {
  const want = id === 'site' ? manifest.latest : id.startsWith('site:') ? id.slice(5) : null;
  return want ? (manifest.captures.find((c) => c.id === want) ?? null) : null;
}

/** Imagery menu: latest site capture (default), each capture when there are several, Esri, none. */
export function basemapOptions(): { id: BasemapId; label: string }[] {
  const latest = captureFor('site');
  const out: { id: BasemapId; label: string }[] = [];
  if (latest) out.push({ id: 'site', label: `Site imagery – latest (${formatDate(latest.date)})` });
  if (manifest.captures.length > 1) for (const c of manifest.captures) out.push({ id: `site:${c.id}`, label: `Site imagery – ${formatDate(c.date)}` });
  return [...out, ESRI, NONE];
}

/** A stored choice if it's still offered, otherwise the default (or Esri if there's no site imagery). */
export function resolveBasemap(stored: string | null | undefined): BasemapId {
  const ids = basemapOptions().map((o) => o.id);
  if (stored && ids.includes(stored)) return stored;
  return ids.includes(DEFAULT_BASEMAP) ? DEFAULT_BASEMAP : ESRI.id;
}

/** Extent of a capture in MGA zone 55: [minE, minN, maxE, maxN]. */
export function captureExtent(c: ImageryCapture): [number, number, number, number] {
  return [c.left, c.top - c.height * c.pixel, c.left + c.width * c.pixel, c.top];
}

/** Tiles that exist ("z/y/x") per capture, from its tiles.json; null = no list (request every tile). */
const tileLists = new Map<string, Promise<Set<string> | null>>();
/** The same lists once loaded, readable straight away (so a printout's map never starts without them). */
const loadedTileLists = new Map<string, Set<string> | null>();

function tileList(c: ImageryCapture & { base: string }): Promise<Set<string> | null> {
  let p = tileLists.get(c.base);
  if (!p) {
    p = fetch(`${c.base}tiles.json`)
      .then((r): Promise<Record<string, [number, number][]>> => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((index) => new Set(Object.entries(index).flatMap(([z, list]) => list.map(([y, x]) => `${z}/${y}/${x}`))))
      .catch((e) => {
        console.warn(`Imagery ${c.id}: no tiles.json (${(e as Error).message}); requesting every tile.`);
        return null;
      })
      .then((list) => {
        loadedTileLists.set(c.base, list);
        return list;
      });
    tileLists.set(c.base, p);
  }
  return p;
}

/** Resolves once the imagery for a menu id is ready to request tiles (manifest and tile list). */
export async function imageryReady(id: BasemapId): Promise<void> {
  await loadImagery();
  const c = captureFor(id);
  if (c) await tileList(c);
}

function captureSource(c: ImageryCapture & { base: string }): XYZ {
  const extent = captureExtent(c);
  const resolutions = Array.from({ length: c.maxZoom + 1 }, (_, z) => c.pixel * 2 ** (c.maxZoom - z));
  let tiles: Set<string> | null | undefined = loadedTileLists.has(c.base) ? loadedTileLists.get(c.base) : undefined;
  const source = new XYZ({
    projection: 'EPSG:7855',
    // Tiles from another site must allow CORS (GitHub Pages does), or printouts can't use them.
    crossOrigin: 'anonymous',
    tileGrid: new TileGrid({ origin: [c.left, c.top], resolutions, tileSize: c.tileSize, extent }),
    tileUrlFunction: ([z, x, y]) => {
      if (tiles === undefined) return undefined; // tile list still loading
      const k = `${z}/${y}/${x}`;
      // Only tiles that exist: the rest are outside the flight area (left dark).
      return tiles === null || tiles.has(k) ? `${c.base}${k}.jpg` : undefined;
    },
    attributions: `Site imagery: ${c.source ? `${c.source}, ` : ''}${formatDate(c.date)}`,
  });
  if (tiles === undefined) {
    void tileList(c).then((t) => {
      tiles = t;
      // A new key makes OpenLayers drop the empty tiles it made while the list was loading.
      source.setTileUrlFunction(source.getTileUrlFunction(), `${c.base}#listed`);
    });
  }
  return source;
}

/** Imagery layer for the map (and the printout), or null for none. */
export function createBasemapLayer(id: BasemapId, className?: string): TileLayer | null {
  const capture = captureFor(id);
  if (capture) return new TileLayer({ ...(className ? { className } : {}), source: captureSource(capture), extent: captureExtent(capture) });
  if (id === ESRI.id) {
    return new TileLayer({
      ...(className ? { className } : {}),
      source: new XYZ({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 19,
        crossOrigin: 'anonymous',
        attributions: 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      }),
    });
  }
  return null;
}

/** For tests: replace the loaded manifest. */
export function setManifestForTests(raw: unknown, manifestUrl = 'https://example.test/imagery/imagery.json'): void {
  const parsed = parseManifest(raw, manifestUrl);
  manifest = parsed;
  manifestLoading = Promise.resolve();
  manifestError = parsed.captures.length ? null : 'No site imagery is listed.';
}
