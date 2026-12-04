(() => {
  "use strict";

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const chartSelector = "#sales-chart, #digest-sales-bars, #sales-performance-weeks, .forecast-chart";
  const verticalSelector = ".chart-bar, .digest-sales-bar";
  const running = new Map();
  const pending = new Set();
  let scheduled;

  function stop(chart) {
    running.get(chart)?.();
    running.delete(chart);
  }

  function isVisible(chart) {
    return !chart.closest("[hidden], dialog:not([open])") && chart.getClientRects().length > 0;
  }

  function play(chart) {
    stop(chart);
    if (reducedMotion.matches || !isVisible(chart)) return;

    const bars = [...chart.querySelectorAll(verticalSelector)];
    const animations = [];
    let previousHeight = 0;
    for (const bar of bars) {
      const height = bar.offsetHeight;
      if (height > 0 && typeof bar.animate === "function") {
        animations.push(bar.animate([
          {transformOrigin: "bottom", transform: "scaleY(" + previousHeight / height + ")"},
          {transformOrigin: "bottom", transform: "scaleY(1)"}
        ], {duration: 500, easing: "cubic-bezier(.22,.61,.36,1)"}));
      }
      previousHeight = height;
    }

    const meters = [...chart.querySelectorAll("meter:not([hidden])")];
    const lastByMetric = new Map();
    const points = meters.map(meter => {
      const metric = chart.id === "sales-performance-weeks" ? meter.closest(".performance-series")?.className : null;
      const value = meter.value;
      const start = metric ? lastByMetric.get(metric) ?? meter.min : meter.min;
      if (metric) lastByMetric.set(metric, value);
      return {meter, start, value};
    });
    let frame;
    function finish() {
      cancelAnimationFrame(frame);
      animations.forEach(animation => animation.cancel());
      points.forEach(({meter, value}) => { meter.value = value; });
    }
    if (points.length) {
      const startTime = performance.now();
      points.forEach(({meter, start}) => { meter.value = start; });
      function draw(now) {
        const fraction = Math.min(1, Math.max(0, (now - startTime) / 500));
        const progress = 1 - (1 - fraction) ** 3;
        points.forEach(({meter, start, value}) => { meter.value = start + (value - start) * progress; });
        if (fraction < 1) frame = requestAnimationFrame(draw);
      }
      frame = requestAnimationFrame(draw);
    }
    if (points.length || animations.length) running.set(chart, finish);
  }

  function schedule(chart) {
    pending.add(chart);
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = undefined;
      for (const item of pending) play(item);
      pending.clear();
    });
  }

  function scheduleInside(container) {
    if (container.matches?.(chartSelector)) schedule(container);
    for (const chart of container.querySelectorAll?.(chartSelector) || []) schedule(chart);
  }

  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.attributeName === "open" || record.attributeName === "hidden") scheduleInside(record.target);
        continue;
      }
      const chart = record.target.closest?.(chartSelector);
      if (chart) schedule(chart);
      for (const node of record.addedNodes) scheduleInside(node);
    }
  }).observe(document.body, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden"]
  });

  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) for (const chart of running.keys()) stop(chart);
  });
  scheduleInside(document.body);
})();
