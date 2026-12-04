(() => {
  "use strict";

  const status = document.getElementById("workspace-loading");
  const label = document.getElementById("workspace-loading-label");
  const main = document.querySelector("main");
  if (!document.body.classList.contains("admin-body") || !status || !label || !main) return;

  const pages = new Map([
    ["/dashboard.html", "dashboard"], ["/products.html", "products"],
    ["/stock-history.html", "stock history"], ["/sales.html", "sales"],
    ["/low-stock.html", "stock alerts"], ["/reports.html", "reports"], ["/users.html", "user management"],
    ["/reorder.html", "suggested purchase orders"], ["/assets/reorder.html", "suggested purchase orders"],
    ["/daily-digest.html", "daily digest"]
  ]);
  const root = document.documentElement;
  let pageReady = false;
  let navigationTimer;

  function updateLoading(mode, message) {
    if (mode) root.dataset.workspaceLoading = mode;
    else delete root.dataset.workspaceLoading;
    status.hidden = !mode;
    label.textContent = message || "";
    window.smartStockNavigationLoader?.setLoading(mode, message);
  }

  function showCurrentPage() {
    updateLoading(pageReady ? null : "page", pageReady ? "" : "Loading page data…");
  }

  main.setAttribute("aria-busy", "true");
  showCurrentPage();
  document.addEventListener("smart-stock:ready", () => {
    pageReady = true;
    main.removeAttribute("aria-busy");
    if (root.dataset.workspaceLoading !== "navigation") showCurrentPage();
  }, { once: true });

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link || link.hasAttribute("download") || link.closest("[aria-disabled='true'], [inert]")) return;
    const target = link.getAttribute("target") || document.querySelector("base[target]")?.target;
    if (target && target.toLowerCase() !== "_self") return;

    const destination = new URL(link.href, window.location.href);
    const destinationName = pages.get(destination.pathname);
    if (destination.origin !== window.location.origin || !destinationName ||
        (destination.pathname === window.location.pathname && destination.search === window.location.search)) return;

    updateLoading("navigation", "Opening " + destinationName + "…");
    window.clearTimeout(navigationTimer);
    navigationTimer = window.setTimeout(showCurrentPage, 12000);
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      window.clearTimeout(navigationTimer);
      showCurrentPage();
    }
  });
})();

(() => {
  "use strict";

  const help = {
    dashboard: [
      ["Sales summary", "See how many units sold in the last 7 days and how much stock is available.", "Buod ng benta", "Tingnan kung ilang piraso ang nabenta sa huling 7 araw at kung ilan ang stock na puwedeng ibenta."],
      ["Product decisions", "Check items that need attention. The suggested action explains why.", "Mga dapat bantayan", "Tingnan kung aling items ang kailangan mong bantayan at basahin ang dahilan."]
    ],
    "daily-digest": [
      ["Daily actions", "Start with the tasks at the top, such as checking an expired batch or reviewing a restock.", "Mga dapat unahin", "Unahin ang nasa itaas, tulad ng pag-check ng expired na batch o pag-review kung kailangan nang umorder."],
    ],
    products: [
      ["Add product", "Register the barcode, name, and price once. Later scans can find that product in checkout.", "Magdagdag ng produkto", "Irehistro ang barcode, pangalan, at presyo. Pag na-scan ulit, makikilala na ng checkout ang produkto."],
      ["Adjust stock", "Add received stock or subtract units with a reason. Enter an expiry date for batches that have one.", "Magdagdag o magbawas ng stock", "Ilagay ang dami ng dumating o nabawas at ang dahilan. Ilagay din ang expiry date kung meron."]
    ],
    sales: [
      ["Barcode checkout", "Scan or type a registered barcode and press Enter. Review the cart before choosing Complete sale.", "Mag-checkout", "I-scan o i-type ang registered barcode at pindutin ang Enter. I-check ang cart bago piliin ang Complete sale."],
      ["Sales history", "Use the date and sale-type filters to find past records.", "Mga nakaraang benta", "Gamitin ang date at sale-type filters para hanapin ang past records."]
    ],
    "stock-history": [
      ["Stock movements", "Check what added or deducted stock, when it happened, and who recorded it.", "Galaw ng stock", "Tingnan kung bakit nadagdagan o nabawasan ang stock, kailan nangyari, at sino ang nag-record."]
    ],
    "low-stock": [
      ["Stock alerts", "Check which items are running low, out of stock, or nearing expiry. A seasonal item can be slow outside its selling season.", "Mga babala sa stock", "Tingnan kung alin ang kaunti, ubos, o malapit ma-expire. Normal na bumagal ang benta ng seasonal item sa labas ng season."]
    ],
    reorder: [
      ["Create suggested drafts", "Create proposed purchase orders. Open Why? to see the basis, then review or edit the quantity before approving.", "Mga mungkahing order", "Gumawa ng draft na order. Buksan ang Why? para makita ang dahilan, tapos i-check o baguhin ang dami bago mag-approve."],
      ["Approve a draft", "Approval records your decision. Add the delivered units in Product Maintenance when they arrive.", "I-approve ang draft", "Nire-record ng approval ang desisyon mo. Kapag dumating ang delivery, i-add ang stock sa Product Maintenance."]
    ],
    reports: [
      ["Sales and gross profit", "Compare the last 28 days with the previous 28. Gross profit is sales after discounts minus the cost of items sold.", "Benta at gross profit", "Ikumpara ang huling 28 araw sa nakaraang 28. Gross profit ang benta matapos ibawas ang discount at puhunan ng nabentang produkto."],
      ["Forecast evaluation", "Compare estimates with past sales. Use the forecast as a guide when planning orders.", "Pagsuri sa forecast", "Ikumpara ang tantiya sa nakaraang benta. Gamitin ang forecast bilang gabay sa pag-order."],
      ["Grocery data", "Preview a CSV of past sales by barcode before importing it. Test data is preview-only.", "Dating sales records", "I-preview muna ang CSV ng past sales per barcode. Preview lang ang Test data."]
    ],
    users: [
      ["Store accounts", "As owner, check which accounts and roles belong to your store.", "Accounts ng store", "Bilang owner, tingnan kung aling accounts at roles ang kabilang sa store mo."]
    ]
  };

  const entries = help[document.body?.dataset.page];
  const header = document.querySelector("main .topbar");
  if (!entries || !header) return;

  const widget = document.createElement("details");
  widget.className = "workspace-help";
  const toggle = document.createElement("summary");
  toggle.textContent = "ⓘ Help";
  const content = document.createElement("dl");

  function render() {
    content.replaceChildren();
    for (const entry of entries) {
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = entry[0];
      definition.textContent = entry[1];
      content.append(term, definition);
    }
  }

  widget.append(toggle, content);
  header.after(widget);
  render();
})();
