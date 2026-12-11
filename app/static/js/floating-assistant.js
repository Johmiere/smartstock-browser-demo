(() => {
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "floating-ai-launch";
  launcher.setAttribute("aria-label", "Ask AI");
  launcher.innerHTML = '<span class="floating-ai-launch__mark" aria-hidden="true">✦</span>';
  launcher.setAttribute("aria-controls", "floating-ai-panel");
  launcher.setAttribute("aria-expanded", "false");
  const panel = document.createElement("dialog");
  panel.className = "floating-ai-panel";
  panel.id = "floating-ai-panel";
  panel.setAttribute("aria-labelledby", "floating-ai-title");
  panel.innerHTML = `
    <header><h2 id="floating-ai-title">AI Assistant</h2>
      <button type="button" aria-label="Close AI Assistant">×</button></header>
    <div class="floating-ai-prompts" role="group" aria-label="Assistant mode">
      <button type="button" data-assistant-mode="store" aria-pressed="true">Store data</button>
      <button type="button" data-assistant-mode="guide" aria-pressed="false">System guide</button>
    </div>
    <div class="floating-ai-answer" role="status">Ask for store figures or how to use a SmartStock feature.</div>
    <div class="floating-ai-prompts" aria-label="Suggested questions"></div>
    <form><label for="floating-ai-question">Your question</label>
      <textarea id="floating-ai-question" rows="2" required maxlength="500" placeholder="What should I reorder?"></textarea>
      <button type="submit">Send</button></form>`;
  const question = panel.querySelector("textarea");
  const answer = panel.querySelector("[role=status]");
  const submit = panel.querySelector("[type=submit]");
  const prompts = panel.querySelector('[aria-label="Suggested questions"]');
  const examples = {
    sales: ["What were today's POS sales?", "Which products sold the most?"],
    products: ["How do I adjust stock?", "Which products are expiring this week?"],
    "stock-history": ["What stock movements happened recently?", "How do I filter Stock History?"],
    "low-stock": ["Which products are expiring this week?", "What should I reorder?"],
    reports: ["Which forecast model is active?", "How do I evaluate forecasts?"],
    reorder: ["What should I reorder?", "How do I approve a purchase order?"],
    users: ["How do I manage an existing account?", "How do I reset a staff password?"],
  };
  const sourcePaths = new Set([
    "/dashboard.html", "/daily-digest.html", "/products.html", "/stock-history.html",
    "/sales.html", "/low-stock.html", "/reports.html", "/reorder.html", "/assets/reorder.html", "/users.html",
  ]);
  const modes = [...panel.querySelectorAll("[data-assistant-mode]")];
  let mode = "store";
  const storeExamples = examples[document.body.dataset.page] || [
    "What were today's POS sales?", "What should I reorder?", "Which forecast model is active?",
  ];
  const guideExamples = ["Give me a SmartStock system overview", "How do I record a sale?", "How do I review a purchase order?"];
  function showPrompts() {
    prompts.replaceChildren();
    for (const prompt of mode === "store" ? storeExamples : guideExamples) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = prompt;
      chip.addEventListener("click", () => {
        question.value = prompt;
        panel.querySelector("form").requestSubmit();
      });
      prompts.append(chip);
    }
  }
  modes.forEach(button => button.addEventListener("click", () => {
    mode = button.dataset.assistantMode;
    modes.forEach(item => item.setAttribute("aria-pressed", String(button === item)));
    answer.textContent = mode === "guide" ? "Ask how SmartStock works or how to use a feature."
      : "Ask about figures and records in your store.";
    showPrompts();
  }));
  showPrompts();
  function toggle(open) {
    if (open) {
      panel.showModal();
      launcher.setAttribute("aria-expanded", "true");
    } else {
      panel.close();
    }
  }
  panel.addEventListener("close", () => {
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus({preventScroll: true});
  });

  launcher.addEventListener("click", () => toggle(!panel.open));
  panel.querySelector("header button").addEventListener("click", () => toggle(false));
  panel.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const text = question.value.trim();
    if (!text || submit.disabled) return;
    submit.disabled = true;
    modes.forEach(button => { button.disabled = true; });
    answer.textContent = mode === "guide" ? "Looking up the SmartStock guide…" : "Looking up your store data…";
    const spinner = document.createElement("span");
    spinner.className = "ss-spinner";
    spinner.setAttribute("aria-hidden", "true");
    spinner.innerHTML = '<span class="ss-spinner__blade"></span>'.repeat(12);
    answer.append(spinner);
    const started = performance.now();
    try {
      const result = await api("/api/assistant/ask", { method: "POST", body: { question: text, mode }, timeoutMs: 25000 });
      answer.textContent = result.answer;
      const caption = document.createElement("small");
      const provider = { groq: "Groq", ollama: "Ollama" }[result.provider] ||
        (result.data_used?.tool === "workflow_guide" ? "SmartStock guide" : "Local assistant");
      caption.textContent = provider + " · " + ((performance.now() - started) / 1000).toFixed(1) + " s";
      answer.append(caption);
      const links = document.createElement("div");
      links.className = "floating-ai-sources";
      for (const entry of result.sources || []) {
        if (typeof entry.href !== "string" || !entry.href.startsWith("/") || entry.href.startsWith("//")) continue;
        const destination = new URL(entry.href, window.location.origin);
        if (destination.origin !== window.location.origin || !sourcePaths.has(destination.pathname)) continue;
        const link = document.createElement("a");
        link.href = destination.pathname + destination.search + destination.hash;
        link.textContent = entry.label;
        links.append(link);
      }
      if (links.childElementCount) answer.append(links);
    } catch (error) {
      answer.textContent = error.message || "The assistant could not answer. Try again.";
    } finally {
      submit.disabled = false;
      modes.forEach(button => { button.disabled = false; });
    }
  });
  document.body.append(launcher, panel);
})();
