/**
 * Route-side control factories for /recipes/:id/cook (issues #18/#27).
 *
 * The cook screen is read-only against the database: its whole session —
 * checked ingredients, current step, resume offer — lives in React state and
 * device storage. This module owns every browser-shaped decision the route
 * needs as pure functions over an injected device adapter, so their bodies
 * run in plain node tests instead of staying inline in the route's JSX and
 * effects (the patch-coverage trap). The route passes its state setters and
 * refs straight in; nothing here imports React or touches `window` directly.
 *
 * Storage semantics (shared with ./cook-resume.ts): one localStorage key per
 * recipe (`cook:<id>`), one sessionStorage tab flag (`cook-tab:<id>`) deciding
 * silent same-tab reload vs. the dismissible new-tab banner.
 */
import {
  cookStorageKey,
  cookTabKey,
  parseCookState,
  serializeCookState,
  type CookRecipeId,
  type CookSavedState,
} from "./cook-resume";

/**
 * Device adapter: localStorage + sessionStorage + scroll, narrowed to what
 * cook mode needs. Real browsers get `windowCookDevice(window)`; tests pass
 * fakes. Methods may throw (storage disabled / full) — callers here catch.
 */
export interface CookDeviceAdapter {
  getLocal(key: string): string | null;
  setLocal(key: string, value: string): void;
  removeLocal(key: string): void;
  getSession(key: string): string | null;
  setSession(key: string, value: string): void;
  removeSession(key: string): void;
  scrollToTop(): void;
}

/** Structural slice of `window` the adapter needs (SSR-safe: never dereferenced). */
export interface CookWindowLike {
  localStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  scrollTo(options: { top: number }): void;
}

export function windowCookDevice(win: CookWindowLike): CookDeviceAdapter {
  return {
    getLocal: (key) => win.localStorage.getItem(key),
    setLocal: (key, value) => win.localStorage.setItem(key, value),
    removeLocal: (key) => win.localStorage.removeItem(key),
    getSession: (key) => win.sessionStorage.getItem(key),
    setSession: (key, value) => win.sessionStorage.setItem(key, value),
    removeSession: (key) => win.sessionStorage.removeItem(key),
    scrollToTop: () => win.scrollTo({ top: 0 }),
  };
}

/**
 * Read the stored cook session. Null when absent, malformed, stale (the
 * 24-hour rule in cook-resume) or when storage access throws — cook without
 * resume rather than breaking the screen.
 */
export function readSavedState(
  recipeId: CookRecipeId,
  storage: CookDeviceAdapter,
): CookSavedState | null {
  try {
    return parseCookState(storage.getLocal(cookStorageKey(recipeId)));
  } catch {
    // Storage disabled or the payload throws on access — cook without resume.
    return null;
  }
}

/** True when this tab already carries a cook session (a same-tab reload). */
export function readTabAlive(
  recipeId: CookRecipeId,
  storage: CookDeviceAdapter,
): boolean {
  try {
    return storage.getSession(cookTabKey(recipeId)) === "1";
  } catch {
    return false;
  }
}

/** Mark this tab as carrying a cook session (set only after the restore read). */
export function markTabAlive(
  recipeId: CookRecipeId,
  storage: CookDeviceAdapter,
): void {
  try {
    storage.setSession(cookTabKey(recipeId), "1");
  } catch {
    // ignore
  }
}

/** Wipe both device keys — banner dismiss, "Start fresh" and "Start over". */
export function clearSavedState(
  recipeId: CookRecipeId,
  storage: CookDeviceAdapter,
): void {
  try {
    storage.removeLocal(cookStorageKey(recipeId));
  } catch {
    // ignore
  }
  try {
    storage.removeSession(cookTabKey(recipeId));
  } catch {
    // ignore
  }
}

/** A stale index must never render "Step 4 / 3". */
export function clampStepIndex(index: number, total: number): number {
  return total === 0 ? 0 : Math.min(index, total - 1);
}

/** Step-card node as the scroll machinery sees it (structural on li[ref]). */
export interface CookScrollTarget {
  scrollIntoView(options?: {
    block?: "start" | "center" | "end" | "nearest";
    behavior?: "auto" | "smooth" | "instant";
  }): void;
}

/** Shared scroll helper: same-tab restore/resume jump instantly, taps glide. */
function scrollToStep(
  stepRefs: { current: Array<CookScrollTarget | null> },
  index: number,
  smooth: boolean,
): void {
  stepRefs.current[index]?.scrollIntoView(
    smooth ? { behavior: "smooth", block: "center" } : { block: "center" },
  );
}

