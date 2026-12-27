import { describe, expect, it, vi } from "vitest";
import {
  COOK_RESUME_TTL_MS,
  cookStorageKey,
  cookTabKey,
  serializeCookState,
  type CookSavedState,
} from "./cook-resume";
import {
  clampStepIndex,
  clearSavedState,
  cookDerivations,
  createCookHandlers,
  createIngredientToggles,
  createStepCardHandlers,
  createStepRefAttachers,
  createToggleIngredients,
  markTabAlive,
  markTabAliveEffect,
  persistCookEffect,
  readSavedState,
  readTabAlive,
  restoreCookEffect,
  stepObserverEffect,
  wakeToggleHandler,
  windowCookDevice,
  type CookDeviceAdapter,
} from "./cook-route-flow";

/** In-memory device: real key semantics, recorded side effects. */
function fakeDevice(): CookDeviceAdapter & { scrolledToTop: boolean } {
  const local = new Map<string, string>();
  const session = new Map<string, string>();
  const device: CookDeviceAdapter & { scrolledToTop: boolean } = {
    getLocal: (key) => local.get(key) ?? null,
    setLocal: (key, value) => {
      local.set(key, value);
    },
    removeLocal: (key) => {
      local.delete(key);
    },
    getSession: (key) => session.get(key) ?? null,
    setSession: (key, value) => {
      session.set(key, value);
    },
    removeSession: (key) => {
      session.delete(key);
    },
    scrollToTop: () => {
      device.scrolledToTop = true;
    },
    scrolledToTop: false,
  };
  return device;
}

function throwingDevice(): CookDeviceAdapter {
  const boom = (): never => {
    throw new Error("storage disabled");
  };
  return {
    getLocal: boom,
    setLocal: boom,
    removeLocal: boom,
    getSession: boom,
    setSession: boom,
    removeSession: boom,
    scrollToTop: boom,
  };
}

/** scrollIntoView options matching CookScrollTarget (and the DOM union). */
type ScrollOptions = {
  block?: "start" | "center" | "end" | "nearest";
  behavior?: "auto" | "smooth" | "instant";
};

/** A step node double: records scrollIntoView calls and carries its index. */
function fakeStep(index: number) {
  return {
    scrollIntoView: vi.fn((_options?: ScrollOptions): void => {}),
    dataset: { stepIndex: String(index) },
  };
}

function savedSession(overrides: Partial<CookSavedState> = {}): CookSavedState {
  return { checked: { 0: true, 2: true }, index: 1, savedAt: Date.now(), ...overrides };
}

describe("readSavedState", () => {
  it("returns the parsed session for a stored payload", () => {
    const device = fakeDevice();
    device.setLocal(
      cookStorageKey(42),
      serializeCookState({ checked: { 1: true }, index: 3 }),
    );
    expect(readSavedState(42, device)).toMatchObject({
      checked: { 1: true },
      index: 3,
    });
  });

  it("returns null when nothing is stored", () => {
    expect(readSavedState(42, fakeDevice())).toBeNull();
  });

  it("returns null for malformed payloads", () => {
    const device = fakeDevice();
    device.setLocal(cookStorageKey(42), "{not json");
    expect(readSavedState(42, device)).toBeNull();
  });

  it("returns null for stale payloads past the 24h TTL", () => {
    const device = fakeDevice();
    device.setLocal(
      cookStorageKey(42),
      JSON.stringify({
        checked: {},
        index: 0,
        savedAt: Date.now() - COOK_RESUME_TTL_MS - 1_000,
      }),
    );
    expect(readSavedState(42, device)).toBeNull();
  });

  it("returns null when storage access throws", () => {
    expect(readSavedState(42, throwingDevice())).toBeNull();
  });
});

