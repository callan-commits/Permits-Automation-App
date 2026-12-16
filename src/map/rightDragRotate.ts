import type Map from 'ol/Map';

/**
 * Rotate the map by holding the right mouse button and dragging around the centre of the map,
 * as in most GIS and CAD viewers. The map turns with the pointer. The rotation box still sets an
 * exact angle; dragging rounds to 0.1° so the box always shows the exact rotation.
 */

/** Screen angle (radians, clockwise, y down) of a point around a centre. */
export function screenAngle(centre: [number, number], p: [number, number]): number {
  return Math.atan2(p[1] - centre[1], p[0] - centre[0]);
}

/**
 * The view rotation (radians, clockwise) after dragging from `from` to `to` around `centre`,
 * starting at `startRotation`. Rounded to `stepDeg` degrees. OpenLayers rotation is clockwise, as
 * screen angles are with y down, so the map follows the pointer.
 */
export function draggedRotation(startRotation: number, centre: [number, number], from: [number, number], to: [number, number], stepDeg = 0.1): number {
  let delta = screenAngle(centre, to) - screenAngle(centre, from);
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta <= -Math.PI) delta += 2 * Math.PI;
  const deg = ((startRotation + delta) * 180) / Math.PI;
  return (Math.round(deg / stepDeg) * stepDeg * Math.PI) / 180;
}

/** Pixels the pointer must move before a right-press becomes a rotation (a plain right-click does nothing). */
const DRAG_THRESHOLD = 3;
/** Ignore presses this close to the centre, where the angle swings wildly. */
const MIN_RADIUS = 12;

export function enableRightDragRotate(map: Map): void {
  const viewport: HTMLElement = map.getViewport() as HTMLElement;
  let drag: { id: number; startRotation: number; centre: [number, number]; from: [number, number]; moved: boolean } | null = null;

  const local = (e: PointerEvent): [number, number] => {
    const r = viewport.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  viewport.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 2) return;
      const r = viewport.getBoundingClientRect();
      const centre: [number, number] = [r.width / 2, r.height / 2];
      const from = local(e);
      if (Math.hypot(from[0] - centre[0], from[1] - centre[1]) < MIN_RADIUS) return;
      const view = map.getView();
      view.cancelAnimations();
      drag = { id: e.pointerId, startRotation: view.getRotation(), centre, from, moved: false };
      viewport.setPointerCapture(e.pointerId);
      // Keep the press from OpenLayers, so it never pans, draws, moves a box or adds a corner.
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );

  viewport.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const to = local(e);
    if (!drag.moved && Math.hypot(to[0] - drag.from[0], to[1] - drag.from[1]) < DRAG_THRESHOLD) return;
    if (!drag.moved) {
      drag.moved = true;
      viewport.classList.add('rotating');
    }
    map.getView().setRotation(draggedRotation(drag.startRotation, drag.centre, drag.from, to));
  });

  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    viewport.classList.remove('rotating');
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
  };
  viewport.addEventListener('pointerup', end);
  viewport.addEventListener('pointercancel', end);

  // The right button belongs to rotating on the map, so no browser menu there.
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());
}
