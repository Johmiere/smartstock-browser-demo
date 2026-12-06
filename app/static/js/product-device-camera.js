"use strict";

function createProductDeviceCamera({ video, report, onBarcode }) {
  let activeScan = null;
  let decoderLoading = null;

  function stop() {
    const scan = activeScan;
    activeScan = null;
    scan?.abort.abort();
    scan?.controls?.stop();
    scan?.stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    video.hidden = true;
  }

  function cameraError(error) {
    stop();
    const messages = {
      NotAllowedError: "Camera access was denied. Allow it in your browser or enter the barcode manually.",
      NotFoundError: "No camera was found. You can enter the barcode manually.",
      NotReadableError: "The camera may be in use. Close other camera apps and try again."
    };
    report(messages[error?.name] || "The camera could not scan. Try again or enter the barcode manually.", "error");
  }

  function loadDecoder() {
    if (window.ZXingBrowser?.BrowserMultiFormatReader) return Promise.resolve(window.ZXingBrowser);
    if (!decoderLoading) {
      decoderLoading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/assets/js/vendor/zxing-browser.min.js";
        const timeout = setTimeout(fail, 12000);

        function fail() {
          clearTimeout(timeout);
          script.remove();
          reject(new Error("The barcode reader could not load."));
        }

        script.addEventListener("load", () => {
          const decoder = window.ZXingBrowser;
          if (!decoder?.BrowserMultiFormatReader) {
            fail();
            return;
          }
          clearTimeout(timeout);
          resolve(decoder);
        }, { once: true });
        script.addEventListener("error", fail, { once: true });
        document.head.append(script);
      }).catch((error) => {
        decoderLoading = null;
        throw error;
      });
    }
    return decoderLoading;
  }

  function waitForFrame(signal) {
    return new Promise((resolve, reject) => {
      const events = ["loadeddata", "canplay", "resize"];
      const timeout = setTimeout(() => finish(new Error("The camera did not provide a usable image.")), 8000);

      function finish(error) {
        clearTimeout(timeout);
        events.forEach((event) => video.removeEventListener(event, checkFrame));
        signal.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve();
      }

      function checkFrame() {
        if (video.readyState >= 2 && video.videoWidth && video.videoHeight) finish();
      }

      function abort() {
        finish(signal.reason);
      }

      events.forEach((event) => video.addEventListener(event, checkFrame));
      signal.addEventListener("abort", abort, { once: true });
      video.play().then(checkFrame, finish);
    });
  }

  function readBarcodes(decoder, scan) {
    const format = decoder.BarcodeFormat;
    const reader = new decoder.BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 250 });
    reader.possibleFormats = [
      format.EAN_13, format.EAN_8, format.UPC_A, format.UPC_E,
      format.CODE_128, format.CODE_39, format.CODE_93, format.ITF, format.CODABAR
    ];
    const frameErrors = new Set(["NotFoundException", "ChecksumException", "FormatException"]);
    const controls = reader.scan(video, (result, error, loop) => {
      if (activeScan !== scan) return;
      scan.controls = loop;
      if (result) {
        const barcode = result.getText().trim();
        if (!/^[A-Za-z0-9_-]{3,50}$/.test(barcode)) {
          report("This code is unsupported. Try another barcode or enter it manually.");
          return;
        }
        stop();
        onBarcode(barcode);
      } else if (error && !frameErrors.has(error.getKind?.())) {
        cameraError(error);
      }
    });
    // The first frame may produce a result before scan() returns.
    if (activeScan === scan) scan.controls = controls;
  }

  async function start() {
    if (activeScan) return;
    if (!window.isSecureContext) {
      report("Open SmartStock through HTTPS to use your phone camera, or enter the barcode manually.", "error");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      report("Camera access is unavailable here. Open SmartStock in your browser or enter the barcode manually.", "error");
      return;
    }
    const scan = { abort: new AbortController(), stream: null, controls: null };
    activeScan = scan;
    try {
      const cameraRequest = navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }
      });
      report("Opening camera…");
      const stream = await cameraRequest;
      if (activeScan !== scan) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      scan.stream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (activeScan === scan) cameraError();
        }, { once: true });
      }
      video.srcObject = stream;
      video.hidden = false;
      await waitForFrame(scan.abort.signal);
      if (activeScan !== scan) return;
      const decoder = await loadDecoder();
      if (activeScan !== scan) return;
      report("Hold the barcode inside the camera preview.");
      readBarcodes(decoder, scan);
    } catch (error) {
      if (activeScan === scan) cameraError(error);
    }
  }

  return { start, stop };
}
