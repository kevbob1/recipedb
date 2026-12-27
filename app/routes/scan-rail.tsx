import type { DraftPage } from "../lib/draft";
import { colors, fonts, radii } from "../lib/theme";

export function ScanRail({ pages }: { pages: DraftPage[] }) {
  const imagePages = pages.filter((page) => page.imageFilename);
  if (imagePages.length === 0) return null;

  return (
    <aside className="re-rail" aria-label="Scanned page images">
      {imagePages.map((page) => {
        const src = `/api/scan-images/${page.imageFilename}`;
        return (
          <figure key={page.pageNo} style={{ margin: "0 0 18px" }}>
            <div style={{ color: colors.muted, font: `600 12px ${fonts.body}`, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 7 }}>
              Page {page.pageNo}
            </div>
            <div style={{ aspectRatio: "210 / 297", border: `1px solid ${colors.line}`, borderRadius: radii.medium, background: colors.surfaceMuted, overflow: "hidden", boxShadow: "0 8px 24px rgba(31, 29, 26, 0.08)" }}>
              <a href={src} target="_blank" rel="noreferrer" style={{ display: "block", height: "100%" }}>
                <img
                  src={src}
                  alt={`Scan of page ${page.pageNo}`}
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                />
              </a>
            </div>
          </figure>
        );
      })}
    </aside>
  );
}
