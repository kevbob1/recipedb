/** Bind the confirmation, delete seam, and post-delete navigation to the review button. */
export interface ReviewDeleteActions {
  confirmDelete(message: string): boolean;
  navigateHome(): void;
}

const confirmationMessage =
  "Delete this recipe? Its ingredients, steps, and tags are removed too. This cannot be undone.";

function browserActions(): ReviewDeleteActions {
  return {
    confirmDelete: (message) => window.confirm(message),
    navigateHome: () => window.location.assign("/"),
  };
}

export function createReviewDeleteHandler(
  removeDraft: () => Promise<unknown>,
  actions: ReviewDeleteActions = browserActions(),
): () => Promise<void> {
  return async () => {
    if (!actions.confirmDelete(confirmationMessage)) return;
    try {
      await removeDraft();
      actions.navigateHome();
    } catch {
      // The save seam owns the displayable error state.
    }
  };
}
