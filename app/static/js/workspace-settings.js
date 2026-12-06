(() => {
  "use strict";

  const dictionary = new Map([
    ["Settings", "Settings"], ["Appearance", "Theme"], ["Language", "Wika"],
    ["Light", "Light"], ["Dark", "Dark"], ["Dark mode", "Madilim na mode"],
    ["Saved on this browser.", "Naka-save sa browser na ito."],
    ["Checkout", "Bayaran"], ["Purchase Orders", "Mga order"], ["Reports and settings", "Mga ulat at settings"], ["Dashboard", "Buod ng tindahan"], ["Store dashboard", "Buod ng tindahan"], ["Daily Digest", "Buod ngayong araw"],
    ["Product Maintenance", "Mga produkto"], ["Stock History", "Galaw ng stock"],
    ["Sales Transactions", "Mga benta"], ["Low Stock Alerts", "Mga alert sa stock"],
    ["Suggested Purchase Orders", "Mga suggested order"], ["Suggested purchase orders", "Mga suggested order"],
    ["Reports & AI", "Reports at AI"], ["Users", "Mga account"], ["Overview", "Pangkalahatan"], ["Inventory", "Imbentaryo"], ["Insights", "Mga ulat"],
    ["Main navigation", "Pangunahing menu"], ["Home", "Simula"], ["More", "Higit pa"],
    ["Sign in", "Mag-sign in"], ["Create account", "Gumawa ng account"], ["Logout", "Mag-sign out"],
    ["Email", "Email"], ["Password", "Password"], ["Confirm password", "Ulitin ang password"], ["Store name", "Pangalan ng tindahan"],
    ["First name", "Pangalan"], ["Last name", "Apelyido"], ["Middle name", "Gitnang pangalan"],
    ["Show password", "Ipakita ang password"], ["Hide password", "Itago ang password"],
    ["Sales and inventory", "Benta at imbentaryo"], ["Access your store dashboard.", "Buksan ang buod ng tindahan mo."],
    ["Needs attention", "Dapat unahin"], ["What needs attention today?", "Ano ang dapat unahin ngayon?"],
    ["View all urgent tasks", "Tingnan lahat ng dapat unahin"], ["Urgent tasks", "Mga dapat unahin"],
    ["Start with the highest-priority inventory tasks.", "Unahin ang mga ito sa pag-check ng stock."],
    ["Checking inventory priorities…", "Tinitingnan ang mga dapat unahin…"],
    ["Checking store alerts…", "Tinitingnan ang mga babala sa stock…"],
    ["No urgent inventory tasks today.", "Walang kailangang madaliin sa stock ngayon."],
    ["Review stockouts and expiry first.", "Unahin ang ubos na stock at malapit mag-expire."],
    ["No stock or expiry alerts in this review.", "Walang babala sa stock o expiry sa ngayon."],
    ["Open checkout", "Buksan ang checkout"], ["Start a sale", "Magsimula ng benta"],
    ["Units sold", "Daming nabenta"], ["Sale lines", "Mga linya ng benta"], ["Units on hand", "Stock na natitira"],
    ["Last 7 days", "Huling 7 araw"], ["Active catalog", "Aktibong listahan"], ["Across all batches", "Sa lahat ng batch"],
    ["Sales activity", "Galaw ng benta"], ["Sales activity · Last 7 days", "Galaw ng benta · Huling 7 araw"],
    ["7-day sales chart", "Grap ng benta sa 7 araw"], ["Units sold each day", "Daming nabenta kada araw"],
    ["Product decisions", "Mga desisyon sa produkto"], ["Product decision", "Desisyon sa produkto"],
    ["Stock, expiry and forecasts", "Stock, expiry at tantiya ng benta"],
    ["Stock to review", "Stock na dapat suriin"], ["Out of stock", "Ubos na ang stock"], ["! Out of stock", "! Ubos na ang stock"],
    ["Expiry alerts", "Mga babala sa expiry"], ["◷ Expiry alerts", "◷ Mga babala sa expiry"],
    ["Reorder review", "Suriin ang pag-order"], ["↓ Reorder review", "↓ Suriin ang pag-order"],
    ["For reorder review", "Mga dapat suriin bago umorder"], ["Off-season products", "Mga produktong wala sa season"],
    ["Stock Alerts", "Mga alert sa stock"], ["Browse alerts", "Tingnan ang mga babala"],
    ["By category and selling season", "Ayon sa kategorya at panahon ng bentahan"],
    ["Inventory feed", "Listahan ng mga babala"], ["Refresh alerts", "I-refresh ang mga babala"],
    ["Reorder", "Umorder ulit"], ["Expiring", "Malapit mag-expire"], ["Expiring soon", "Malapit nang mag-expire"],
    ["Expired batch", "Expired na batch"], ["Overstock risk", "Posibleng sobra ang stock"],
    ["All categories", "Lahat ng kategorya"], ["All products", "Lahat ng produkto"],
    ["Selling season", "Panahon ng bentahan"], ["General · year-round", "Pangkalahatan · buong taon"],
    ["Season 1 · Jan–Mar", "Panahon 1 · Ene–Mar"], ["Season 2 · Apr–Jun", "Panahon 2 · Abr–Hun"],
    ["Season 3 · Jul–Sep", "Panahon 3 · Hul–Set"], ["Season 4 · Oct–Dec", "Panahon 4 · Okt–Dis"],
    ["Products can belong to more than one season if their selling months overlap.", "Maaaring mapasama sa maraming panahon ang produkto kapag sakop ng mga buwan ng bentahan nito."],
    ["No alerts match the selected filters.", "Walang babalang tugma sa napiling filter."],
    ["Suggested inventory actions", "Mga mungkahing aksyon sa stock"], ["Review recommendations and rules", "Suriin ang mungkahi at mga patakaran"],
    ["Expiry Tracker", "Talaan ng expiry"], ["Product Movers", "Bilis ng benta ng produkto"],
    ["Why this classification?", "Bakit ganito ang kategorya?"], ["Fast movers", "Mabilis mabenta"], ["Slow movers", "Mabagal mabenta"],
    ["Current stock", "Kasalukuyang stock"], ["Recorded changes", "Mga naitalang pagbabago"], ["Check quantities on hand", "Tingnan ang natitirang dami"],
    ["Filter stock additions and deductions", "Salain ang mga dagdag at bawas sa stock"],
    ["Net sales", "Benta pagkatapos ng discount"], ["Gross profit", "Kita bago ibang gastos"], ["After discounts · 28 days", "Matapos ang diskwento · 28 araw"],
    ["Last 28 days", "Huling 28 araw"], ["Near expiry", "Malapit mag-expire"], ["Products to review", "Mga dapat suriing produkto"],
    ["Sales this week", "Benta ngayong linggo"], ["Units sold by day", "Daming nabenta kada araw"],
    ["Sales data profile", "Buod ng datos ng benta"], ["Sales data and ABC–XYZ profile", "Datos ng benta at ABC–XYZ"],
    ["What-if simulator", "Subukan ang what-if"], ["What-if and peso impact", "Pagsubok at tantiyang gastos"],
    ["Peso impact", "Epekto sa gastos"], ["Modeled cost difference", "Tantiyang diperensya ng gastos"],
    ["Compare reorder rules and peso impact", "Ihambing ang paraan ng pag-order at tantiyang gastos"],
    ["View simulation", "Buksan ang pagsubok"], ["Run simulation", "Patakbuhin ang pagsubok"],
    ["Store walkthrough", "Gabay sa demo"], ["Demo steps for consultation", "Mga hakbang para sa consultation"],
    ["Welcome!", "Maligayang pagdating!"], ["Help", "Tulong"], ["ⓘ Help", "ⓘ Tulong"],
    ["Items", "Mga produkto"], ["Products", "Mga produkto"], ["Product", "Produkto"],
    ["Add product", "Mag-add ng produkto"], ["Save product", "I-save ang produkto"],
    ["Adjust stock", "Ayusin ang stock"], ["Adjust Stock", "Ayusin ang stock"], ["Save product details", "I-save ang detalye ng produkto"],
    ["Product name", "Pangalan ng produkto"], ["Category", "Category"], ["Unit", "Unit"], ["Quantity", "Dami"],
    ["Starting quantity", "Panimulang dami"], ["New quantity", "Bagong dami"], ["Current selling price", "Kasalukuyang presyo"],
    ["Projected selling price (optional)", "Tantiyang presyo sa susunod (opsyonal)"],
    ["Purchase cost per unit (optional)", "Puhunan bawat piraso (opsyonal)"],
    ["Initial batch expiry (optional)", "Expiry ng unang batch (opsyonal)"],
    ["Expiry date for received batch (optional)", "Expiry ng bagong batch (opsyonal)"],
    ["Reason / notes", "Dahilan o tala"], ["+ Add stock", "+ Dagdagan ang stock"], ["− Reduce stock", "− Bawasan ang stock"],
    ["Apply stock change", "I-save ang pagbabago sa stock"], ["Reorder level", "Dami bago dapat umorder"],
    ["Season starts", "Simula ng bentahan"], ["Season ends", "Katapusan ng bentahan"], ["Season status", "Kalagayan ng panahon ng bentahan"],
    ["In season", "Nasa panahon ng bentahan"], ["Off-season", "Wala sa panahon ng bentahan"],
    ["No seasonal window", "Walang takdang panahon ng bentahan"],
    ["Stock and forecast", "Stock at tantiya ng benta"], ["Stock and forecasts", "Stock at mga tantiya ng benta"],
    ["Bulk product import", "Maramihang pagdagdag ng produkto"],
    ["Preview and import a catalog CSV", "Silipin at i-import ang product CSV"],
    ["Preview CSV", "Silipin ang CSV"], ["Preview file", "Silipin ang file"], ["Confirm import", "I-confirm ang import"],
    ["Retry", "Subukan ulit"], ["Search products", "Maghanap ng produkto"], ["Search by name or barcode", "Hanapin gamit ang pangalan o barcode"],
    ["Find an item", "Maghanap ng produkto"], ["Choose an item", "Pumili ng produkto"],
    ["Point of Sale", "Checkout"], ["Barcode / SKU", "Barcode / SKU"], ["Scan barcode", "I-scan ang barcode"],
    ["Use scanner app", "Gamitin ang scanner app"], ["Add to cart", "Idagdag sa cart"],
    ["Cart", "Cart"], ["Order summary", "Buod ng benta"], ["Discount type", "Uri ng diskwento"],
    ["Optional discount note", "Tala sa diskwento (opsyonal)"], ["None", "Wala"], ["Complete sale", "Tapusin ang benta"],
    ["Sales history", "Kasaysayan ng benta"], ["Find completed sales and imported records", "Hanapin ang natapos na benta at inangkat na tala"],
    ["Best sellers", "Pinakamabentang produkto"], ["Best sellers · last 30 days", "Pinakamabenta · huling 30 araw"],
    ["Most units sold over the last 30 days", "Pinakamaraming nabenta sa nakaraang 30 araw"],
    ["Product monitoring", "Pagsubaybay sa produkto"], ["Check forecasts and stock by product", "Tingnan ang stock at tantiya kada produkto"],
    ["Filter sales", "Salain ang benta"], ["Sale type", "Uri ng benta"], ["All sales", "Lahat ng benta"],
    ["General sales", "Karaniwang benta"], ["Seasonal sales", "Pana-panahong benta"],
    ["Date", "Petsa"], ["From", "Mula"], ["Through", "Hanggang"], ["To", "Hanggang"], ["Change", "Pagbabago"], ["All", "Lahat"],
    ["Stock added", "Nadagdag na stock"], ["Stock reduced / sale", "Nabawas na stock o benta"], ["Return", "Isinauli"],
    ["Apply filters", "Gamitin ang mga filter"], ["Clear filters", "Alisin ang mga filter"], ["Previous", "Nakaraan"], ["Next", "Susunod"],
    ["Plan your reorders", "Planuhin ang pag-order"], ["Create suggested drafts", "Gumawa ng mungkahing draft"],
    ["Pending drafts", "Mga draft na naghihintay"], ["Review drafts", "I-review ang mga draft"],
    ["Review or approve draft orders", "Suriin o aprubahan ang mga draft"],
    ["Look up a product or supplier", "Maghanap ng produkto o supplier"],
    ["Demand forecast", "Tantiyang benta"], ["Supplier settings", "Mga setting ng supplier"],
    ["Supplier name", "Pangalan ng supplier"], ["Lead time (days)", "Tagal ng delivery (araw)"],
    ["Supplier lead time (days)", "Tagal ng delivery ng supplier (araw)"], ["Safety stock (units)", "Reserbang stock (piraso)"],
    ["Save supplier settings", "I-save ang supplier settings"], ["Decision note", "Tala ng desisyon"],
    ["Record decision", "I-save ang desisyon"], ["Approve", "Aprubahan"], ["Reject", "Tanggihan"],
    ["Edit", "Baguhin"], ["Why?", "Bakit?"], ["7 days", "7 araw"], ["30 days", "30 araw"],
    ["Sales & gross profit", "Benta at tubong bruto"], ["Compare 28-day periods", "Ihambing ang tig-28 araw"],
    ["Review stock and seasonal evidence", "Suriin ang stock at datos ayon sa panahon"],
    ["Forecast evaluation", "Pagsusuri sa forecast"], ["Forecast accuracy trend", "Pagbabago sa katumpakan ng forecast"],
    ["Compare model accuracy", "I-compare ang accuracy ng models"], ["Model benchmark", "Paghahambing ng models"],
    ["Run model comparison", "Ihambing ang models"], ["Select a product", "Pumili ng produkto"],
    ["Weekly trend", "Galaw kada linggo"], ["Comparable selling seasons", "Mga panahong maaaring ikumpara"],
    ["Products sold at a gross loss", "Mga produktong nalugi sa benta"],
    ["Grocery data", "Datos ng tindahan"], ["Import and review historical sales", "I-import at suriin ang lumang benta"],
    ["Data source", "Source ng data"], ["Source label", "Tawag sa pinagmulan"],
    ["Import history", "Kasaysayan ng mga import"], ["Sales CSV", "CSV ng benta"],
    ["Import validated rows", "I-import ang mga nasuring tala"], ["Test data", "Halimbawang datos"],
    ["AI services", "Mga serbisyo ng AI"], ["See the active forecast and assistant providers", "Tingnan kung aling forecast at assistant ang gumagana"],
    ["Test Groq connection", "Subukan ang koneksyon sa Groq"],
    ["AI Assistant", "AI Assistant"], ["Ask AI", "Magtanong sa AI"], ["System guide", "Gabay sa system"],
    ["Store data", "Datos ng tindahan"], ["Your question", "Tanong mo"], ["Send", "Ipadala"],
    ["Ask for store figures or how to use a SmartStock feature.", "Magtanong tungkol sa datos o kung paano gamitin ang SmartStock."],
    ["Ask how SmartStock works or how to use a feature.", "Itanong kung paano gumagana ang SmartStock o paano gamitin ang feature."],
    ["Ask about figures and records in your store.", "Magtanong tungkol sa bilang at mga tala ng tindahan mo."],
    ["Users in this store", "Mga account sa tindahang ito"], ["Role", "Tungkulin"],
    ["Active account", "Aktibong account"], ["Edit user", "Baguhin ang account"], ["Save user", "I-save ang account"],
    ["Reset password", "I-reset ang password"], ["Delete", "Alisin"],
    ["Cancel", "Kanselahin"], ["Cancel edit", "Kanselahin ang pag-edit"], ["Close", "Isara"], ["Close details", "Isara ang detalye"],
    ["Action", "Aksyon"], ["Name", "Pangalan"], ["Status", "Kalagayan"], ["User ID", "ID ng user"],
    ["Notes", "Mga tala"], ["Supplier", "Supplier"], ["Export CSV", "I-export ang CSV"],
    ["General products", "Mga produktong buong taon"], ["Food", "Pagkain"], ["Non-Food", "Hindi pagkain"],
    ["Beverage", "Inumin"], ["Other", "Iba pa"], ["pieces", "piraso"], ["grams", "gramo"],
    ["kilograms", "kilo"], ["liters", "litro"], ["milliliters", "mililitro"],
    ["Owner", "May-ari"], ["Clerk", "Staff"], ["Active", "Aktibo"], ["Inactive", "Hindi aktibo"],
    ["Default low-stock threshold", "Dami bago magkaroon ng babala sa stock"],
    ["Slow movement after days", "Araw bago maituring na mabagal ang benta"],
    ["Overstock above days of sales", "Sobrang stock batay sa bilang ng araw na benta"],
    ["Save rules", "I-save ang mga patakaran"], ["Source", "Pinagmulan"], ["Label", "Tawag"],
    ["Sales period", "Panahon ng benta"], ["Rows added", "Mga nadagdag na tala"],
    ["Sellable stock", "Stock na puwedeng ibenta"], ["Expiry", "Petsa ng expiry"],
    ["Review alerts", "Tingnan ang mga babala"], ["View all low stock alerts", "Tingnan lahat ng babala sa stock"],
    ["See what is out of stock, needs reordering, or expires soon.", "Tingnan ang ubos, dapat i-order, o malapit nang mag-expire."],
    ["Review your most urgent inventory tasks.", "Tingnan ang mga dapat unahin sa stock."],
    ["Stock, expiry, and forecast evidence by product.", "Tingnan ang stock, expiry at tantiya kada produkto."],
    ["Current stock and recorded stock movements.", "Kasalukuyang stock at mga naitalang galaw."],
    ["Point of sale", "Checkout"], ["Dismiss", "Isara"], ["Store", "Tindahan"],
    ["Checking stock…", "Tinitingnan ang stock…"], ["Loading…", "Naglo-load…"],
  ]);
  const attributes = ["placeholder", "aria-label", "title"];
  const textSelector = "h1,h2,h3,h4,h5,button,label,summary,th,p,small,dt,nav a,.compact-task strong,.compact-task span,.priority-grid span,.section-meta,option";
  const key = "smart-stock-language";
  const original = new WeakMap();
  let language = "en";
  let scheduled = false;
  try { if (localStorage.getItem(key) === "tl") language = "tl"; } catch {}

  function applyValue(target, value, get, put) {
    const remembered = original.get(target) || {};
    if (!remembered[value] || get() !== remembered[value].last) {
      remembered[value] = {source: get(), last: get()};
      original.set(target, remembered);
    }
    const state = remembered[value];
    const source = state.source.trim();
    const translation = language === "tl" ? dictionary.get(source) : undefined;
    const next = translation ? state.source.replace(source, translation) : state.source;
    if (get() !== next) put(next);
    state.last = next;
  }

  function translate() {
    scheduled = false;
    document.documentElement.lang = language;
    for (const element of document.querySelectorAll(textSelector)) {
      // Named stock, user records and product selectors come from the database.
      if (element.closest("tbody, [data-no-translate]")) continue;
      if (element.tagName === "OPTION") {
        if (!element.closest("#alert-season, #sales-type-filter, #history-type, #discount-type, #catalog-season, #data-source, #product-category, #product-unit, #adjust-action, [data-season-month], select[name=role], #ss-setting-theme")) continue;
        if (!element.hasAttribute("value")) element.setAttribute("value", element.value);
      }
      for (const node of element.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()) {
          applyValue(node, "text", () => node.nodeValue, (next) => { node.nodeValue = next; });
        }
      }
    }
    for (const field of attributes) {
      for (const element of document.querySelectorAll("[" + field + "]")) {
        if (element.closest("tbody, [data-no-translate]")) continue;
        applyValue(element, field, () => element.getAttribute(field) || "", (next) => element.setAttribute(field, next));
      }
    }
  }

  function queueTranslation() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(translate);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const host = document.querySelector(".topbar-actions") || document.querySelector(".auth-brand, .topbar");
    if (!host) return;
    const dialog = document.createElement("dialog");
    dialog.className = "ss-settings";
    dialog.setAttribute("aria-labelledby", "ss-settings-title");
    dialog.innerHTML = `
      <header><h2 id="ss-settings-title">Settings</h2><button type="button" class="btn btn-secondary">Close</button></header>
      <label>Appearance <select id="ss-setting-theme"><option value="light">Light</option><option value="dark">Dark</option></select></label>
      <label>Language <select id="ss-setting-language"><option value="en">English</option><option value="tl">Tagalog</option></select></label>
      <p>Saved on this browser.</p>`;
    document.body.append(dialog);
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "ss-settings-trigger";
    trigger.setAttribute("aria-label", "Settings");
    trigger.setAttribute("title", "Settings");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.textContent = "⚙";
    const logout = host.querySelector("[data-logout]");
    host.insertBefore(trigger, logout?.parentElement === host ? logout : null);
    const menu = document.querySelector('.sidebar .menu');
    if (menu) {
      const brandLink = document.querySelector('.sidebar a.brand-home');
      if (brandLink) {
        const brand = document.createElement('div');
        brand.className = 'brand';
        brand.append(...brandLink.childNodes);
        brandLink.replaceWith(brand);
      }
      const sections = [
        ['Overview', [['dashboard', 'Dashboard'], ['daily-digest', 'Daily Digest']]],
        ['Sales', [['sales', 'Checkout']]],
        ['Inventory', [['products', 'Products'], ['low-stock', 'Stock Alerts'], ['stock-history', 'Stock History'], ['reorder', 'Purchase Orders']]],
        ['Reports and settings', [['reports', 'Reports & AI'], ['users', 'Users']]],
      ];
      const links = [...menu.querySelectorAll('a.menu-item')];
      for (const [title, pages] of sections) {
        const group = document.createElement('div');
        group.className = 'ss-nav-group';
        const heading = document.createElement('p');
        heading.className = 'ss-nav-label';
        heading.textContent = title;
        group.append(heading);
        for (const [page, label] of pages) {
          const link = links.find(item => item.pathname === '/' + page + '.html');
          if (!link) continue;
          const name = document.createElement('span');
          name.textContent = label;
          link.replaceChildren(name);
          group.append(link);
        }
        if (title === 'Reports and settings') {
          const settings = trigger.cloneNode();
          settings.className = 'menu-item ss-nav-settings';
          const icon = document.createElement('span');
          icon.className = 'menu-icon';
          icon.setAttribute('aria-hidden', 'true');
          icon.textContent = '⚙';
          const label = document.createElement('span');
          label.textContent = 'Settings';
          settings.append(icon, label);
          settings.addEventListener('click', open);
          group.append(settings);
        }
        menu.append(group);
      }
      trigger.classList.add('ss-mobile-settings');
      const usersHeading = document.querySelector('body[data-page="users"] .topbar h2');
      if (usersHeading?.textContent.trim() === 'User Management') usersHeading.textContent = 'Users';
    }
    let opener = trigger;
    const theme = dialog.querySelector("#ss-setting-theme");
    const languageField = dialog.querySelector("#ss-setting-language");
    function open(event) {
      opener = event.currentTarget;
      theme.value = document.documentElement.dataset.theme || "light";
      languageField.value = language;
      dialog.showModal();
    }
    trigger.addEventListener("click", open);
    dialog.querySelector("header button").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => opener.focus({preventScroll: true}));
    theme.addEventListener("change", () => window.smartStockTheme?.set(theme.value));
    languageField.addEventListener("change", () => {
      language = languageField.value;
      try { localStorage.setItem(key, language); } catch {}
      translate();
    });
    translate();
    new MutationObserver(queueTranslation).observe(document.body, {subtree: true, childList: true, characterData: true});
  }, {once: true});
})();
