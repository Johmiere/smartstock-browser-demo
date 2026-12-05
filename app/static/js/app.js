let csrfValue = "";
let currentUser = null;
let specialDiscountRate = 0.20;
let refreshStockAlerts = () => {};

async function api(path, options) {
  const opts = options || {};
  const method = (opts.method || "GET").toUpperCase();
  const headers = new Headers(opts.headers || {});
  let body = opts.body;
  if (body && !(body instanceof FormData) && typeof body !== "string") {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(body);
  }
  if (method !== "GET" && method !== "HEAD") {
    if (!csrfValue) await refreshCsrf();
    headers.set("X-CSRF-Token", csrfValue);
  }
  let response;
  try {
    const signal = opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined;
    response = await fetch(path, { method, headers, body, signal, credentials: "same-origin" });
  } catch (cause) {
    if (cause.name === "TimeoutError") throw new Error("The request took too long. Please retry.", { cause });
    throw new Error("Cannot reach Smart Stock. Check that the store server is running, then retry.", { cause });
  }
  let data;
  try {
    data = await response.json();
  } catch (cause) {
    if (response.ok) throw new Error("The server response was incomplete. Try again.", { cause });
  }
  if (!response.ok) {
    if (response.status === 401 && document.body.dataset.page) {
      window.location.href = "/";
    }
    const detail = Array.isArray(data?.detail) ? data.detail[0]?.msg : data?.detail;
    if (response.status === 403 && typeof detail === "string" && detail.startsWith("Session token expired.")) csrfValue = "";
    const error = new Error(detail || "Request failed. Check the API and database.");
    error.status = response.status;
    throw error;
  }
  return data;
}

async function refreshCsrf() {
  const data = await api("/api/auth/csrf");
  csrfValue = data.csrf_token || "";
  return csrfValue;
}

function showMessage(target, message, kind) {
  if (!target) return;
  if ((document.body.dataset.page === "products" || (document.body.dataset.page === "sales" && kind === "success")) && message && ["error", "success"].includes(kind)
      && target.id !== "product-barcode-status") {
    target.textContent = "";
    const host = target.closest("dialog[open]") || document.body;
    host.querySelector(".product-notice-toast")?.remove();
    const toast = document.createElement("aside");
    toast.className = "product-notice-toast " + kind;
    const announcement = document.createElement("span");
    announcement.setAttribute("role", kind === "error" ? "alert" : "status");
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "×";
    dismiss.setAttribute("aria-label", "Dismiss notification");
    dismiss.addEventListener("click", () => toast.remove());
    toast.append(announcement, dismiss);
    host.append(toast);
    announcement.textContent = message;
    if (kind === "success") setTimeout(() => toast.remove(), 2400);
    return;
  }
  target.textContent = message || "";
  target.className = "notice" + (kind ? " " + kind : "");
}

function addCell(row, value) {
  const cell = document.createElement("td");
  cell.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
  row.appendChild(cell);
  return cell;
}

function paginateRecords(container, rows, onPageChange) {
  const pageSize = 10;
  container.querySelector(".record-pagination")?.remove();
  rows.forEach(row => row.classList.remove("record-off-page"));
  const pages = Math.ceil(rows.length / pageSize);
  if (pages < 2) return;

  const nav = document.createElement("nav");
  nav.className = "record-pagination";
  nav.setAttribute("aria-label", "Record pages");
  container.append(nav);

  function showPage(page, moveFocus = false) {
    const start = (page - 1) * pageSize;
    rows.forEach((row, index) => row.classList.toggle("record-off-page", index < start || index >= start + pageSize));
    onPageChange?.();
    nav.replaceChildren();
    const count = document.createElement("span");
    count.setAttribute("role", "status");
    count.textContent = `${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length}`;
    nav.append(count);

    function button(label, destination, disabled = false, current = false) {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = label;
      control.disabled = disabled;
      if (current) control.setAttribute("aria-current", "page");
      control.addEventListener("click", () => showPage(destination, true));
      nav.append(control);
    }
    button("Previous", page - 1, page === 1);
    const first = Math.max(1, Math.min(page - 2, pages - 4));
    const last = Math.min(pages, first + 4);
    if (first > 1) button("1", 1);
    for (let number = first; number <= last; number++) button(String(number), number, false, number === page);
    if (last < pages) button(String(pages), pages);
    button("Next", page + 1, page === pages);
    if (moveFocus) {
      nav.querySelector('[aria-current="page"]').focus({ preventScroll: true });
      container.scrollIntoView({ block: "nearest" });
    }
  }
  showPage(1);
}

