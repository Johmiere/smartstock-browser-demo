/* Adds exact batch dates and a compact tracker without replacing existing alerts. */
(() => {
  const main = document.querySelector("main");
  const node = (tag, text = "", className = "") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  };
  const sheet = node("dialog", "", "panel-card expiry-sheet");
  sheet.setAttribute("aria-label", "Expiry Tracker");
  const show = node("button", "Expiry Tracker", "btn btn-secondary expiry-open");
  const close = node("button", "Close", "btn btn-secondary");
  const category = node("select");
  category.setAttribute("aria-label", "Product category");
  const results = node("div");
  const status = node("p");
  status.setAttribute("role", "status");
  let batches = [];
  let alertDays = 7;
  let byId = new Map();
  let byName = new Map();
  let pending;
  const dateOf = batch => Number(batch.no_expiry)
    ? {days: null, band: "neutral", text: "No expiry"}
    : expiryDates.describe(batch.expiry_date);

  function chip(target, batch) {
    let mark = target.querySelector(".expiry-date-chip");
    const date = batch && dateOf(batch);
    if (!date || date.days === null || date.days > alertDays) {
      mark?.remove();
      return;
    }
    if (!mark) {
      mark = node("small", "", "expiry-date-chip");
      target.append(mark);
    }
    if (mark.textContent !== date.text) mark.textContent = date.text;
    if (mark.dataset.band !== date.band) mark.dataset.band = date.band;
  }

  function decorate() {
    for (const row of main.querySelectorAll("#products-table [data-catalog-search]")) {
      const id = row.querySelector("[data-product-id]")?.dataset.productId;
      if (row.cells[0]) chip(row.cells[0], byId.get(id)?.[0]);
    }
    for (const row of main.querySelectorAll("#ai-table-wrap tbody tr, #sales-ai-table tbody tr, #current-stock tbody tr")) {
      if (row.cells.length < 4) continue;
      chip(row.cells[3], byName.get(row.cells[0].textContent.trim()));
    }
    for (const card of main.querySelectorAll(".stock-alert-card")) {
      const title = card.querySelector("h4 a");
      if (title) chip(card, byName.get(title.textContent.trim()));
    }
    const panel = document.getElementById("product-detail-panel");
    if (!panel || panel.hidden) return;
    const list = byId.get(panel.dataset.productId) || [];
    const key = JSON.stringify([expiryDates.manilaDay(), new Date().getUTCHours(), list]);
    let detail = panel.querySelector(".expiry-batch-detail");
    if (detail?.dataset.key === key) return;
    detail?.remove();
    detail = node("section", "", "expiry-batch-detail");
    detail.dataset.key = key;
    const rows = node("ul");
    for (const batch of list) {
      rows.append(node("li", `${dateOf(batch).text} · ${batch.quantity} units`));
    }
    if (!list.length) rows.append(node("li", "No remaining stock batches."));
    detail.append(node("h4", "Expiry by batch"), rows);
    panel.append(detail);
  }

  function renderSheet() {
    results.replaceChildren();
    const groups = [
      ["Expired", days => days < 0],
      ["Next " + alertDays + (alertDays === 1 ? " day" : " days"), days => days >= 0 && days <= alertDays],
    ];
    for (const [label, includes] of groups) {
      const matching = batches.filter(batch => batch.expiry_date && includes(dateOf(batch).days) &&
        (!category.value || (batch.category || "Other") === category.value));
      if (!matching.length) continue;
      const list = node("ul");
      for (const batch of matching) {
        const date = dateOf(batch);
        const row = node("li", `${batch.product_name} · ${batch.quantity} units`);
        const label = node("small", date.text, "expiry-date-chip");
        label.dataset.band = date.band;
        label.dataset.expiryDate = batch.expiry_date;
        row.append(label);
        list.append(row);
      }
      results.append(node("h4", label), list);
    }
    if (!results.children.length) results.append(node("p", "No expired batches or batches within your alert window for this selection."));
    const missing = batches.filter(batch => !batch.expiry_date && !Number(batch.no_expiry) &&
      (!category.value || (batch.category || "Other") === category.value));
    if (!missing.length) return;
    const details = node("details");
    const list = node("ul");
    details.append(node("summary", "Missing expiry dates (" + missing.length + ")"), list);
    for (const batch of missing) {
      const row = node("li", batch.product_name + " · " + batch.quantity + " units");
      if (currentUser.role === "owner") {
        const form = node("form", "", "expiry-toolbar");
        const input = node("input");
        input.type = "date";
        input.required = true;
        if (batch.received_at) input.min = batch.received_at.slice(0, 10);
        input.setAttribute("aria-label", "Expiry date for " + batch.product_name + " batch " + batch.batch_id);
        const save = node("button", "Save expiry", "btn btn-secondary");
        save.type = "submit";
        form.append(input, save);
        form.addEventListener("submit", async event => {
          event.preventDefault();
          save.disabled = true;
          try {
            await api("/api/expiry-tracker/" + batch.batch_id, {
              method: "PATCH", body: { expiry_date: input.value },
            });
            await refresh();
            status.textContent = "Expiry saved for " + batch.product_name + ".";
          } catch (error) {
            status.textContent = error.message;
          } finally {
            save.disabled = false;
          }
        });
        row.append(form);
      }
      list.append(row);
    }
    results.append(details);
  }

  async function refresh() {
    if (pending) return pending;
    pending = (async () => {
      try {
        const [rows, policy] = await Promise.all([
          api("/api/expiry-tracker", {timeoutMs: 12000}),
          api("/api/expiry-tracker/policy", {timeoutMs: 12000}),
        ]);
        batches = rows;
        alertDays = Number(policy.expiry_alert_days) || 7;
        byId = new Map();
        byName = new Map();
        const names = new Map();
        for (const batch of batches) {
          const id = String(batch.product_id);
          const list = byId.get(id) || [];
          list.push(batch);
          byId.set(id, list);
          if (!names.has(batch.product_name)) names.set(batch.product_name, id);
          else if (names.get(batch.product_name) !== id) names.set(batch.product_name, null);
          if (!byName.has(batch.product_name)) byName.set(batch.product_name, batch);
        }
        for (const [name, id] of names) if (!id) byName.delete(name);
        const selected = category.value;
        category.replaceChildren(new Option("All categories", ""));
        for (const name of [...new Set(batches.map(batch => batch.category || "Other"))].sort()) category.add(new Option(name));
        if ([...category.options].some(option => option.value === selected)) category.value = selected;
        status.textContent = "";
        decorate();
        renderSheet();
      } catch (error) {
        status.textContent = "Could not load expiry dates. " + error.message;
      }
    })();
    try { await pending; } finally { pending = null; }
  }

  document.addEventListener("smart-stock:ready", () => {
    if (!currentUser) return;
    const toolbar = node("div", "", "expiry-toolbar");
    const retry = node("button", "Refresh dates", "btn btn-secondary");
    toolbar.append(close, category, retry);
    sheet.append(node("h3", "Expiry Tracker"), toolbar, status, results);
    main.append(sheet);
    const anchor = document.getElementById("stock-review-actions") || main.querySelector("header") || main;
    anchor.append(show);
    show.addEventListener("click", () => { sheet.showModal(); void refresh(); });
    close.addEventListener("click", () => sheet.close());
    retry.addEventListener("click", refresh);
    category.addEventListener("change", renderSheet);
    new MutationObserver(decorate).observe(main, {
      childList: true, subtree: true, attributeFilter: ["hidden", "data-product-id"]
    });
    window.addEventListener("focus", refresh);
    document.addEventListener("smart-stock:inventory-policy-updated", refresh);
    function nextDay() {
      setTimeout(() => { void refresh(); nextDay(); }, expiryDates.untilMidnight() + 100);
    }
    nextDay();
    setInterval(() => {
      if (document.hidden) return;
      decorate();
      if (sheet.open) {
        for (const chip of results.querySelectorAll("[data-expiry-date]")) {
          chip.textContent = expiryDates.describe(chip.dataset.expiryDate).text;
        }
      }
    }, 60000);
    void refresh();
  }, { once: true });
})();
