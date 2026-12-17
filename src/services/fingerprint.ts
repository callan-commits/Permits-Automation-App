/**
 * Fingerprints of services, so saved owners and types carry over to a new revision of a survey.
 *
 * A service's key (e.g. "F:12d-10:12D_SUPER") uses the object's number in the file, which changes
 * whenever the survey is re-exported. The fingerprint instead describes the service itself: its
 * layer, 12d string name, kind and number of points, and where it starts and ends (to the cm). The
 * same service in the next revision has the same fingerprint, whatever its number or the file's
 * name; a service that was re-surveyed or edited gets a new one, so an old owner is never applied to
 * changed linework. A joined service's fingerprint covers all its pieces.
 */
import type { Run, ScheduleEngine } from '../analysis/schedule';
import type { CadFeature } from '../cad/types';

/** 53-bit string hash (cyrb53), as base 36. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const cm = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) : 'x');

/** What identifies one object, independent of its number in the file. */
export function featureSignature(f: CadFeature): string {
  const name = f.meta?.attributes?.['12d string'] ?? '';
  const head = `${f.layer}|${name}|${f.entityType}|${f.kind}`;
  if (f.kind === 'line') {
    const c = f.coords;
    const a = c[0];
    const b = c[c.length - 1];
    return `${head}|${c.length}|${cm(a[0])},${cm(a[1])}|${cm(b[0])},${cm(b[1])}`;
  }
  if (f.kind === 'point' || f.kind === 'text') return `${head}|${cm(f.coord[0])},${cm(f.coord[1])}`;
  const r = f.rings[0] ?? [];
  return `${head}|${r.length}|${r.length ? `${cm(r[0][0])},${cm(r[0][1])}` : ''}`;
}

/**
 * Fingerprint of every service key in the schedule (whole services, joined services and their
 * pieces). Keys are as the engine has them (with any survey prefix).
 */
export function serviceFingerprints(engine: ScheduleEngine): Map<string, string> {
  const out = new Map<string, string>();
  const runPrint = (run: Run) => {
    if (run.key.startsWith('B:')) {
      // A block symbol: its name and where its parts are.
      return hash(`B|${run.layer}|${run.block ?? ''}|${run.features.map(featureSignature).sort().join(';')}`);
    }
    return hash(run.features.map(featureSignature).sort().join(';'));
  };
  for (const run of engine.runs) {
    if (run.pieces?.length) {
      const pieces = run.pieces.map((p) => {
        const fp = runPrint(p);
        out.set(p.key, fp);
        return fp;
      });
      out.set(run.key, hash(`J|${pieces.sort().join(';')}`));
    } else {
      out.set(run.key, runPrint(run));
    }
  }
  return out;
}

/** One survey's fingerprints, by key without its prefix (several surveys shown together). */
export function fingerprintsOf(
  all: Map<string, string>,
  prefix: string,
  prefixOf: (key: string) => string,
  withoutPrefix: (key: string, prefix: string) => string,
): Map<string, string> {
  const own = new Map<string, string>();
  for (const [key, fp] of all) if (prefixOf(key) === prefix) own.set(withoutPrefix(key, prefix), fp);
  return own;
}
