import type { DraftPage } from "../lib/draft";

export function ScanRail({ pages }: { pages: DraftPage[] }) {
  const imagePages = pages.filter((page) => page.imageFilename);
  if (imagePages.length === 0) return null;

  return (
    <aside className="re-rail" aria-label="Scanned page images">
      {imagePages.map((page) => {
        const src = `/api/scan-images/${page.imageFilename}`;
        return (
          <figure key={page.pageNo} style={{ margin: "0 0 12px" }}>
            <div style={{ fontSize: 12, color: "#6b655c", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Page {page.pageNo}
            </div>
            <div style={{ aspectRatio: "210 / 297", border: "1px solid #e3ddd2", borderRadius: 10, background: "#f6f2ea", overflow: "hidden", marginTop: 6 }}>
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