function buildTable(container, headers, dataRows, {paginate = true} = {}) {
  container.replaceChildren();
  const table = document.createElement("table");
  table.className = "product-table";
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  headers.forEach(function (label) {
    const th = document.createElement("th");
    th.textContent = label;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);
  const tbody = document.createElement("tbody");
  if (!dataRows.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = headers.length;
    cell.textContent = "No records yet.";
    row.appendChild(cell);
    tbody.appendChild(row);
  }
  dataRows.forEach(function (values) {
    const tr = document.createElement("tr");
    values.forEach(function (value) { addCell(tr, value); });
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  container.appendChild(table);
  if (paginate) paginateRecords(container, Array.from(tbody.rows));
}

function makeStatus(status) {
  const badge = document.createElement("span");
  badge.className = "status-badge status-" + (status || "unknown");
  badge.textContent = status || "unknown";
  return badge;
}

async function loadProfile() {
  currentUser = await api("/api/auth/me", { timeoutMs: 12000 });
  const name = document.getElementById("profile-name");
  const role = document.getElementById("profile-role");
  const avatar = document.getElementById("avatar");
  if (name) name.textContent = (currentUser.first_name + " " + currentUser.last_name).trim();
  if (role) role.textContent = currentUser.role;
  if (avatar) avatar.textContent = (currentUser.first_name || "S").slice(0, 1).toUpperCase();
  const menu = document.querySelector(".menu");
  if (currentUser.role !== "owner") menu?.querySelectorAll('a[href="/users.html"], a[href="/reports.html"]').forEach(link => link.remove());
  if (menu && !menu.querySelector('[href="/daily-digest.html"]')) {
    const digest = document.createElement("a");
    digest.className = "menu-item";
    digest.href = "/daily-digest.html";
    digest.textContent = "Daily Digest";
    menu.firstElementChild.after(digest);
  }
  if (currentUser.role === "owner") {
    const lowStockLink = document.querySelector('.menu a[href="/low-stock.html"]');
    if (lowStockLink && !document.querySelector('.menu a[href$="/reorder.html"]')) {
      const orders = document.createElement("a");
      orders.className = "menu-item";
      // The static entry also works on an instance running the previous
      // backend while the updated purchasing backend is available locally.
      orders.href = "/assets/reorder.html";
      orders.textContent = "Suggested Purchase Orders";
      lowStockLink.after(orders);
    }
  }
}

function attachLogout() {
  document.querySelectorAll("[data-logout]").forEach(function (button) {
    button.addEventListener("click", async function () {
      try {
        await api("/api/auth/logout", { method: "POST" });
        window.location.href = "/";
      } catch (error) {
        alert(error.message);
      }
    });
  });
}

async function initAuthPage() {
  const config = await api("/api/public-config");
  await refreshCsrf();
  const loginForm = document.getElementById("login-form");
  const registerForm = document.getElementById("register-form");
  const message = document.getElementById("auth-message");
  document.querySelectorAll("[data-auth-tab]").forEach(function (button) {
    button.addEventListener("click", function () {
      const register = button.dataset.authTab === "register";
      loginForm.hidden = register;
      registerForm.hidden = !register;
      showMessage(message, "", "");
    });
  });

  async function fillSelect(url, select, valueKey, labelKey) {
    const list = await api(url);
    list.forEach(function (item) {
      const option = document.createElement("option");
      option.value = item[valueKey];
      option.textContent = item[labelKey];
      select.appendChild(option);
    });
  }
  document.querySelector(".auth-tabs").hidden = !config.self_registration_enabled;
  if (config.self_registration_enabled) {
    document.querySelector('[data-auth-tab="register"]').hidden = false;
  }
  if (config.registration_new_store_only) {
    registerForm.querySelector(".form-header p").textContent = "Create an Owner account and manage your own grocery store.";
    document.getElementById("province").closest(".form-section").hidden = true;
    for (const name of ["province", "municipality", "barangay"]) document.getElementById(name).disabled = true;
    registerForm.querySelector(".radio-group").hidden = true;
    document.getElementById("existing-store-group").hidden = true;
    document.getElementById("new-store-group").hidden = false;
    document.getElementById("new-store-name").required = true;
  } else if (config.self_registration_enabled) {
    try {
      await fillSelect("/api/locations/provinces", document.getElementById("province"), "prov_id", "prov_name");
      await fillSelect("/api/locations/stores", document.getElementById("store-select"), "store_id", "store_name");
    } catch (error) {
      showMessage(message, "Cannot load registration lists. " + error.message, "error");
    }
  }
  const province = document.getElementById("province");
  const municipality = document.getElementById("municipality");
  const barangay = document.getElementById("barangay");
  province.addEventListener("change", async function () {
    municipality.replaceChildren(new Option("Select municipality", ""));
    barangay.replaceChildren(new Option("Select barangay", ""));
    municipality.disabled = true;
    barangay.disabled = true;
    if (!province.value) return;
    try {
      await fillSelect("/api/locations/municipalities?province_id=" + encodeURIComponent(province.value), municipality, "mun_id", "mun_name");
      municipality.disabled = false;
    } catch (error) { showMessage(message, error.message, "error"); }
  });
  municipality.addEventListener("change", async function () {
    barangay.replaceChildren(new Option("Select barangay", ""));
    barangay.disabled = true;
    if (!municipality.value) return;
    try {
      await fillSelect("/api/locations/barangays?municipality_id=" + encodeURIComponent(municipality.value), barangay, "brgy_id", "brgy_name");
      barangay.disabled = false;
    } catch (error) { showMessage(message, error.message, "error"); }
  });
  document.querySelectorAll('input[name="store-option"]').forEach(function (radio) {
    radio.addEventListener("change", function () {
      const creating = document.querySelector('input[name="store-option"]:checked').value === "new";
      document.getElementById("existing-store-group").hidden = creating;
      document.getElementById("new-store-group").hidden = !creating;
      document.getElementById("store-select").required = !creating;
      document.getElementById("new-store-name").required = creating;
    });
  });
  loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    showMessage(message, "Signing in…", "");
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: {
          email: document.getElementById("login-email").value,
          password: document.getElementById("login-password").value
        }
      });
      window.location.href = data.next || "/dashboard.html";
    } catch (error) { showMessage(message, error.message, "error"); }
  });
  loginForm.querySelector('button[type="submit"]').disabled = false;
  registerForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    showMessage(message, "Creating account…", "");
    const storeOption = config.registration_new_store_only ? "new" : document.querySelector('input[name="store-option"]:checked').value;
    try {
      const data = await api("/api/auth/register", {
        method: "POST",
        body: {
          first_name: document.getElementById("first-name").value,
          middle_name: document.getElementById("middle-name").value,
          suffix_name: document.getElementById("suffix-name").value,
          last_name: document.getElementById("last-name").value,
          email: document.getElementById("register-email").value,
          password: document.getElementById("register-password").value,
          confirm_password: document.getElementById("confirm-password").value,
          barangay_id: config.registration_new_store_only ? 1 : Number(barangay.value),
          store_option: storeOption,
          store_id: storeOption === "existing" ? Number(document.getElementById("store-select").value) : null,
          custom_store_name: document.getElementById("new-store-name").value
        }
      });
      const registeredEmail = document.getElementById("register-email").value;
      registerForm.reset();
      loginForm.hidden = false;
      registerForm.hidden = true;
      document.getElementById("login-email").value = registeredEmail;
      showMessage(message, data.message + " Your role is " + data.role + ".", "success");
      await refreshCsrf();
    } catch (error) { showMessage(message, error.message, "error"); }
  });
}

async function loadDashboard() {
  const summary = await api("/api/dashboard/summary");
  const count = new Intl.NumberFormat();
  document.getElementById("store-name").textContent = summary.store_name || "Store overview";
  document.getElementById("weekly-sales").textContent = count.format(summary.weekly_sales_quantity);
  document.getElementById("weekly-orders").textContent = count.format(summary.weekly_sale_lines);
  document.getElementById("products-count").textContent = count.format(summary.products_count);
  document.getElementById("stock-units").textContent = count.format(summary.stock_units);
  const chart = document.getElementById("sales-chart");
  chart.replaceChildren();
  const max = Math.max(1, ...summary.chart.map(function (d) { return d.quantity; }));
  summary.chart.forEach(function (day) {
    const col = document.createElement("div");
    col.className = "chart-column";
    const value = document.createElement("strong");
    value.textContent = day.quantity;
    const bar = document.createElement("div");
    bar.className = "chart-bar";
    bar.style.height = Math.max(3, Math.round((day.quantity / max) * 100)) + "px";
    const label = document.createElement("span");
    label.textContent = day.label;
    col.append(value, bar, label);
    chart.appendChild(col);
  });
  let ai;
  const alertStatus = document.getElementById("priority-status");
  try {
    ai = await api("/api/ai/items", {timeoutMs: 20000});
  } catch (error) {
    alertStatus.textContent = "Alert counts unavailable. Open Stock Alerts to refresh.";
    return;
  }
  const stockoutCount = ai.items.filter((item) => item.low_stock && Number(item.sellable_stock) <= 0).length;
  const expiryCount = ai.items.filter((item) => ["expired", "watch"].includes(item.expiry_status)).length;
  const reorderCount = ai.items.filter((item) => item.low_stock).length;
  document.getElementById("priority-stockout").textContent = count.format(stockoutCount);
  document.getElementById("priority-expiry").textContent = count.format(expiryCount);
  document.getElementById("priority-reorder").textContent = count.format(reorderCount);
  alertStatus.textContent = stockoutCount || expiryCount || reorderCount
    ? "Review stockouts and expiry first." : "No stock or expiry alerts in this review.";

}