/**
 * Observer-side types: `Element`/`HTMLElement` here are type-only references
 * to the ambient DOM lib, so the real IntersectionObserver slots straight in
 * (the route's `createStepObserverForEnv` needs no adapter code). The
 * dataset read keeps the original route's cast — only step cards carry
 * data-step-index.
 */
export interface CookObserverEntry {
  isIntersecting: boolean;
  boundingClientRect: { top: number };
  target: Element;
}

export interface CookStepObserver {
  observe(node: Element): void;
  disconnect(): void;
}

export type CreateStepObserver = (
  callback: (entries: CookObserverEntry[]) => void,
  options: { rootMargin: string; threshold: number },
) => CookStepObserver;

/**
 * Derivations the header/banners render from: counts and progress percents.
 * Kept pure so the route render is one covered call per pass.
 */
export function cookDerivations(options: {
  total: number;
  index: number;
  ingredientCount: number;
  checked: Record<number, boolean>;
  pendingResume: CookSavedState | null;
}): {
  checkedCount: number;
  stepProgress: number;
  ingredientProgress: number;
  resumeCheckedCount: number;
} {
  let checkedCount = 0;
  for (let i = 0; i < options.ingredientCount; i++) {
    if (options.checked[i]) checkedCount++;
  }
  return {
    checkedCount,
    stepProgress:
      options.total === 0 ? 0 : ((options.index + 1) / options.total) * 100,
    ingredientProgress:
      options.ingredientCount === 0
        ? 0
        : (checkedCount / options.ingredientCount) * 100,
    resumeCheckedCount: options.pendingResume
      ? Object.values(options.pendingResume.checked).filter(Boolean).length
      : 0,
  };
}

/** React state setter for the checked map (plain value or updater). */
export type SetCookChecked = (
  value:
    | Record<number, boolean>
    | ((prev: Record<number, boolean>) => Record<number, boolean>),
) => void;

/**
 * The restore-on-mount effect body as a factory: the route calls this during
 * render and hands the result to its isomorphic layout effect, so the restore
 * decision runs here, in node, instead of inside the route. A same-tab reload
 * applies silently and scrolls to the saved step; a new tab only gets the
 * dismissible offer.
 */
export function restoreCookEffect(options: {
  recipeId: CookRecipeId;
  total: number;
  storage: CookDeviceAdapter | null;
  stepRefs: { current: Array<CookScrollTarget | null> };
  setChecked: (checked: Record<number, boolean>) => void;
  setRawIndex: (index: number) => void;
  setPendingResume: (pending: CookSavedState) => void;
  setRestored: (restored: boolean) => void;
}): () => void {
  return () => {
    if (options.storage) {
      const stored = readSavedState(options.recipeId, options.storage);
      if (stored) {
        const boundedIndex = clampStepIndex(stored.index, options.total);
        if (readTabAlive(options.recipeId, options.storage)) {
          options.setChecked(stored.checked);
          options.setRawIndex(boundedIndex);
          scrollToStep(options.stepRefs, boundedIndex, false);
        } else {
          options.setPendingResume({ ...stored, index: boundedIndex });
        }
      }
    }
    options.setRestored(true);
  };
}

/**
 * Mark-this-tab effect as a factory. Runs only after the restore effect has
 * read the flag, so a StrictMode re-run cannot mistake a new tab for a
 * reload.
 */
export function markTabAliveEffect(
  recipeId: CookRecipeId,
  storage: CookDeviceAdapter | null,
): () => void {
  return () => {
    if (storage) markTabAlive(recipeId, storage);
  };
}

/**
 * The persist-on-change effect body as a factory. An empty session is not
 * worth a key (a dismissed banner must not leave a pointless resume offer);
 * while a resume offer is pending, persistence stays paused so the offer
 * cannot overwrite itself with the empty starting session.
 */
export function persistCookEffect(options: {
  recipeId: CookRecipeId;
  storage: CookDeviceAdapter | null;
  restored: boolean;
  pendingResume: CookSavedState | null;
  checked: Record<number, boolean>;
  checkedCount: number;
  index: number;
}): () => void {
  return () => {
    if (!options.restored || options.pendingResume !== null) return;
    const storage = options.storage;
    if (!storage) return;
    if (options.checkedCount === 0 && options.index === 0) {
      try {
        storage.removeLocal(cookStorageKey(options.recipeId));
      } catch {
        // ignore
      }
      return;
    }
    try {
      storage.setLocal(
        cookStorageKey(options.recipeId),
        serializeCookState({
          checked: options.checked,
          index: options.index,
        }),
      );
      markTabAlive(options.recipeId, storage);
    } catch {
      // Storage full or disabled — cook mode still works, it just cannot resume.
    }
  };
}

