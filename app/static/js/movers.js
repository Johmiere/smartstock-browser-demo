/* Show product movement and its classification evidence in one modal. */
document.addEventListener("smart-stock:ready", () => {
  if (!currentUser) return;
  const actions = document.getElementById("stock-review-actions");
  const node = (tag, text = "") => Object.assign(document.createElement(tag), {textContent: text});
  function button(label) {
    const control = node("button", label);
    control.type = "button";
    control.className = "btn btn-secondary";
    return control;
  }
  const open = button("Product Movers");
  const close = button("Close");
  const fast = button("Fast-moving");
  const slow = button("Slow-moving");
  const dead = button("Deadstock review");
  const no_recent_sales = button("No recent sales");
  const off_season = button("Off-season");
  const tabs = {fast, slow, dead, no_recent_sales, off_season};
  const header = node("div");
  header.className = "panel-header";
  header.append(node("h3", "Product Movers"), close);
  const toolbar = node("div");
  toolbar.className = "movers-toolbar";
  toolbar.append(...Object.values(tabs));
  const search = node("input");
  search.type = "search";
  search.placeholder = "Search products";
  search.setAttribute("aria-label", "Search products");
  const category = node("select");
  category.setAttribute("aria-label", "Category");
  category.add(new Option("All categories", ""));
  const season = node("select");
  season.setAttribute("aria-label", "Selling season");
  [["All seasons", ""], ["Year-round", "general"], ["Jan–Mar", "1"],
    ["Apr–Jun", "2"], ["Jul–Sep", "3"], ["Oct–Dec", "4"]]
    .forEach(([label, value]) => season.add(new Option(label, value)));
  const note = node("p", "Selling seasons follow the product’s configured months. Deadstock review flags zero recorded sales and stock on hand. Confirm stock availability and sales records before taking action.");
  const list = node("ul");
  list.className = "movers-results";
  const status = node("p");
  status.setAttribute("role", "status");
  const dialog = node("dialog");
  dialog.className = "panel-card movers-sheet";
  dialog.setAttribute("aria-label", "Product Movers");
  dialog.append(header, toolbar, search, category, season, note, status, list);
  actions.append(open);
  document.querySelector("main").append(dialog);

  let mode = "fast";
  let items;
  let loading = false;
  function rowFor(item) {
    const e = item.evidence;
    const row = node("li");
    const details = node("details");
    details.append(node("summary", "Why this classification?"));
    const rank = "Rank " + e.rank + " of " + e.compared + " eligible products in " + item.category + ". ";
    const rule = item.status === "fast"
      ? rank + "This places it in the top " + e.fast_percent + "% group for recorded sales velocity."
      : item.status === "slow"
        ? rank + "It falls in the bottom " + e.slow_percent + "% group and has " + item.cover +
          " days of stock cover (above " + e.cover_threshold + " days)."
        : ({
          off_season: "Outside its configured selling months. Review sales during its own season.",
          dead: `Zero recorded units in the last ${e.review_days} completed days and ${e.stock} units on hand today. Confirm stock was available and records are complete before marking deadstock.`,
          no_recent_sales: `Zero recorded units in ${e.sales_days} days. Sales or season history does not meet the ${e.review_days}-day review rule.`
        })[item.status];
    details.append(
      node("p", rule),
      node("p", e.units_sold + " units sold ÷ " + e.sales_days + " days = " + item.velocity +
        " units/day. On hand: " + e.stock + " units."),
      node("p", "Last " + e.trend_days + " days: " + e.recent_units + " units. Previous " +
        e.trend_days + " days: " + e.previous_units + " units.")
    );
    row.append(node("strong", item.name), node("span", " · " + item.velocity + " units/day " + item.trend), details);
    return row;
  }
  function render() {
    Object.entries(tabs).forEach(([key, tab]) => tab.setAttribute("aria-pressed", String(key === mode)));
    if (!items) return;
    const query = search.value.trim().toLowerCase();
    const filtered = items.filter(item => item.status === mode &&
      (!season.value || (season.value === "general" ? item.season === "general"
        : item.selling_quarters.includes(Number(season.value)))) &&
      (!category.value || item.category === category.value) && item.name.toLowerCase().includes(query));
    filtered.sort((a, b) => (mode === "fast" ? b.velocity - a.velocity : a.velocity - b.velocity)
      || a.name.localeCompare(b.name));
    list.replaceChildren(...filtered.map(rowFor));
    status.textContent = filtered.length ? filtered.length + " matching products" : "No matching products.";
  }
  Object.entries(tabs).forEach(([key, tab]) => tab.addEventListener("click", () => { mode = key; render(); }));
  search.addEventListener("input", render);
  category.addEventListener("change", render);
  season.addEventListener("change", render);
  close.addEventListener("click", () => dialog.close());
  open.addEventListener("click", async () => {
    dialog.showModal();
    render();
    if (items || loading) return;
    loading = true;
    status.textContent = "Loading product movement…";
    try {
      items = await api("/api/movers", {timeoutMs: 12000});
      for (const name of [...new Set(items.map(item => item.category))].sort()) category.add(new Option(name));
      render();
    } catch (error) {
      status.textContent = error.message + " Close and reopen to retry.";
    } finally { loading = false; }
  });
}, {once: true});