function renderAiTable(container, items) {
  container.replaceChildren();
  const table = document.createElement("table");
  table.className = "product-table";
  const headers = ["Product", "Selling status", "Sellable units", "Expiry", "Forecast to expiry", "Reorder"];
  const trHead = document.createElement("tr");
  headers.forEach(function (label) { const th = document.createElement("th"); th.textContent = label; trHead.appendChild(th); });
  const thead = document.createElement("thead");
  thead.appendChild(trHead);
  const tbody = document.createElement("tbody");
  if (!items.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = headers.length;
    td.textContent = "No products yet. Add a product to see monitoring.";
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  items.forEach(function (item) {
    const tr = document.createElement("tr");
    const product = document.createElement("td");
    const link = document.createElement("a");
    link.href = "/reports.html?product_id=" + encodeURIComponent(item.product_id) + "#decision";
    link.textContent = item.product_name;
    product.appendChild(link);
    tr.appendChild(product);
    const season = document.createElement("td");
    const seasonBadge = makeStatus(productSeasonStyles[item.sale_season]);
    seasonBadge.textContent = productSeasonLabels[item.sale_season] || "General product";
    season.appendChild(seasonBadge);
    tr.appendChild(season);
    addCell(tr, (item.sellable_stock ?? item.current_stock) + " " + item.unit);
    const expiry = document.createElement("td");
    const expiryStates = { expired: ["red", "Expired batch"], watch: ["yellow", "Review expiry"], clear: ["green", "Dated"],
      unknown: ["unknown", "Unknown"], none: ["unknown", "No stock"] };
    const [color, label] = expiryStates[item.expiry_status] || ["unknown", item.nearest_expiry || "Unknown"];
    const expiryBadge = makeStatus(color);
    expiryBadge.textContent = label;
    expiry.appendChild(expiryBadge);
    if (item.nearest_expiry && label !== item.nearest_expiry) expiry.append(" " + item.nearest_expiry);
    tr.appendChild(expiry);
    const interval = item.forecast_range_available ? " (" + item.forecast_low + "–" + item.forecast_high + ")" : "";
    addCell(tr, item.forecast_until_expiry == null ? "—" : item.forecast_until_expiry + interval);
    const lowCell = document.createElement("td");
    if (item.low_stock) {
      const badge = makeStatus("blue");
      badge.textContent = "Reorder";
      lowCell.appendChild(badge);
    } else {
      lowCell.textContent = "—";
    }
    tr.appendChild(lowCell);
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  container.appendChild(table);
  paginateRecords(container, Array.from(tbody.rows));
}

const productSeasonLabels = {
  general: "General product",
  in_season: "In season",
  off_season: "Off-season product"
};
const productSeasonStyles = { general: "unknown", in_season: "green", off_season: "off_season" };
const productMonth = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
const productCurrency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

function monthName(month) {
  return productMonth.format(new Date(Date.UTC(2000, month - 1, 1)));
}

function productPriceLabel(price) {
  return price == null ? "—" : productCurrency.format(Number(price));
}

function productPlanningValues(form) {
  const values = new FormData(form);
  const start = values.get("season_start_month");
  const end = values.get("season_end_month");
  const cost = values.get("unit_cost");
  if (Boolean(start) !== Boolean(end)) {
    throw new Error("Choose both season months or leave both blank for a general product.");
  }
  return {
    projected_price: values.get("projected_price") || null,
    ...(cost === null ? {} : { unit_cost: cost || null }),
    season_start_month: start ? Number(start) : null,
    season_end_month: end ? Number(end) : null
  };
}

function showProductDetails(product) {
  const panel = document.getElementById("product-detail-panel");
  const overview = document.getElementById("product-overview");
  const maintenance = document.getElementById("product-maintenance-form");
  const startMonth = product.season_start_month;
  const endMonth = product.season_end_month;
  const hasCost = currentUser.role === "owner" && Object.hasOwn(product, "unit_cost");
  let season = "Year-round";
  if (startMonth && endMonth) {
    season = monthName(startMonth);
    if (startMonth !== endMonth) season += " – " + monthName(endMonth);
  }
  const fields = [
    ["Product ID", product.product_id],
    ["Barcode / SKU", product.product_barcode],
    ["Category", product.product_category],
    ["On hand", product.product_quantity + " " + product.product_unit],
    ["Current selling price", productPriceLabel(product.product_price)],
    ["Projected selling price", productPriceLabel(product.product_projected_price)],
    ...(hasCost ? [["Purchase cost per unit", productPriceLabel(product.unit_cost)]] : []),
    ["Seasonal window", season],
    ["Season status", productSeasonLabels[product.sale_season]],
    ["Total units sold", product.total_units_sold],
    ["Reorder level", product.reorder_level],
    ["Safety stock", product.safety_stock_units],
    ["Supplier lead time", product.supplier_lead_time_days + " days"],
    ["Nearest batch expiry", product.nearest_expiry || "Unknown"],
    ["Date added", product.product_date_added],
    ["Store", product.store_name]
  ];
  overview.replaceChildren();
  for (const [label, value] of fields) {
    const tile = document.createElement("div");
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value ?? "—";
    tile.append(term, detail);
    overview.appendChild(tile);
  }
  panel.dataset.productId = product.product_id;
  document.getElementById("product-detail-name").textContent = product.product_name;
  maintenance.elements.price.value = product.product_price;
  maintenance.elements.projected_price.value = product.product_projected_price ?? "";
  if (maintenance.elements.unit_cost) {
    maintenance.elements.unit_cost.value = product.unit_cost ?? "";
    maintenance.elements.unit_cost.disabled = !hasCost;
    document.getElementById("maintenance-cost-field").hidden = !hasCost;
  }
  maintenance.elements.season_start_month.value = product.season_start_month ?? "";
  maintenance.elements.season_end_month.value = product.season_end_month ?? "";
  maintenance.hidden = currentUser.role !== "owner";
  panel.hidden = false;
}

function syncStockExpiry() {
  document.getElementById("adjust-expiry").disabled = document.getElementById("adjust-action").value === "decrease";
}

function filterProductCatalog() {
  const query = (document.getElementById("catalog-search")?.value || "").trim().toLowerCase();
  const season = document.getElementById("catalog-season")?.value || "";
  const rows = document.querySelectorAll("#products-table [data-catalog-search]");
  const empty = document.querySelector("#products-table [data-catalog-empty]");
  const clear = document.getElementById("catalog-clear");
  let visible = 0;

  rows.forEach(function (row) {
    row.hidden = !row.dataset.catalogSearch.includes(query) || Boolean(season && row.dataset.catalogSeason !== season);
    if (!row.hidden) visible++;
  });
  if (clear) clear.disabled = !query && !season;
  if (!empty) return;
  empty.hidden = visible > 0;
  empty.cells[0].textContent = rows.length ? "No products match these filters." : "No products yet.";
  const count = document.getElementById("product-count");
  count.textContent = query || season ? "Showing " + visible + " of " + rows.length + " products" :
    rows.length + (rows.length === 1 ? " product" : " products");
  paginateProductCatalog();
}

function paginateProductCatalog() {
  const container = document.getElementById("products-table");
  const rows = Array.from(container.querySelectorAll("[data-catalog-search]"));
  rows.forEach(row => row.classList.remove("record-off-page"));
  paginateRecords(container, rows.filter(row => !row.hidden && !row.hasAttribute("data-status-mismatch")));
}

async function loadProducts() {
  const status = document.getElementById("catalog-load-status");
  const retry = document.getElementById("catalog-retry");
  retry.hidden = true;
  status.textContent = "Loading products…";
  let products;
  try {
    products = await api("/api/products", { timeoutMs: 15000 });
  } catch (error) {
    status.textContent = "Could not load products. " + error.message;
    retry.hidden = false;
    return;
  }
  status.textContent = "";
  const select = document.getElementById("adjust-product");
  select.replaceChildren(new Option("Select product", ""));
  products.forEach(function (product) {
    const option = document.createElement("option");
    option.value = product.product_id;
    option.textContent = product.product_name + " (" + product.product_quantity + ")";
    select.appendChild(option);
  });
  const wrap = document.getElementById("products-table");
  const headers = ["Name", "Barcode", "Stock", "Current price", "Projected price", "Season", "Actions"];
  wrap.replaceChildren();
  const table = document.createElement("table");
  table.className = "product-table";
  const head = document.createElement("thead");
  const rowHead = document.createElement("tr");
  headers.forEach(function (name) { const th = document.createElement("th"); th.textContent = name; rowHead.appendChild(th); });
  head.appendChild(rowHead);
  const body = document.createElement("tbody");
  const empty = document.createElement("tr");
  empty.dataset.catalogEmpty = "";
  addCell(empty, "").colSpan = headers.length;
  body.appendChild(empty);
  products.forEach(function (product) {
    const tr = document.createElement("tr");
    tr.dataset.catalogSearch = ((product.product_name || "") + " " + (product.product_barcode || "")).toLowerCase();
    tr.dataset.catalogSeason = product.sale_season || "general";
    addCell(tr, product.product_name);
    addCell(tr, product.product_barcode);
    const stockCell = addCell(tr, product.product_quantity + " " + (product.product_unit || "pieces"));
    if (product.product_quantity <= product.effective_reorder_level) stockCell.append(stockAlertNode("small", "stock-alert-label", product.product_quantity ? "⚠ Low stock" : "⚠ Out of stock"));
    addCell(tr, productPriceLabel(product.product_price));
    addCell(tr, productPriceLabel(product.product_projected_price));
    const seasonBadge = makeStatus(productSeasonStyles[tr.dataset.catalogSeason]);
    seasonBadge.textContent = productSeasonLabels[tr.dataset.catalogSeason];
    addCell(tr, "").replaceChildren(seasonBadge);
    const action = document.createElement("td");
    const controls = document.createElement("div");
    controls.className = "product-controls";
    const details = document.createElement("button");
    details.type = "button";
    details.className = "btn btn-secondary";
    details.textContent = "Details";
    details.dataset.productId = product.product_id;
    details.setAttribute("aria-controls", "product-detail-panel");
    details.setAttribute("aria-label", "Details for " + product.product_name);
    details.addEventListener("click", function () {
      showMessage(document.getElementById("product-detail-message"), "");
      showProductDetails(product);
      document.getElementById("product-detail-name").focus();
    });
    controls.appendChild(details);
    [["+", "increase", "Add stock for "], ["−", "decrease", "Reduce stock for "]].forEach(function ([symbol, adjustment, label]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-secondary";
      button.textContent = symbol;
      button.setAttribute("aria-label", label + product.product_name);
      button.disabled = adjustment === "decrease" && Number(product.product_quantity) <= 0;
      button.addEventListener("click", function () {
        select.value = product.product_id;
        document.getElementById("adjust-action").value = adjustment;
        const quantity = document.getElementById("adjust-quantity");
        quantity.value = "";
        document.getElementById("adjust-action").dispatchEvent(new Event("change"));
        document.getElementById("adjust-stock-panel").showModal();
        quantity.focus();
      });
      controls.appendChild(button);
    });
    if (currentUser.role === "owner" && !Number(product.has_sales) && !Number(product.has_movements)) {
      const button = document.createElement("button");
      button.className = "btn btn-danger";
      button.textContent = "Delete";
      button.addEventListener("click", async function () {
        if (!confirm("Delete this product?")) return;
        try {
          await api("/api/products/" + product.product_id, { method: "DELETE" });
          refreshStockAlerts();
          await loadProducts();
        }
        catch (error) { showMessage(document.getElementById("page-message"), error.message, "error"); }
      });
      controls.appendChild(button);
    }
    action.appendChild(controls);
    tr.appendChild(action);
    body.appendChild(tr);
  });
  table.append(head, body);
  wrap.appendChild(table);
  filterProductCatalog();
  const canAddProduct = currentUser.role === "owner";
  const addCost = document.getElementById("product-cost");
  if (addCost && canAddProduct) {
    const hasCost = !products.length || Object.hasOwn(products[0], "unit_cost");
    addCost.disabled = !hasCost;
    document.getElementById("product-cost-field").hidden = !hasCost;
  }
  const addProductLink = document.getElementById("catalog-add-product");
  if (addProductLink) addProductLink.hidden = !canAddProduct;
  const panel = document.getElementById("product-detail-panel");
  if (!panel.hidden) {
    const selected = products.find(function (product) { return String(product.product_id) === panel.dataset.productId; });
    if (selected) showProductDetails(selected);
    else panel.hidden = true;
  }
}

function initProductBarcode(form) {
  const scanButton = document.getElementById("product-barcode-scan");
  if (!scanButton) return;
  const barcode = document.getElementById("product-barcode");
  const name = document.getElementById("product-name");
  const status = document.getElementById("product-barcode-status");
  let lookupVersion = 0;

  function clearBarcodeCheck() {
    lookupVersion++;
    barcode.setCustomValidity("");
    showMessage(status, "");
  }

  barcode.addEventListener("input", clearBarcodeCheck);
  form.addEventListener("reset", clearBarcodeCheck);
  scanButton.addEventListener("click", function () {
    barcode.focus();
    barcode.select();
    showMessage(status, "Scan with Barcode to PC using Barcode + Enter, or type the code and press Enter.");
  });
  barcode.addEventListener("keydown", async function (event) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;

    barcode.value = barcode.value.trim();
    barcode.setCustomValidity("");
    const version = ++lookupVersion;
    if (!barcode.reportValidity()) {
      showMessage(status, "");
      return;
    }

    const value = barcode.value;
    showMessage(status, "Checking barcode…");
    try {
      const product = await api("/api/products/lookup?barcode=" + encodeURIComponent(value));
      if (version !== lookupVersion) return;
      const message = "This barcode is already registered to " + product.product_name + ".";
      barcode.setCustomValidity(message);
      showMessage(status, message, "error");
    } catch (error) {
      if (version !== lookupVersion) return;
      if (error.status === 404) {
        showMessage(status, "New barcode captured. Enter the product details and save.", "success");
        if (document.activeElement === barcode) name.focus();
      } else {
        showMessage(status, "Barcode check unavailable. Press Enter to retry.", "error");
      }
    }
  });
}

function initProducts() {
  const search = document.getElementById("catalog-search");
  const season = document.getElementById("catalog-season");
  search?.addEventListener("input", filterProductCatalog);
  season?.addEventListener("change", filterProductCatalog);
  document.getElementById("catalog-clear")?.addEventListener("click", function () {
    search.value = "";
    season.value = "";
    filterProductCatalog();
    search.focus();
  });
  document.querySelectorAll("[data-season-month]").forEach(function (select) {
    for (let month = 1; month <= 12; month++) select.add(new Option(monthName(month), String(month)));
  });
  const detailPanel = document.getElementById("product-detail-panel");
  const detailMessage = document.getElementById("product-detail-message");
  document.getElementById("product-detail-close").addEventListener("click", function () {
    detailPanel.hidden = true;
    const detailsButton = document.querySelector("#products-table [data-product-id='" + detailPanel.dataset.productId + "']");
    if (detailsButton && !detailsButton.closest("tr")?.hidden) detailsButton.focus();
    else search?.focus();
  });
  document.getElementById("product-maintenance-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
      await api("/api/products/" + detailPanel.dataset.productId + "/maintenance", {
        method: "PATCH",
        body: { price: form.elements.price.value, ...productPlanningValues(form) }
      });
      refreshStockAlerts();
      await loadProducts();
      showMessage(detailMessage, "Product details saved.", "success");
    } catch (error) {
      showMessage(detailMessage, error.message, "error");
    } finally {
      submit.disabled = false;
    }
  });
  const productForm = document.getElementById("product-form");
  const productDialog = document.getElementById("add-product-panel");
  document.getElementById("catalog-add-product").addEventListener("click", () => productDialog.showModal());
  document.getElementById("add-product-close").addEventListener("click", () => productDialog.close());
  productDialog.addEventListener("close", () => productDialog.querySelector(".product-notice-toast")?.remove());
  const productMessage = document.getElementById("product-form-message") || document.getElementById("page-message");
  const adjustMessage = document.getElementById("adjust-stock-message") || document.getElementById("page-message");
  initProductBarcode(productForm);
  productForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const submit = event.submitter || productForm.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
      await api("/api/products", {
        method: "POST",
        body: {
          product_name: document.getElementById("product-name").value,
          product_barcode: document.getElementById("product-barcode").value,
          product_quantity: Number(document.getElementById("product-quantity").value),
          category: document.getElementById("product-category").value,
          unit: document.getElementById("product-unit").value,
          price: Number(document.getElementById("product-price").value),
          reorder_level: Number(document.getElementById("reorder-level").value),
          supplier_lead_time_days: Number(document.getElementById("lead-time").value),
          safety_stock_units: Number(document.getElementById("safety-stock").value),
          expiry_date: document.getElementById("product-expiry").value || null,
          ...productPlanningValues(productForm)
        }
      });
      productForm.reset();
      productDialog.close();
      refreshStockAlerts();
      showMessage(productMessage, "Product added.", "success");
      await loadProducts();
    } catch (error) { showMessage(productMessage, error.message, "error"); }
    finally { submit.disabled = false; }
  });
  const stockDialog = document.getElementById("adjust-stock-panel");
  const stockAction = document.getElementById("adjust-action");
  document.querySelectorAll("[data-stock-dialog]").forEach(button => {
    button.addEventListener("click", () => {
      stockAction.value = button.dataset.stockDialog;
      stockAction.dispatchEvent(new Event("change"));
      stockDialog.showModal();
    });
  });
  document.getElementById("stock-dialog-close").addEventListener("click", () => stockDialog.close());
  stockAction.addEventListener("change", () => {
    document.getElementById("adjust-notes").required = stockAction.value === "decrease";
  });
  document.getElementById("adjust-action").addEventListener("change", syncStockExpiry);
  document.getElementById("adjust-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("button[type='submit']");
    submit.disabled = true;
    try {
      const id = document.getElementById("adjust-product").value;
      const action = document.getElementById("adjust-action").value;
      await api("/api/products/" + id + "/stock-adjustments", {
        method: "POST",
        body: {
          action: action,
          quantity: Number(document.getElementById("adjust-quantity").value),
          notes: document.getElementById("adjust-notes").value,
          expiry_date: action === "increase" ? document.getElementById("adjust-expiry").value || null : null
        }
      });
      showMessage(adjustMessage, "Stock updated.", "success");
      refreshStockAlerts();
      form.reset();
      syncStockExpiry();
      await loadProducts();
    } catch (error) { showMessage(adjustMessage, error.message, "error"); }
    finally { submit.disabled = false; }
  });
}

