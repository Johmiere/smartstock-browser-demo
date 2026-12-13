(() => {
  "use strict";

  const root = document.documentElement;
  const key = "smart-stock-theme";
  let saved;
  try { saved = localStorage.getItem(key); } catch {}

  function syncTheme() {
    root.dataset.theme = saved === "dark" ? "dark" : "light";
  }

  window.smartStockTheme = {
    set(theme) {
      if (theme !== "light" && theme !== "dark") return;
      saved = theme;
      try { localStorage.setItem(key, saved); } catch {}
      syncTheme();
    },
  };

  syncTheme();
  document.addEventListener("DOMContentLoaded", () => {
    const topbar = document.querySelector(".topbar");
    const logout = topbar?.querySelector("[data-logout]");
    if (!logout || topbar.querySelector(".topbar-actions")) return;
    const actions = document.createElement("div");
    actions.className = "topbar-actions";
    topbar.append(actions);
    actions.append(logout);
  });
})();
