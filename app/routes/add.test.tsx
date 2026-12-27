import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/auth.server", () => ({
  requireAuth: vi.fn(),
}));

import { requireAuth } from "../lib/auth.server";
import { initialAddFlowState } from "../lib/add-flow";
import type {
  BulkFileState,
  BulkSummary,
  RejectedFile,
} from "../lib/bulk-import";
import AddRoute, {
  loader,
  meta,
  StepperShell,
  Step2Bulk,
  Step2Get,
  Step2Photo,
  Step3Review,
  Step4Saved,
} from "./add";

const noopFn = () => {};

function image(name = "scan.jpg"): File {
  return new File(["image-bytes"], name, { type: "image/jpeg" });
}

function loaderArgs(request: Request) {
  return { request } as never;
}

afterEach(() => {
  vi.clearAllMocks();
});

function renderFlow(
  overrides: Partial<ReturnType<typeof initialAddFlowState>> = {},
) {
  const state = { ...initialAddFlowState(), ...overrides };
  return renderToStaticMarkup(
    <MemoryRouter>
      <StepperShell initialState={state} />
    </MemoryRouter>,
  );
}

function renderStep(
  step: 1 | 2 | 3 | 4,
  entry: "url" | "photo" | "bulk" | "type" | null,
) {
  return renderFlow({ step, entry });
}

