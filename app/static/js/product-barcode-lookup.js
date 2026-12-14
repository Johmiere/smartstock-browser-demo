function scanBatchDetails(value) {
  const match = /^\(01\)(\d{14})\(17\)(\d{6})(?!\d)|^\](?:d2|C1|Q3)01(\d{14})17(\d{6})/.exec(value);
  if (!match) return null;
  const gtin = match[1] || match[3];
  const encoded = match[2] || match[4];
  if (!isRetailBarcode(gtin)) return null;
  const date = "20" + encoded.slice(0, 2) + "-" + encoded.slice(2, 4) + "-" + encoded.slice(4, 6);
  const parsed = new Date(date + "T00:00:00Z");
  return {
    barcode: gtin.startsWith("0") ? gtin.slice(1) : gtin,
    expiry: !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : ""
  };
}

function initProductCatalogLookup(form) {
  const barcode = document.getElementById("product-barcode");
  const name = document.getElementById("product-name");
  const status = document.getElementById("product-barcode-status");
  const lookupButton = document.getElementById("product-barcode-lookup");
  const adjustButton = document.getElementById("product-barcode-adjust");
  const source = document.getElementById("product-barcode-source");
  const category = document.getElementById("product-category");
  const packSize = document.getElementById("product-pack-size");
  let manualCategory = false;
  let suggestedCategory = "";
  category?.addEventListener("change", () => { manualCategory = true; });
  const expiry = document.getElementById("product-expiry");
  const expiryNote = document.getElementById("product-expiry-note");
  let lookupVersion = 0;
  let lookupTimer;
  let scannedExpiry = "";
  let lastLookup = "";
  let suggestedName = "";
  let registeredProduct = null;
  document.getElementById("catalog-add-product")?.addEventListener("click", () => {
    queueMicrotask(() => {
      if (!form.closest("dialog").open) return;
      barcode.focus();
      barcode.select();
    });
  });

  function clearBarcodeCheck() {
    clearTimeout(lookupTimer);
    lookupVersion++;
    if (suggestedName && name.value === suggestedName) name.value = "";
    suggestedName = "";
    if (category && suggestedCategory && category.value === suggestedCategory && !manualCategory) category.selectedIndex = 0;
    suggestedCategory = "";
    if (packSize) packSize.hidden = true;
    if (scannedExpiry && expiry.value === scannedExpiry) expiry.value = "";
    scannedExpiry = "";
    expiryNote.hidden = true;
    lastLookup = "";
    registeredProduct = null;
    barcode.setCustomValidity("");
    lookupButton.disabled = false;
    adjustButton.hidden = true;
    source.hidden = true;
    showMessage(status, "");
  }

  initProductScanner({
    formDialog: form.closest("dialog"),
    onOpen: clearBarcodeCheck,
    onManual() {
      (barcode.value.trim() ? name : barcode).focus();
    },
    onBarcode(value) {
      barcode.value = value;
      clearBarcodeCheck();
      barcode.focus();
      void lookup(true);
    }
  });

  barcode.addEventListener("input", () => {
    clearBarcodeCheck();
    const code = barcode.value.trim();
    if (isRetailBarcode(code) || scanBatchDetails(code)) {
      lookupTimer = setTimeout(() => void lookup(false), 600);
    }
  });
  form.addEventListener("reset", () => {
    manualCategory = false;
    clearBarcodeCheck();
  });
  form.closest("dialog").addEventListener("close", () => {
    clearTimeout(lookupTimer);
    lookupVersion++;
    lookupButton.disabled = false;
  });
  const receiving = document.getElementById("scan-receive-panel");
  const receiveForm = document.getElementById("scan-receive-form");
  const receivePrice = document.getElementById("scan-receive-price");
  const receiveExpiry = document.getElementById("scan-receive-expiry");
  const receiveQuantity = document.getElementById("scan-receive-quantity");
  const receiveStatus = document.getElementById("scan-receive-status");
  let receivingProduct;

  function openReceiving(product) {
    if (!receiving) return false;
    receivingProduct = product;
    receiveForm.reset();
    receivePrice.placeholder = Number(product.product_price || 0).toFixed(2);
    receiveExpiry.value = expiry.value;
    document.getElementById("scan-receive-expiry-life").placeholder = product.default_shelf_life_days || "";
    document.getElementById("scan-receive-no-expiry").disabled = Boolean(Number(product.is_perishable));
    receiveStatus.textContent = "";
    document.getElementById("scan-receive-product").textContent = product.product_name;
    const amount = Number(product.product_price);
    const money = new Intl.NumberFormat("en-PH", {style: "currency", currency: "PHP"});
    const details = document.getElementById("scan-receive-details");
    details?.replaceChildren(...[
      ["Barcode", product.product_barcode],
      ["Category", product.product_category || "Other"],
      ["Unit", product.product_unit || "pieces"],
      ["On hand", product.product_quantity],
      ["Selling price", Number.isFinite(amount) ? money.format(amount) : "—"],
    ].map(([label, value]) => {
      const entry = document.createElement("div");
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = label;
      description.textContent = value;
      entry.append(term, description);
      return entry;
    }));
    form.closest("dialog").close();
    receiving.showModal();
    receiveQuantity.focus();
    return true;
  }

  document.getElementById("scan-receive-close")?.addEventListener("click", () => receiving.close());
  receiveForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = receiveForm.querySelector('button[type="submit"]');
    if (!receivingProduct || submit.disabled) return;
    submit.disabled = true;
    receiveStatus.textContent = "Saving received stock…";
    try {
      await api("/api/products/" + receivingProduct.product_id + "/stock-adjustments", {
        method: "POST",
        body: {
          action: "increase",
          quantity: Number(receiveQuantity.value),
          notes: "Received by barcode",
          expiry_date: receiveExpiry.value || null,
          no_expiry: document.getElementById("scan-receive-no-expiry").checked,
          manufacturing_date: document.getElementById("scan-receive-expiry-made").value || null,
          shelf_life_days: Number(document.getElementById("scan-receive-expiry-life").value ||
            (document.getElementById("scan-receive-expiry-made").value && receivingProduct.default_shelf_life_days)) || null,
          ...(receivePrice.value === "" ? {} : {price: receivePrice.value})
        }
      });
    } catch (error) {
      receiveStatus.textContent = error.message;
      submit.disabled = false;
      return;
    }
    receiveForm.reset();
    receiving.close();
    form.reset();
    refreshStockAlerts();
    showMessage(document.getElementById("page-message"), "Received stock saved.", "success");
    try { await loadProducts(); } finally { submit.disabled = false; }
  });

  adjustButton.addEventListener("click", () => {
    if (!registeredProduct) return;
    const product = document.getElementById("adjust-product");
    product.value = String(registeredProduct.product_id);
    if (!product.value) return;
    const action = document.getElementById("adjust-action");
    action.value = "increase";
    action.dispatchEvent(new Event("change"));
    product.dispatchEvent(new Event("change"));
    form.closest("dialog").close();
    document.getElementById("adjust-stock-panel").showModal();
  });

  async function lookup(retry) {
    clearTimeout(lookupTimer);
    if (lookupButton.disabled) return;
    const raw = barcode.value.trim();
    if (raw === lastLookup && (!retry || registeredProduct)) return;
    const batch = scanBatchDetails(raw);
    barcode.value = batch?.barcode || raw;
    barcode.setCustomValidity("");
    if (!barcode.reportValidity()) return;
    if (batch?.expiry && (!expiry.value || expiry.value === scannedExpiry)) {
      scannedExpiry = batch.expiry;
      expiry.value = scannedExpiry;
      expiryNote.hidden = false;
    }
    lastLookup = barcode.value;
    const version = ++lookupVersion;
    const originalName = name.value;
    lookupButton.disabled = true;
    showMessage(status, "Looking up barcode…");
    try {
      const result = await lookupScannedProduct(barcode.value, () => version === lookupVersion);
      if (version !== lookupVersion) return;
      if (result.product_id) {
        registeredProduct = result;
        if (openReceiving(result)) return;
        const message = "Already registered as " + result.product_name + ". Use Adjust stock for a delivery.";
        barcode.setCustomValidity(message);
        adjustButton.hidden = false;
        showMessage(status, message);
      }
    } catch (error) {
      if (version !== lookupVersion) return;
      if (error.status === 404) {
        showMessage(status, "New barcode. Enter the product details below, then save.");
        if (document.activeElement === barcode) name.focus();
      } else {
        showMessage(status, "Could not check inventory. Select Find details to retry.", "error");
      }
    } finally {
      if (version === lookupVersion) lookupButton.disabled = false;
    }
  }
  lookupButton.addEventListener("click", () => void lookup(true));
  barcode.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) void lookup(false);
  });
}


