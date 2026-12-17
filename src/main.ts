import { SaveLog, saveOwnersTypes } from './services/saveLog';
import { SaveLogDialog } from './ui/saveLogDialog';
import { SurveyPanel } from './ui/surveyPanel';
import type { DirHandle } from './survey/folder';
import { fingerprintsOf, serviceFingerprints } from './services/fingerprint';
import { BydaDialog } from './ui/bydaDialog';
import { enableRightDragRotate } from './map/rightDragRotate';
import 'ol/ol.css';
import './styles.css';
import Map from 'ol/Map';
import View from 'ol/View';
import { Rotate, ScaleLine, defaults as defaultControls } from 'ol/control';
import type TileLayer from 'ol/layer/Tile';
import { loadCadFile } from './cad/loader';
import { freshStartOnce } from './services/freshStart';
import { type LoadedSurvey, mergeSurveys, surveyStorageId } from './cad/merge';
import type { CadDrawing, CadFeature } from './cad/types';
import { checkExtentLooksLikeMga, projection, registerCrs } from './geo/crs';
import { type BasemapId, DEFAULT_BASEMAP, basemapOptions, createBasemapLayer, imageryProblem, loadImagery, resolveBasemap } from './map/basemaps';
import { BoxTool, type DrawMode } from './map/boxTool';
import { UtilityLayers } from './map/utilityLayer';
import { boxDimensions } from './analysis/geometry';
import { ScheduleEngine } from './analysis/schedule';
import { ScheduleLayer } from './map/scheduleLayer';
import { type LevelLayer, type SurfaceLevel, SurfaceModel, extractLevels } from './analysis/surface';
import { renderFeaturePanel } from './ui/featurePanel';
import { ServiceRegister } from './services/register';
import { DeletedRows, ScheduleEdits, type ScheduleRow, prefixOf, scheduleRows, withoutPrefix } from './services/scheduleModel';
import { ScheduleDialog } from './ui/scheduleDialog';
import { checkPermits } from './permits/evaluate';
import { PermitRules } from './permits/rules';
import { RulesDialog } from './ui/rulesDialog';
import { PrintDialog } from './ui/printDialog';
import type { PlanKind } from './print/printout';
import { ServicesDialog } from './ui/servicesDialog';
import { esc, renderBoxList, renderDrawingInfo, renderFeatureInfo, renderLayerList } from './ui/panels';
import proj4 from 'proj4';
import { APP_BUILT, APP_COMMIT, APP_VERSION } from './version';

registerCrs();

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rotInput = $<HTMLInputElement>('rot-input');