function saleTypeLabel(type) {
  return type === "seasonal" ? "Seasonal" : "General";
}

function paintCart(cart, locked, removeLine) {
  const wrap = document.getElementById("cart-table");
  wrap.replaceChildren();
  const table = document.createElement("table");
  table.className = "product-table";
  const head = document.createElement("thead");
  const hrow = document.createElement("tr");
  ["Product", "Qty", "Unit price", "Subtotal", "Action"].forEach(function (label) {
    const th = document.createElement("th"); th.textContent = label; hrow.appendChild(th);
  });
  head.appendChild(hrow);
  const body = document.createElement("tbody");
  let subtotalCents = 0;
  let totalUnits = 0;
  cart.forEach(function (line, index) {
    const tr = document.createElement("tr");
    const product = document.createElement("td");
    const name = document.createElement("strong");
    const details = document.createElement("small");
    name.textContent = line.product.product_name;
    details.textContent = line.product.product_barcode + " · " + saleTypeLabel(line.product.sale_type);
    details.className = "muted-text";
    product.append(name, details);
    tr.appendChild(product);
    addCell(tr, line.quantity);
    const priceCents = Math.round(Number(line.product.product_price || 0) * 100);
    const lineTotalCents = priceCents * line.quantity;
    subtotalCents += lineTotalCents;
    totalUnits += line.quantity;
    addCell(tr, "₱" + (priceCents / 100).toFixed(2));
    addCell(tr, "₱" + (lineTotalCents / 100).toFixed(2));
    const td = document.createElement("td");
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "btn btn-danger cart-remove"; remove.textContent = "Remove";
    remove.disabled = Boolean(locked);
    remove.addEventListener("click", function () { removeLine(index); });
    td.appendChild(remove); tr.appendChild(td); body.appendChild(tr);
  });
  if (!cart.length) {
    const tr = document.createElement("tr"); const td = document.createElement("td");
    td.colSpan = 5; td.textContent = "Cart is empty."; tr.appendChild(td); body.appendChild(tr);
  }
  table.append(head, body); wrap.appendChild(table);
  const discountType = document.getElementById("discount-type").value;
  const discountCents = discountType === "none" ? 0 : Math.round(subtotalCents * specialDiscountRate);
  document.getElementById("cart-breakdown").textContent = totalUnits + " units · Subtotal ₱" +
    (subtotalCents / 100).toFixed(2) + " · Discount ₱" + (discountCents / 100).toFixed(2);
  const totalCents = subtotalCents - discountCents;
  document.getElementById("cart-total").textContent = "Total ₱" + (totalCents / 100).toFixed(2);
  return totalCents;
}

