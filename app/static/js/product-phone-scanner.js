"use strict";

function createProductPhoneScanner({ panel, qr, copy, link, report, onBarcode }) {
  const endpoint = "/api/scanner/pairings";
  const timeoutMs = 5000;
  let active = null;
  let pollTimer;

  function hideLink() {
    qr.hidden = true;
    qr.width = 0;
    copy.hidden = true;
    link.hidden = true;
    link.value = "";
  }

  function revoke(session) {
    if (!session.path || !csrfValue) return;
    void fetch(session.path, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": csrfValue },
      keepalive: true
    }).catch(() => {});
  }

  function stop() {
    const session = active;
    active = null;
    clearTimeout(pollTimer);
    panel.hidden = true;
    hideLink();
    if (session) revoke(session);
  }

  function announce(message, kind) {
    if (active?.message === message) return;
    if (active) active.message = message;
    report(message, kind);
  }

  async function poll(session) {
    if (active !== session) return;
    let retryDelay = 1000;
    let incoming;
    try {
      incoming = await api(session.path + "?after=0", { timeoutMs });
    } catch (error) {
      if (active !== session) return;
      if ([401, 403, 404, 410].includes(error.status)) {
        stop();
        report("This phone link has expired. Choose Connect phone to try again.", "error");
        return;
      }
      announce("Cannot reach the phone scanner. Retrying…");
      retryDelay = 2400;
    }

    if (active !== session) return;
    const scan = incoming?.scans?.[0];
    if (scan) {
      stop();
      onBarcode(scan.barcode);
      return;
    }
    if (incoming?.phone_connected) {
      hideLink();
      announce("Phone connected. Scan one product barcode.", "success");
    } else if (incoming) {
      announce(session.waitingMessage);
    }
    pollTimer = setTimeout(() => void poll(session), retryDelay);
  }

  async function start() {
    if (active) return;
    const session = {};
    active = session;
    panel.hidden = false;
    hideLink();
    announce("Creating your phone link…");

    try {
      const created = await api(endpoint, { method: "POST", timeoutMs });
      session.path = endpoint + "/" + encodeURIComponent(created.pairing_id);
      if (active !== session) {
        revoke(session);
        return;
      }

      link.value = created.phone_url;
      copy.hidden = false;
      let qrVisible = false;
      try {
        qrVisible = typeof drawPairingCode === "function" && drawPairingCode(qr, created.phone_url);
      } catch (_) {
        // The link remains usable if the QR code cannot be drawn.
      }
      qr.hidden = !qrVisible;
      session.waitingMessage = qrVisible
        ? "Scan this QR code or copy the link and open it on your phone."
        : "Copy the scanner link and open it on your phone.";
      announce(session.waitingMessage);
      void poll(session);
    } catch (error) {
      if (active !== session) return;
      stop();
      report(error.status === 409
        ? "Phone pairing needs a phone-accessible HTTPS address. Use this device's camera or enter the barcode manually."
        : "Could not start phone pairing. Try again or enter the barcode manually.", "error");
    }
  }

  copy.addEventListener("click", async () => {
    const session = active;
    const url = link.value;
    if (!session || !url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (active === session && link.value === url) report("Scanner link copied. Open it on your phone.");
    } catch (_) {
      if (active !== session || link.value !== url) return;
      link.hidden = false;
      link.focus();
      link.select();
      report("Copy the selected scanner link and open it on your phone.");
    }
  });

  return { start, stop };
}