// ---- persisted settings (best effort) ----
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`permits.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`permits.${key}`, value);
    } catch {
      /* storage unavailable */
    }
  },
};

/** The app works in one grid only: MGA2020 Zone 55 (GDA2020). */
const crsCode = 'EPSG:7855';
// Stored under a new key from v0.14.0, so everyone starts on the site imagery. Set once the imagery list loads.
let basemapId: BasemapId = DEFAULT_BASEMAP;
let drawing: CadDrawing | null = null;

// ---- map ----
const MELBOURNE_LONLAT = [144.9631, -37.8136];
function makeView(code: string, center?: number[], resolution?: number, rotation = 0): View {
  return new View({
    rotation,
    projection: projection(code),
    center: center ?? proj4('EPSG:4326', code, MELBOURNE_LONLAT),
    resolution: resolution ?? 20,
    maxResolution: 2000,
    minResolution: 0.005,
    constrainResolution: false,
  });
}

const utilities = new UtilityLayers();
// Once, on the first run of v0.18.0: wipe service data saved by earlier versions (see freshStart.ts).
freshStartOnce();
// Saves made before the save log (v0.18.0–v0.21.1) become its first entries.
const saveLog = new SaveLog();
saveLog.migrate();
const register = new ServiceRegister(undefined, saveLog);
utilities.setOverheadTest((layer) => register.isOverhead(layer));
let inspected: CadFeature | null = null;
let engine: ScheduleEngine | null = null;
const edits = new ScheduleEdits(saveLog);
const rules = new PermitRules();
const scheduleLayer = new ScheduleLayer();
const map = new Map({
  target: 'map',
  controls: defaultControls({ rotate: false, attributionOptions: { collapsible: true, collapsed: false } }).extend([
    new ScaleLine({ units: 'metric' }),
    // Always-visible north arrow; click to return to north up.
    new Rotate({ autoHide: false, label: northArrow(), tipLabel: 'Grid north (click for north up)' }),
  ]),
  view: makeView(crsCode),
  layers: [utilities.geometryLayer, utilities.textLayer, utilities.highlightLayer, scheduleLayer.layer],
});
const boxes = new BoxTool(map, (m) => toast(m, true));
enableRightDragRotate(map);

let basemapLayer: TileLayer | null = null;
function setBasemap(id: BasemapId, remember = true) {
  if (basemapLayer) map.removeLayer(basemapLayer);
  basemapLayer = createBasemapLayer(id);
  if (basemapLayer) {
    basemapLayer.setZIndex(-1);
    map.getLayers().insertAt(0, basemapLayer);
  }
  basemapId = id;
  if (remember) store.set('imagery', id);
}

$('status-crs').textContent = 'MGA2020 Zone 55';
{
  const v = $('status-version');
  v.textContent = `GPP Automation System v${APP_VERSION}`;
  v.title = `Version ${APP_VERSION} · build ${APP_COMMIT} · ${APP_BUILT}`;
}

const basemapSelect = $<HTMLSelectElement>('basemap-select');
basemapSelect.disabled = true;
basemapSelect.innerHTML = '<option>Loading imagery…</option>';
basemapSelect.addEventListener('change', () => setBasemap(basemapSelect.value as BasemapId));
// The site imagery captures come from public/imagery/imagery.json, so new ones need no code change.
void loadImagery().then(() => {
  basemapSelect.innerHTML = basemapOptions()
    .map((b) => `<option value="${esc(b.id)}">${esc(b.label)}</option>`)
    .join('');
  basemapSelect.disabled = false;
  // A remembered choice that's no longer offered falls back without overwriting it.
  const stored = store.get('imagery');
  const id = resolveBasemap(stored);
  setBasemap(id, id === stored);
  basemapSelect.value = id;
  const problem = imageryProblem();
  if (problem) toast(`${problem} Showing Esri imagery instead.`, true);
});

const drawButtons: Record<Exclude<DrawMode, 'none'>, HTMLButtonElement> = {
  rect: $<HTMLButtonElement>('draw-rect'),
  polygon: $<HTMLButtonElement>('draw-polygon'),
};
const HINTS: Record<DrawMode, string> = {
  none: '',
  rect: 'Click two opposite corners (or click-drag). Esc to cancel.',
  polygon: 'Click each corner. Finish: click the first corner, double-click or press Enter. Backspace undoes a corner, Esc cancels.',
};
for (const [mode, btn] of Object.entries(drawButtons) as [Exclude<DrawMode, 'none'>, HTMLButtonElement][]) {
  btn.addEventListener('click', () => boxes.setMode(boxes.currentMode === mode ? 'none' : mode));
}
boxes.onModeChange((mode) => {
  for (const [m, btn] of Object.entries(drawButtons)) btn.classList.toggle('active', m === mode);
  const hint = $('draw-hint');
  hint.hidden = mode === 'none';
  hint.textContent = HINTS[mode];
  $('map').style.cursor = mode === 'none' ? '' : 'crosshair';
});

// ---- map rotation ----
function northArrow(): HTMLElement {
  const el = document.createElement('span');
  el.className = 'north-arrow';
  el.innerHTML = '<b>▲</b>N';
  return el;
}
/** View rotation in degrees, clockwise, normalised to (-180, 180]. */
function toDegrees(rad: number): number {
  let d = ((rad * 180) / Math.PI) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return Math.round(d * 10) / 10;
}
function setRotationDegrees(deg: number) {
  map.getView().animate({ rotation: (deg * Math.PI) / 180, duration: 250 });
}
function watchRotation() {
  const view = map.getView();
  const show = () => {
    if (document.activeElement !== rotInput) rotInput.value = String(toDegrees(view.getRotation()));
    utilities.setViewRotation(view.getRotation());
  };
  view.on('change:rotation', show);
  show();
}
watchRotation();
rotInput.addEventListener('change', () => {
  const v = parseFloat(rotInput.value);
  if (Number.isFinite(v)) setRotationDegrees(v);
});
$('rot-cw').addEventListener('click', () => setRotationDegrees(toDegrees(map.getView().getRotation()) + 15));
$('rot-ccw').addEventListener('click', () => setRotationDegrees(toDegrees(map.getView().getRotation()) - 15));
$('rot-north').addEventListener('click', () => setRotationDegrees(0));
$('rot-box').addEventListener('click', () => {
  const list = boxes.boxes();
  const box = list.find((b) => b.id === boxes.selectedId) ?? (list.length === 1 ? list[0] : undefined);
  if (!box) return toast(list.length ? 'Select a box first (click it on the map).' : 'Draw a box first.', true);
  // OpenLayers rotation is clockwise. A direction with grid bearing b shows at screen bearing b + r;
  // r = 90° - b puts the box's long side left-to-right.
  const d = boxDimensions(box.ring);
  setRotationDegrees(90 - d.bearing);
  map.getView().animate({ center: d.centre, duration: 250 });
});

// ---- feedback ----
let toastTimer: number | undefined;
function toast(message: string, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), isError ? 8000 : 3000);
}
function busy(text: string | null) {
  $('busy').hidden = text === null;
  if (text) $('busy-text').textContent = text;
}

// ---- loading drawings ----
// ---- utility surveys: one or several, shown together ----
/** The utility surveys loaded, in the order opened. */
let surveys: LoadedSurvey[] = [];
let surveyCounter = 0;

/**
 * Open a utility survey and show it with any already open (one with the same file name is replaced).
 * `fit` zooms to it.
 */
async function openFile(name: string, buffer: ArrayBuffer, fit = true) {
  busy(`Reading ${name}…`);
  try {
    const started = performance.now();
    const d = await loadCadFile(name, buffer, (stage) => busy(stage));
    busy('Preparing map…');
    await new Promise((r) => setTimeout(r, 0)); // let the message paint before the heavy step
    const same = surveys.findIndex((s) => s.drawing.fileName === d.fileName);
    if (same >= 0) surveys[same] = { prefix: surveys[same].prefix, drawing: d };
    else surveys.push({ prefix: surveys.length ? `${++surveyCounter + 1}~` : '', drawing: d });
    showSurveys(fit ? d.focusExtent : null);
    const st = engine?.stats;
    const joins = st && st.services ? ` · ${st.joined.toLocaleString()} line pieces joined into ${st.services.toLocaleString()} services` : '';
    const obv = st && st.obvertsCovered ? ` · ${st.obvertsCovered} obverts on inverts (inverts used)` : '';
    const ql = st && st.qlBridged ? ` · ${st.qlBridged} QL section${st.qlBridged === 1 ? '' : 's'} (e.g. potholes) kept within ${st.qlBridged === 1 ? 'its service' : 'their services'}` : '';
    const shown = surveys.length > 1 ? ` · ${surveys.length} surveys shown` : '';
    toast(`Loaded ${name}: ${d.features.length.toLocaleString()} objects in ${((performance.now() - started) / 1000).toFixed(1)} s${shown}${joins}${obv}${ql}`);
  } catch (err) {
    console.error(err);
    toast((err as Error).message, true);
  } finally {
    busy(null);
  }
}

/** Open several surveys in turn (e.g. picked together), zooming to all of them at the end. */
async function openFiles(files: File[]) {
  for (const f of files) await openFile(f.name, await f.arrayBuffer(), false);
  if (drawing?.focusExtent) map.getView().fit(drawing.focusExtent, { padding: [40, 40, 40, 40], maxZoom: 21 });
}

/** Stop showing surveys. */
function removeSurveys(fileNames: string[]) {
  const drop = new Set(fileNames);
  surveys = surveys.filter((s) => !drop.has(s.drawing.fileName));
  if (!surveys.length) surveyCounter = 0;
  showSurveys(null);
}

/** Stop showing a survey (✕ under Layers): also unticked under Surveys. */
function removeSurvey(fileName: string) {
  removeSurveys([fileName]);
  surveyPanel.untick(fileName);
}

/** Show the open surveys together: the map, schedules, permits and printouts all use the combination. */
function showSurveys(fitTo: CadDrawing['focusExtent']) {
  const d = mergeSurveys(surveys);
  drawing = d;
  utilities.setDrawing(d);
  engine = d ? new ScheduleEngine(d) : null;
  // Fingerprints let saved owners and types carry over to new revisions of a survey.
  const fps = engine ? serviceFingerprints(engine) : null;
  edits.useSurveys(
    surveys.map((s) => ({ id: surveyStorageId(s.drawing), prefix: s.prefix, token: s.drawing, ...(fps ? { fps: fingerprintsOf(fps, s.prefix, prefixOf, withoutPrefix) } : {}) })),
  );
  renderSurveys();
  $('layer-count').textContent = d ? `${d.layers.length}${surveys.length > 1 ? ` · ${surveys.length} surveys` : ''}` : '';
  refreshLayers();
  if (feature) renderFeature();
  inspected = null;
  renderFeatureInfo($('inspect-info'), null);
  updateServiceNotice();
  renderBoxes();
  if (fitTo) map.getView().fit(fitTo, { padding: [40, 40, 40, 40], maxZoom: 21 });
}

function renderSurveys() {
  renderDrawingInfo(
    $('drawing-info'),
    surveys.map((s) => s.drawing),
    drawing,
    drawing ? checkExtentLooksLikeMga(drawing.focusExtent) : null,
    removeSurvey,
  );
}

// ---- feature survey (ground levels, for depths) ----
interface FeatureSurvey {
  name: string;
  levels: SurfaceLevel[];
  layers: LevelLayer[];
  included: Set<string>;
  model: SurfaceModel;
  extent: [number, number, number, number] | null;
}
let feature: FeatureSurvey | null = null;
const featureLayersKey = (name: string) => `calvillo.featureLayers.${name}`;

function rebuildSurface() {
  if (!feature) return;
  const used = feature.levels.filter((l) => feature!.included.has(l.layer));
  feature.model = new SurfaceModel(used);
  try {
    localStorage.setItem(featureLayersKey(feature.name), JSON.stringify([...feature.included]));
  } catch {
    /* ignore */
  }
}

function renderFeature() {
  const overlaps = (() => {
    const a = feature?.extent;
    const b = drawing?.focusExtent;
    if (!a || !b) return null;
    return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  })();
  renderFeaturePanel(
    $('feature-survey-info'),
    feature && {
      name: feature.name,
      used: feature.model.size,
      total: feature.levels.length,
      layers: feature.layers,
      included: feature.included,
      overlapsUtilities: overlaps,
    },
    {
      toggleLayer: (layer, include) => {
        if (!feature) return;
        if (include) feature.included.add(layer);
        else feature.included.delete(layer);
        rebuildSurface();
        renderFeature();
        renderBoxes();
      },
      remove: () => {
        clearFeature();
        surveyPanel.untickFeature();
        toast('Feature survey removed: callouts show the RL only.');
      },
    },
  );
}

function clearFeature() {
  feature = null;
  renderFeature();
  renderBoxes();
}

async function openFeatureSurvey(name: string, buffer: ArrayBuffer) {
  busy(`Reading feature survey ${name}…`);
  try {
    const d = await loadCadFile(name, buffer, (stage) => busy(stage));
    busy('Building the surface…');
    await new Promise((r) => setTimeout(r, 0));
    const { levels, layers } = extractLevels(d);
    if (!levels.length) {
      toast(`${name} has no levels (no 3D points, spot heights, 3D lines or level text), so depths can't be worked out from it.`, true);
      return;
    }
    let saved: string[] | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(featureLayersKey(name)) ?? 'null');
    } catch {
      /* ignore */
    }
    const included = new Set(saved ?? layers.filter((l) => !l.notGround).map((l) => l.layer));
    let ext: [number, number, number, number] | null = null;
    for (const l of levels) ext = ext ? [Math.min(ext[0], l.x), Math.min(ext[1], l.y), Math.max(ext[2], l.x), Math.max(ext[3], l.y)] : [l.x, l.y, l.x, l.y];
    feature = { name, levels, layers, included, model: new SurfaceModel([]), extent: ext };
    rebuildSurface();
    renderFeature();
    renderBoxes();
    const left = layers.filter((l) => !included.has(l.layer)).length;
    toast(
      `Feature survey ${name}: ${feature.model.size.toLocaleString()} levels from ${(layers.length - left).toLocaleString()} layers` +
        (left ? ` (${left} layer${left === 1 ? '' : 's'} left out: not ground)` : '') +
        '. Callouts now show the surface and depth.',
    );
  } catch (err) {
    console.error(err);
    toast((err as Error).message, true);
  } finally {
    busy(null);
  }
}