function newCheckoutId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

async function loadSalesPage() {
  const discountConfig = await api("/api/public-config");
  specialDiscountRate = Number(discountConfig.special_discount_rate || 0);
  document.querySelector(".small-note").textContent =
    "Special discount rate: " + (specialDiscountRate * 100).toFixed(0) +
    "%. Confirm the store's required discount and tax policy before real transactions.";
  const barcode = document.getElementById("sale-barcode");
  const quantityField = document.getElementById("sale-quantity");
  const preview = document.getElementById("scan-preview");
  const addItem = document.getElementById("add-cart-item");
  const complete = document.getElementById("complete-sale");
  const discount = document.getElementById("discount-type");
  const reference = document.getElementById("discount-reference");
  const message = document.getElementById("page-message");
  let cart = [];
  let pending = null;
  let sending = false;
  let lookingUp = false;
  const scannerOptions = {
    isCheckoutLocked: function () { return Boolean(pending); },
    isAdding: function () { return lookingUp; },
    addBarcode: addBarcodeToCart
  };
  const phoneScanner = typeof initPosPhoneScanner === "function" ? initPosPhoneScanner(scannerOptions) : null;
  const pcScanner = typeof initPosCameraScanner === "function" ? initPosCameraScanner(scannerOptions) : null;

  const cash = document.getElementById('cash-tendered');
  const change = document.getElementById('cash-change');
  const vat = document.getElementById('vat-preview-mode');
  const vatStatus = document.getElementById('vat-preview-result');
  const paymentMethod = document.getElementById('payment-method');
  const online = document.getElementById('online-payment');
  const onlineReceived = document.getElementById('online-received');
  const qrStatus = document.getElementById('payment-qr-status');
  const qrImage = document.getElementById('payment-qr-image');
  const qrSave = document.getElementById('payment-qr-save');
  const receipt = document.getElementById('sale-receipt');
  let qrAvailable = false;
  function showQr(result) {
    qrAvailable = result.available;
    document.getElementById('payment-qr-editor').hidden = !result.can_edit;
    if (qrAvailable) qrImage.src = '/api/store/payment-qr/image?v=' + Date.now();
    qrImage.hidden = !qrAvailable;
    qrStatus.textContent = qrAvailable ? 'Scan using a compatible banking or wallet app. Check the payment in your store account before recording the sale.' : 'No store payment QR is set. The store owner can upload one.';
    updatePayment();
  }
  qrImage.addEventListener('error', () => {
    qrAvailable = false;
    qrImage.hidden = true;
    qrStatus.textContent = 'The payment QR could not be displayed. Try reopening Online payment or uploading a new PNG.';
    updatePayment();
  });
  paymentMethod.addEventListener('change', async () => {
    onlineReceived.checked = false;
    if (paymentMethod.value === 'online') {
      qrAvailable = false;
      qrStatus.textContent = 'Checking the store payment QR…';
      updatePayment();
      try { showQr(await api('/api/store/payment-qr', {timeoutMs: 10000})); }
      catch (error) { qrStatus.textContent = error.message; }
    }
    updatePayment();
  });
  onlineReceived.addEventListener('change', updatePayment);
  qrSave.addEventListener('click', async () => {
    const input = document.getElementById('payment-qr-file');
    if (!input.files.length) { qrStatus.textContent = 'Choose the PNG image of your store’s payment QR.'; return; }
    const body = new FormData();
    body.append('file', input.files[0]);
    qrSave.disabled = true;
    try {
      showQr(await api('/api/store/payment-qr', {method: 'POST', body, timeoutMs: 15000}));
      input.value = '';
      onlineReceived.checked = false;
      updatePayment();
    } catch (error) { qrStatus.textContent = error.message; }
    finally { qrSave.disabled = false; }
  });
  let totalCents = 0;
  const pesos = cents => '₱' + (cents / 100).toFixed(2);
  function updatePayment() {
    if (!cash || !vat) return true;
    const paid = Math.round(cash.valueAsNumber * 100);
    const isOnline = paymentMethod.value === 'online';
    const covered = isOnline ? qrAvailable && onlineReceived.checked : cash.validity.valid && Number.isSafeInteger(paid) && paid >= totalCents;
    online.hidden = !isOnline;
    document.getElementById('cash-payment').hidden = isOnline;
    paymentMethod.disabled = Boolean(pending);
    onlineReceived.disabled = Boolean(pending) || !qrAvailable;
    cash.disabled = Boolean(pending);
    change.textContent = !cart.length ? '' : covered ? 'Change: ' + pesos(paid - totalCents) : 'Enter cash that covers the total.';
    complete.disabled = sending || lookingUp || !cart.length || (!pending && !covered);
    const vatCents = vat.value === 'inclusive' ? Math.round(totalCents * 12 / 112) : 0;
    vatStatus.textContent = !cart.length || !vat.value ? '' : discount.value !== 'none'
      ? 'This preview covers undiscounted sales. Statutory discounts depend on item eligibility.'
      : 'Before VAT: ' + pesos(totalCents - vatCents) + ' · VAT included: ' + pesos(vatCents);
    return covered;
  }
  cash?.addEventListener('input', updatePayment);
  vat?.addEventListener('change', updatePayment);

  function updateControls() {
    const locked = Boolean(pending);
    barcode.disabled = locked;
    quantityField.disabled = locked;
    discount.disabled = locked;
    reference.disabled = locked;
    addItem.disabled = locked || lookingUp;
    complete.disabled = sending || lookingUp || !cart.length;
    complete.textContent = sending ? "Recording sale…" : locked ? "Retry checkout" : "Complete sale";
    phoneScanner?.update();
    pcScanner?.update();
    totalCents = paintCart(cart, locked, function (index) {
      cart.splice(index, 1);
      updateControls();
    });
    updatePayment();
  }

  async function addBarcodeToCart(value, quantity, isCurrent = function () { return true; }) {
    if (pending || lookingUp) return null;
    lookingUp = true;
    updateControls();
    try {
      const product = await api("/api/products/lookup?barcode=" + encodeURIComponent(value));
      if (!isCurrent()) return null;
      const found = cart.find(function (line) { return line.product.product_id === product.product_id; });
      const inCart = found ? found.quantity : 0;
      const stock = Number(product.sellable_quantity);
      if (quantity + inCart > stock || quantity + inCart > 10000) {
        const available = Math.max(0, Math.min(stock, 10000) - inCart);
        return { success: false, message: "You can add up to " + available + " more units of " + product.product_name + "." };
      }
      if (!found && cart.length >= 100) {
        return { success: false, message: "This checkout can contain up to 100 different products." };
      }
      if (found) {
        found.quantity += quantity;
        found.product = product;
      } else {
        cart.push({ product: product, quantity: quantity });
      }
      return { success: true, message: 'Added ' + quantity + ' × ' + product.product_name + ' to cart.' };
    } catch (error) {
      if (!isCurrent()) return null;
      return {
        success: false, message: error.message,
        retryable: !error.status || error.status === 408 || error.status === 429 || error.status >= 500
      };
    } finally {
      lookingUp = false;
      updateControls();
    }
  }

  addItem.addEventListener("click", async function () {
    const value = barcode.value.trim();
    const quantity = quantityField.valueAsNumber;
    if (!value) {
      showMessage(preview, "Scan a barcode or enter it manually.", "error");
      barcode.focus();
      return;
    }
    if (!Number.isInteger(quantity) || !quantityField.checkValidity()) {
      showMessage(preview, "Enter a whole quantity from 1 to 10,000.", "error");
      return;
    }
    const outcome = await addBarcodeToCart(value, quantity);
    if (!outcome) return;
    showMessage(preview, outcome.message, outcome.success ? "success" : "error");
    if (outcome.success) {
      if (barcode.value.trim() === value) barcode.value = "";
      if (quantityField.valueAsNumber === quantity) quantityField.value = "1";
    }
    barcode.focus();
  });
  barcode.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      addItem.click();
    }
  });
  discount.addEventListener("change", updateControls);
  const confirmation = document.getElementById("sale-confirmation");
  function confirmSale() {
    return new Promise(resolve => {
      confirmation.returnValue = "cancel";
      confirmation.querySelector("[data-sale-confirmation-total]").textContent =
        document.getElementById("cart-total").textContent;
      confirmation.addEventListener("close", () => resolve(confirmation.returnValue === "record"), { once: true });
      confirmation.showModal();
    });
  }
  complete.addEventListener("click", async function () {
    if (sending || confirmation.open) return;
    const retrying = Boolean(pending);
    if (!retrying) {
      if (!updatePayment()) return;
      if (!await confirmSale() || !updatePayment()) return;
      pending = {
        checkout_id: newCheckoutId(),
        items: cart.map(function (line) { return { product_id: line.product.product_id, quantity: line.quantity }; }),
        discount_type: discount.value,
        discount_reference: reference.value,
        payment_method: paymentMethod.value,
        cash_cents: paymentMethod.value === "cash" ? Math.round(cash.valueAsNumber * 100) : null
      };
      phoneScanner?.pauseForCheckout();
      pcScanner?.pauseForCheckout();
    }
    sending = true;
    updateControls();
    try {
      const result = await api("/api/sales", { method: "POST", body: pending });
      if (!result.transaction_id) throw new Error("Checkout confirmation was unavailable.");
      const paidCents = pending.cash_cents;
      document.getElementById('receipt-number').textContent = 'Receipt #' + result.transaction_id;
      const receiptDate = document.getElementById('receipt-date');
      const soldAt = new Date(result.sold_at || '');
      if (Number.isFinite(soldAt.getTime())) {
        receiptDate.dateTime = result.sold_at;
        receiptDate.textContent = new Intl.DateTimeFormat('en-PH', {
          year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
          timeZone: 'Asia/Manila', timeZoneName: 'short'
        }).format(soldAt);
      } else {
        receiptDate.removeAttribute('datetime');
        receiptDate.textContent = 'Sale date unavailable';
      }
      const discountType = { none: 'None', pwd: 'PWD', senior: 'Senior Citizen' }[result.discount_type ?? pending.discount_type];
      const paymentType = { cash: 'Cash', online: 'Online payment (QR)' }[result.payment_method ?? pending.payment_method];
      const receiptItems = document.getElementById('receipt-items');
      receiptItems.replaceChildren();
      for (const line of cart) {
        const item = document.createElement('li');
        item.textContent = line.quantity + ' × ' + line.product.product_name;
        receiptItems.append(item);
      }
      const total = Math.round(result.total * 100);
      const rows = [
        ['Subtotal', pesos(Math.round(result.subtotal * 100))],
        ['Discount type', discountType || 'Unspecified'],
        ['Discount amount', pesos(Math.round(result.discount * 100))],
        ['Total paid', pesos(total), 'receipt-total'],
        ['Payment method', paymentType || 'Unspecified']
      ];
      if (paidCents !== null) rows.push(['Cash received', pesos(paidCents)], ['Change', pesos(paidCents - total)]);
      const receiptTotals = document.getElementById('receipt-totals');
      receiptTotals.replaceChildren();
      for (const [label, value, emphasis] of rows) {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const amount = document.createElement('dd');
        term.textContent = label;
        amount.textContent = value;
        if (emphasis) row.className = emphasis;
        row.append(term, amount);
        receiptTotals.append(row);
      }
      pending = null;
      cart = [];
      onlineReceived.checked = false;
      const mobileCart = document.getElementById('mobile-pos-cart');
      if (mobileCart?.open) mobileCart.close();
      receipt.showModal();
      preview.textContent = "Scan a barcode or type it and press Enter.";
      preview.className = "muted-text";
      reference.value = "";
      discount.value = "none";
      if (cash) cash.value = "";
      showMessage(message, "Sale complete · " + pesos(total), "success");
      refreshStockAlerts();
      loadSalesHistory();
      loadSalesOverview();
    } catch (error) {
      const checkoutRejected = [400, 404, 409, 422].includes(error.status);
      const firstAttemptRejected = !retrying && error.status >= 400 && error.status < 500 && error.status !== 408;
      if (checkoutRejected || firstAttemptRejected) {
        pending = null;
        showMessage(message, error.message, "error");
      } else {
        showMessage(message, "Checkout could not be confirmed. Keep this tab open and choose Retry checkout when the connection returns.", "error");
      }
    } finally {
      sending = false;
      updateControls();
      if (!pending && !receipt.open) barcode.focus();
    }
  });
  document.getElementById("sales-filter-form").addEventListener("submit", function (event) {
    event.preventDefault();
    loadSalesHistory();
  });
  updateControls();
  document.querySelectorAll("[data-sales-overview-retry]").forEach(button => button.addEventListener("click", loadSalesOverview));
  await Promise.all([loadSalesHistory(), loadSalesOverview()]);
}

