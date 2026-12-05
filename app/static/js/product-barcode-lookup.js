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

function isRetailBarcode(code) {
  return /^(?:\d{8}|\d{12,14})$/.test(code)
    && [...code].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0) % 10 === 0;
}

function initProductCatalogLookup(form) {
  const barcode = document.getElementById("product-barcode");
  const newFields = document.getElementById("new-product-fields");
  function showNewProduct(visible) {
    newFields.hidden = !visible;
    newFields.disabled = !visible;
  }
  const name = document.getElementById("product-name");
  const status = document.getElementById("product-barcode-status");
  const lookupButton = document.getElementById("product-barcode-lookup");
  const adjustButton = document.getElementById("product-barcode-adjust");
  const findChoice = document.getElementById("product-entry-find");
  const manualChoice = document.getElementById("product-entry-manual");
  const registerChoice = document.getElementById("product-entry-register");
  const scannerPanel = document.getElementById("product-entry-scanner");
  const hint = document.getElementById("product-entry-hint");
  let manual = false;
  let checkingNewCode = false;
  let approvedCode = null;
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
      manual = false;
      form.reset();
      setMode(false);
    });
  });

  function clearBarcodeCheck() {
    showNewProduct(manual);
    registerChoice.hidden = true;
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

  barcode.addEventListener("input", () => {
    clearBarcodeCheck();
    const code = barcode.value.trim();
    if (!manual && (isRetailBarcode(code) || scanBatchDetails(code))) {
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
    receiveExpiry.value = scannedExpiry;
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
    if (openReceiving(registeredProduct)) return;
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
    showNewProduct(false);
    showMessage(status, "Checking your store catalog…");
    try {
      const result = await api("/api/products/lookup?catalog=true&barcode=" +
        encodeURIComponent(barcode.value), {timeoutMs: 6500});
      if (version !== lookupVersion) return;
      if (result.product_id) {
        registeredProduct = result;
        if (openReceiving(result)) return;
        const message = "Already registered as " + result.product_name + ". Use Adjust stock for a delivery.";
        barcode.setCustomValidity(message);
        adjustButton.hidden = false;
        showMessage(status, message);
      } else if (result.status === "found") {
        registerChoice.hidden = false;
        const brand = result.brand?.split(",")[0].trim();
        let label = result.name || "";
        if (label && brand && !label.toLowerCase().includes(brand.toLowerCase())) label = brand + " " + label;
        const size = result.pack_size || "";
        if (category && !manualCategory && [...category.options].some(option => option.value === result.category)) {
          category.value = result.category;
          suggestedCategory = result.category;
        }
        if (packSize && size) {
          packSize.textContent = "Pack size: " + size + ". Use pieces when selling this product by pack.";
          packSize.hidden = false;
        }
        const compact = (value) => value.toLowerCase().replace(/\s+/g, "");
        if (label && size && !compact(label).includes(compact(size)) && label.length + size.length < name.maxLength) {
          label += " " + size;
        }
        if (label && name.value === originalName && (!originalName || originalName === suggestedName)) {
          suggestedName = label.slice(0, name.maxLength);
          name.value = suggestedName;
        }
        const details = [result.name, result.brand, size].filter(Boolean).join(" · ");
        source.hidden = true;
        showMessage(status, "No match in your store. You can use the package details for " + details + " when adding it.");
      } else {
        registerChoice.hidden = false;
        showMessage(status, "No match in your store. You can add this as a new product.");
      }
    } catch (error) {
      if (version === lookupVersion) showMessage(status, "Could not check your store catalog. Choose Find product to retry.", "error");
    } finally {
      if (version === lookupVersion) lookupButton.disabled = false;
    }
  }
  const productDialog = form.closest("dialog");
  if (document.getElementById("phone-scan-start")) {
    const phoneScanner = initPosPhoneScanner({
      isCheckoutLocked: () => false,
      isAdding: () => lookupButton.disabled,
      async addBarcode(value, _quantity, isCurrent) {
        if (!productDialog.open || !isCurrent()) return null;
        barcode.value = value;
        clearBarcodeCheck();
        await lookup(true);
        return {success: false, message: status.textContent};
      },
    });
    phoneScanner.update();
    productDialog.addEventListener("close", () => {
      document.getElementById("phone-scan-stop").click();
    });
  }

  function setMode(useManual) {
    const showSource = useManual && !registerChoice.hidden && Boolean(suggestedName);
    manual = useManual;
    lastLookup = "";
    clearTimeout(lookupTimer);
    lookupVersion++;
    lookupButton.disabled = false;
    findChoice.setAttribute("aria-pressed", String(!manual));
    manualChoice.setAttribute("aria-pressed", String(manual));
    scannerPanel.hidden = manual;
    lookupButton.hidden = manual;
    registerChoice.hidden = true;
    adjustButton.hidden = true;
    source.hidden = !showSource;
    barcode.setCustomValidity("");
    hint.textContent = manual ? "For a product that isn’t in your store yet. Enter its barcode, or assign a unique SKU such as RICE-001." : "Scan with your phone or enter the barcode or SKU to pull up a product already in your store.";
    showMessage(status, "");
    showNewProduct(manual);
    if (manual) document.getElementById("phone-scan-stop")?.click();
    barcode.focus();
  }
  findChoice.addEventListener("click", () => setMode(false));
  manualChoice.addEventListener("click", () => setMode(true));
  registerChoice.addEventListener("click", () => setMode(true));
  form.addEventListener("submit", async event => {
    if (manual && approvedCode === barcode.value.trim()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!manual || checkingNewCode) return;
    const code = barcode.value.trim();
    const version = lookupVersion;
    const submit = event.submitter || newFields.querySelector('button[type="submit"]');
    checkingNewCode = true;
    submit.disabled = true;
    showMessage(status, "Checking for an existing product…");
    let isNew = false;
    try {
      const product = await api("/api/products/lookup?barcode=" + encodeURIComponent(code), {timeoutMs: 6500});
      if (version === lookupVersion) {
        registeredProduct = product;
        adjustButton.hidden = false;
        showMessage(status, product.product_name + " is already in your store. Choose Receive existing stock.");
      }
    } catch (error) {
      if (version === lookupVersion && error.status === 404) isNew = true;
      else if (version === lookupVersion) showMessage(status, "Could not check your store catalog. Try saving again.", "error");
    } finally {
      checkingNewCode = false;
      submit.disabled = false;
    }
    if (!isNew || !manual || !productDialog.open || version !== lookupVersion) return;
    barcode.value = code;
    approvedCode = code;
    form.requestSubmit(submit);
    approvedCode = null;
  }, true);

  lookupButton.addEventListener("click", () => void lookup(true));
  barcode.addEventListener("keydown", (event) => {
    if (manual || event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) void lookup(false);
  });
}


document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("product-form");
  if (form) initProductCatalogLookup(form);
});