// ---- survey folder (v1.0.0): surveys come from the synced SharePoint folder, ticked in the left panel ----
const surveyPanel = new SurveyPanel($('surveys-panel'), {
  shownUtility: () => surveys.map((s) => s.drawing.fileName),
  shownFeature: () => feature?.name ?? null,
  open: (files) => openFiles(files),
  remove: (names) => removeSurveys(names),
  openFeature: async (file) => openFeatureSurvey(file.name, await file.arrayBuffer()),
  clearFeature,
  toast,
});

// ---- layers panel ----
const layerFilter = $<HTMLInputElement>('layer-filter');
function refreshLayers() {
  renderLayerList($('layer-list'), drawing, utilities, layerFilter.value);
}
function visibleLayerNames() {
  const q = layerFilter.value.trim().toLowerCase();
  return (drawing?.layers ?? []).map((l) => l.name).filter((n) => !q || n.toLowerCase().includes(q));
}
layerFilter.addEventListener('input', refreshLayers);
$('layers-all').addEventListener('click', () => {
  utilities.setAllVisible(visibleLayerNames(), true);
  refreshLayers();
  renderBoxes();
});
$('layers-none').addEventListener('click', () => {
  utilities.setAllVisible(visibleLayerNames(), false);
  refreshLayers();
  renderBoxes();
});
$('layer-list').addEventListener('change', () => renderBoxes());
$<HTMLInputElement>('labels-toggle').addEventListener('change', (e) => utilities.setLabelsVisible((e.target as HTMLInputElement).checked));