let salesOverviewRequest = 0;
async function loadSalesOverview() {
  const request = ++salesOverviewRequest;
  const modelLabel = document.getElementById("sales-model-label");
  const requestPanel = async (url, statusId, tableId, loading, unavailable, draw) => {
    const status = document.getElementById(statusId);
    const table = document.getElementById(tableId);
    const retry = status.parentElement.querySelector("[data-sales-overview-retry]");
    retry.hidden = true;
    showMessage(status, loading);
    try {
      const data = await api(url, {timeoutMs: 20000});
      if (request !== salesOverviewRequest) return;
      const message = draw(table, data);
      showMessage(status, message);
    } catch (_error) {
      if (request !== salesOverviewRequest) return;
      showMessage(status, unavailable + " Select Retry to load it again.", "error");
      retry.hidden = false;
    }
  };

  await Promise.all([
    requestPanel("/api/ai/items", "sales-monitoring-status", "sales-ai-table",
      "Loading product monitoring…", "Product monitoring is unavailable.", (table, data) => {
        modelLabel.textContent = data.chronos_loaded ? "Chronos-Bolt" : "Moving-average fallback";
        if (!data.items.length) {
          table.replaceChildren();
          return "Add products to see stock and forecast information.";
        }
        renderAiTable(table, data.items);
        return data.items.length + " products · Use the page controls below the table to see more.";
      }),
    requestPanel("/api/sales/best-sellers", "best-sellers-status", "best-sellers",
      "Loading best sellers…", "Best sellers are unavailable.", (table, items) => {
        if (!items.length) {
          table.replaceChildren();
          return "No sales were recorded in the last 30 days.";
        }
        buildTable(table, ["Product", "Barcode", "Units sold"],
          items.map(item => [item.product_name, item.product_barcode, item.sold_last_30_days]));
        return "Top products by units sold in the last 30 days.";
      }),
  ]);
}

