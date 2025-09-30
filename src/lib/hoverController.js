// Plain JS hover controller. No React types. No dependencies.
export function createHoverController(opts) {
  // REQUIRED callbacks from opts:
  // - onHoverExpand(id, expandedHeight)
  // - onHoverCollapse(id)
  if (!opts || typeof opts.onHoverExpand !== "function" || typeof opts.onHoverCollapse !== "function") {
    throw new Error("[hoverController] Missing onHoverExpand/onHoverCollapse");
  }

  const onHoverExpand = opts.onHoverExpand;
  const onHoverCollapse = opts.onHoverCollapse;

  const state = {
    ownerId: null,          // which card is currently expanded
    timer: null,            // enter/leave debounce
    mouseX: 0,
    mouseY: 0,
    verifyInterval: null,   // global safety net
    enterDelayMs: opts.enterDelayMs != null ? opts.enterDelayMs : 60,
    leaveDelayMs: opts.leaveDelayMs != null ? opts.leaveDelayMs : 120,
    verifyEveryMs: opts.verifyEveryMs != null ? opts.verifyEveryMs : 300
  };

  // Track pointer globally so we can verify leaves even if layout shifts.
  function startPointerTracking() {
    if (typeof window === "undefined") return;
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    if (!state.verifyInterval) {
      state.verifyInterval = window.setInterval(verifyStillInside, state.verifyEveryMs);
    }
  }

  function stopPointerTracking() {
    if (typeof window === "undefined") return;
    window.removeEventListener("pointermove", onPointerMove);
    if (state.verifyInterval) {
      clearInterval(state.verifyInterval);
      state.verifyInterval = null;
    }
  }

  function onPointerMove(e) {
    state.mouseX = e.clientX;
    state.mouseY = e.clientY;
  }

  function clearTimer() {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  function requestExpand(id, expandedHeight) {
    clearTimer();
    state.timer = setTimeout(() => {
      if (state.ownerId === id) return;
      if (state.ownerId != null) onHoverCollapse(state.ownerId);
      state.ownerId = id;
      onHoverExpand(id, expandedHeight);
    }, state.enterDelayMs);
  }

  function requestCollapse(id) {
    clearTimer();
    state.timer = setTimeout(() => {
      // If the element doesn't exist anymore, collapse.
      const el = findCardElement(id);
      if (!el) {
        if (state.ownerId === id) state.ownerId = null;
        onHoverCollapse(id);
        return;
      }
      // Verify the pointer is truly outside the card.
      const under = document.elementFromPoint(state.mouseX, state.mouseY);
      if (under && el.contains(under)) return; // still over it; do nothing
      if (state.ownerId === id) state.ownerId = null;
      onHoverCollapse(id);
    }, state.leaveDelayMs);
  }

  // Global safety net: if layout moved under the cursor, force-close owner.
  function verifyStillInside() {
    if (state.ownerId == null) return;
    const el = findCardElement(state.ownerId);
    if (!el) {
      const old = state.ownerId;
      state.ownerId = null;
      onHoverCollapse(old);
      return;
    }
    const under = document.elementFromPoint(state.mouseX, state.mouseY);
    if (!under || !el.contains(under)) {
      const old = state.ownerId;
      state.ownerId = null;
      onHoverCollapse(old);
    }
  }

  function findCardElement(id) {
    return document.querySelector(`.card[data-id="${id}"]`);
  }

  // Public API
  return {
    start() { startPointerTracking(); },
    stop()  { stopPointerTracking(); clearTimer(); },
    requestExpand,
    requestCollapse
  };
}

