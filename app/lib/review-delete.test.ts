import { describe, expect, it, vi } from "vitest";
import { createReviewDeleteHandler } from "./review-delete";

describe("createReviewDeleteHandler", () => {
  it("does nothing when deletion is not confirmed", async () => {
    const removeDraft = vi.fn<() => Promise<void>>();
    const confirmDelete = vi.fn(() => false);
    const navigateHome = vi.fn();
    const remove = createReviewDeleteHandler(removeDraft, {
      confirmDelete,
      navigateHome,
    });

    await remove();

    expect(confirmDelete).toHaveBeenCalledOnce();
    expect(removeDraft).not.toHaveBeenCalled();
    expect(navigateHome).not.toHaveBeenCalled();
  });

  it("deletes and navigates home after confirmation", async () => {
    const removeDraft = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const confirmDelete = vi.fn(() => true);
    const navigateHome = vi.fn();
    const remove = createReviewDeleteHandler(removeDraft, {
      confirmDelete,
      navigateHome,
    });

    await remove();

    expect(removeDraft).toHaveBeenCalledOnce();
    expect(navigateHome).toHaveBeenCalledOnce();
  });

  it("leaves navigation to the hook when deletion fails", async () => {
    const removeDraft = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("Delete failed"));
    const confirmDelete = vi.fn(() => true);
    const navigateHome = vi.fn();
    const remove = createReviewDeleteHandler(removeDraft, {
      confirmDelete,
      navigateHome,
    });

    await expect(remove()).resolves.toBeUndefined();
    expect(removeDraft).toHaveBeenCalledOnce();
    expect(navigateHome).not.toHaveBeenCalled();
  });

  it("uses browser confirmation and navigates to the home page by default", async () => {
    const confirm = vi.fn(() => true);
    const assign = vi.fn();
    vi.stubGlobal("window", {
      confirm,
      location: { assign },
    });
    const removeDraft = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

    await createReviewDeleteHandler(removeDraft)();

    expect(confirm).toHaveBeenCalledWith(
      "Delete this recipe? Its ingredients, steps, and tags are removed too. This cannot be undone.",
    );
    expect(removeDraft).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith("/");
    vi.unstubAllGlobals();
  });
});
