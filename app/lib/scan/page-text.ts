import type { DraftPage } from "../draft";

/** The whole-document text the structured fields parse from. */
export function joinPageText(pages: readonly DraftPage[]): string {
  return pages.map((page) => page.text).join("\n\n");
}
