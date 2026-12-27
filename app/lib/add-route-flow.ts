/**
 * Route-side control factories for /add.
 *
 * The flow state machine lives in add-flow.ts; this module owns the small
 * handler closures that the route's JSX needs (entry buttons, URL input,
 * camera, file pickers, bulk selection) so their bodies can run in plain
 * node tests. Everything browser-shaped (getUserMedia, canvas, input
 * elements) enters through structural adapters — the route passes its
 * React state setters and refs straight in, so no logic stays inline in
 * the route's JSX.
 */

/** Shared "do nothing" primary action (Review → buttons that are info-only). */
export function noop(): undefined {
  return undefined;
}

/** Entry-method buttons: one closure per picker card. */
export function createEntryPickHandlers(
  onPick: (entry: "url" | "photo" | "bulk" | "type") => void,
) {
  return {
    url: () => onPick("url"),
    photo: () => onPick("photo"),
    bulk: () => onPick("bulk"),
    type: () => onPick("type"),
  };
}

/** URL box: forward the input's live value to the flow. */
export function createUrlChangeHandler(setUrl: (value: string) => void) {
  return (event: { target: { value: string } }) =>
    setUrl(event.target.value);
}

/**
 * Step 3 "re-run OCR" trigger. Only exists when a photo file is retained
 * with the draft (ADR-0006 keeps the original bytes for re-runs, #28).
 */
export function reOcrTrigger(
  file: File | null,
  recognize: (file: File) => Promise<string>,
): (() => Promise<string>) | undefined {
  return file ? () => recognize(file) : undefined;
}

/** Minimal view of a <video> element that can receive a live stream. */
export interface StreamVideo {
  srcObject: MediaProvider | null;
  videoWidth: number;
  videoHeight: number;
  play(): Promise<void>;
}

/**
 * The Step2Photo stream effect as a factory: calling it during render
 * returns the effect callback (attach + play, with track-stopping cleanup),
 * so the body is exercisable without a browser.
 */
export function cameraStreamEffect(
  videoRef: { current: StreamVideo | null },
  stream: MediaStream | null,
): () => (() => void) | undefined {
  return () => {
    const video = videoRef.current;
    if (!video || !stream) return undefined;
    video.srcObject = stream;
    video.play().catch(noop);
    return () => {
      for (const track of stream.getTracks()) track.stop();
    };
  };
}

/** The video frame we read a snapshot from. */
export interface CameraVideo {
  videoWidth: number;
  videoHeight: number;
}

/** 2d context narrowed to the one call the snapshot needs. */
export interface CameraContext {
  drawImage(source: unknown, x: number, y: number, width: number, height: number): void;
}

/** <canvas> narrowed to width/height/getContext("2d")/toBlob. */
export interface CameraCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): CameraContext | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string): void;
}

export function environmentCameraStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
    audio: false,
  });
}

export function createDomCanvas(): CameraCanvas {
  return document.createElement("canvas");
}

/** Snapshot bytes become a named PNG file that rides along with the draft. */
export function pngCaptureFile(blob: Blob): File {
  return new File([blob], "capture.png", { type: blob.type });
}

export function createCameraControls(options: {
  getUserMedia: () => Promise<MediaStream>;
  stream: MediaStream | null;
  setStream: (stream: MediaStream | null) => void;
  setStreamError: (message: string | null) => void;
  videoRef: { current: CameraVideo | null };
  createCanvas: () => CameraCanvas;
  makeFile: (blob: Blob) => File;
  onCapture: (file: File) => void;
}) {
  async function startCamera() {
    options.setStreamError(null);
    try {
      const stream = await options.getUserMedia();
      options.setStream(stream);
    } catch {
      options.setStreamError(
        "Couldn't access the camera. You can also pick a file from your device below.",
      );
    }
  }

  function stopCamera() {
    const stream = options.stream;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    options.setStream(null);
  }

  function snapFromCamera() {
    const video = options.videoRef.current;
    if (!video) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return;
    const canvas = options.createCanvas();
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob((blob) => {
      if (blob) {
        // The Blob stays local for OCR now, and the same bytes are kept in
        // state so they ride along with the draft on save (retained by the
        // server for re-OCR, #28).
        const file = options.makeFile(blob);
        options.onCapture(file);
      }
      stopCamera();
    }, "image/png");
  }

  return { startCamera, stopCamera, snapFromCamera };
}

/** Input element carrying picked files (FileList satisfies ArrayLike<File>). */
export interface FileInputTarget {
  files: ArrayLike<File> | null;
  value?: string;
}

/** Single-photo picker: hand the first picked file to the capture flow. */
export function createFilePickHandler(onCapture: (file: File) => void) {
  return (event: { target: FileInputTarget }) => {
    const file = event.target.files?.[0];
    if (file) onCapture(file);
  };
}

/** Bulk picker state + row actions (selection is local to the step). */
export function createBulkHandlers(options: {
  selection: File[];
  onRun: (files: File[]) => void;
  onReset: () => void;
  setSelection: (files: File[]) => void;
}) {
  return {
    onFilesPicked: (event: { target: FileInputTarget }) => {
      const picked = Array.from(event.target.files ?? []);
      options.onReset();
      options.setSelection(picked);
      // Allow picking the same images again after a run.
      event.target.value = "";
    },
    resetAll: () => {
      options.setSelection([]);
      options.onReset();
    },
    runSelected: () => options.onRun(options.selection),
  };
}
