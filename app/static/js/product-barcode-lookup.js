function initProductCatalogLookup(form) {
  const scanButton = document.getElementById("product-lookup-scan");
  if (!scanButton) return;
  const barcode = document.getElementById("product-barcode");
  const name = document.getElementById("product-name");
  const status = document.getElementById("product-barcode-status");
  const lookupButton = document.getElementById("product-barcode-lookup");
  const adjustButton = document.getElementById("product-barcode-adjust");
  const source = document.getElementById("product-barcode-source");
  let lookupVersion = 0;
  let suggestedName = "";
  let registeredProduct = null;

  function clearBarcodeCheck() {
    lookupVersion++;
    if (suggestedName && name.value === suggestedName) name.value = "";
    suggestedName = "";
    registeredProduct = null;
    barcode.setCustomValidity("");
    lookupButton.disabled = false;
    adjustButton.hidden = true;
    source.hidden = true;
    showMessage(status, "");
  }

  barcode.addEventListener("input", clearBarcodeCheck);
  form.addEventListener("reset", clearBarcodeCheck);
  form.closest("dialog").addEventListener("close", () => {
    lookupVersion++;
    lookupButton.disabled = false;
  });
  scanButton.addEventListener("click", () => {
    barcode.focus();
    barcode.select();
    showMessage(status, "Scan with Barcode to PC in Barcode + Enter mode, or type the code and choose Find details.");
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

  async function lookup() {
    barcode.value = barcode.value.trim();
    barcode.setCustomValidity("");
    if (!barcode.reportValidity() || lookupButton.disabled) return;
    const version = ++lookupVersion;
    const originalName = name.value;
    lookupButton.disabled = true;
    showMessage(status, "Looking up barcode…");
    try {
      const result = await api("/api/products/lookup?catalog=true&barcode=" +
        encodeURIComponent(barcode.value), {timeoutMs: 6500});
      if (version !== lookupVersion) return;
      if (result.product_id) {
        registeredProduct = result;
        const message = "Already registered as " + result.product_name + ". Use Adjust stock for a delivery.";
        barcode.setCustomValidity(message);
        adjustButton.hidden = false;
        showMessage(status, message);
      } else if (result.status === "found") {
        const brand = result.brand?.split(",")[0].trim();
        let label = result.name || "";
        if (label && brand && !label.toLowerCase().includes(brand.toLowerCase())) label = brand + " " + label;
        const size = result.pack_size || "";
        const compact = (value) => value.toLowerCase().replace(/\s+/g, "");
        if (label && size && !compact(label).includes(compact(size)) && label.length + size.length < name.maxLength) {
          label += " " + size;
        }
        if (label && name.value === originalName && (!originalName || originalName === suggestedName)) {
          suggestedName = label.slice(0, name.maxLength);
          name.value = suggestedName;
        }
        const details = [result.name, result.brand, size].filter(Boolean).join(" · ");
        source.hidden = false;
        showMessage(status, details + ". Review the package details, then enter your price and stock.");
      } else {
        showMessage(status, result.status === "unavailable"
          ? "Public lookup is unavailable. Your barcode is ready for manual entry."
          : "No product details found. Enter the details manually and save this barcode.");
      }
    } catch (error) {
      if (version === lookupVersion) showMessage(status, "Lookup unavailable. You can still enter details manually.", "error");
    } finally {
      if (version === lookupVersion) lookupButton.disabled = false;
    }
  }
  lookupButton.addEventListener("click", lookup);
  barcode.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) void lookup();
  });
}


document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("product-form");
  if (form) initProductCatalogLookup(form);
});