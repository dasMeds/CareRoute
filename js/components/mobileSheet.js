export function attachMobileSheetDrag(handle, sheet, onRelease, onKeyboardActivate) {
  let pointerId = null;
  let startY = 0;
  let offsetY = 0;
  let didMove = false;
  let suppressClick = false;
  let suppressClickTimer = null;

  function reset() {
    pointerId = null;
    didMove = false;
    sheet.classList.remove("is-dragging");
    sheet.style.removeProperty("--sheet-drag-y");
  }

  handle.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    pointerId = event.pointerId;
    startY = event.clientY;
    offsetY = 0;
    didMove = false;
    sheet.classList.add("is-dragging");
    handle.setPointerCapture(pointerId);
    event.stopPropagation();
  });
  handle.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointerId) return;
    offsetY = event.clientY - startY;
    if (Math.abs(offsetY) > 8) didMove = true;
    sheet.style.setProperty("--sheet-drag-y", `${offsetY}px`);
    event.stopPropagation();
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pointerId) return;
    const threshold = Math.max(56, Math.min(100, sheet.getBoundingClientRect().height * 0.16));
    const wasDragged = didMove;
    onRelease(offsetY, threshold);
    reset();
    if (wasDragged) {
      suppressClick = true;
      window.clearTimeout(suppressClickTimer);
      suppressClickTimer = window.setTimeout(() => { suppressClick = false; }, 350);
    }
    event.stopPropagation();
  });
  handle.addEventListener("pointercancel", (event) => {
    if (event.pointerId !== pointerId) return;
    reset();
    event.stopPropagation();
  });
  handle.addEventListener("click", (event) => {
    event.stopPropagation();
    if (suppressClick) {
      suppressClick = false;
      window.clearTimeout(suppressClickTimer);
      return;
    }
    onKeyboardActivate();
  });
}
