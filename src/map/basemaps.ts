import TileLayer from 'ol/layer/Tile';
import XYZ from 'ol/source/XYZ';
import TileGrid from 'ol/tilegrid/TileGrid';

export type BasemapId = 'site' | 'esri-imagery' | 'none';

/**
 * The project's own aerial imagery of the site, served with the app as a tile pyramid.
 *
 * Source: SPA_AWP_10_MARS1, captured 4 Nov 2026, delivered as one JPEG (64,033 x 65,500 px) with a
 * world file, in GDA2020 / MGA zone 55, so it needs no reprojection. The tiles were cut with
 * scripts/tile_site_imagery.py (libvips, "google" layout): 512 px JPEG tiles at {z}/{y}/{x}.jpg,
 * level 0 being the whole image in one tile and SITE_IMAGERY.maxZoom the full resolution, padded
 * with black past the image's right and bottom edges. Tiles that are wholly black (outside the flight
 * area) aren't stored; tiles.json lists the ones that are, so no missing tile is ever requested.
 */
export const SITE_IMAGERY = {
  label: 'Site imagery (4 Nov 2026)',
  attribution: 'Site imagery: SPA AWP 10 MARS1, 4 Nov 2026',
  path: 'imagery/site/',
  width: 64033,
  height: 65500,
  /** Pixel size, m: from the world file (x; y is 0.0728323250, 3.5 cm less over the whole height). */
  pixel: 0.0728328568,
  /** Top-left corner of the top-left pixel: the world file gives that pixel's centre. */
  left: 309173.918188786 - 0.0728328568 / 2,
  top: 5815482.3991085468 + 0.072832325 / 2,
  tileSize: 512,
  maxZoom: 7,
} as const;

/** Extent of the site imagery in MGA zone 55: [minE, minN, maxE, maxN]. */
export function siteImageryExtent(): [number, number, number, number] {
  const s = SITE_IMAGERY;
  return [s.left, s.top - s.height * s.pixel, s.left + s.width * s.pixel, s.top];
}

export const BASEMAPS: { id: BasemapId; label: string }[] = [
  { id: 'site', label: SITE_IMAGERY.label },
  { id: 'esri-imagery', label: 'Esri World Imagery' },
  { id: 'none', label: 'None (dark background)' },
];

/** The imagery shown unless the user picks another. */
export const DEFAULT_BASEMAP: BasemapId = 'site';

/** Tiles that exist ("z/y/x"), from tiles.json; null until loaded. */
let siteTiles: Set<string> | null = null;
let siteTilesLoading: Promise<void> | null = null;

/** Resolves once the list of site imagery tiles is loaded (an empty list if it can't be). */
export function siteImageryReady(): Promise<void> {
  siteTilesLoading ??= fetch(`${import.meta.env.BASE_URL}${SITE_IMAGERY.path}tiles.json`)
    .then((r): Promise<Record<string, [number, number][]>> => (r.ok ? r.json() : Promise.resolve({})))
    .then((index) => {
      siteTiles = new Set(Object.entries(index).flatMap(([z, list]) => list.map(([y, x]) => `${z}/${y}/${x}`)));
    })
    .catch(() => {
      siteTiles = new Set();
    });
  return siteTilesLoading;
}

function siteImagerySource(): XYZ {
  const s = SITE_IMAGERY;
  const extent = siteImageryExtent();
  const resolutions = Array.from({ length: s.maxZoom + 1 }, (_, z) => s.pixel * 2 ** (s.maxZoom - z));
  const base = `${import.meta.env.BASE_URL}${s.path}`;
  const source = new XYZ({
    projection: 'EPSG:7855',
    tileGrid: new TileGrid({ origin: [s.left, s.top], resolutions, tileSize: s.tileSize, extent }),
    tileUrlFunction: ([z, x, y]) => {
      const k = `${z}/${y}/${x}`;
      // Only tiles that exist: the rest are outside the flight area (left dark).
      return siteTiles?.has(k) ? `${base}${k}.jpg` : undefined;
    },
    attributions: s.attribution,
  });
  if (!siteTiles) void siteImageryReady().then(() => source.refresh());
  return source;
}

/** Imagery layer for the map (and the printout), or null for none. */
export function createBasemapLayer(id: BasemapId, className?: string): TileLayer | null {
  switch (id) {
    case 'site':
      return new TileLayer({ ...(className ? { className } : {}), source: siteImagerySource(), extent: siteImageryExtent() });
    case 'esri-imagery':
      return new TileLayer({
        ...(className ? { className } : {}),
        source: new XYZ({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          maxZoom: 19,
          crossOrigin: 'anonymous',
          attributions: 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
        }),
      });
    default:
      return null;
  }
}
