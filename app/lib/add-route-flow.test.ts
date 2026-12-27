/**
 * Tests for the /add route-side control factories (add-route-flow.ts).
 *
 * Everything browser-shaped is injected or stubbed via globals, so the
 * camera, canvas, and file-input logic runs in plain node.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cameraStreamEffect,
  createBulkHandlers,
  createCameraControls,
  createDomCanvas,
  createEntryPickHandlers,
  createFilePickHandler,
  createUrlChangeHandler,
  environmentCameraStream,
  noop,
  pngCaptureFile,
  reOcrTrigger,
  type CameraCanvas,
} from "./add-route-flow";

afterEach(() => {
  vi.unstubAllGlobals();
});

function image(name = "scan.jpg", type = "image/jpeg"): File {
  return new File(["image-bytes"], name, { type });
}

function fakeStream() {
  const stops = [vi.fn(), vi.fn()];
  const stream = {
    getTracks: () => stops.map((stop) => ({ stop })),
  } as unknown as MediaStream;
  return { stream, stops };
}

describe("noop", () => {
  it("does nothing", () => {
    expect(noop()).toBeUndefined();
  });
});

describe("createEntryPickHandlers", () => {
  it("routes each card to its entry", () => {
    const onPick = vi.fn();
    const picks = createEntryPickHandlers(onPick);

    picks.url();
    picks.photo();
    picks.bulk();
    picks.type();

    expect(onPick.mock.calls).toEqual([["url"], ["photo"], ["bulk"], ["type"]]);
  });
});

describe("createUrlChangeHandler", () => {
  it("forwards the input value", () => {
    const setUrl = vi.fn();

    createUrlChangeHandler(setUrl)({ target: { value: "https://r.test" } });

    expect(setUrl).toHaveBeenCalledWith("https://r.test");
  });
});

describe("reOcrTrigger", () => {
  it("stays absent without a retained photo", () => {
    expect(reOcrTrigger(null, vi.fn())).toBeUndefined();
  });

  it("re-runs recognition on the retained file", async () => {
    const file = image("capture.png", "image/png");
    const recognize = vi.fn(async () => "menu text");
    const trigger = reOcrTrigger(file, recognize);
    if (!trigger) throw new Error("expected a re-OCR trigger");

    await expect(trigger()).resolves.toBe("menu text");
    expect(recognize).toHaveBeenCalledWith(file);
  });
});

describe("cameraStreamEffect", () => {
  it("attaches the stream, plays, and stops tracks on cleanup", () => {
    const { stream, stops } = fakeStream();
    const video = {
      srcObject: null,
      videoWidth: 640,
      videoHeight: 480,
      play: vi.fn(() => Promise.resolve()),
    };

    const cleanup = cameraStreamEffect(
      { current: video },
      stream as unknown as MediaStream,
    )();

    expect(video.srcObject).toBe(stream);
    expect(video.play).toHaveBeenCalledOnce();

    if (!cleanup) throw new Error("expected a cleanup");
    cleanup();
    for (const stop of stops) expect(stop).toHaveBeenCalled();
  });

  it("returns no cleanup without a video or without a stream", () => {
    const { stream } = fakeStream();
    const video = {
      srcObject: null,
      videoWidth: 0,
      videoHeight: 0,
      play: vi.fn(() => Promise.resolve()),
    };

    expect(
      cameraStreamEffect({ current: null }, stream as unknown as MediaStream)(),
    ).toBeUndefined();
    expect(cameraStreamEffect({ current: video }, null)()).toBeUndefined();
    expect(video.play).not.toHaveBeenCalled();
  });

  it("swallows a rejected play()", async () => {
    const { stream } = fakeStream();
    const video = {
      srcObject: null,
      videoWidth: 640,
      videoHeight: 480,
      play: vi.fn(() => Promise.reject(new Error("autoplay blocked"))),
    };

    const run = cameraStreamEffect(
      { current: video },
      stream as unknown as MediaStream,
    );
    expect(() => run()).not.toThrow();
    await Promise.resolve();
  });
});

describe("browser adapters", () => {
  it("requests the environment camera", async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });

    await expect(environmentCameraStream()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: "environment" },
      audio: false,
    });
  });

  it("creates a canvas element", () => {
    const canvas = {} as CameraCanvas;
    const createElement = vi.fn(() => canvas);
    vi.stubGlobal("document", { createElement });

    expect(createDomCanvas()).toBe(canvas);
    expect(createElement).toHaveBeenCalledWith("canvas");
  });

  it("names the snapshot capture.png with the blob's type", () => {
    const file = pngCaptureFile(new Blob(["png"], { type: "image/png" }));

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("capture.png");
    expect(file.type).toBe("image/png");
  });
});

function cameraFixture(overrides: {
  video?: { videoWidth: number; videoHeight: number } | null;
  blob?: Blob | null;
  contextNull?: boolean;
  stateStream?: MediaStream | null;
  getUserMedia?: () => Promise<MediaStream>;
} = {}) {
  const setStream = vi.fn();
  const setStreamError = vi.fn();
  const onCapture = vi.fn();
  const drawImage = vi.fn();
  const makeFile = vi.fn(
    (blob: Blob) => new File([blob], "capture.png", { type: blob.type }),
  );
  const blob =
    overrides.blob === undefined
      ? new Blob(["png"], { type: "image/png" })
      : overrides.blob;
  const toBlobTypes: string[] = [];
  const canvas: CameraCanvas = {
    width: 0,
    height: 0,
    getContext: () => (overrides.contextNull ? null : { drawImage }),
    toBlob: (callback, type) => {
      toBlobTypes.push(type ?? "");
      callback(blob);
    },
  };
  const media = fakeStream();
  const video =
    overrides.video === undefined
      ? { videoWidth: 640, videoHeight: 480 }
      : overrides.video;
  const controls = createCameraControls({
    getUserMedia: overrides.getUserMedia ?? (async () => media.stream),
    stream: overrides.stateStream === undefined ? null : overrides.stateStream,
    setStream,
    setStreamError,
    videoRef: { current: video },
    createCanvas: () => canvas,
    makeFile,
    onCapture,
  });
  return {
    controls,
    setStream,
    setStreamError,
    onCapture,
    makeFile,
    drawImage,
    video,
    canvas,
    toBlobTypes,
    blob,
    media,
  };
}

describe("createCameraControls", () => {
  it("starts the camera and publishes the stream", async () => {
    const fx = cameraFixture();

    await fx.controls.startCamera();

    expect(fx.setStreamError).toHaveBeenCalledWith(null);
    expect(fx.setStream).toHaveBeenCalledWith(fx.media.stream);
  });

  it("reports a friendly message when the camera is denied", async () => {
    const fx = cameraFixture({
      getUserMedia: async () => {
        throw new Error("NotAllowedError");
      },
    });

    await fx.controls.startCamera();

    expect(fx.setStreamError).toHaveBeenCalledWith(
      "Couldn't access the camera. You can also pick a file from your device below.",
    );
    expect(fx.setStream).not.toHaveBeenCalled();
  });

  it("stops the current stream's tracks and clears it", () => {
    const current = fakeStream();
    const fx = cameraFixture({ stateStream: current.stream });

    fx.controls.stopCamera();

    expect(current.stops[0]).toHaveBeenCalled();
    expect(current.stops[1]).toHaveBeenCalled();
    expect(fx.setStream).toHaveBeenCalledWith(null);
  });

  it("clears a null stream without touching tracks", () => {
    const fx = cameraFixture({ stateStream: null });

    fx.controls.stopCamera();

    expect(fx.setStream).toHaveBeenCalledWith(null);
  });

  it("snaps a frame to a PNG file, hands it over, and stops the camera", () => {
    const current = fakeStream();
    const fx = cameraFixture({ stateStream: current.stream });

    fx.controls.snapFromCamera();

    expect(fx.canvas.width).toBe(640);
    expect(fx.canvas.height).toBe(480);
    expect(fx.drawImage).toHaveBeenCalledWith(fx.video, 0, 0, 640, 480);
    expect(fx.toBlobTypes).toEqual(["image/png"]);
    expect(fx.makeFile).toHaveBeenCalledWith(fx.blob);
    expect(fx.onCapture).toHaveBeenCalledOnce();
    const captured = fx.onCapture.mock.calls[0]?.[0];
    expect(captured).toBeInstanceOf(File);
    expect(captured?.name).toBe("capture.png");
    expect(captured?.type).toBe("image/png");
    expect(current.stops[0]).toHaveBeenCalled();
    expect(fx.setStream).toHaveBeenCalledWith(null);
  });

  it("ignores a snap with no video, no dimensions, or no context", () => {
    const noVideo = cameraFixture({ video: null });
    noVideo.controls.snapFromCamera();
    expect(noVideo.toBlobTypes).toEqual([]);

    const noWidth = cameraFixture({ video: { videoWidth: 0, videoHeight: 480 } });
    noWidth.controls.snapFromCamera();
    expect(noWidth.toBlobTypes).toEqual([]);

    const noHeight = cameraFixture({ video: { videoWidth: 640, videoHeight: 0 } });
    noHeight.controls.snapFromCamera();
    expect(noHeight.toBlobTypes).toEqual([]);

    const noContext = cameraFixture({ contextNull: true });
    noContext.controls.snapFromCamera();
    expect(noContext.toBlobTypes).toEqual([]);
  });

  it("still stops the camera when the snapshot blob is empty", () => {
    const current = fakeStream();
    const fx = cameraFixture({ stateStream: current.stream, blob: null });

    fx.controls.snapFromCamera();

    expect(fx.onCapture).not.toHaveBeenCalled();
    expect(current.stops[0]).toHaveBeenCalled();
    expect(fx.setStream).toHaveBeenCalledWith(null);
  });
});

describe("createFilePickHandler", () => {
  it("hands the first picked file to the capture flow", () => {
    const onCapture = vi.fn();
    const first = image("first.jpg");
    const second = image("second.jpg");

    createFilePickHandler(onCapture)({ target: { files: [first, second] } });

    expect(onCapture).toHaveBeenCalledWith(first);
    expect(onCapture).toHaveBeenCalledOnce();
  });

  it("does nothing for an empty or missing pick", () => {
    const onCapture = vi.fn();
    const handler = createFilePickHandler(onCapture);

    handler({ target: { files: [] } });
    handler({ target: { files: null } });

    expect(onCapture).not.toHaveBeenCalled();
  });
});

describe("createBulkHandlers", () => {
  it("resets the run, adopts the pick, and clears the input", () => {
    const onReset = vi.fn();
    const setSelection = vi.fn();
    const handlers = createBulkHandlers({
      selection: [],
      onRun: vi.fn(),
      onReset,
      setSelection,
    });
    const target = { files: [image("a.jpg"), image("b.jpg")], value: "stale" };

    handlers.onFilesPicked({ target });

    expect(onReset).toHaveBeenCalledOnce();
    expect(setSelection).toHaveBeenCalledWith(target.files);
    expect(target.value).toBe("");
  });

  it("adopts an empty pick without crashing", () => {
    const setSelection = vi.fn();

    createBulkHandlers({
      selection: [],
      onRun: vi.fn(),
      onReset: vi.fn(),
      setSelection,
    }).onFilesPicked({ target: { files: null } });

    expect(setSelection).toHaveBeenCalledWith([]);
  });

  it("resets the selection and the run", () => {
    const onReset = vi.fn();
    const setSelection = vi.fn();

    createBulkHandlers({
      selection: [],
      onRun: vi.fn(),
      onReset,
      setSelection,
    }).resetAll();

    expect(setSelection).toHaveBeenCalledWith([]);
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("runs the current selection", () => {
    const onRun = vi.fn();
    const selection = [image("a.jpg")];

    createBulkHandlers({
      selection,
      onRun,
      onReset: vi.fn(),
      setSelection: vi.fn(),
    }).runSelected();

    expect(onRun).toHaveBeenCalledWith(selection);
  });
});