/**
 * The scroll-following observer effect as a factory. Whichever step card sits
 * in the middle band becomes current; taps also set the index, so this only
 * ever agrees with — never fights — the person. `createObserver` is null when
 * the environment has no IntersectionObserver (SSR / old browsers).
 */
export function stepObserverEffect(options: {
  total: number;
  stepRefs: { current: Array<Element | null> };
  setRawIndex: (index: number) => void;
  createObserver: CreateStepObserver | null;
}): () => (() => void) | undefined {
  return () => {
    if (options.total === 0 || !options.createObserver) return undefined;
    const nodes = options.stepRefs.current.filter(
      (node): node is Element => node !== null,
    );
    if (nodes.length === 0) return undefined;

    const observer = options.createObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (a, b) => a.boundingClientRect.top - b.boundingClientRect.top,
          )[0];
        if (!visible) return;
        const next = Number((visible.target as HTMLElement).dataset.stepIndex);
        if (Number.isInteger(next)) options.setRawIndex(next);
      },
      { rootMargin: "-38% 0px -55% 0px", threshold: 0 },
    );

    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  };
}

/**
 * Session handlers shared by the header, banner and step cards:
 * tap-to-current, the banner's Resume, and the one "wipe everything" path
 * behind banner dismiss / "Start fresh" / "Start over".
 */
export function createCookHandlers(options: {
  recipeId: CookRecipeId;
  total: number;
  storage: CookDeviceAdapter | null;
  pendingResume: CookSavedState | null;
  stepRefs: { current: Array<CookScrollTarget | null> };
  setChecked: SetCookChecked;
  setRawIndex: (index: number) => void;
  setPendingResume: (pending: CookSavedState | null) => void;
}): {
  makeCurrent: (index: number) => void;
  resumeSession: () => void;
  startFresh: () => void;
} {
  function makeCurrent(index: number) {
    options.setRawIndex(index);
    scrollToStep(options.stepRefs, index, true);
  }

  function resumeSession() {
    if (options.pendingResume === null) return;
    const bounded = clampStepIndex(options.pendingResume.index, options.total);
    options.setChecked(options.pendingResume.checked);
    options.setRawIndex(bounded);
    options.setPendingResume(null);
    scrollToStep(options.stepRefs, bounded, false);
  }

  function startFresh() {
    if (options.storage) clearSavedState(options.recipeId, options.storage);
    options.setChecked({});
    options.setRawIndex(0);
    options.setPendingResume(null);
    if (options.storage) options.storage.scrollToTop();
  }

  return { makeCurrent, resumeSession, startFresh };
}

/**
 * One toggle closure per ingredient row, built once per render so the
 * checklist JSX carries no inline arrows.
 */
export function createIngredientToggles(
  count: number,
  setChecked: SetCookChecked,
): Array<() => void> {
  return Array.from({ length: count }, (_, i) => () =>
    setChecked((prev) => ({ ...prev, [i]: !prev[i] })),
  );
}

/** One click + one keyboard (Enter/Space) closure per step card. */
export function createStepCardHandlers(
  count: number,
  makeCurrent: (index: number) => void,
): Array<{
  onClick: () => void;
  onKeyDown: (event: { key: string; preventDefault(): void }) => void;
}> {
  return Array.from({ length: count }, (_, i) => ({
    onClick: () => makeCurrent(i),
    onKeyDown: (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        makeCurrent(i);
      }
    },
  }));
}

/** One ref-attacher per step card, keeping stepRefs in index order. */
export function createStepRefAttachers<T>(
  stepRefs: { current: Array<T | null> },
  count: number,
): Array<(node: T | null) => void> {
  return Array.from({ length: count }, (_, i) => (node: T | null) => {
    stepRefs.current[i] = node;
  });
}

/** The ingredients visibility chip: flips the checklist open/closed. */
export function createToggleIngredients(
  setIngredientsOpen: (update: (open: boolean) => boolean) => void,
): () => void {
  return () => setIngredientsOpen((open) => !open);
}

/** The wake-lock chip: fire-and-forget so a rejected promise never warns. */
export function wakeToggleHandler(
  toggle: () => Promise<unknown>,
): () => void {
  return () => void toggle();
}
