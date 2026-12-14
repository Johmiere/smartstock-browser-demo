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
  if (document.body.dataset.page === "products" && message && ["error", "success"].includes(kind)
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
    dismiss.textContent = "Dismiss";
    dismiss.addEventListener("click", () => toast.remove());
    toast.append(announcement, dismiss);
    host.append(toast);
    announcement.textContent = message;
    if (kind === "success") setTimeout(() => toast.remove(), 5000);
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

function paginateRecords(container, rows, onPageChange, pageSize = 10) {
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

const productDecisionNames = {
  restock: "Restock", keep: "Keep", discount_or_bundle: "Discount or bundle",
  stop_ordering: "Stop ordering", dispose: "Dispose",
};

function productDecisionUrl(action, id) {
  const query = "?product_id=" + encodeURIComponent(id);
  if (action === "dispose") return "/products.html" + query + "#dispose";
  if (action === "discount_or_bundle") return "/low-stock.html" + query + "#bundle-panel";
  return "/reorder.html" + query + "#decision";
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
  const manageAccounts = document.querySelector("[data-manage-accounts]");
  if (manageAccounts) manageAccounts.hidden = currentUser.role !== "owner";
  const menu = document.querySelector(".menu");
  if (currentUser.role !== "owner") menu?.querySelectorAll('a[href="/users.html"], a[href="/reports.html"]').forEach(link => link.remove());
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
  let signingOut = false;
  document.querySelectorAll("[data-logout]").forEach(function (button) {
    button.addEventListener("click", async function () {
      if (signingOut) return;
      signingOut = true;
      button.disabled = true;
      try {
        await api("/api/auth/logout", { method: "POST" });
        const role = button.dataset.switchAccount;
        window.location.href = role ? "/?switch=" + encodeURIComponent(role) : "/";
      } catch (error) {
        signingOut = false;
        button.disabled = false;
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
  const requestedRole = new URLSearchParams(location.search).get("switch");
  const expectedRole = ["owner", "clerk"].includes(requestedRole) ? requestedRole : undefined;
  if (expectedRole) {
    const header = loginForm.querySelector(".form-header");
    header.querySelector("h2").textContent = expectedRole === "owner" ? "Sign in as Owner" : "Sign in as Staff";
    header.querySelector("p").textContent = "Enter the email and password for that account.";
    const standardLogin = document.createElement("a");
    standardLogin.href = "/";
    standardLogin.textContent = "Use standard sign-in";
    header.append(standardLogin);
  }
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
          password: document.getElementById("login-password").value,
          expected_role: expectedRole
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

function initStoreSetup(summary) {
  if (currentUser.role !== "owner") return;
  const open = document.getElementById("store-setup-open");
  const dialog = document.getElementById("store-setup-dialog");
  if (!open || !dialog) return;
  const steps = Array.from(dialog.querySelectorAll("[data-setup-step]"));
  const progress = document.getElementById("store-setup-progress");
  const back = document.getElementById("store-setup-back");
  const next = document.getElementById("store-setup-next");
  let step = 0;

  function showStep() {
    steps.forEach((section, index) => { section.hidden = index !== step; });
    progress.textContent = "Step " + (step + 1) + " of " + steps.length;
    back.disabled = step === 0;
    next.textContent = step === steps.length - 1 ? "Finish" : "Next";
  }
  open.addEventListener("click", () => {
    step = summary.products_count === 0 ? 0 : summary.stock_units === 0 ? 1 : 2;
    showStep();
    dialog.showModal();
  });
  back.addEventListener("click", () => {
    if (step > 0) step--;
    showStep();
  });
  next.addEventListener("click", () => {
    if (step === steps.length - 1) {
      dialog.close();
      return;
    }
    step++;
    showStep();
  });
}

async function initDemoReset() {
  const panel = document.getElementById("demo-reset-panel");
  if (!panel || currentUser.role !== "owner") return;
  let ready;
  try {
    ready = await api("/api/demo/reset");
  } catch {
    return;
  }
  if (!ready.enabled) return;
  panel.hidden = false;
  const dialog = document.getElementById("demo-reset-dialog");
  const form = document.getElementById("demo-reset-form");
  const input = document.getElementById("demo-reset-text");
  const confirm = document.getElementById("demo-reset-confirm");
  const status = document.getElementById("demo-reset-status");
  const result = document.getElementById("demo-reset-result");
  const resultKey = "smart-stock-demo-reset-result";
  try {
    result.textContent = sessionStorage.getItem(resultKey) || "";
    sessionStorage.removeItem(resultKey);
  } catch {}
  document.getElementById("demo-reset-open").addEventListener("click", () => {
    form.reset();
    confirm.disabled = true;
    status.textContent = "";
    dialog.showModal();
  });
  input.addEventListener("input", () => { confirm.disabled = input.value !== "RESET DEMO"; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (confirm.disabled) return;
    confirm.disabled = true;
    input.disabled = true;
    status.textContent = "Restoring sample data…";
    try {
      const data = await api("/api/demo/reset", {method: "POST", body: {confirmation: input.value}});
      result.textContent = data.products + " demo products, " + data.batches + " stock batches and " +
        data.sales_rows + " sales rows restored.";
      dialog.close();
      try { sessionStorage.setItem(resultKey, result.textContent); } catch {}
      window.location.reload();
    } catch (error) {
      showMessage(dialog.open ? status : result, error.message, "error");
    } finally {
      input.disabled = false;
      confirm.disabled = input.value !== "RESET DEMO";
    }
  });
}

async function loadDashboard() {
  const summary = await api("/api/dashboard/summary");
  initStoreSetup(summary);
  const count = new Intl.NumberFormat();
  document.getElementById("store-name").textContent = summary.store_name || "Store overview";
  document.getElementById("weekly-sales").textContent = count.format(summary.weekly_sales_quantity);
  document.getElementById("weekly-orders").textContent = count.format(summary.weekly_sale_lines);
  document.getElementById("products-count").textContent = count.format(summary.products_count);
  document.getElementById("stock-units").textContent = count.format(summary.stock_units);
  const chart = document.getElementById("sales-chart");
  chart.replaceChildren();
  const max = Math.max(1, ...summary.chart.map(function (d) { return d.quantity; }));
  summary.chart.forEach(function (day, index) {
    const col = document.createElement("div");
    col.className = "chart-column";
    const change = index ? day.quantity - summary.chart[index - 1].quantity : 0;
    col.dataset.trend = change > 0 ? "up" : change < 0 ? "down" : "steady";
    const value = document.createElement("strong");
    value.textContent = day.quantity;
    const bar = document.createElement("div");
    bar.className = "chart-bar";
    bar.style.height = Math.max(3, Math.round((day.quantity / max) * 100)) + "px";
    const label = document.createElement("span");
    label.textContent = day.label + (index ? (change > 0 ? " ↑" : change < 0 ? " ↓" : " =") : "");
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
    is_perishable: values.has("is_perishable"),
    default_shelf_life_days: Number(values.get("default_shelf_life_days")) || null,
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
  maintenance.elements.reorder_level.value = product.reorder_level ?? 0;
  maintenance.elements.is_perishable.checked = Boolean(Number(product.is_perishable));
  maintenance.elements.default_shelf_life_days.value = product.default_shelf_life_days ?? "";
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
  const decreasing = document.getElementById("adjust-action").value === "decrease";
  for (const id of ["adjust-expiry", "adjust-expiry-made", "adjust-expiry-life", "adjust-no-expiry"]) {
    document.getElementById(id).disabled = decreasing;
  }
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
  paginateRecords(container, rows.filter(row => !row.hidden && !row.hasAttribute("data-status-mismatch")), undefined, 6);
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
    option.dataset.shelfLife = product.default_shelf_life_days || "";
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
        body: { price: form.elements.price.value, reorder_level: form.elements.reorder_level.valueAsNumber, ...productPlanningValues(form) }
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
          no_expiry: document.getElementById("product-no-expiry").checked,
          manufacturing_date: document.getElementById("product-expiry-made").value || null,
          shelf_life_days: document.getElementById("product-expiry-made").value
            ? Number(document.getElementById("product-expiry-life").value || productForm.elements.default_shelf_life_days.value) || null
            : Number(document.getElementById("product-expiry-life").value) || null,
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
    const disposal = document.getElementById("adjust-disposal");
    if (disposal && stockAction.value !== "decrease") disposal.value = "";
    if (disposal) document.getElementById("adjust-disposal-field").hidden = stockAction.value !== "decrease";
    const decreasing = stockAction.value === "decrease";
    document.getElementById("adjust-reason-field").hidden = !decreasing;
    document.getElementById("adjust-reason").required = decreasing;
    if (!decreasing) document.getElementById("adjust-reason").value = "";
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
          removal_reason: action === "decrease" ? document.getElementById("adjust-reason").value : null,
          notes: [action === "decrease" && document.getElementById("adjust-disposal")?.value,
            document.getElementById("adjust-notes").value.trim()].filter(Boolean).join(" · ").slice(0, 180),
          expiry_date: action === "increase" ? document.getElementById("adjust-expiry").value || null : null,
          no_expiry: action === "increase" && document.getElementById("adjust-no-expiry").checked,
          manufacturing_date: action === "increase" ? document.getElementById("adjust-expiry-made").value || null : null,
          shelf_life_days: action === "increase" ? Number(document.getElementById("adjust-expiry-life").value ||
            (document.getElementById("adjust-expiry-made").value && document.getElementById("adjust-product").selectedOptions[0]?.dataset.shelfLife)) || null : null,
        }
      });
      showMessage(adjustMessage, "Stock updated.", "success");
      refreshStockAlerts();
      form.reset();
      stockAction.dispatchEvent(new Event("change"));
      await loadProducts();
    } catch (error) { showMessage(adjustMessage, error.message, "error"); }
    finally { submit.disabled = false; }
  });
}

function isRetailBarcode(code) {
  return /^(?:\d{8}|\d{12,14})$/.test(code)
    && [...code].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0) % 10 === 0;
}

async function lookupScannedProduct(code, isCurrent) {
  const path = "/api/products/lookup?barcode=";
  const options = {timeoutMs: 6500};
  try {
    return await api(path + encodeURIComponent(code), options);
  } catch (error) {
    // UPC-A and its zero-padded EAN-13 can come from different readers.
    if (error.status !== 404 || !isCurrent() || !/^0?[0-9]{12}$/.test(code) || !isRetailBarcode(code)) throw error;
    const equivalent = code.length === 12 ? "0" + code : code.slice(1);
    return api(path + encodeURIComponent(equivalent), options);
  }
}

function saleTypeLabel(type) {
  return type === "seasonal" ? "Seasonal" : "General";
}

const paymentMethodLabels = {cash: "Cash", gcash: "GCash", maya: "Maya", bank_transfer: "Online bank transfer", card: "Card", other: "Other"};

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
    details.textContent = line.product.product_barcode + " · " + (line.product.is_bundle ? "Bundle" : saleTypeLabel(line.product.sale_type));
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
  const hasVatExemption = discountType !== "none" && document.getElementById("vat-exempt").checked;
  const discountBaseCents = hasVatExemption ? Math.round(subtotalCents * 100 / 112) : subtotalCents;
  const vatCents = subtotalCents - discountBaseCents;
  const discountCents = discountType === "none" ? 0 : Math.round(discountBaseCents * specialDiscountRate);
  document.getElementById("cart-breakdown").textContent = totalUnits + " units · Subtotal ₱" +
    (subtotalCents / 100).toFixed(2) + (hasVatExemption ? " · VAT exemption ₱" + (vatCents / 100).toFixed(2) : "") + " · Discount ₱" + (discountCents / 100).toFixed(2);
  document.getElementById("cart-total").textContent = "Total ₱" + ((discountBaseCents - discountCents) / 100).toFixed(2);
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
  const vatExempt = document.getElementById("vat-exempt");
  const vatField = document.getElementById("vat-exemption-field");
  const payment = document.getElementById("payment-method");
  const confirmation = document.getElementById("checkout-confirmation");
  const confirmPayment = document.getElementById("checkout-confirmation-payment");
  const confirmTotal = document.getElementById("checkout-confirmation-total");
  const recordSaleButton = document.getElementById("confirm-record-sale");
  const message = document.getElementById("page-message");
  let cart = [];
  let pending = null;
  let sending = false;
  let lookingUp = false;
  const scannerOptions = {
    isCheckoutLocked: function () { return Boolean(pending) || confirmation.open; },
    isAdding: function () { return lookingUp; },
    addBarcode: addBarcodeToCart
  };
  const pcScanner = typeof initPosCameraScanner === "function" ? initPosCameraScanner(scannerOptions) : null;
  const phoneScanner = initPosPhoneScanner(scannerOptions);

  function updateControls() {
    const locked = Boolean(pending);
    barcode.disabled = locked;
    quantityField.disabled = locked;
    discount.disabled = locked;
    vatField.hidden = discount.value === "none";
    vatExempt.disabled = locked || vatField.hidden;
    payment.disabled = locked;
    reference.disabled = locked;
    addItem.disabled = locked || lookingUp;
    complete.disabled = sending || lookingUp || !cart.length;
    complete.textContent = sending ? "Recording sale…" : locked ? "Retry checkout" : "Complete sale";
    pcScanner?.update();
    phoneScanner.update();
    paintCart(cart, locked, function (index) {
      cart.splice(index, 1);
      updateControls();
    });
  }

  const bundleSection = document.getElementById("checkout-bundles");
  const bundleChoice = document.getElementById("checkout-bundle-choice");
  const bundleButton = document.getElementById("checkout-bundle-add");
  const bundleStatus = document.getElementById("checkout-bundle-status");
  bundleSection?.addEventListener("toggle", async () => {
    if (!bundleSection.open) return;
    bundleButton.disabled = true;
    bundleChoice.disabled = true;
    try {
      const available = await api("/api/bundles");
      bundleChoice.replaceChildren(new Option("Choose a bundle", ""), ...available.map(row =>
        new Option(row.name + " · " + stockLossCurrency.format(row.price), row.barcode)));
      bundleStatus.textContent = available.length ? "" : "No bundles currently available.";
    } catch (error) {
      showMessage(bundleStatus, error.message, "error");
    } finally {
      bundleChoice.disabled = false;
    }
  });
  bundleChoice?.addEventListener("change", () => { bundleButton.disabled = !bundleChoice.value; });
  bundleButton?.addEventListener("click", async () => {
    bundleButton.disabled = true;
    const result = await addBarcodeToCart(bundleChoice.value, 1);
    if (result) showMessage(bundleStatus, result.message, result.success ? "success" : "error");
    bundleButton.disabled = !bundleChoice.value;
  });

  async function addBarcodeToCart(value, quantity, isCurrent = function () { return true; }) {
    if (pending || confirmation.open || lookingUp) return null;
    lookingUp = true;
    updateControls();
    try {
      const product = await lookupScannedProduct(value, isCurrent);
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
      const seasonal = product.sale_type === "seasonal" ? "In season" :
        product.season_start_month == null ? "General product" : "Off-season product";
      return {
        success: true,
        message: [product.product_name, product.product_category, seasonal,
          stock + " " + (product.product_unit || "units") + " available for sale",
          "₱" + Number(product.product_price || 0).toFixed(2)].join(" · ")
      };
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
  discount.addEventListener("change", function () {
    if (discount.value === "none") vatExempt.checked = false;
    updateControls();
  });
  vatExempt.addEventListener("change", updateControls);
  complete.addEventListener("click", function () {
    if (pending) {
      recordSale();
      return;
    }
    confirmPayment.textContent = paymentMethodLabels[payment.value];
    confirmTotal.textContent = document.getElementById("cart-total").textContent.replace(/^Total\s+/, "");
    confirmation.showModal();
  });
  recordSaleButton.addEventListener("click", function () {
    confirmation.close();
    recordSale();
  });

  async function recordSale() {
    if (sending || lookingUp || !cart.length) return;
    const retrying = Boolean(pending);
    if (!retrying) {
      pending = {
        checkout_id: newCheckoutId(),
        items: cart.map(function (line) {
          return line.product.is_bundle
            ? { barcode: line.product.product_barcode, quantity: line.quantity }
            : { product_id: line.product.product_id, quantity: line.quantity };
        }),
        discount_type: discount.value,
        discount_reference: reference.value,
        vat_exempt: vatExempt.checked,
        payment_method: payment.value
      };
      pcScanner?.pauseForCheckout();
      phoneScanner.pauseForCheckout();
    }
    sending = true;
    updateControls();
    try {
      const result = await api("/api/sales", { method: "POST", body: pending });
      if (!result.transaction_id) throw new Error("Checkout confirmation was unavailable.");
      pending = null;
      cart = [];
      preview.textContent = "Scan a barcode or type it and press Enter.";
      preview.className = "muted-text";
      reference.value = "";
      discount.value = "none";
      vatExempt.checked = false;
      payment.value = "cash";
      showMessage(message, result.message + " Receipt #" + result.transaction_id + " · " + paymentMethodLabels[result.payment_method] + " · Total ₱" + Number(result.total).toFixed(2), "success");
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
      if (!pending) barcode.focus();
    }
  }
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
        return "Top 10 products by units sold in the last 30 days.";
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
    buildTable(table, ["Date & time", "Source", "Receipt", "Payment", "Product", "Barcode", "Sale type", "Quantity", "Unit price", "Line total"], sales.map(function (item) {
      const source = {pos: "POS checkout", historical_import: "Imported history", history: "Imported history", legacy: "Legacy record"}[item.sale_source];
      return [item.sale_date, source, item.sale_transaction_id, paymentMethodLabels[item.payment_method], item.product_name, item.product_barcode,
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

const disposalMovementMethods = new Set([
  "Discarded", "Consumed by staff or owner", "Donated", "Returned to supplier", "Other disposal",
]);

const stockRemovalLabels = {
  sold_outside_pos: "Sold outside POS", expired: "Expired", damaged: "Damaged",
  spoiled: "Spoiled", missing: "Missing", count_correction: "Count correction",
};
const stockLossCurrency = new Intl.NumberFormat("en-PH", {style: "currency", currency: "PHP"});

function stockMovementLabel(movement) {
  if (movement.removal_reason) return stockRemovalLabels[movement.removal_reason];
  if (movement.movement_type === "reduce") {
    const notes = movement.notes || "";
    if (/^Completed sale #\d+$/.test(notes)) return "Sale";
    const method = notes.split(" · ", 1)[0];
    return disposalMovementMethods.has(method) ? "Disposal · " + method : "Stock adjustment";
  }
  return {add: "Stock added", return: "Return", bulk_import: "Bulk import received"}[movement.movement_type] || movement.movement_type;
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
    buildTable(table, ["Product", "Change", "Date & time", "Qty", "Before", "After", "Recorded by", "Notes", "Loss"],
      movements.items.map(function (m) {
        return [m.product_name, stockMovementLabel(m), m.movement_date, m.quantity, m.previous_quantity, m.new_quantity,
          ((m.users_fname || "") + " " + (m.users_lname || "")).trim(), m.notes,
          m.loss_amount != null ? stockLossCurrency.format(m.loss_amount) :
            currentUser.role === "owner" && ["expired", "damaged", "spoiled", "missing"].includes(m.removal_reason) ? "Cost missing" : "—"];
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
  const bell = stockAlertNode("span", "stock-alert-icon");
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

async function loadStockLosses() {
  const panel = document.getElementById("stock-loss-panel");
  if (!panel || currentUser.role !== "owner") return;
  const status = document.getElementById("stock-loss-status");
  const month = document.getElementById("stock-loss-month");
  const breakdown = document.getElementById("stock-loss-breakdown");
  const ready = document.getElementById("stock-disposal-ready");
  let request = 0;
  panel.hidden = false;

  async function refresh() {
    const generation = ++request;
    status.textContent = "Checking stock losses…";
    breakdown?.replaceChildren();
    ready?.replaceChildren();
    try {
      const query = month?.value ? "?month=" + encodeURIComponent(month.value + "-01") : "";
      const losses = await api("/api/stock/losses" + query);
      if (generation !== request) return;
      if (month && !month.value) month.value = losses.month.slice(0, 7);
      status.textContent = stockLossCurrency.format(losses.amount) + " recorded loss." +
        (losses.units_missing_cost ? " Cost missing for " + losses.units_missing_cost + " units." : "");
      if (breakdown && losses.reasons.length) {
        buildTable(breakdown, ["Reason", "Units", "Recorded loss"], losses.reasons.map(row => [
          stockRemovalLabels[row.reason], row.units, stockLossCurrency.format(row.amount)
        ]), {paginate: false});
      }
      if (ready && losses.ready.length) {
        buildTable(ready, ["Product", "Expired units"], losses.ready.map(row => [
          row.product_name, row.units
        ]));
      } else if (ready) {
        ready.textContent = "No expired stock on hand.";
      }
    } catch (error) {
      if (generation === request) showMessage(status, error.message, "error");
    }
  }

  month?.addEventListener("change", refresh);
  await refresh();
}

async function loadStoreGoals() {
  const status = document.getElementById("goal-status");
  if (!status) return;
  const form = document.getElementById("period-goal-form");
  const period = document.getElementById("goal-period");
  const amount = document.getElementById("goal-amount");
  const history = document.getElementById("goal-history");
  const customers = document.getElementById("customer-history");
  let overview;
  const labels = {daily: "Daily", weekly: "Weekly", monthly: "Monthly"};
  const money = value => value == null ? "—" : stockLossCurrency.format(value);
  const target = cents => cents == null ? "Set a goal" : money(cents / 100);

  function updateAmount() {
    const saved = overview?.goals.find(goal => goal.period === period.value)?.target_cents;
    amount.value = saved == null ? "" : saved / 100;
  }

  async function refresh() {
    overview = await api("/api/store/goal-overview");
    form.hidden = !overview.can_edit;
    if (!overview.can_edit) document.querySelector('#store-goals a[href="/reports.html#store-goals"]')?.remove();
    updateAmount();
    buildTable(document.getElementById("goal-summary"), ["Period", "Sales", "Goal", "Status"],
      overview.goals.map(goal => [labels[goal.period], money(goal.total), target(goal.target_cents), goal.status]),
      {paginate: false});
    const today = overview.customers[0];
    const peak = Math.max(...overview.today_hours);
    const busiest = overview.today_hours.flatMap((count, hour) =>
      count === peak ? [String(hour).padStart(2, "0") + ":00"] : []);
    document.getElementById("customer-today").textContent = today.count
      ? "Customers today: " + today.count + " · Average spend: " + money(today.average_spend) +
        " · Items per customer: " + today.items_per_customer + " · Busiest hours: " + busiest.join(", ")
      : "No customers recorded today.";
    if (history) buildTable(history, ["Period", "Started", "Goal", "Sales"],
      overview.history.map(goal => [labels[goal.period], goal.start, target(goal.target_cents), money(goal.total)]));
    if (customers) buildTable(customers, ["Date", "Customers", "Average spend", "Items per customer"],
      overview.customers.map(day => [day.day, day.count, money(day.average_spend), day.items_per_customer]));
  }

  period.addEventListener("change", updateAmount);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const query = new URLSearchParams({period: period.value, target_cents: Math.round(amount.valueAsNumber * 100)});
      await api("/api/store/period-sales-target?" + query, {method: "PUT"});
      await refresh();
      showMessage(status, "Goal saved.", "success");
    } catch (error) {
      showMessage(status, error.message, "error");
    } finally {
      button.disabled = false;
    }
  });
  try {
    await refresh();
  } catch (error) {
    showMessage(status, error.message, "error");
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
  if (typeof initBundles === "function") initBundles();
  const alerts = page === "products" ? undefined : initStockAlerts(page);
  if (page === "dashboard") {
    const shortcuts = document.getElementById("store-setup-shortcuts");
    if (shortcuts) shortcuts.hidden = currentUser.role !== "owner";
    await Promise.all([loadDashboard(), loadStockLosses(), loadStoreGoals(), initDemoReset()]);
  }
  if (page === "products") {
    initProducts();
    document.getElementById("catalog-retry").addEventListener("click", loadProducts);
    await loadProducts();
    const id = new URLSearchParams(location.search).get("product_id");
    const stockProduct = document.getElementById("adjust-product");
    if (location.hash === "#dispose" && id &&
        Array.from(stockProduct.options).some(option => option.value === id)) {
      stockProduct.value = id;
      const action = document.getElementById("adjust-action");
      action.value = "decrease";
      action.dispatchEvent(new Event("change"));
      document.getElementById("adjust-reason").value = "expired";
      document.getElementById("adjust-stock-panel").showModal();
    }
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
  if (page === "reports") await Promise.all([loadReports(), loadStockLosses(), loadStoreGoals()]);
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

if (document.getElementById("daily-target-form")) {
(() => {
  const form = document.getElementById('daily-target-form');
  const status = document.getElementById('daily-target-summary');
  const input = document.getElementById('daily-target-amount');
  const retry = document.getElementById('daily-target-refresh');
  const money = new Intl.NumberFormat('en-PH', {style: 'currency', currency: 'PHP'});
  async function load() {
    retry.hidden = true;
    status.textContent = 'Loading today’s sales…';
    try {
      const data = await api('/api/store/daily-sales-target', {timeoutMs: 10000});
      form.hidden = !data.can_edit;
      input.value = data.target_cents == null ? '' : (data.target_cents / 100).toFixed(2);
      const target = data.target_cents == null ? 'No target set' : money.format(data.target_cents / 100) + ' target';
      status.textContent = money.format(data.total) + ' sold · ' + target + ' · ' + data.checkouts + ' completed checkouts (customer visits)';
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    }
  }
  retry.addEventListener('click', load);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await api('/api/store/daily-sales-target?target_cents=' + Math.round(input.valueAsNumber * 100), {method: 'PUT', timeoutMs: 10000});
      await load();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  load();
})();
}

const dashboardPriorities = document.getElementById('daily-priorities');
if (dashboardPriorities) {
  let ready = false;
  dashboardPriorities.addEventListener('toggle', async () => {
    if (!dashboardPriorities.open || ready) return;
    ready = true;
    const status = document.getElementById('daily-priorities-status');
    const list = document.getElementById('daily-priorities-list');
    status.textContent = 'Checking inventory priorities…';
    try {
      const {actions} = await api('/api/defense/digest', {timeoutMs: 15000});
      list.replaceChildren(...actions.slice(0, 5).map(item => {
        const row = document.createElement('li');
        const link = document.createElement('a');
        link.href = item.source.href;
        link.textContent = item.name + ' · ' + item.action;
        const reason = document.createElement('p');
        reason.textContent = item.reason;
        row.append(link, reason);
        return row;
      }));
      status.textContent = actions.length ? '' : 'No urgent inventory tasks today.';
    } catch (error) {
      ready = false;
      status.textContent = 'Could not load priorities. Close and reopen this section to retry.';
    }
  });
}
