/**
 * The survey folder (v1.0.0): a SharePoint folder synced to the user's computer with OneDrive, which
 * the app reads in the browser (File System Access API, Edge and Chrome). Nothing is uploaded: the
 * browser reads the files where they are.
 *
 * Layout:
 *   <folder>/                    utility surveys (.12daz, .12da, .dwg, .dxf), one file per survey
 *   <folder>/Feature survey/     the feature survey (ground levels, for depths)
 *   any other subfolder          ignored (e.g. Superseded)
 *
 * The folder chosen is remembered in the browser (IndexedDB holds the folder's handle, not its files),
 * so next time it opens with at most one "Allow" click.
 */

export const SURVEY_FILE = /\.(12daz|12da|dwg|dxf)$/i;
/** The feature survey subfolder ("Feature survey", any case; "Feature surveys" too). */
export const FEATURE_FOLDER = /^feature[ _-]?surveys?$/i;

export interface FolderFile {
  name: string;
  size: number;
  /** Last modified, ms since 1970. */
  modified: number;
  kind: 'utility' | 'feature';
  read(): Promise<File>;
}

/** The parts of the File System Access API used here (not all in TypeScript's DOM types yet). */
export interface DirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
  queryPermission?(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' }): Promise<PermissionState>;
}
interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}

/** Whether this browser can open a folder (Edge, Chrome; not Firefox or Safari). */
export function folderSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/** Ask the user to choose the folder. Null if they cancel. */
export async function chooseFolder(): Promise<DirHandle | null> {
  try {
    const pick = (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker;
    return await pick({ id: 'gpp-surveys', mode: 'read', startIn: 'documents' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

/** Read permission for the folder: "granted", or "prompt" (needs a click), or "denied". */
export async function folderPermission(dir: DirHandle, ask: boolean): Promise<PermissionState> {
  if (!dir.queryPermission) return 'granted';
  const now = await dir.queryPermission({ mode: 'read' });
  if (now === 'granted' || !ask || !dir.requestPermission) return now;
  return dir.requestPermission({ mode: 'read' });
}

/** The surveys in the folder: utility surveys at the top, the feature survey(s) in its subfolder. */
export async function listFolder(dir: DirHandle): Promise<FolderFile[]> {
  const out: FolderFile[] = [];
  const add = async (h: FileHandle, kind: FolderFile['kind']) => {
    if (!SURVEY_FILE.test(h.name) || h.name.startsWith('~$')) return;
    const f = await h.getFile();
    out.push({ name: h.name, size: f.size, modified: f.lastModified, kind, read: () => h.getFile() });
  };
  for await (const h of dir.values()) {
    if (h.kind === 'file') await add(h, 'utility');
    else if (FEATURE_FOLDER.test(h.name)) for await (const g of h.values()) if (g.kind === 'file') await add(g, 'feature');
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// ---- remembering the folder (IndexedDB can keep a folder handle; localStorage can't) ----
const DB = 'gpp-survey-folder';
const STORE = 'handles';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Where the folder handle is kept: IndexedDB, unless automated tests supply their own store
 * (headless test browsers can't keep their stand-in folder in IndexedDB across a reload).
 */
interface FolderStore {
  get(): Promise<DirHandle | null>;
  put(dir: DirHandle | null): Promise<void>;
}
function testStore(): FolderStore | null {
  return (globalThis as unknown as { __gppFolderStore?: FolderStore }).__gppFolderStore ?? null;
}

export async function rememberFolder(dir: DirHandle | null): Promise<void> {
  const t = testStore();
  if (t) return t.put(dir);
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    if (dir) tx.objectStore(STORE).put(dir, 'folder');
    else tx.objectStore(STORE).delete('folder');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  d.close();
}

export async function rememberedFolder(): Promise<DirHandle | null> {
  const t = testStore();
  if (t) return t.get();
  try {
    const d = await db();
    const h = await new Promise<DirHandle | null>((resolve, reject) => {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).get('folder');
      req.onsuccess = () => resolve((req.result as DirHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
    d.close();
    return h;
  } catch {
    return null;
  }
}

// ---- which surveys are ticked (a display preference, like the imagery choice) ----
export interface Selection {
  utility: string[];
  feature: string | null;
  /** Last-modified time of each file when it was last shown, to flag updates. */
  seen: Record<string, number>;
}
const SELECTION_KEY = 'gpp.surveySelection.v1';

export function loadSelection(): Selection {
  try {
    const s = JSON.parse(localStorage.getItem(SELECTION_KEY) ?? 'null') as Partial<Selection> | null;
    return {
      utility: Array.isArray(s?.utility) ? s!.utility.filter((x) => typeof x === 'string') : [],
      feature: typeof s?.feature === 'string' ? s.feature : null,
      seen: s?.seen && typeof s.seen === 'object' ? s.seen : {},
    };
  } catch {
    return { utility: [], feature: null, seen: {} };
  }
}

export function storeSelection(s: Selection): void {
  try {
    localStorage.setItem(SELECTION_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

/** "New" (never shown here), "Updated" (changed since last shown), or null. */
export function freshness(f: FolderFile, seen: Selection['seen']): 'new' | 'updated' | null {
  const at = seen[`${f.kind}:${f.name}`];
  if (at === undefined) return 'new';
  return f.modified > at ? 'updated' : null;
}