describe("readTabAlive", () => {
  it("is true only when the tab flag is set", () => {
    const device = fakeDevice();
    expect(readTabAlive(42, device)).toBe(false);
    device.setSession(cookTabKey(42), "1");
    expect(readTabAlive(42, device)).toBe(true);
  });

  it("is false when session storage throws", () => {
    expect(readTabAlive(42, throwingDevice())).toBe(false);
  });
});

describe("markTabAlive", () => {
  it("sets the per-recipe tab flag", () => {
    const device = fakeDevice();
    markTabAlive(42, device);
    expect(device.getSession(cookTabKey(42))).toBe("1");
  });

  it("swallows storage failures", () => {
    expect(() => markTabAlive(42, throwingDevice())).not.toThrow();
  });
});

describe("clearSavedState", () => {
  it("removes both device keys", () => {
    const device = fakeDevice();
    device.setLocal(cookStorageKey(42), "x");
    device.setSession(cookTabKey(42), "1");
    clearSavedState(42, device);
    expect(device.getLocal(cookStorageKey(42))).toBeNull();
    expect(device.getSession(cookTabKey(42))).toBeNull();
  });

  it("still clears the tab flag when the local removal throws", () => {
    const device = fakeDevice();
    device.setSession(cookTabKey(42), "1");
    const failing: CookDeviceAdapter = {
      ...device,
      removeLocal: () => {
        throw new Error("denied");
      },
    };
    clearSavedState(42, failing);
    expect(failing.getSession(cookTabKey(42))).toBeNull();
  });
});

describe("clampStepIndex", () => {
  it("keeps an in-range index", () => {
    expect(clampStepIndex(1, 4)).toBe(1);
  });
  it("clamps a stale index to the last step", () => {
    expect(clampStepIndex(9, 3)).toBe(2);
  });
  it("returns 0 when there are no steps", () => {
    expect(clampStepIndex(5, 0)).toBe(0);
  });
});

describe("cookDerivations", () => {
  it("counts checkmarks and converts them to progress percents", () => {
    expect(
      cookDerivations({
        total: 4,
        index: 1,
        ingredientCount: 4,
        checked: { 0: true, 2: true },
        pendingResume: null,
      }),
    ).toEqual({
      checkedCount: 2,
      stepProgress: 50,
      ingredientProgress: 50,
      resumeCheckedCount: 0,
    });
  });

  it("shows zero progress with no steps and no ingredients", () => {
    expect(
      cookDerivations({
        total: 0,
        index: 0,
        ingredientCount: 0,
        checked: {},
        pendingResume: null,
      }),
    ).toEqual({
      checkedCount: 0,
      stepProgress: 0,
      ingredientProgress: 0,
      resumeCheckedCount: 0,
    });
  });

  it("counts the pending resume offer's checkmarks, not the live ones", () => {
    expect(
      cookDerivations({
        total: 3,
        index: 0,
        ingredientCount: 5,
        checked: { 0: true },
        pendingResume: savedSession({ checked: { 1: true, 3: true } }),
      }).resumeCheckedCount,
    ).toBe(2);
  });
});

