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
  const dead = button("No recent sales");
  const tabs = {fast, slow, dead};
  const header = node("div");
  header.className = "panel-header";
  header.append(node("h3", "Product Movers"), close);
  const toolbar = node("div");
  toolbar.className = "movers-toolbar";
  toolbar.append(fast, slow, dead);
  const search = node("input");
  search.type = "search";
  search.placeholder = "Search products";
  search.setAttribute("aria-label", "Search products");
  const category = node("select");
  category.setAttribute("aria-label", "Category");
  category.add(new Option("All categories", ""));
  const list = node("ul");
  list.className = "movers-results";
  const status = node("p");
  status.setAttribute("role", "status");
  const dialog = node("dialog");
  dialog.className = "panel-card movers-sheet";
  dialog.setAttribute("aria-label", "Product Movers");
  dialog.append(header, toolbar, search, category, status, list);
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
        : "Zero units sold in the window and " + e.stock + " units remain in stock.";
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
      (!category.value || item.category === category.value) && item.name.toLowerCase().includes(query));
    filtered.sort((a, b) => (mode === "fast" ? b.velocity - a.velocity : a.velocity - b.velocity)
      || a.name.localeCompare(b.name));
    list.replaceChildren(...filtered.map(rowFor));
    status.textContent = filtered.length ? filtered.length + " matching products" : "No matching products.";
  }
  Object.entries(tabs).forEach(([key, tab]) => tab.addEventListener("click", () => { mode = key; render(); }));
  search.addEventListener("input", render);
  category.addEventListener("change", render);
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
