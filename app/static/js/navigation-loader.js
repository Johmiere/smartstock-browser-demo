// From Uiverse.io by mrhyddenn - https://uiverse.io/mrhyddenn/black-bullfrog-16
// MIT License, Copyright (c) mrhyddenn

(() => {
  "use strict";

  const minimumVisibleMs = 1500;
  const markup = `
    <div class="ss-nav-loader__panel">
      <span class="ss-spinner" aria-hidden="true">${'<span class="ss-spinner__blade"></span>'.repeat(12)}</span>
      <p class="ss-nav-loader__label"></p>
    </div>`;
  let overlay;
  let label;
  let shownAt;
  let hideTimer;
  let pausedWorkspace;

  function dismiss() {
    overlay.hidden = true;
    if (pausedWorkspace) {
      pausedWorkspace.inert = false;
      pausedWorkspace = null;
    }
  }

  function setLoading(mode, message) {
    window.clearTimeout(hideTimer);
    if (!mode) {
      if (!overlay || overlay.hidden) return;
      const remaining = minimumVisibleMs - (performance.now() - shownAt);
      if (remaining > 0) {
        hideTimer = window.setTimeout(dismiss, remaining);
      } else {
        dismiss();
      }
      return;
    }

    if (!overlay || overlay.hidden) {
      shownAt = performance.now();
      pausedWorkspace = document.querySelector(".app-shell:not([inert])");
      if (pausedWorkspace) pausedWorkspace.inert = true;
    }
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "ss-nav-loader";
      overlay.setAttribute("aria-hidden", "true");
      overlay.innerHTML = markup;
      label = overlay.querySelector(".ss-nav-loader__label");
      document.body.append(overlay);
    }
    label.textContent = message || "Loading…";
    overlay.hidden = false;
  }

  window.smartStockNavigationLoader = { setLoading };
})();
