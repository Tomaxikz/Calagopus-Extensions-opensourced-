export const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function usesArrowKeys(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('[role="slider"], [role="menu"], [role="listbox"], [role="tablist"], [role="radiogroup"]')
  );
}