function initProductScanner({ formDialog, onOpen, onManual, onBarcode }) {
  const scanner = document.getElementById("product-scanner");
  const get = (id) => document.getElementById("product-scanner-" + id);
  const title = get("title");
  const status = get("status");
  const cameraButton = get("camera");
  const phoneButton = get("phone");
  const cancel = get("cancel");
  let cameraActive = false;

  function setChoices(visible) {
    cameraButton.hidden = !visible;
    phoneButton.hidden = !visible;
  }

  function report(message, kind) {
    status.textContent = message;
    status.className = kind ? "notice " + kind : "notice";
    if (kind === "error") {
      cameraActive = false;
      setChoices(true);
    }
  }

  function useBarcode(value) {
    if (!scanner.open || !formDialog.open) return;
    close();
    onBarcode(value);
  }

  const camera = createProductDeviceCamera({ video: get("video"), report, onBarcode: useBarcode });
  const phone = createProductPhoneScanner({
    panel: document.getElementById("product-phone-pair"),
    qr: document.getElementById("product-phone-qr"),
    copy: document.getElementById("product-phone-copy"),
    link: document.getElementById("product-phone-link"),
    report,
    onBarcode: useBarcode
  });

  function stop() {
    cameraActive = false;
    camera.stop();
    phone.stop();
  }

  function close() {
    stop();
    if (scanner.open) scanner.close();
  }

  function begin(controller, heading) {
    stop();
    cameraActive = controller === camera;
    title.textContent = heading;
    cancel.focus();
    setChoices(false);
    void controller.start();
  }

  document.getElementById("product-barcode-camera").addEventListener("click", () => {
    onOpen();
    title.textContent = "Open camera?";
    setChoices(true);
    report("Use this device's camera or pair a phone to scan a product barcode.");
    scanner.showModal();
  });
  cameraButton.addEventListener("click", () => begin(camera, "Scan barcode"));
  phoneButton.addEventListener("click", () => begin(phone, "Scan with your phone"));
  get("manual").addEventListener("click", () => {
    close();
    onManual();
  });
  cancel.addEventListener("click", close);
  scanner.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  scanner.addEventListener("close", () => { if (!scanner.open) stop(); });
  formDialog.addEventListener("close", () => { if (!formDialog.open) close(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !cameraActive) return;
    camera.stop();
    report("Camera paused. Choose Open camera to continue.", "error");
  });
  window.addEventListener("pagehide", close);
}

document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("product-form");
  if (form) initProductCatalogLookup(form);
});
