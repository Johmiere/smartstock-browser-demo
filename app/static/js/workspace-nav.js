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
    const heading = document.getElementById('dashboard-welcome');
    if (heading && typeof currentUser !== 'undefined' && currentUser?.first_name) {
      heading.textContent = 'Welcome, ' + currentUser.first_name;
    }
  }, {once: true});
  const menu = document.querySelector('.workspace-navigation');
  if (!menu) return;
  const drawer = document.createElement('dialog');
  drawer.className = 'workspace-drawer';
  drawer.id = 'workspace-drawer';
  drawer.setAttribute('aria-label', 'Main navigation');
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'btn btn-secondary workspace-menu-toggle';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', drawer.id);
  trigger.innerHTML = '<span aria-hidden="true">☰</span> Menu';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-secondary';
  close.textContent = 'Close menu';
  close.addEventListener('click', () => drawer.close());
  const groups = [
    ['Overview', ['/dashboard.html']],
    ['POS', ['/sales.html', '/stock-history.html']],
    ['Inventory', ['/products.html', '/low-stock.html', '/reorder.html']],
    ['Reports & AI', ['/reports.html']],
    ['Manage store', ['/users.html']]
  ];
  menu.querySelectorAll('a[href="/daily-digest.html"]').forEach(link => link.remove());
  const links = [...menu.querySelectorAll('a[href]')];
  const settings = menu.querySelector('[data-workspace-settings]');
  for (const [label, paths] of groups) {
    const group = document.createElement('div');
    group.className = 'workspace-drawer-group';
    const heading = document.createElement('p');
    heading.textContent = label;
    group.append(heading);
    for (const path of paths) {
      const link = links.find(item => item.pathname === path);
      if (link) group.append(link);
    }
    if (label === 'Manage store' && settings) group.append(settings);
    menu.append(group);
  }
  menu.before(trigger);
  drawer.append(close, menu);
  document.body.append(drawer);
  trigger.addEventListener('click', () => drawer.showModal());
  drawer.addEventListener('close', () => trigger.focus());
  matchMedia('(max-width: 760px)').addEventListener('change', event => {
    if (event.matches && drawer.open) drawer.close();
  });
})();
