import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DraftPage } from "../lib/draft";
import { ScanRail } from "./scan-rail";

describe("ScanRail", () => {
  it("renders image pages and skips pages without filenames", () => {
    const pages: DraftPage[] = [
      { pageNo: 1, imageFilename: "12/page-1.png", text: "Page one" },
      { pageNo: 2, imageFilename: "12/page-2.png", text: "Page two" },
      { pageNo: 3, imageFilename: null, text: "No image" },
      { pageNo: 4, imageFilename: "", text: "Empty filename" },
    ];
    const markup = renderToStaticMarkup(
      createElement(ScanRail, { pages }),
    );

    expect(markup).toContain('class="re-rail"');
    expect(markup).toContain("Page 1");
    expect(markup).toContain("Page 2");
    expect(markup).not.toContain("Page 3");
    expect(markup).not.toContain("Page 4");
    expect(markup.match(/<img /g)).toHaveLength(2);
    expect(markup).toContain('href="/api/scan-images/12/page-1.png"');
    expect(markup).toContain('src="/api/scan-images/12/page-1.png"');
    expect(markup).toContain('href="/api/scan-images/12/page-2.png"');
    expect(markup).toContain('src="/api/scan-images/12/page-2.png"');
    expect(markup).toContain('style="display:block;height:100%"');
  });

  it("renders nothing when there are no page images", () => {
    const markup = renderToStaticMarkup(
      createElement(ScanRail, {
        pages: [{ pageNo: 1, imageFilename: null, text: "Page one" }],
      }),
    );

    expect(markup).toBe("");
  });
});
