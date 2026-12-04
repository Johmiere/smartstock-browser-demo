"use strict";

const compactTasks = {
  "daily-digest": [
    ["#digest-actions", "View all urgent tasks", ""],
    ["#defense-profile", "Sales data profile", "ABC–XYZ and sales history"],
    ["#defense-simulation", "What-if simulator", "Compare reorder rules and peso impact"],
  ],
  products: [["#product-csv", "Bulk product import", "Preview and import a catalog CSV"]],
  "stock-history": [
    ["#movement-table", "Recorded changes", "Filter stock additions and deductions", "#history-filter"],
    ["#current-stock", "Current stock", "Check quantities on hand"],
  ],
  sales: [
    ["#sales-filter-form", "Sales history", "Find completed sales and imported records"],
    ["#best-sellers", "Best sellers", "Most units sold over the last 30 days"],
    ["#sales-ai-table", "Product monitoring", "Check forecasts and stock by product"],
  ],
  reorder: [
    ["#pending-orders-heading", "Pending drafts", "Review or approve draft orders"],
    ["#forecast-orders-heading", "Stock and forecasts", "Look up a product or supplier"],
  ],
  reports: [
    ["#sales-performance", "Sales & gross profit", "Compare 28-day periods"],
    ["#decision", "Product decision", "Review stock and seasonal evidence"],
    ["#evaluation", "Forecast evaluation", "Compare model accuracy"],
    ["#sources", "Grocery data", "Import and review historical sales"],
    ["#providers", "AI services", "See the active forecast and assistant providers"],
  ],
};

function mountCompactTasks(tasks) {
  const main = document.querySelector("main");
  const grid = document.createElement("div");
  grid.className = "compact-tasks";
  grid.setAttribute("aria-label", "Page functions");
  const dialogs = [];
  for (const [selector, title, description, extra] of tasks) {
    const section = document.querySelector(selector)?.closest("section");
    if (!section) continue;
    const dialog = document.createElement("dialog");
    dialog.className = "review-dialog compact-dialog";
    const heading = document.createElement("h3");
    heading.id = "compact-title-" + dialogs.length;
    heading.textContent = title;
    dialog.setAttribute("aria-labelledby", heading.id);
    const close = document.createElement("button");
    close.className = "btn btn-secondary";
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => dialog.close());
    const header = document.createElement("header");
    header.className = "review-dialog-header";
    header.append(heading, close);
    dialog.append(header);
    const opener = document.createElement("button");
    opener.className = "compact-task";
    opener.type = "button";
    opener.setAttribute("aria-haspopup", "dialog");
    const label = document.createElement("strong");
    label.textContent = title;
    const note = document.createElement("span");
    note.textContent = description;
    opener.append(label);
    if (description) opener.append(note);
    opener.addEventListener("click", () => dialog.showModal());
    dialog.addEventListener("close", () => opener.focus({preventScroll: true}));
    const priorityControl = selector === "#digest-actions" && document.getElementById("digest-priority-control");
    (priorityControl || grid).append(opener);
    if (extra) {
      const extraSection = document.querySelector(extra)?.closest("section");
      if (extraSection) dialog.append(extraSection);
    }
    section.before(dialog);
    dialog.append(section);
    const repeated = section.querySelector(":scope > .panel-header h3");
    if (repeated && (repeated.textContent.trim() === title ||
        (selector === "#best-sellers" && repeated.textContent.startsWith("Best sellers")))) repeated.hidden = true;
    const sync = () => {
      opener.hidden = section.hidden;
      if (section.hidden && dialog.open) dialog.close();
    };
    new MutationObserver(sync).observe(section, {attributes: true, attributeFilter: ["hidden"]});
    sync();
    dialogs.push(dialog);
  }
  if (!dialogs.length) return;
  const detailControls = document.getElementById("digest-detail-controls");
  if (detailControls) {
    detailControls.append(grid);
  } else if (document.body.dataset.page === "sales" || document.body.dataset.page === "products") {
    main.append(grid);
  } else {
    main.querySelector(".topbar")?.after(grid);
  }

  function showDeepLink() {
    if (!location.hash) return;
    let target;
    try { target = document.getElementById(decodeURIComponent(location.hash.slice(1))); }
    catch { return; }
    const dialog = target?.closest(".compact-dialog");
    if (!dialog || dialog.open || target.closest("section")?.hidden) return;
    for (const item of dialogs) if (item.open) item.close();
    dialog.showModal();
  }
  window.addEventListener("hashchange", showDeepLink);
  document.addEventListener("smart-stock:ready", showDeepLink, {once: true});
  showDeepLink();
}

const pageTasks = compactTasks[document.body.dataset.page];
if (pageTasks) mountCompactTasks(pageTasks);