function renderStep2Get(
  entry: "url" | "photo" | "type",
  overrides: Partial<Parameters<typeof Step2Get>[0]> = {},
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Step2Get
        entry={entry}
        url=""
        setUrl={noopFn}
        onUrlImport={noopFn}
        onCapture={noopFn}
        photoState="idle"
        submitting={false}
        onBack={noopFn}
        error={null}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

function renderStep2Photo(
  overrides: Partial<Parameters<typeof Step2Photo>[0]> = {},
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Step2Photo
        onBack={noopFn}
        onCapture={noopFn}
        photoState="idle"
        error={null}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

function renderStep2Bulk(
  overrides: Partial<Parameters<typeof Step2Bulk>[0]> = {},
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Step2Bulk
        states={[]}
        rejected={[]}
        summary={null}
        running={false}
        onRun={noopFn}
        onReset={noopFn}
        onBack={noopFn}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

function renderStep3Review(
  overrides: Partial<Parameters<typeof Step3Review>[0]> = {},
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Step3Review
        draft={initialAddFlowState().draft}
        setDraft={noopFn}
        error={null}
        onBack={noopFn}
        onSave={noopFn}
        saving={false}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

function renderStep4Saved(
  overrides: Partial<Parameters<typeof Step4Saved>[0]> = {},
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <Step4Saved recipeId={null} count={6} onAddAnother={noopFn} {...overrides} />
    </MemoryRouter>,
  );
}

describe("/add route metadata and auth gate", () => {
  it("defines the page title", () => {
    expect(meta({} as never)).toEqual([{ title: "Add a recipe — recipedb" }]);
  });

  it("returns no loader data once auth passes", async () => {
    const request = new Request("http://localhost/add");
    vi.mocked(requireAuth).mockReturnValueOnce({ issuedAtMs: 1 } as never);

    await expect(loader(loaderArgs(request))).resolves.toBeNull();
    expect(requireAuth).toHaveBeenCalledWith(request);
  });

  it("propagates the auth redirect for an unauthenticated visitor", async () => {
    vi.mocked(requireAuth).mockImplementationOnce(() => {
      throw new Response(null, {
        status: 302,
        headers: { Location: "/login?next=%2Fadd" },
      });
    });

    const attempt = loader(loaderArgs(new Request("http://localhost/add")));
    await expect(attempt).rejects.toBeInstanceOf(Response);
  });

  it("renders the default flow through the route component", () => {
    // Typed-route props (params/matches) are supplied by the router at
    // runtime; the shell render only needs the component itself.
    const AddRouteShell = AddRoute as () => ReactElement;
    const router = createMemoryRouter(
      [{ path: "/add", element: <AddRouteShell /> }],
      { initialEntries: ["/add"] },
    );
    const html = renderToStaticMarkup(<RouterProvider router={router} />);

    expect(html).toContain("New recipe");
    expect(html).toContain("Pick how you want to bring it in");
    expect(html).toContain("Paste a public URL");
    expect(html).toContain("1 · Add");
  });
});

describe("/add stepper rendering", () => {
  it("renders each step with the matching entry branch", () => {
    expect(renderStep(1, null)).toContain("Add a recipe");
    expect(renderStep(2, "url")).toContain("Paste a public URL");
    expect(renderStep(2, "photo")).toContain("Snap a photo of a printout");
    expect(renderStep(2, "bulk")).toContain("Import a batch of photos");
    expect(renderStep(2, "type")).toContain("Type it in");
    expect(renderStep(3, "type")).toContain("Review the draft");
    expect(renderStep(4, "type")).toContain("Draft saved");
    expect(renderStep(4, "type")).not.toContain('href="/recipes/');
  });

  it("shows URL and photo errors on the capture step", () => {
    expect(
      renderFlow({ step: 2, entry: "url", error: "Couldn't import that URL." }),
    ).toContain("Couldn&#x27;t import that URL.");

    const busy = renderFlow({
      step: 2,
      entry: "photo",
      photo: { status: "ocr", file: null },
      error: "OCR failed.",
    });
    expect(busy).toContain("Reading the page…");
    expect(busy).toContain("OCR failed.");
  });

  it("shows review errors and offers re-OCR when a photo is retained", () => {
    const draft = { ...initialAddFlowState().draft, title: "Soup" };
    const review = renderFlow({ step: 3, error: "Couldn't save.", draft });
    expect(review).toContain("Couldn&#x27;t save.");
    expect(review).toContain("Save draft");
    expect(review).not.toContain("Saving…");

    expect(
      renderFlow({
        step: 3,
        entry: "photo",
        photo: { status: "done", file: image("capture.png") },
      }),
    ).toContain("Review the draft");
  });

  it("links the saved recipe and offers adding another", () => {
    const saved = renderFlow({ step: 4, savedRecipeId: 42 });
    expect(saved).toContain("Draft saved");
    expect(saved).toContain('href="/recipes/42/review"');
    expect(saved).toContain("Add another");
  });

  it("opens the bulk picker when nothing has run yet", () => {
    expect(renderStep(2, "bulk")).toContain("Pick images or PDFs");
  });
});

describe("Step2Get", () => {
  it("renders the URL form and disables review while submitting", () => {
    const html = renderStep2Get("url");
    expect(html).toContain("Paste a public URL");
    expect(html).toContain('value=""');

    const busy = renderStep2Get("url", {
      url: "https://r.test",
      submitting: true,
    });
    expect(busy).toContain('value="https://r.test"');
    expect(busy).toContain("Review →");
    expect(busy).toContain("disabled");
  });

  it("shows a URL error", () => {
    expect(
      renderStep2Get("url", { error: "Couldn't import that URL." }),
    ).toContain("Couldn&#x27;t import that URL.");
  });

  it("sends the typed entry straight to review", () => {
    const html = renderStep2Get("type");
    expect(html).toContain("Nothing to do here");
    expect(html).toContain("Review →");
  });

  it("delegates the photo entry to the camera step", () => {
    expect(renderStep2Get("photo")).toContain("Use camera");
  });
});

describe("Step2Photo", () => {
  it("offers the camera and a file pick when idle", () => {
    const html = renderStep2Photo();
    expect(html).toContain("Use camera");
    expect(html).toContain("Or pick an image file");
    expect(html).not.toContain("Reading the page…");
    expect(html).not.toContain("Capture");
  });

  it("shows the live preview with capture and cancel while streaming", () => {
    const html = renderStep2Photo({ initialStream: {} as MediaStream });
    expect(html).toContain("<video");
    expect(html).toContain("Capture");
    expect(html).toContain("Cancel");
    expect(html).not.toContain("Use camera");
  });

  it("reports a denied camera, OCR progress, and capture errors together", () => {
    const html = renderStep2Photo({
      initialStreamError:
        "Couldn't access the camera. You can also pick a file from your device below.",
      photoState: "capturing",
      error: "OCR failed.",
    });
    expect(html).toContain(
      "Couldn&#x27;t access the camera. You can also pick a file from your device below.",
    );
    expect(html).toContain("Reading the page…");
    expect(html).toContain("OCR failed.");
  });

  it("clears the busy note once OCR is done", () => {
    expect(renderStep2Photo({ photoState: "done" })).not.toContain(
      "Reading the page…",
    );
  });
});

describe("Step2Bulk", () => {
  it("starts on the picker with an enabled back button", () => {
    const html = renderStep2Bulk();
    expect(html).toContain("Pick images or PDFs");
    expect(html).toContain("Import a batch of photos");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("Import another batch");
  });

  it("lists a single selected file with a singular import button", () => {
    const html = renderStep2Bulk({ initialSelection: [image("a.jpg")] });
    expect(html).toContain("1 file selected");
    expect(html).not.toContain("files selected");
    expect(html).toContain("a.jpg");
    expect(html).toContain("Import 1 file");
    expect(html).not.toContain("Import 1 files");
  });

  it("pluralizes two selected files", () => {
    const html = renderStep2Bulk({
      initialSelection: [image("a.jpg"), image("b.jpg")],
    });
    expect(html).toContain("2 files selected");
    expect(html).toContain("Import 2 files");
    expect(html).toContain("b.jpg");
  });

  it("names up-front rejections", () => {
    const rejected: RejectedFile[] = [
      {
        name: "huge.png",
        code: "too-large",
        message: "huge.png is larger than 20MB.",
      },
    ];
    expect(renderStep2Bulk({ rejected })).toContain(
      "huge.png is larger than 20MB.",
    );
  });

  it("counts a queued batch, one image at a time", () => {
    const one: BulkFileState[] = [{ id: "1", name: "one.jpg", status: "queued" }];
    const html = renderStep2Bulk({ states: one });
    expect(html).toContain("1 image queued");
    expect(html).toContain("Queued");
    expect(html).not.toContain("Pick images or PDFs");

    const two: BulkFileState[] = [
      { id: "1", name: "one.jpg", status: "queued" },
      { id: "2", name: "two.jpg", status: "queued" },
    ];
    expect(renderStep2Bulk({ states: two })).toContain("2 images queued");
  });

  it("reports progress while running and disables the back button", () => {
    const states: BulkFileState[] = [
      { id: "1", name: "a.jpg", status: "done", recipeId: 7 },
      { id: "2", name: "b.jpg", status: "error", error: "OCR failed" },
      { id: "3", name: "c.jpg", status: "ocr" },
    ];
    const html = renderStep2Bulk({ states, running: true });
    expect(html).toContain("Working… 2 of 3 finished");
    expect(html).toContain("Saving as it goes…");
    expect(html).toContain("OCR failed");
    expect(html).toContain("Reading");
    expect(html).toContain("disabled");
  });

  it("links finished files to their recipes", () => {
    const html = renderStep2Bulk({
      states: [{ id: "1", name: "a.jpg", status: "done", recipeId: 7 }],
    });
    expect(html).toContain('href="/recipes/7/review"');
    expect(html).toContain("open #7");
  });

  it("shows a Saved chip when the recipe id is unknown", () => {
    const html = renderStep2Bulk({
      states: [{ id: "1", name: "a.jpg", status: "done" }],
    });
    expect(html).toContain("Saved");
    expect(html).not.toContain('href="/recipes/');
  });

  it("labels the saving status", () => {
    expect(
      renderStep2Bulk({ states: [{ id: "1", name: "a.jpg", status: "saving" }] }),
    ).toContain("Saving");
  });

  it("summarizes saved recipes, failures, and offers another batch", () => {
    const summary: BulkSummary = {
      total: 3,
      saved: 2,
      failed: 1,
      savedRecipes: [
        { name: "Alpha soup", recipeId: null },
        { name: "Beta bread", recipeId: 9 },
      ],
      failures: [{ name: "Gamma", error: "OCR failed" }],
    };
    const html = renderStep2Bulk({ summary, running: false });
    expect(html).toContain("Alpha soup");
    expect(html).toContain('href="/recipes/9/review"');
    expect(html).toContain("Gamma — OCR failed");
    expect(html).toContain("Import another batch");
  });

  it("hides the reset button while the batch is still running", () => {
    const summary: BulkSummary = {
      total: 1,
      saved: 0,
      failed: 1,
      savedRecipes: [],
      failures: [{ name: "Gamma", error: "OCR failed" }],
    };
    expect(renderStep2Bulk({ summary, running: true })).not.toContain(
      "Import another batch",
    );
  });
});

describe("Step3Review", () => {
  it("renders the editor with a live save button", () => {
    const html = renderStep3Review({
      draft: { ...initialAddFlowState().draft, title: "Soup" },
    });
    expect(html).toContain("Review the draft");
    expect(html).toContain("Save draft");
    expect(html).not.toContain("Saving…");
  });

  it("disables saving while the request is in flight or the title is blank", () => {
    expect(renderStep3Review({ saving: true })).toContain("Saving…");
    expect(renderStep3Review({ saving: true })).toContain("disabled");
    expect(
      renderStep3Review({
        draft: { ...initialAddFlowState().draft, title: "" },
      }),
    ).toContain("disabled");
  });

  it("shows a save error and accepts a re-OCR hook", () => {
    const html = renderStep3Review({
      error: "Couldn't save.",
      onReOcr: async () => "menu text",
    });
    expect(html).toContain("Couldn&#x27;t save.");
    expect(html).toContain("Review the draft");
  });
});

describe("Step4Saved", () => {
  it("confirms without a link when the id is unknown", () => {
    const html = renderStep4Saved();
    expect(html).toContain("Draft saved");
    expect(html).toContain("6 fields captured");
    expect(html).toContain("Add another");
    expect(html).not.toContain('href="/recipes/');
  });

  it("links to the saved recipe", () => {
    expect(renderStep4Saved({ recipeId: 42 })).toContain(
      'href="/recipes/42/review"',
    );
  });
});
