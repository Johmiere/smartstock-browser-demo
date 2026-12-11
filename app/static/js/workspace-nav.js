(() => {
  "use strict";

  const profile = document.querySelector(".workspace-profile");
  if (profile) {
    const toggle = profile.querySelector("summary");
    function closeOutside(event) {
      if (profile.open && !profile.contains(event.target)) profile.open = false;
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    profile.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !profile.open) return;
      event.preventDefault();
      profile.open = false;
      toggle.focus();
    });
    window.addEventListener("pagehide", () => { profile.open = false; });
  }

  for (const brand of document.querySelectorAll('.workspace-brand a, .sidebar a.brand-home')) {
    brand.removeAttribute('href');
    brand.removeAttribute('aria-label');
    brand.removeAttribute('aria-current');
  }

  document.addEventListener('smart-stock:ready', () => {
    const importAction = document.getElementById('dashboard-sales-import');
    if (importAction && typeof currentUser !== 'undefined' && currentUser?.role === 'owner') {
      importAction.hidden = false;
    }
    const heading = document.getElementById('dashboard-welcome');
    if (heading && typeof currentUser !== 'undefined' && currentUser?.first_name) {
      heading.textContent = 'Welcome, ' + currentUser.first_name;
    }
  }, {once: true});
  document.querySelectorAll('.workspace-navigation a[href="/daily-digest.html"]').forEach(link => link.remove());
})();
