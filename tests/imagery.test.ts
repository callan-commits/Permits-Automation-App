import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifestFile from '../public/imagery/imagery.json';
import { basemapOptions, captureExtent, captureFor, parseManifest, resolveBasemap, setManifestForTests } from '../src/map/basemaps';

const cap = (id: string, o: Record<string, unknown> = {}) => ({
  id, date: id, url: `${id}/`, width: 1000, height: 500, pixel: 0.1, left: 312000, top: 5815000, tileSize: 512, maxZoom: 2, ...o,
});

describe('imagery manifest', () => {
  // These check the shipped manifest without fixing its contents, so adding or removing a capture
  // with scripts/add_imagery.py never fails the build (and blocks the deploy).
  it('every capture in the shipped manifest is valid and has its tiles and tile list', () => {
    const m = parseManifest(manifestFile, 'https://x.test/app/imagery/imagery.json');
    expect(m.problems).toEqual([]);
    expect(m.captures.length).toBeGreaterThan(0);
    for (const c of m.captures) {
      if (/^https?:/.test(c.url)) continue; // hosted elsewhere
      expect(c.base).toBe(`https://x.test/app/imagery/${c.url}`);
      const dir = join(__dirname, '..', 'public', 'imagery', c.url);
      expect(existsSync(join(dir, 'tiles.json')), `${c.id}: tiles.json`).toBe(true);
      const index = JSON.parse(readFileSync(join(dir, 'tiles.json'), 'utf8')) as Record<string, [number, number][]>;
      expect(Math.max(...Object.keys(index).map(Number)), `${c.id}: levels`).toBe(c.maxZoom);
      const [z, [[y, x]]] = Object.entries(index).at(-1)!;
      expect(existsSync(join(dir, z, String(y), `${x}.jpg`)), `${c.id}: a listed tile`).toBe(true);
      // Somewhere sensible in MGA zone 55 (Victoria).
      const [minE, minN, maxE, maxN] = captureExtent(c);
      expect(minE > 100_000 && maxE < 900_000 && minN > 5_500_000 && maxN < 6_400_000, `${c.id}: extent`).toBe(true);
    }
  });

  it('the 4 Nov 2026 capture (if still shipped) sits at its world-file position', () => {
    const c = parseManifest(manifestFile, 'https://x.test/app/imagery/imagery.json').captures.find((x) => x.id === '2026-11-04');
    if (!c) return;
    // World file: top-left pixel centre 309173.918188786, 5815482.3991085468; half a pixel up and left.
    expect(c.left).toBeCloseTo(309173.918188786 - 0.0728328568 / 2, 5);
    expect(c.top).toBeCloseTo(5815482.3991085468 + 0.072832325 / 2, 5);
    const [minE, minN, maxE, maxN] = captureExtent(c);
    expect([Math.round(minE), Math.round(minN), Math.round(maxE), Math.round(maxN)]).toEqual([309174, 5810712, 313838, 5815482]);
  });

  it('newest capture is "latest" unless one is pinned; bad entries are skipped and reported', () => {
    const m = parseManifest({ captures: [cap('2026-11-04'), cap('2027-02-10'), cap('bad', { date: 'soon' }), cap('2027-02-10'), { id: 'x', date: '2027-01-01', url: 'x/' }] }, 'https://a.test/imagery/imagery.json');
    expect(m.captures.map((c) => c.id)).toEqual(['2027-02-10', '2026-11-04']);
    expect(m.latest).toBe('2027-02-10');
    expect(m.problems).toHaveLength(3);
    expect(parseManifest({ default: '2026-11-04', captures: [cap('2026-11-04'), cap('2027-02-10')] }, 'https://a.test/i.json').latest).toBe('2026-11-04');
    expect(parseManifest({ nope: 1 }, 'https://a.test/i.json').problems).toEqual(['imagery.json has no "captures" list']);
  });

  it('a capture can be hosted elsewhere (absolute url)', () => {
    const m = parseManifest({ captures: [cap('2027-02-10', { url: 'https://me.github.io/site-imagery/2027-02-10' })] }, 'https://app.test/imagery/imagery.json');
    expect(m.captures[0].base).toBe('https://me.github.io/site-imagery/2027-02-10/');
  });

  it('menu: latest first, each capture when there are several, then Esri and none', () => {
    setManifestForTests({ captures: [cap('2026-11-04')] });
    expect(basemapOptions().map((o) => o.id)).toEqual(['site', 'esri-imagery', 'none']);
    expect(basemapOptions()[0].label).toMatch(/^Site imagery – latest \(4 Nov 2026\)$/);
    setManifestForTests({ captures: [cap('2026-11-04'), cap('2027-02-10')] });
    expect(basemapOptions().map((o) => o.id)).toEqual(['site', 'site:2027-02-10', 'site:2026-11-04', 'esri-imagery', 'none']);
    expect(captureFor('site')!.id).toBe('2027-02-10');
    expect(captureFor('site:2026-11-04')!.id).toBe('2026-11-04');
  });

  it('remembered choices: "site" follows the latest; a removed capture falls back to latest; no imagery falls back to Esri', () => {
    setManifestForTests({ captures: [cap('2026-11-04'), cap('2027-02-10')] });
    expect(resolveBasemap('site')).toBe('site');
    expect(resolveBasemap('site:2026-11-04')).toBe('site:2026-11-04');
    expect(resolveBasemap('site:2025-01-01')).toBe('site');
    expect(resolveBasemap('none')).toBe('none');
    expect(resolveBasemap(null)).toBe('site');
    setManifestForTests({ captures: [] });
    expect(resolveBasemap('site')).toBe('esri-imagery');
  });
});
