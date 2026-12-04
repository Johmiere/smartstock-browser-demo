"use strict";

document.addEventListener("smart-stock:ready", () => {
  const byId = (id) => document.getElementById(id);
  const filters = byId("mobile-alert-filters");
  if (!filters || !currentUser) return;
  const controls = [...filters.querySelectorAll("button[data-alert-filter]")];
  const reorderList = byId("low-stock-list");
  const forecastList = byId("mobile-forecast-alerts");
  const forecastMessage = byId("mobile-forecast-message");
  const reorderMessage = byId("page-message");
  const units = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });
  const category = byId("alert-category");
  const season = byId("alert-season");
  const classificationNote = byId("alert-classification-note");
  const urlFilter = new URLSearchParams(window.location.search).get("alert");
  let filter = controls.some(button => button.dataset.alertFilter === urlFilter) ? urlFilter : "reorder";
  const factsById = new Map();
  let facts;
  let pending;

  function matchesClassification(item) {
    if (category.value && (item.category || "Other") !== category.value) return false;
    if (!season.value) return true;
    const start = Number(item.season_start_month);
    const end = Number(item.season_end_month);
    if (!start || !end) return season.value === "general" && !item.missingSeason;
    if (season.value === "general") return false;
    const firstMonth = (Number(season.value) - 1) * 3 + 1;
    return [firstMonth, firstMonth + 1, firstMonth + 2].some((month) =>
      start <= end ? month >= start && month <= end : month >= start || month <= end);
  }

  function setCategories(items) {
    const selected = category.value;
    const labels = new Set(items.map(item => item.category || "Other"));
    for (const row of reorderList.children) labels.add(row.dataset.category || "Other");
    category.replaceChildren(new Option("All categories", ""),
      ...[...labels].sort((a, b) => a.localeCompare(b)).map(label => new Option(label, label)));
    category.value = labels.has(selected) ? selected : "";
  }

  function filterReorders() {
    const stockoutsOnly = filter === "stockout";
    const rows = [...reorderList.children];
    rows.forEach((row) => {
      const item = factsById.get(row.dataset.productId) || {category: row.dataset.category, missingSeason: true};
      row.hidden = (stockoutsOnly && row.dataset.priority !== "0") || !matchesClassification(item);
    });
    const empty = byId("mobile-alert-filter-empty");
    empty.textContent = "No alerts match the selected filters.";
    empty.hidden = !rows.length || rows.some((row) => !row.hidden);
    reorderMessage.hidden = stockoutsOnly && rows.length > 0 && !reorderMessage.classList.contains("error");
  }

  function textNode(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function createForecastCard(item) {
    const expired = item.expiry_status === "expired";
    const excess = filter === "excess";
    const label = excess ? "Projected excess" : expired ? "Expired batch" : "Near expiry";
    const card = document.createElement("li");
    card.className = "stock-alert-card";
    card.dataset.kind = excess ? "excess" : expired ? "expired" : "expiry";
    const header = document.createElement("div");
    header.className = "stock-alert-card-heading";
    const link = textNode("a", item.product_name);
    link.href = "/reports.html?product_id=" + encodeURIComponent(item.product_id) + "#decision";
    const name = document.createElement("h4");
    name.appendChild(link);
    header.append(name, textNode("span", label, "stock-alert-label"));
    const date = item.nearest_expiry || "Date unavailable";
    const metric = excess ? units.format(item.unsold_at_expiry) + " projected unsold at expiry · " + date
      : "Batch expiry · " + date;
    card.append(header, textNode("p", metric, "muted-text"),
      textNode("p", (excess ? item.suggested_action : item.expiry_action) || "", "stock-alert-action"));
    return card;
  }

  async function showForecast() {
    if (!facts) {
      forecastList.replaceChildren();
      showMessage(forecastMessage, "Checking forecast and batch records…");
      try {
        pending ??= api("/api/ai/items", {timeoutMs: 20000}).then(data => {
          byId("model-label").textContent = data.chronos_loaded ? "Chronos-Bolt forecast" : "Moving-average forecast";
          byId("off-season-count").textContent = units.format(data.items.filter(item => item.sale_season === "off_season").length);
          byId("expiry-alert-count").textContent = units.format(data.items.filter(item => ["expired", "watch"].includes(item.expiry_status)).length);
          byId("reorder-count").textContent = units.format(data.items.filter(item => item.low_stock).length);
          return data.items;
        }).finally(() => { pending = null; });
        facts = await pending;
        factsById.clear();
        facts.forEach(item => factsById.set(String(item.product_id), item));
        setCategories(facts);
        filterReorders();
      } catch (error) {
        byId("model-label").textContent = "Forecast summary unavailable. Use Refresh alerts to retry.";
        if (filter === "expiry" || filter === "excess") {
          showMessage(forecastMessage, error.message, "error");
        }
        return;
      }
    }
    if (filter !== "expiry" && filter !== "excess") return;
    const expiryRisk = filter === "expiry";
    const alerts = facts.filter((item) => matchesClassification(item) && (expiryRisk
      ? item.expiry_status === "expired" || item.expiry_status === "watch"
      : item.expiry_status !== "expired" && item.sale_season !== "off_season" && Number(item.unsold_at_expiry) > 0));
    alerts.sort(expiryRisk
      ? (a, b) => Number(b.expiry_status === "expired") - Number(a.expiry_status === "expired")
        || String(a.nearest_expiry).localeCompare(String(b.nearest_expiry))
      : (a, b) => b.unsold_at_expiry - a.unsold_at_expiry);
    forecastList.replaceChildren(...alerts.map(createForecastCard));
    showMessage(forecastMessage, alerts.length ? "" : category.value || season.value ? "No alerts match the selected filters." : (expiryRisk
      ? "No current batches have expired or are nearing expiry."
      : "No items with enough forecast data show a risk of excess stock."));
  }

  function selectFilter(next) {
    filter = next;
    controls.forEach((item) => item.setAttribute("aria-pressed", String(item.dataset.alertFilter === filter)));
    const reorder = filter === "reorder" || filter === "stockout";
    byId("mobile-reorder-feed").hidden = !reorder;
    byId("mobile-forecast-feed").hidden = reorder;
    if (reorder) filterReorders();
    else void showForecast();
  }
  controls.forEach(button => button.addEventListener("click", () => selectFilter(button.dataset.alertFilter)));
  for (const field of [category, season]) {
    field.addEventListener("change", () => {
      classificationNote.textContent = season.value === "general"
        ? "General products have no configured selling window."
        : "Products can belong to more than one season if their selling months overlap.";
      selectFilter(filter);
    });
  }
  byId("low-stock-refresh").addEventListener("click", () => {
    facts = undefined;
    void showForecast();
  });
  new MutationObserver(filterReorders).observe(reorderList, { childList: true });
  filters.hidden = false;
  selectFilter(filter);
  void showForecast();
}, { once: true });