let salesHistoryRequest = 0;
async function loadSalesHistory() {
  const request = ++salesHistoryRequest;
  const params = new URLSearchParams({ limit: "100" });
  const type = document.getElementById("sales-type-filter").value;
  const from = document.getElementById("sales-date-from").value;
  const to = document.getElementById("sales-date-to").value;
  const message = document.getElementById("sales-history-message");
  const table = document.getElementById("recent-sales");
  if (type) params.set("sale_type", type);
  if (from) params.set("date_from", from);
  if (to) params.set("date_to", to);
  try {
    const sales = await api("/api/sales?" + params);
    if (request !== salesHistoryRequest) return;
    showMessage(message, sales.length === 100 ? "Showing the latest 100 matching items." : "", "");
    buildTable(table, ["Date & time", "Source", "Receipt", "Product", "Barcode", "Sale type", "Quantity", "Unit price", "Line total"], sales.map(function (item) {
      const source = {pos: "POS checkout", historical_import: "Imported history", history: "Imported history", legacy: "Legacy record"}[item.sale_source];
      return [item.sale_date, source, item.sale_transaction_id, item.product_name, item.product_barcode,
        saleTypeLabel(item.sale_type), item.sale_quantity,
        item.sale_source === "history" || item.sale_source === "historical_import" ? null : "₱" + Number(item.sale_unit_price).toFixed(2),
        item.sale_source === "history" || item.sale_source === "historical_import" ? null : "₱" + Number(item.line_total).toFixed(2)];
    }));
  } catch (error) {
    if (request !== salesHistoryRequest) return;
    table.replaceChildren();
    showMessage(message, error.message, "error");
  }
}

const historyPageSize = 12;
let historyPage = 1;
let historyCanGoNext = false;
let historyFilters = new URLSearchParams();
let historyRequest = 0;

function readHistoryFilters() {
  const filters = new URLSearchParams();
  for (const [id, field] of [
    ["history-type", "movement_type"], ["history-from", "date_from"], ["history-to", "date_to"],
    ["history-product", "product_id"], ["history-user", "user_id"],
  ]) {
    const value = document.getElementById(id).value;
    if (value) filters.set(field, value);
  }
  return filters;
}

async function loadHistory(page = 1, filters = historyFilters) {
  const request = ++historyRequest;
  const params = new URLSearchParams(filters);
  params.set("page", page);
  params.set("page_size", historyPageSize);
  const table = document.getElementById("movement-table");
  const status = document.getElementById("history-message");
  const pagination = document.getElementById("history-pagination");
  const previous = document.getElementById("history-prev");
  const next = document.getElementById("history-next");
  previous.disabled = true;
  next.disabled = true;
  table.setAttribute("aria-busy", "true");
  showMessage(status, "");

  try {
    const movements = await api("/api/stock/movements?" + params.toString());
    if (request !== historyRequest) return;
    historyPage = movements.page;
    historyFilters = filters;
    const first = (movements.page - 1) * movements.page_size + 1;
    const last = first + movements.items.length - 1;
    pagination.hidden = !movements.items.length;
    document.getElementById("history-page").textContent = movements.items.length
      ? first + "–" + last + " of " + movements.total : "";
    buildTable(table, ["Product", "Change", "Date & time", "Qty", "Before", "After", "Recorded by", "Notes"],
      movements.items.map(function (m) {
        return [m.product_name, m.movement_type === "bulk_import" ? "Bulk Import Received" : m.movement_type, m.movement_date, m.quantity, m.previous_quantity, m.new_quantity,
          ((m.users_fname || "") + " " + (m.users_lname || "")).trim(), m.notes];
      }), {paginate: false});
    previous.disabled = historyPage <= 1;
    historyCanGoNext = last < movements.total;
    next.disabled = !historyCanGoNext;
  } catch (error) {
    if (request !== historyRequest) return;
    showMessage(status, error.message, "error");
    previous.disabled = historyPage <= 1;
    next.disabled = !historyCanGoNext;
  } finally {
    if (request === historyRequest) table.setAttribute("aria-busy", "false");
  }
}

async function loadCurrentStock() {
  const status = document.getElementById("current-stock-message");
  try {
    const stock = await api("/api/stock");
    buildTable(document.getElementById("current-stock"), ["Product", "Barcode", "On hand", "Nearest expiry"],
      stock.map(function (p) { return [p.product_name, p.product_barcode, p.current_stock, p.nearest_expiry]; }));
    showMessage(status, "");
  } catch (error) {
    showMessage(status, error.message, "error");
  }
}

function stockAlertPriority(item) {
  if (item.sale_season === "off_season") return 1;
  return Number(item.sellable_stock) === 0 ? 0 : 2;
}

const stockAlertLabels = ["No sellable stock", "Seasonal order due", "Reorder point"];

function stockAlertNode(tag, className, textContent) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent) node.textContent = textContent;
  return node;
}

function stockAlertLink(item, label) {
  const link = stockAlertNode("a", "", label);
  link.href = "/reports.html?product_id=" + encodeURIComponent(item.product_id) + "#decision";
  return link;
}

function renderLowStock(data, alerts) {
  const summary = document.getElementById("low-stock-summary");
  const list = document.getElementById("low-stock-list");
  const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const quantity = (value) => value == null ? "—" : format.format(value);
  document.getElementById("low-stock-model").textContent = data.chronos_loaded ? "Chronos-Bolt and stock rules" : "Moving-average forecast and stock rules";
  showMessage(document.getElementById("page-message"), alerts.length ? "" : "No products currently need a reorder review.");
  summary.replaceChildren(...[
    ["Active alerts", alerts.length],
    [stockAlertLabels[0], alerts.filter((item) => stockAlertPriority(item) === 0).length],
    [stockAlertLabels[1], alerts.filter((item) => stockAlertPriority(item) === 1).length],
  ].map(([label, count]) => {
    const card = stockAlertNode("div", "stock-alert-stat");
    card.append(stockAlertNode("strong", "", quantity(count)), stockAlertNode("span", "", label));
    return card;
  }));
  summary.hidden = false;
  list.replaceChildren(...alerts.map((item) => {
    const priority = stockAlertPriority(item);
    const seasonal = item.seasonal_evidence;
    const card = stockAlertNode("li", "stock-alert-card");
    card.dataset.priority = String(priority);
    card.dataset.productId = String(item.product_id);
    card.dataset.category = item.category || "Other";
    const header = stockAlertNode("div", "stock-alert-card-heading");
    const title = stockAlertNode("h4", "");
    title.append(stockAlertLink(item, item.product_name));
    header.append(title, stockAlertNode("span", "stock-alert-label", stockAlertLabels[priority]));
    const metric = priority === 1
      ? `Usable through opening: ${quantity(seasonal?.units_usable_through_opening)} ${item.unit} · Order by ${seasonal?.order_by || "—"}`
      : `Sellable stock: ${quantity(item.sellable_stock)} ${item.unit} · Reorder at ${quantity(item.low_stock_threshold)}`;
    card.append(header, stockAlertNode("p", "muted-text", metric),
      stockAlertNode("p", "stock-alert-action", item.low_stock_action));
    if (item.expiry_status === "expired") card.append(stockAlertNode("p", "stock-alert-expiry", item.expiry_action));
    return card;
  }));
}

