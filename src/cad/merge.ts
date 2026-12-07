/**
 * Several surveys shown together: their drawings combined into one, which the map, the schedule and
 * the printouts use as if it were a single survey.
 *
 * Every object keeps its own geometry and data. So that two surveys can't share an object ID (12d
 * handles such as "12d-100" repeat from file to file), each survey after the first is given a short
 * prefix, e.g. "2~", added to its objects' handles. Schedule edits are saved per survey without the
 * prefix (see ScheduleEdits.useSurveys), so a survey's edits apply whatever it is shown with.
 * Layers of the same name in different surveys are shown as one layer.
 */
import type { CadDrawing, CadLayer, CadFeature } from './types';

export interface LoadedSurvey {
  /** Prefix added to this survey's object handles ('' for the first survey loaded). */
  prefix: string;
  drawing: CadDrawing;
}

/** Storage id of a survey's schedule edits: its file name and object count. */
export function surveyStorageId(d: CadDrawing): string {
  return `${d.fileName}|${d.features.length}`;
}

function unionExtent(a: CadDrawing['extent'], b: CadDrawing['extent']): CadDrawing['extent'] {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** One drawing showing all the surveys (the survey itself when there is only one). */
export function mergeSurveys(surveys: LoadedSurvey[]): CadDrawing | null {
  if (!surveys.length) return null;
  if (surveys.length === 1 && !surveys[0].prefix) return withSource(surveys[0].drawing);
  const layers = new Map<string, CadLayer>();
  const features: CadFeature[] = [];
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  let extent: CadDrawing['extent'] = null;
  let focus: CadDrawing['extent'] = null;
  for (const { prefix, drawing: d } of surveys) {
    for (const l of d.layers) {
      const had = layers.get(l.name);
      if (had) layers.set(l.name, { ...had, featureCount: had.featureCount + l.featureCount, hiddenInDrawing: had.hiddenInDrawing && l.hiddenInDrawing });
      else layers.set(l.name, { ...l });
    }
    for (const f of withSource(d).features) features.push(prefix ? prefixed(f, prefix) : f);
    for (const [k, n] of Object.entries(d.skipped)) skipped[k] = (skipped[k] ?? 0) + n;
    warnings.push(...d.warnings.map((w) => `${d.fileName}: ${w}`));
    extent = unionExtent(extent, d.extent);
    focus = unionExtent(focus, d.focusExtent);
  }
  return {
    fileName: surveys.map((s) => s.drawing.fileName).join(', '),
    layers: [...layers.values()],
    features,
    extent,
    focusExtent: focus,
    skipped,
    warnings,
    insUnits: surveys[0].drawing.insUnits,
  };
}

/** The drawing with each object noting which survey it came from (shown when it's clicked). */
function withSource(d: CadDrawing): CadDrawing {
  for (const f of d.features) if (f.meta?.survey !== d.fileName) f.meta = { ...(f.meta ?? {}), survey: d.fileName };
  return d;
}

function prefixed(f: CadFeature, prefix: string): CadFeature {
  const meta = f.meta?.insertHandle ? { ...f.meta, insertHandle: prefix + f.meta.insertHandle } : f.meta;
  return { ...f, handle: prefix + f.handle, meta } as CadFeature;
}
