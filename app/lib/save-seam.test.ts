/**
 * Seam guard for the unified save path (candidate #1).
 *
 * Three jobs:
 *  1. Static: prove the review-save decisions stay in the store — the route
 *     module is auth + dispatch, the HTTP helper is body parsing, and neither
 *     one touches SQL, decodes a draft, or sequences the capture itself. The
 *     pure module must stay I/O free.
 *  2. Pure: payload decoding + field validation are unit-tested with no
 *     Request, no FormData, and no SQLite.
 *  3. Behavioural: `executeSave` covers the three paths the review screen can
 *     ask for — new draft, existing draft, delete intent — and a rejected
 *     capture never leaves a recipe behind.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDb } from "../db/client.server";
import { recipes } from "../db/schema.server";
import type { RecipeDraft } from "./draft";
import {
  executeSave,
  loadDraft,
} from "./draft-store.server";
import {
  SaveError,
  decodeDraftPayload,
  validateSaveCommand,
} from "./save-command";
import type { SaveCommand } from "./save-command";
import { ScanImageError } from "./scan/index.server";
import { withDb } from "./testing/with-db";

const root = process.cwd();
function source(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const routeSource = source("app/routes/api.save-draft.ts");
const httpSource = source("app/lib/save-draft-http.server.ts");
const pureSource = source("app/lib/save-command.ts");

/** SQL, image writes, and draft preparation belong to the store alone. */
const STORE_ONLY = [
  /getDb\(/,
  /getRawSqlite\(/,
  /\.insert\(/,
  /\.update\(/,
  /\.delete\(/,
  /prepareDraft\(/,
  /validateScanUpload\(/,
  /saveOriginalScanImage\(/,
  /attachImageFilename\(/,
];

/** The validator must stay pure: no db, server scan module, or store import. */
const PURE_ONLY = [
  /getDb\(/,
  /getRawSqlite\(/,
  /from "\.\.\/db\/client/,
  /from "\.\/scan\/(?!image-path")/,
  /from "\.\/draft-store\.server"/,
  /request\.(json|formData)\(/,
  /saveOriginalScanImage\(/,
  /validateScanUpload\(/,
];

describe("save seam — static guard", () => {
  it("keeps SQL, draft preparation, and capture handling out of the route and HTTP layers", () => {
    for (const [layer, text] of [
      ["route", routeSource],
      ["http helper", httpSource],
    ] as const) {
      for (const pattern of STORE_ONLY) {
        expect(text, `${layer} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("keeps the pure validator free of I/O and store imports", () => {
    for (const pattern of PURE_ONLY) {
      expect(pureSource, `save-command must not match ${pattern}`).not.toMatch(
        pattern,
      );
    }
  });

  it("route is an auth gate and one-command dispatcher", () => {
    expect(routeSource).toMatch(/requireAuth\(/);
    expect(routeSource).toMatch(/executeSave\(/);
    expect(routeSource).not.toMatch(/request\.formData\(/);
    expect(routeSource).not.toMatch(/request\.json\(/);
    expect(routeSource).not.toMatch(/decodeDraftPayload/);
    // No intent/recipeId re-interpretation: the command already says what to
    // do, so the route never reads either field.
    expect(routeSource).not.toMatch(/\.(intent|recipeId)\b/);
  });

  it("HTTP helper decodes only the optional recognized snapshot", () => {
    expect(httpSource).toMatch(/export async function parseSaveBody/);
    expect(httpSource).toMatch(/multipart\/form-data/);
    expect(httpSource).not.toMatch(/draft-store\.server/);
    expect(httpSource).toMatch(/decodeDraftPayload\(body\.recognized\)/);
    expect(httpSource).toMatch(/decodeDraftPayload\(rawRecognized\)/);
    expect(httpSource).not.toMatch(/prepareDraft\(/);
    expect(httpSource).not.toMatch(
      /deleteRecipe\(|executeSave\(/,
    );
  });
});

withDb();

function draft(title: string): RecipeDraft {
  return {
    title,
    titleConfidence: "ok",
    category: "soup",
    categoryConfidence: "ok",
    yield: "2 servings",
    yieldConfidence: "ok",
    tags: ["seam"],
    sourceType: "manual",
    sourceUrl: null,
    rawOcrText: null,
    imageFilename: null,
    favorite: false,
    ingredients: [
      {
        text: "1 cup water",
        qty: "1 cup",
        unit: "cup",
        item: "water",
        note: null,
        confidence: "ok",
      },
    ],
    steps: [{ position: 1, text: "Boil." }],
  };
}

describe("save seam — pure validation", () => {
  it("decodes a wire payload and reduces it to the persisted half", () => {
    const validated = validateSaveCommand({
      kind: "new",
      draft: JSON.stringify(draft("  Pure  ")),
    });
    expect(validated.kind).toBe("new");
    if (validated.kind !== "new") throw new Error("unreachable");
    expect(validated.prepared.fields.title).toBe("Pure");
    expect(validated.prepared.tags).toEqual(["seam"]);
    expect(validated.prepared.ingredients).toHaveLength(1);
    expect(validated.prepared.ingredients[0]?.position).toBe(1);
    expect(validated.imageBytes).toBeNull();
  });

  it("accepts an already-parsed payload (JSON transport)", () => {
    const validated = validateSaveCommand({
      kind: "revise",
      recipeId: 12,
      draft: draft("Parsed"),
    });
    expect(validated).toMatchObject({ kind: "revise", recipeId: 12 });
    if (validated.kind !== "revise") throw new Error("unreachable");
    expect(validated.prepared.fields.title).toBe("Parsed");
  });

  it("carries the capture bytes through the command", () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const validated = validateSaveCommand({
      kind: "new",
      draft: draft("With capture"),
      imageBytes: bytes,
    });
    expect(validated.kind).toBe("new");
    if (validated.kind !== "new") throw new Error("unreachable");
    expect(validated.imageBytes).toEqual(bytes);
  });

  it("defaults absent page uploads and rejects malformed upload entries", () => {
    const absentCommand: unknown = {
      kind: "new",
      draft: draft("No pages"),
      pageFiles: null,
    };
    const absent = validateSaveCommand(absentCommand as SaveCommand);
    expect(absent.kind).toBe("new");
    if (absent.kind !== "new") throw new Error("unreachable");
    expect(absent.pageFiles).toEqual([]);

    for (const pageFiles of [false, [null], [{ pageNo: 0, bytes: Buffer.alloc(0) }]]) {
      const command: unknown = {
        kind: "new",
        draft: draft("Malformed page upload"),
        pageFiles,
      };
      expect(() => validateSaveCommand(command as SaveCommand)).toThrowError(
        SaveError,
      );
    }
  });

  it("accepts recipe-relative or staged images only on a new save", () => {
    expect(() =>
      validateSaveCommand({
        kind: "new",
        draft: { ...draft("Bad image path"), imageFilename: "images/photo.webp" },
      }),
    ).toThrowError(SaveError);
    expect(
      validateSaveCommand({
        kind: "new",
        draft: { ...draft("Staged image"), imageFilename: "_staging/image.webp" },
      }),
    ).toMatchObject({ kind: "new" });
    expect(
      validateSaveCommand({
        kind: "revise",
        recipeId: 12,
        draft: { ...draft("Legacy image path"), imageFilename: "legacy/photo.webp" },
      }),
    ).toMatchObject({ kind: "revise" });
  });

  it("turns a delete into a validated delete command with no draft", () => {
    expect(validateSaveCommand({ kind: "delete", recipeId: 7 })).toEqual({
      kind: "delete",
      recipeId: 7,
    });
    expect(() => validateSaveCommand({ kind: "delete", recipeId: 0 })).toThrowError(
      SaveError,
    );
  });

  it("rejects missing, malformed, and non-object drafts", () => {
    for (const bad of [null, undefined]) {
      expect(() =>
        validateSaveCommand({ kind: "new", draft: bad, imageBytes: null }),
      ).toThrowError(SaveError);
    }
    try {
      decodeDraftPayload("{not json");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SaveError).code).toBe("bad-json");
    }
    try {
      decodeDraftPayload([1, 2, 3]);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SaveError).code).toBe("bad-draft");
    }
  });

  it("rejects a blank title and an unknown category without touching storage", () => {
    expect(() =>
      validateSaveCommand({ kind: "new", draft: draft("   ") }),
    ).toThrowError(SaveError);
    try {
      validateSaveCommand({
        kind: "new",
        draft: { ...draft("Bad category"), category: "brunch" },
      });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as SaveError).code).toBe("invalid-category");
    }
  });

  it("requires a positive integer id to revise or delete", () => {
    for (const recipeId of [0, -3, 1.5]) {
      expect(() =>
        validateSaveCommand({ kind: "revise", recipeId, draft: draft("Bad id") }),
      ).toThrowError(SaveError);
      expect(() =>
        validateSaveCommand({ kind: "delete", recipeId }),
      ).toThrowError(SaveError);
    }
  });

  it("rejects an unknown training capture mode", () => {
    const command: unknown = {
      kind: "revise",
      recipeId: 1,
      draft: draft("Bad capture"),
      capture: "unexpected",
    };
    expect(() =>
      validateSaveCommand(command as SaveCommand),
    ).toThrowError(SaveError);
  });

  it("rejects an unknown command kind from an untyped caller", () => {
    const command: unknown = { kind: "unexpected" };
    expect(() => validateSaveCommand(command as SaveCommand)).toThrow(
      'Unknown save command "unexpected".',
    );
    expect(() =>
      validateSaveCommand({} as SaveCommand),
    ).toThrow('Unknown save command "undefined".');
  });

  it("rejects an acceptance timestamp unless capture is backfill", () => {
    expect(() =>
      validateSaveCommand({
        kind: "revise",
        recipeId: 1,
        draft: draft("Bad timestamp"),
        acceptedAt: new Date(),
      }),
    ).toThrowError(SaveError);
  });
});

describe("save seam — executeSave dispatch", () => {
  it("creates a reviewable draft from a command", () => {
    const result = executeSave({ kind: "new", draft: draft("Command New") });
    expect(result).toMatchObject({ isDraft: true });
    if (!("isDraft" in result)) throw new Error("unreachable");
    expect(loadDraft(result.recipeId)?.title).toBe("Command New");
  });

  it("accepts a JSON-string draft straight from the wire", () => {
    const result = executeSave({
      kind: "new",
      draft: JSON.stringify(draft("Command Wire")),
    });
    if (!("isDraft" in result)) throw new Error("unreachable");
    expect(loadDraft(result.recipeId)?.title).toBe("Command Wire");
  });

  it("revises in place from a command", () => {
    const created = executeSave({ kind: "new", draft: draft("Command Before") });
    if (!("isDraft" in created)) throw new Error("unreachable");

    const revised = executeSave({
      kind: "revise",
      recipeId: created.recipeId,
      draft: draft("Command After"),
    });
    expect(revised).toMatchObject({ recipeId: created.recipeId, isDraft: true });
    expect(loadDraft(created.recipeId)?.title).toBe("Command After");
  });

  it("deletes from a command and reports a missing id as not-found", () => {
    const created = executeSave({ kind: "new", draft: draft("Command Delete") });
    if (!("isDraft" in created)) throw new Error("unreachable");

    expect(
      executeSave({ kind: "delete", recipeId: created.recipeId }),
    ).toEqual({ recipeId: created.recipeId, deleted: true });
    expect(loadDraft(created.recipeId)).toBeNull();

    expect(() =>
      executeSave({ kind: "delete", recipeId: created.recipeId }),
    ).toThrowError(SaveError);
  });

  it("rejects an invalid draft before any row is written", () => {
    const before = getDb().select().from(recipes).all().length;
    expect(() =>
      executeSave({ kind: "new", draft: draft("  "), imageBytes: null }),
    ).toThrowError(SaveError);
    expect(getDb().select().from(recipes).all().length).toBe(before);
  });
});

describe("save seam — store commands", () => {
  it("new command creates a reviewable draft", () => {
    const result = executeSave({
      kind: "new",
      draft: draft("Seam New"),
    });
    expect(result).toMatchObject({ isDraft: true });
    expect(loadDraft(result.recipeId)?.title).toBe("Seam New");
  });

  it("revise command updates in place", () => {
    const { recipeId } = executeSave({ kind: "new", draft: draft("Seam Before") });
    const result = executeSave({
      kind: "revise",
      recipeId,
      draft: draft("Seam After"),
    });
    expect(result).toMatchObject({ recipeId, isDraft: true });
    expect(loadDraft(recipeId)?.title).toBe("Seam After");

    expect(() =>
      executeSave({ kind: "revise", recipeId: 999_999, draft: draft("Missing") }),
    ).toThrowError(SaveError);
  });

  it("revise rejects page rows outside the recipe/page convention", () => {
    expect(() =>
      validateSaveCommand({
        kind: "revise",
        recipeId: 7,
        draft: draft("Seam Pages"),
        pages: [
          { pageNo: 1, imageFilename: "8/page-1.png", text: "" },
        ],
      }),
    ).toThrow(/must reference its retained raster/);
    expect(() =>
      validateSaveCommand({
        kind: "revise",
        recipeId: 7,
        draft: draft("Seam Pages"),
        pages: [{ pageNo: 1, imageFilename: null, text: "" }],
      }),
    ).toThrow(/must reference its retained raster/);
  });

  it("revise carrying page rows on a missing recipe throws not-found", () => {
    expect(() =>
      executeSave({
        kind: "revise",
        recipeId: 999_999,
        draft: draft("Seam Pages Missing"),
        pages: [{ pageNo: 1, imageFilename: "999999/page-1.png", text: "" }],
      }),
    ).toThrowError(SaveError);
  });

  it("delete command removes the stored recipe", () => {
    const { recipeId } = executeSave({ kind: "new", draft: draft("Seam Delete") });
    expect(executeSave({ kind: "delete", recipeId })).toMatchObject({
      recipeId,
      deleted: true,
    });
    expect(loadDraft(recipeId)).toBeNull();

    expect(() => executeSave({ kind: "delete", recipeId })).toThrowError(SaveError);
  });

  it("rolls the recipe back when the capture cannot be stored", () => {
    const before = getDb().select().from(recipes).all().length;
    expect(() =>
      executeSave({
        kind: "new",
        draft: draft("Seam Bad Capture"),
        imageBytes: Buffer.from("not an image"),
      }),
    ).toThrowError(ScanImageError);
    expect(getDb().select().from(recipes).all().length).toBe(before);
  });
});