function initStockAlerts(page) {
  const onAlertsPage = page === "low-stock";
  const top = document.querySelector(".topbar-actions");
  if (!top && !onAlertsPage) return;
  const host = stockAlertNode("div", "stock-alert-control");
  const toggle = stockAlertNode("button", "stock-alert-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "stock-alert-popover");
  toggle.setAttribute("aria-label", "Low stock notifications");
  const bell = stockAlertNode("span", "", "🔔");
  bell.setAttribute("aria-hidden", "true");
  const count = stockAlertNode("span", "stock-alert-count");
  count.hidden = true;
  toggle.append(bell, count);
  const panel = stockAlertNode("section", "stock-alert-popover");
  panel.id = "stock-alert-popover";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Low stock notifications");
  const heading = stockAlertNode("h3", "", "Low stock alerts");
  const status = stockAlertNode("p", "muted-text", "Checking stock…");
  const items = stockAlertNode("ul", "stock-alert-popover-list");
  const openPage = stockAlertNode("a", "stock-alert-open", "View all low stock alerts");
  openPage.href = "/low-stock.html";
  panel.append(heading, status, items, openPage);
  const retryAlerts = stockAlertNode("button", "btn btn-secondary", "Retry");
  retryAlerts.type = "button";
  retryAlerts.hidden = true;
  panel.append(retryAlerts);
  host.append(toggle, panel);
  if (!onAlertsPage) top.prepend(host);

  function openPanel(open) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  }
  toggle.addEventListener("click", () => openPanel(panel.hidden));
  openPage.addEventListener("click", () => openPanel(false));
  document.addEventListener("click", (event) => {
    if (!host.contains(event.target)) openPanel(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) { openPanel(false); toggle.focus(); }
  });

  const toast = stockAlertNode("aside", "stock-alert-toast");
  toast.hidden = true;
  const announcement = stockAlertNode("p", "stock-alert-action");
  announcement.setAttribute("role", "status");
  const view = stockAlertNode("a", "", "Review alerts");
  view.href = openPage.href;
  const dismiss = stockAlertNode("button", "btn btn-tertiary", "Dismiss");
  dismiss.type = "button";
  dismiss.addEventListener("click", () => { toast.hidden = true; toggle.focus({ preventScroll: true }); });
  toast.append(announcement, view, dismiss);
  if (!onAlertsPage) document.body.append(toast);

  const storageKey = `smart-stock-alerts:${currentUser.store_id}:${currentUser.user_id}`;
  let previous = new Set();
  let announced = null;
  let fetching = false;
  try { previous = new Set(JSON.parse(sessionStorage.getItem(storageKey) || "[]")); } catch (_) {}

  const refresh = document.getElementById("low-stock-refresh");
  async function update() {
    if (fetching || document.hidden) return;
    fetching = true;
    retryAlerts.hidden = true;
    if (refresh) refresh.disabled = true;
    try {
      const [data, inventory] = await Promise.all([
        api("/api/ai/items?status=blue", { timeoutMs: 20000 }),
        api("/api/inventory/actions", { timeoutMs: 15000 })
      ]);
      const known = new Set(data.items.map(item => item.product_id));
      for (const item of inventory.actions) {
        if (known.has(item.product_id) || !item.tags.some(tag => tag === "low_stock" || tag === "out_of_stock")) continue;
        data.items.push({product_id:item.product_id, product_name:item.name, sellable_stock:item.stock,
          low_stock_threshold:item.threshold, unit:"units", low_stock:true, low_stock_action:item.recommendations[0]});
      }
      const alerts = [...data.items].sort((a, b) => stockAlertPriority(a) - stockAlertPriority(b)
        || a.product_name.localeCompare(b.product_name));
      if (onAlertsPage) {
        renderLowStock(data, alerts);
        return;
      }
      const alertKey = (item) => `${item.product_id}:${stockAlertPriority(item)}`;
      const fresh = alerts.filter((item) => !previous.has(alertKey(item)));
      previous = new Set(alerts.map(alertKey));
      try { sessionStorage.setItem(storageKey, JSON.stringify([...previous])); } catch (_) {}

      const total = alerts.length;
      count.textContent = total > 99 ? "99+" : String(total);
      count.hidden = total === 0;
      toggle.setAttribute("aria-label", `Low stock notifications (${total} active)`);
      status.textContent = total ? `${total} active · ${Math.min(total, 4)} shown` : "No active reorder alerts.";
      items.replaceChildren(...alerts.slice(0, 4).map((item) => {
        const row = stockAlertNode("li", "");
        row.append(stockAlertLink(item, item.product_name), stockAlertNode("p", "muted-text", item.low_stock_action));
        return row;
      }));
      if (fresh.length) {
        announced = alertKey(fresh[0]);
        toast.hidden = false;
        announcement.textContent = `${fresh.length} new stock ${fresh.length === 1 ? "alert" : "alerts"}. ${fresh[0].product_name}: ${stockAlertLabels[stockAlertPriority(fresh[0])]}.`;
      } else if (!previous.has(announced)) {
        toast.hidden = true;
      }
    } catch (_) {
      status.textContent = "Stock alerts could not refresh. Check the store connection.";
      retryAlerts.hidden = false;
      if (page === "low-stock") showMessage(document.getElementById("page-message"), status.textContent, "error");
    } finally {
      fetching = false;
      if (refresh) refresh.disabled = false;
    }
  }

  refresh?.addEventListener("click", update);
  retryAlerts.addEventListener("click", update);
  document.addEventListener("visibilitychange", update);
  setInterval(update, 60000);
  refreshStockAlerts = update;
  return update();
}

async function loadUsers() {
  try {
    const users = await api("/api/users");
    document.getElementById("users-message").textContent = "";
    buildTable(document.getElementById("users-table"), ["ID", "Name", "Email", "Role"],
      users.map(function (u) { return [u.users_id, (u.users_fname || "") + " " + (u.users_lname || ""), u.cre_username, u.users_role]; }));
  } catch (error) {
    showMessage(document.getElementById("users-message"), error.message, "error");
  }
}

async function initAppPage(page) {
  if (page !== "products") await refreshCsrf();
  try { await loadProfile(); }
  catch (error) {
    if (error.status === 401) { window.location.href = "/"; return; }
    if (page !== "products") throw error;
    const retry = document.getElementById("catalog-retry");
    document.getElementById("catalog-load-status").textContent = "Could not load your store profile. " + error.message;
    retry.hidden = false;
    retry.addEventListener("click", () => window.location.reload(), { once: true });
    return;
  }
  attachLogout();
  const alerts = page === "products" ? undefined : initStockAlerts(page);
  if (page === "dashboard") { await loadDashboard(); }
  if (page === "products") {
    initProducts();
    document.getElementById("catalog-retry").addEventListener("click", loadProducts);
    await loadProducts();
    setTimeout(() => initStockAlerts(page), 0);
  }
  if (page === "sales") { await loadSalesPage(); }
  if (page === "stock-history") {
    document.getElementById("history-filter").addEventListener("submit", function (event) {
      event.preventDefault();
      void loadHistory(1, readHistoryFilters());
    });
    document.getElementById("history-prev").addEventListener("click", () => loadHistory(historyPage - 1));
    document.getElementById("history-next").addEventListener("click", () => loadHistory(historyPage + 1));
    await Promise.all([loadHistory(), loadCurrentStock()]);
  }
  if (page === "low-stock") await alerts;
  if (page === "reports") await loadReports();
  if (page === "users") await loadUsers();
  if (page === "reorder") await initReorder();
  if (page === "daily-digest") await initDefenseTrial();
}

document.addEventListener("DOMContentLoaded", function () {
  const page = document.body.dataset.page;
  if (page) initAppPage(page).catch(function (error) {
    const message = document.getElementById("page-message");
    if (message) showMessage(message, error.message, "error");
    else console.error(error);
  }).finally(function () {
    document.dispatchEvent(new Event("smart-stock:ready"));
  });
  else initAuthPage().catch(function (error) {
    showMessage(document.getElementById("auth-message"), error.message, "error");
  });
});
