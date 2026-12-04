(() => {
  "use strict";

  const fields = [
    ["login-password", "password"],
    ["register-password", "password"],
    ["confirm-password", "confirmation password"],
  ];

  for (const [inputId, name] of fields) {
    const input = document.getElementById(inputId);
    if (!input) continue;

    const wrapper = document.createElement("div");
    wrapper.className = "password-field";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "password-field__toggle";
    toggle.setAttribute("aria-controls", inputId);
    toggle.setAttribute("aria-label", "Show " + name);
    toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/><path class="password-field__slash" d="m4 4 16 16"/>' +
      '</svg>';

    input.spellcheck = false;
    input.setAttribute("autocapitalize", "off");
    input.before(wrapper);
    wrapper.append(input, toggle);

    toggle.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.toggleAttribute("data-password-revealed", show);
      toggle.setAttribute("aria-label", (show ? "Hide " : "Show ") + name);
    });
  }
})();

