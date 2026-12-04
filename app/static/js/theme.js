(() => {
  "use strict";

  const root = document.documentElement;
  const preference = window.matchMedia("(prefers-color-scheme: dark)");
  const key = "smart-stock-theme";
  let saved;
  try { saved = localStorage.getItem(key); } catch {}

  function syncTheme() {
    root.dataset.theme = saved === "light" || saved === "dark" ? saved : preference.matches ? "dark" : "light";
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
  preference.addEventListener("change", syncTheme);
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
