/**
 * A one-off fresh start (v0.18.0, Callan, 10 Dec): until v0.17.0 every schedule edit and layer setting
 * was saved in the browser automatically and came back whenever the same survey was opened again. The
 * first time this version runs, everything saved earlier about the services is wiped, so the app starts
 * from the survey data alone. From then on only owners and types are saved, and only when the user
 * presses Save in the schedule.
 *
 * Wiped: schedule edits (owners, types, RLs, surfaces, offsets, splits, banks, groups…), layer
 * settings (Services…), hand-edited permit rules (back to the built-in cheat sheet) and feature
 * survey layer ticks. Kept: the imagery choice and the schedule panel's size and position.
 */
const DONE_KEY = 'permits.freshStart.v0.18.0';

export function freshStartOnce(storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage): number {
  if (!storage) return 0;
  try {
    if (storage.getItem(DONE_KEY)) return 0;
    const wipe: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k) continue;
      if (k.startsWith('permits.scheduleEdits.') || k === 'permits.serviceRegister.v1' || k === 'permits.rules.v2' || k.startsWith('calvillo.featureLayers.')) wipe.push(k);
    }
    for (const k of wipe) storage.removeItem(k);
    storage.setItem(DONE_KEY, new Date().toISOString());
    return wipe.length;
  } catch {
    return 0;
  }
}
