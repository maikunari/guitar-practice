/**
 * Keeps pointer events coming to the element while a drag leaves it.
 * Capture can be refused (the pointer is already gone); the drag still works inside the element.
 */
export function capturePointer(element: Element, pointerId: number) {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // Nothing to do.
  }
}