// ---- boxes panel ----
// ---- schedules ----
function rowsForRing(ring: [number, number][], removed?: ReadonlySet<string>): ScheduleRow[] | null {
  return engine ? scheduleRows(engine, register, edits, ring, undefined, feature?.model ?? null, rules.all(), removed) : null;
}
/** Rows deleted from each box's schedule (for the session). */
const deletedRows = new DeletedRows();
/** A box's schedule rows, without the rows deleted from it. */
function rowsForBox(box: { id: number; ring: [number, number][] }): ScheduleRow[] | null {
  return rowsForRing(box.ring, deletedRows.of(box.id));
}
function permitsForRing(ring: [number, number][]) {
  return engine && rules.all().length ? checkPermits(engine, register, edits, ring, rules.all()) : null;
}
const rulesDialog = new RulesDialog(rules, toast);
function datumLabel(code: string): string {
  const zone = code.slice(-2);
  return `${code.startsWith('EPSG:78') ? 'GDA2020' : 'GDA94'} / MGA zone ${zone}`;
}
const bydaDialog = new BydaDialog((id) => boxes.boxes().find((b) => b.id === id) ?? null, crsCode, toast);
const printDialog = new PrintDialog(
  (id) => {
    const box = boxes.boxes().find((b) => b.id === id);
    const rows = box ? rowsForBox(box) : null;
    return box && rows ? { box, rows } : null;
  },
  () => map.getView().getRotation(),
  async (kind: PlanKind, box, rows, stage) =>
    // Loaded on first use: the PDF library is large and only needed for printouts.
    (await import('./print/printout')).makePrintout({
      kind,
      box,
      rows,
      utilities,
      register,
      crs: crsCode,
      datum: datumLabel(crsCode),
      rotation: map.getView().getRotation(),
      basemap: basemapId,
      sourceName: drawing?.fileName ?? 'drawing',
      surfaceName: rows.some((r) => r.rls.some((p) => p.surface)) ? (feature?.name ?? 'entered by hand') : null,
      onStage: stage,
    }),
);
$('open-rules').addEventListener('click', () => rulesDialog.open());
// Saved data: the log of owner/type saves (view, delete), from the status bar or a schedule's foot.
const saveLogDialog = new SaveLogDialog(
  saveLog,
  (recordId) => edits.usesSave(recordId),
  () => {
    edits.reapplySaved();
    register.reapplySaved();
  },
  toast,
);
$('open-saves').addEventListener('click', () => saveLogDialog.open());
const scheduleDialog = new ScheduleDialog(
  edits,
  (boxId) => {
    const box = boxes.boxes().find((b) => b.id === boxId);
    const rows = box ? rowsForBox(box) : null;
    return box && rows ? { name: box.name, rows, permits: permitsForRing(box.ring), ruleCount: rules.all().length, deleted: deletedRows.count(box.id) } : null;
  },
  (row) => {
    // Show the service on the map: highlight it and zoom so it and the box are both visible.
    const f = row.entry.run.primary;
    utilities.highlight(f);
    inspected = f;
    renderFeatureInfo($('inspect-info'), f, row.info);
    map.getView().animate({ center: row.entry.points[0].at, duration: 250 });
  },
  () => renderBoxes(),
  toast,
  deletedRows,
  {
    pending: () => ({ entries: edits.ownersTypesCount(), layers: register.ownersTypesCount() }),
    save: () => saveOwnersTypes(saveLog, edits, register),
    saved: () => edits.savedInfo(),
    openLog: () => saveLogDialog.open(),
  },
);
/** Open a box's schedule, then shift the map so the box isn't hidden behind the schedule panel. */
function openSchedule(id: number) {
  scheduleDialog.open(id);
  const box = boxes.boxes().find((b) => b.id === id);
  const panel = scheduleDialog.panelRect;
  if (!box || !panel) return;
  const mapRect = (map.getTargetElement() as HTMLElement | null)?.getBoundingClientRect();
  const px = box.ring.map((c) => map.getPixelFromCoordinate(c)).filter(Boolean);
  if (!px.length || !mapRect) return;
  const xs = px.map((p) => p[0] + mapRect.left);
  const ys = px.map((p) => p[1] + mapRect.top);
  const bb = { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
  const covered = bb.r > panel.left && bb.l < panel.right && bb.b > panel.top && bb.t < panel.bottom;
  if (!covered) return;
  // The largest part of the map the panel leaves clear: above, below, left or right of it.
  const free = [
    { l: mapRect.left, r: mapRect.right, t: mapRect.top, b: Math.min(mapRect.bottom, panel.top) },
    { l: mapRect.left, r: mapRect.right, t: Math.max(mapRect.top, panel.bottom), b: mapRect.bottom },
    { l: mapRect.left, r: Math.min(mapRect.right, panel.left), t: mapRect.top, b: mapRect.bottom },
    { l: Math.max(mapRect.left, panel.right), r: mapRect.right, t: mapRect.top, b: mapRect.bottom },
  ].sort((a, b) => (b.r - b.l) * (b.b - b.t) - (a.r - a.l) * (a.b - a.t))[0];
  if (free.r - free.l < 80 || free.b - free.t < 80) return;
  const dx = (free.l + free.r) / 2 - (bb.l + bb.r) / 2;
  const dy = (free.t + free.b) / 2 - (bb.t + bb.b) / 2;
  const size = map.getSize();
  if (!size) return;
  const centre = map.getCoordinateFromPixel([size[0] / 2 - dx, size[1] / 2 - dy]);
  if (centre) map.getView().animate({ center: centre, duration: 300 });
}

function renderBoxes() {
  renderBoxList(
    $('box-list'),
    $('box-count'),
    boxes,
    rowsForBox,
    permitsForRing,
    rules.all().length,
    (id) => openSchedule(id),
    () => rulesDialog.open(),
    (id) => printDialog.open(id),
    (id) => bydaDialog.open(id),
    toast,
  );
  const list = boxes.boxes();
  // Label services (S1, S2…) for the box whose schedule is open, else the selected box.
  const shown =
    list.find((b) => b.id === scheduleDialog.openBoxId) ?? list.find((b) => b.id === boxes.selectedId) ?? (list.length === 1 ? list[0] : undefined);
  scheduleLayer.show(shown ? rowsForBox(shown) : null);
  scheduleDialog.refresh();
}
boxes.onChange(() => {
  // Forget the deletions of boxes that are gone.
  deletedRows.keepOnly(boxes.boxes().map((b) => b.id));
  renderBoxes();
});
edits.onChange(renderBoxes);
deletedRows.onChange(renderBoxes);
rules.onChange(renderBoxes);

// ---- service register ----
const servicesDialog = new ServicesDialog(register, () => drawing);
function updateServiceNotice() {
  const el = $('svc-notice');
  if (!drawing) {
    el.hidden = true;
    return;
  }
  const rows = register.summarise(drawing);
  el.hidden = false;
  el.innerHTML = `<span>${rows.length} service layer${rows.length === 1 ? '' : 's'}</span><button class="btn small" title="Set each layer's service type, owner, overhead, or 'not a service'">Services…</button>`;
  el.querySelector('button')!.addEventListener('click', () => servicesDialog.open(false));
}
register.onChange(() => {
  utilities.setOverheadTest((layer) => register.isOverhead(layer));
  updateServiceNotice();
  renderBoxes();
  if (inspected) renderFeatureInfo($('inspect-info'), inspected, register.resolve(inspected));
});

// ---- feature inspection ----
map.on('singleclick', (e) => {
  if (boxes.currentMode !== 'none') return;
  if (map.forEachFeatureAtPixel(e.pixel, () => true, { layerFilter: (l) => l === boxes.layer, hitTolerance: 4 })) return;
  // Labels are hit-tested by OpenLayers; geometry through the spatial index.
  let hit: CadFeature | null =
    (map.forEachFeatureAtPixel(e.pixel, (f) => f.get('cad') as CadFeature, { layerFilter: (l) => l === utilities.textLayer, hitTolerance: 2 }) as
      | CadFeature
      | undefined) ?? null;
  hit ??= utilities.hitTest(e.coordinate as [number, number], map.getView().getResolution() ?? 1);
  utilities.highlight(hit);
  inspected = hit;
  renderFeatureInfo($('inspect-info'), hit, hit ? register.resolve(hit) : undefined);
});

// ---- status bar ----
const coordsEl = $('status-coords');
map.on('pointermove', (e) => {
  const [x, y] = e.coordinate;
  coordsEl.textContent = `E ${x.toFixed(2)}  N ${y.toFixed(2)}`;
});
$('map').addEventListener('pointerleave', () => (coordsEl.textContent = 'E – N –'));
map.on('moveend', () => {
  const res = map.getView().getResolution() ?? 1;
  utilities.updateLabels(map.getView().calculateExtent(map.getSize()), res);
  // Approximate printed scale at 96 dpi
  $('status-scale').textContent = `≈ 1:${Math.round((res * 96) / 0.0254).toLocaleString()}`;
});

// Expose for debugging / automated tests.
(window as unknown as Record<string, unknown>).__app = { map, boxes, utilities, register, rules, edits, rowsForRing, rowsForBox, deletedRows, getDrawing: () => drawing, getSurveys: () => surveys.map((s) => s.drawing.fileName), removeSurvey, openFiles, surveyPanel, useSurveyFolder: (dir: DirHandle) => surveyPanel.useFolder(dir), getEngine: () => engine, getFeature: () => feature, openFile, openFeatureSurvey, renderBoxes };

// Reopen the survey folder chosen last time, and show the surveys ticked then.
void surveyPanel.init();
