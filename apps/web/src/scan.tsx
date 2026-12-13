import { useEffect, useRef, useState } from "react";
import { Sheet } from "./sheet";

/**
 * Read a QR code with the camera, on this device. The browser's own BarcodeDetector is used when it has one,
 * else jsQR, which is bundled with the page and loaded only here. No image leaves the device.
 * This file is loaded only when the user taps Scan.
 */

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface DetectorClass { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }

/** The browser's QR reader, when it has one that reads QR codes. */
async function nativeReader(): Promise<Detector | null> {
  const D = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!D) return null;
  try {
    const formats = (await D.getSupportedFormats?.()) ?? ["qr_code"];
    return formats.includes("qr_code") ? new D({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

/** A function that reads one video frame and gives the text of a QR code in it, or null. */
type Reader = (v: HTMLVideoElement) => Promise<string | null>;

async function makeReader(): Promise<Reader> {
  const native = await nativeReader();
  if (native) return async (v) => (await native.detect(v))[0]?.rawValue ?? null;
  const jsQR = (await import("jsqr")).default;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async (v) => {
    if (!ctx || !v.videoWidth) return null;
    // A smaller frame reads faster. A QR code on a phone screen still has enough pixels at 640.
    const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    canvas.width = Math.round(v.videoWidth * k);
    canvas.height = Math.round(v.videoHeight * k);
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
  };
}

/** The camera view in a sheet. It gives the text of the first QR code it reads, then stops the camera. */
export default function ScanSheet({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onResult);
  done.current = onResult;
  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    let timer = 0;
    const stop = () => { live = false; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the camera here.");
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (!live) { stop(); return; }
      const v = video.current!;
      v.srcObject = stream;
      await v.play();
      const read = await makeReader();
      // About 8 reads a second: enough to feel quick, light on a phone's battery.
      const tick = async () => {
        if (!live) return;
        const text = await read(v).catch(() => null);
        if (!live) return;
        if (text) { stop(); done.current(text); return; }
        timer = window.setTimeout(() => void tick(), 120);
      };
      void tick();
    })().catch((e: Error) => {
      if (!live) return;
      setError(e.name === "NotAllowedError" ? "The camera is blocked. Allow it in the browser, or paste the address." : e.name === "NotFoundError" ? "No camera found. Paste the address instead." : e.message || "The camera did not start. Paste the address instead.");
    });
    return stop;
  }, []);
  return (
    <Sheet title="Scan a QR code" onClose={onClose}>
      {error
        ? <p className="sheet-p" role="alert">{error}</p>
        : <div className="scan-box"><video ref={video} className="scan-v" muted playsInline aria-label="Camera view" /><i className="scan-frame" aria-hidden="true" /></div>}
      <p className="sheet-p">Hold the QR code inside the frame. The camera stays on this device.</p>
    </Sheet>
  );
}