describe("restoreCookEffect", () => {
  function restoreFixture(overrides: Partial<Parameters<typeof restoreCookEffect>[0]> = {}) {
    const steps = [fakeStep(0), fakeStep(1), fakeStep(2)];
    const options = {
      recipeId: 42,
      total: 3,
      storage: fakeDevice() as CookDeviceAdapter | null,
      stepRefs: { current: [steps[0], null, steps[2]] },
      setChecked: vi.fn(),
      setRawIndex: vi.fn(),
      setPendingResume: vi.fn(),
      setRestored: vi.fn(),
      ...overrides,
    };
    return { steps, options, run: restoreCookEffect(options) };
  }

  it("applies a saved session silently on a same-tab reload", () => {
    const storage = fakeDevice();
    storage.setLocal(
      cookStorageKey(42),
      serializeCookState({ checked: { 1: true }, index: 2 }),
    );
    storage.setSession(cookTabKey(42), "1");
    const { steps, options, run } = restoreFixture({ storage });
    run();
    expect(options.setChecked).toHaveBeenCalledWith({ 1: true });
    expect(options.setRawIndex).toHaveBeenCalledWith(2);
    expect(steps[2].scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(options.setPendingResume).not.toHaveBeenCalled();
    expect(options.setRestored).toHaveBeenCalledWith(true);
  });

  it("offers to resume on a new tab, with the index clamped to the recipe", () => {
    const storage = fakeDevice();
    storage.setLocal(
      cookStorageKey(42),
      serializeCookState({ checked: { 0: true }, index: 9 }),
    );
    const { options, run } = restoreFixture({ storage });
    run();
    expect(options.setPendingResume).toHaveBeenCalledWith({
      checked: { 0: true },
      index: 2,
      savedAt: expect.any(Number),
    });
    expect(options.setChecked).not.toHaveBeenCalled();
    expect(options.setRestored).toHaveBeenCalledWith(true);
  });

  it("does nothing but finish restoring when nothing is saved", () => {
    const { steps, options, run } = restoreFixture();
    run();
    expect(options.setChecked).not.toHaveBeenCalled();
    expect(options.setPendingResume).not.toHaveBeenCalled();
    expect(steps[0].scrollIntoView).not.toHaveBeenCalled();
    expect(options.setRestored).toHaveBeenCalledWith(true);
  });

  it("skips stale sessions and still finishes restoring", () => {
    const storage = fakeDevice();
    storage.setLocal(
      cookStorageKey(42),
      JSON.stringify({
        checked: {},
        index: 1,
        savedAt: Date.now() - COOK_RESUME_TTL_MS - 60_000,
      }),
    );
    const { options, run } = restoreFixture({ storage });
    run();
    expect(options.setChecked).not.toHaveBeenCalled();
    expect(options.setPendingResume).not.toHaveBeenCalled();
    expect(options.setRestored).toHaveBeenCalledWith(true);
  });

  it("finishes restoring without storage (SSR-shaped call)", () => {
    const { options, run } = restoreFixture({ storage: null });
    expect(() => run()).not.toThrow();
    expect(options.setRestored).toHaveBeenCalledWith(true);
  });
});

describe("markTabAliveEffect", () => {
  it("marks the tab when the callback runs", () => {
    const device = fakeDevice();
    markTabAliveEffect(42, device)();
    expect(device.getSession(cookTabKey(42))).toBe("1");
  });

  it("is a no-op without storage", () => {
    expect(() => markTabAliveEffect(42, null)()).not.toThrow();
  });
});

describe("persistCookEffect", () => {
  function persistFixture(
    overrides: Partial<Parameters<typeof persistCookEffect>[0]> = {},
  ) {
    const options = {
      recipeId: 42,
      storage: fakeDevice() as CookDeviceAdapter | null,
      restored: true,
      pendingResume: null as CookSavedState | null,
      checked: { 0: true },
      checkedCount: 1,
      index: 2,
      ...overrides,
    };
    return { options, run: persistCookEffect(options) };
  }

  it("serializes the live session and marks the tab", () => {
    const storage = fakeDevice();
    const { run } = persistFixture({ storage });
    run();
    const raw = storage.getLocal(cookStorageKey(42));
    expect(raw && JSON.parse(raw)).toMatchObject({
      checked: { 0: true },
      index: 2,
    });
    expect(storage.getSession(cookTabKey(42))).toBe("1");
  });

  it("does not write before the restore pass has run", () => {
    const storage = fakeDevice();
    const { run } = persistFixture({ storage, restored: false });
    run();
    expect(storage.getLocal(cookStorageKey(42))).toBeNull();
    expect(storage.getSession(cookTabKey(42))).toBeNull();
  });

  it("stays paused while a resume offer is pending", () => {
    const storage = fakeDevice();
    const { run } = persistFixture({
      storage,
      pendingResume: savedSession(),
    });
    run();
    expect(storage.getLocal(cookStorageKey(42))).toBeNull();
  });

  it("removes the key for an empty session", () => {
    const storage = fakeDevice();
    storage.setLocal(cookStorageKey(42), "stale");
    const { run } = persistFixture({
      storage,
      checked: {},
      checkedCount: 0,
      index: 0,
    });
    run();
    expect(storage.getLocal(cookStorageKey(42))).toBeNull();
    expect(storage.getSession(cookTabKey(42))).toBeNull();
  });

  it("does nothing without storage (SSR-shaped call)", () => {
    const { run } = persistFixture({ storage: null });
    expect(() => run()).not.toThrow();
  });

  it("swallows a full or disabled storage without marking the tab", () => {
    const storage = fakeDevice();
    storage.setSession(cookTabKey(42), "1");
    const failing: CookDeviceAdapter = {
      ...storage,
      setLocal: () => {
        throw new Error("quota");
      },
    };
    const { run } = persistFixture({ storage: failing });
    expect(() => run()).not.toThrow();
    expect(failing.getLocal(cookStorageKey(42))).toBeNull();
  });
});

/** Observer entry double matching CookObserverEntry structurally. */
type FakeEntry = {
  isIntersecting: boolean;
  boundingClientRect: { top: number };
  target: Element;
};

/** Plain-object doubles stand in for li[ref] nodes at the Element boundary. */
function asElement(node: unknown): Element {
  return node as unknown as Element;
}

describe("stepObserverEffect", () => {
  function observerFixture(
    overrides: Partial<Parameters<typeof stepObserverEffect>[0]> = {},
  ) {
    const steps = [fakeStep(0), fakeStep(1), fakeStep(2)];
    const captured: {
      callback?: (entries: FakeEntry[]) => void;
      observed: Element[];
      disconnected: boolean;
    } = { observed: [], disconnected: false };
    const createObserver = vi.fn(
      (
        callback: (entries: FakeEntry[]) => void,
        init: { rootMargin: string; threshold: number },
      ) => {
        captured.callback = callback;
        expect(init).toEqual({ rootMargin: "-38% 0px -55% 0px", threshold: 0 });
        return {
          observe: (node: Element) => {
            captured.observed.push(node);
          },
          disconnect: () => {
            captured.disconnected = true;
          },
        };
      },
    );
    const options = {
      total: 3,
      stepRefs: {
        current: [asElement(steps[0]), asElement(steps[1]), asElement(steps[2])],
      },
      setRawIndex: vi.fn(),
      createObserver: createObserver as unknown as Parameters<
        typeof stepObserverEffect
      >[0]["createObserver"],
      ...overrides,
    };
    return { steps, captured, options, effect: stepObserverEffect(options) };
  }

  it("observes every step node and disconnects on cleanup", () => {
    const { steps, captured, effect } = observerFixture();
    const cleanup = effect();
    expect(captured.observed).toEqual([steps[0], steps[1], steps[2]]);
    cleanup?.();
    expect(captured.disconnected).toBe(true);
  });

  it("makes the topmost intersecting card current", () => {
    const { steps, captured, options, effect } = observerFixture();
    effect();
    captured.callback?.([
      {
        isIntersecting: true,
        boundingClientRect: { top: 90 },
        target: asElement(steps[2]),
      },
      {
        isIntersecting: true,
        boundingClientRect: { top: 20 },
        target: asElement(steps[1]),
      },
    ]);
    expect(options.setRawIndex).toHaveBeenCalledWith(1);
  });

  it("does nothing when no card is intersecting", () => {
    const { steps, captured, options, effect } = observerFixture();
    effect();
    captured.callback?.([
      {
        isIntersecting: false,
        boundingClientRect: { top: 10 },
        target: asElement(steps[0]),
      },
    ]);
    expect(options.setRawIndex).not.toHaveBeenCalled();
  });

  it("ignores entries whose data-step-index is not an integer", () => {
    const steps = [fakeStep(0), fakeStep(1), fakeStep(2)];
    const odd = asElement({ dataset: { stepIndex: "later" } });
    const captured: { callback?: (entries: FakeEntry[]) => void } = {};
    const options = {
      total: 3,
      stepRefs: { current: steps.map(asElement) },
      setRawIndex: vi.fn(),
      createObserver: (callback: (entries: FakeEntry[]) => void) => {
        captured.callback = callback;
        return { observe: () => {}, disconnect: () => {} };
      },
    };
    stepObserverEffect(options)();
    captured.callback?.([
      {
        isIntersecting: true,
        boundingClientRect: { top: 5 },
        target: odd,
      },
    ]);
    expect(options.setRawIndex).not.toHaveBeenCalled();
  });

  it("returns no effect without steps, refs or observer support", () => {
    expect(observerFixture({ total: 0 }).effect()).toBeUndefined();
    expect(
      observerFixture({ stepRefs: { current: [null, null] } }).effect(),
    ).toBeUndefined();
    expect(observerFixture({ createObserver: null }).effect()).toBeUndefined();
  });
});

describe("createCookHandlers", () => {
  function handlerFixture(
    overrides: Partial<Parameters<typeof createCookHandlers>[0]> = {},
  ) {
    const steps = [fakeStep(0), fakeStep(1), fakeStep(2)];
    const options = {
      recipeId: 42,
      total: 3,
      storage: fakeDevice() as CookDeviceAdapter | null,
      pendingResume: null as CookSavedState | null,
      stepRefs: { current: [steps[0], steps[1], steps[2]] },
      setChecked: vi.fn(),
      setRawIndex: vi.fn(),
      setPendingResume: vi.fn(),
      ...overrides,
    };
    return { steps, options, handlers: createCookHandlers(options) };
  }

  it("makeCurrent sets the step and scrolls smoothly to its card", () => {
    const { steps, options, handlers } = handlerFixture();
    handlers.makeCurrent(1);
    expect(options.setRawIndex).toHaveBeenCalledWith(1);
    expect(steps[1].scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
    });
  });

  it("resumeSession applies the offer, clears it and scrolls without gliding", () => {
    const { steps, options, handlers } = handlerFixture({
      pendingResume: savedSession({ checked: { 2: true }, index: 2 }),
    });
    handlers.resumeSession();
    expect(options.setChecked).toHaveBeenCalledWith({ 2: true });
    expect(options.setRawIndex).toHaveBeenCalledWith(2);
    expect(options.setPendingResume).toHaveBeenCalledWith(null);
    expect(steps[2].scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  });

  it("resumeSession clamps an offer saved against a longer recipe", () => {
    const { options, handlers } = handlerFixture({
      total: 2,
      pendingResume: savedSession({ index: 9 }),
    });
    handlers.resumeSession();
    expect(options.setRawIndex).toHaveBeenCalledWith(1);
  });

  it("resumeSession does nothing with no pending offer", () => {
    const { steps, options, handlers } = handlerFixture();
    handlers.resumeSession();
    expect(options.setChecked).not.toHaveBeenCalled();
    expect(steps[0].scrollIntoView).not.toHaveBeenCalled();
  });

  it("startFresh wipes storage and the in-memory session, then scrolls up", () => {
    const { options, handlers } = handlerFixture({
      pendingResume: savedSession(),
    });
    options.storage?.setLocal(cookStorageKey(42), "x");
    handlers.startFresh();
    expect(options.storage?.getLocal(cookStorageKey(42))).toBeNull();
    expect(options.storage?.getSession(cookTabKey(42))).toBeNull();
    expect(options.setChecked).toHaveBeenCalledWith({});
    expect(options.setRawIndex).toHaveBeenCalledWith(0);
    expect(options.setPendingResume).toHaveBeenCalledWith(null);
    const device = options.storage as unknown as { scrolledToTop: boolean };
    expect(device.scrolledToTop).toBe(true);
  });

  it("startFresh still resets the session without storage", () => {
    const { options, handlers } = handlerFixture({ storage: null });
    expect(() => handlers.startFresh()).not.toThrow();
    expect(options.setChecked).toHaveBeenCalledWith({});
    expect(options.setRawIndex).toHaveBeenCalledWith(0);
    expect(options.setPendingResume).toHaveBeenCalledWith(null);
  });
});

describe("row and chip closures", () => {
  it("createIngredientToggles flips one row at a time", () => {
    const seen: Array<Record<number, boolean>> = [];
    const toggles = createIngredientToggles(
      3,
      (
        update:
          | Record<number, boolean>
          | ((prev: Record<number, boolean>) => Record<number, boolean>),
      ) => {
        // The factory only ever passes the updater form.
        if (typeof update !== "function") throw new Error("unexpected value");
        seen.push(update(seen.at(-1) ?? {}));
      },
    );
    toggles[1]();
    toggles[1]();
    toggles[2]();
    // A second toggle writes `false` (the route's `!prev[i]` semantics), it
    // does not delete the key.
    expect(seen).toEqual([{ 1: true }, { 1: false }, { 1: false, 2: true }]);
  });

  it("createStepCardHandlers reacts to click and to Enter/Space only", () => {
    const makeCurrent = vi.fn();
    const [card] = createStepCardHandlers(1, makeCurrent);
    card.onClick();
    expect(makeCurrent).toHaveBeenCalledWith(0);
    const preventDefault = vi.fn();
    card.onKeyDown({ key: "Enter", preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(makeCurrent).toHaveBeenCalledWith(0);
    card.onKeyDown({ key: " ", preventDefault });
    expect(makeCurrent).toHaveBeenCalledTimes(3);
    card.onKeyDown({ key: "a", preventDefault });
    expect(makeCurrent).toHaveBeenCalledTimes(3);
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });

  it("createStepRefAttachers keeps the ref array in index order", () => {
    const stepRefs = { current: [] as Array<string | null> };
    const attachers = createStepRefAttachers(stepRefs, 3);
    attachers[1]("b");
    attachers[0]("a");
    attachers[2](null);
    expect(stepRefs.current).toEqual(["a", "b", null]);
  });

  it("createToggleIngredients flips the checklist open state", () => {
    const states: boolean[] = [];
    const toggle = createToggleIngredients((update) => {
      states.push(update(states.at(-1) ?? true));
    });
    toggle();
    toggle();
    expect(states).toEqual([false, true]);
  });

  it("wakeToggleHandler fires the toggle without surfacing the promise", () => {
    const toggle = vi.fn(() => Promise.resolve());
    const handler = wakeToggleHandler(toggle);
    expect(handler()).toBeUndefined();
    expect(toggle).toHaveBeenCalledOnce();
  });
});

describe("windowCookDevice", () => {
  it("delegates to the underlying storage and scroll", () => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    const scrollTo = vi.fn();
    const device = windowCookDevice({
      localStorage: {
        getItem: (key) => local.get(key) ?? null,
        setItem: (key, value) => {
          local.set(key, value);
        },
        removeItem: (key) => {
          local.delete(key);
        },
      },
      sessionStorage: {
        getItem: (key) => session.get(key) ?? null,
        setItem: (key, value) => {
          session.set(key, value);
        },
        removeItem: (key) => {
          session.delete(key);
        },
      },
      scrollTo,
    });
    device.setLocal("a", "1");
    expect(device.getLocal("a")).toBe("1");
    device.removeLocal("a");
    expect(device.getLocal("a")).toBeNull();
    device.setSession("b", "1");
    expect(device.getSession("b")).toBe("1");
    device.removeSession("b");
    expect(device.getSession("b")).toBeNull();
    device.scrollToTop();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });
});
