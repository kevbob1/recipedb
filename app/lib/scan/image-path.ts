import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * URL-import images are staged under _staging/ at import, then committed to
 * <recipeId>/original.<ext> at first persistence; everything else retained
 * lives recipe-relative.
 */
export function isStagedPath(filename: string): boolean {
  return /^_staging\/[^/]+\.webp$/.test(filename);
}

export function stagedName(): string {
  return `_staging/${randomUUID()}.webp`;
}

export function retainedName(recipeId: number, ext: string): string {
  return `${recipeId}/original.${ext}`;
}

export function isStoredPath(filename: string): boolean {
  const segments = filename.split("/");
  return (
    segments.length >= 2 &&
    /^\d+$/.test(segments[0] ?? "") &&
    segments
      .slice(1)
      .every(
        (segment) =>
          segment.length > 0 &&
          segment !== "." &&
          segment !== ".." &&
          !segment.includes("\\") &&
          !segment.includes("\0"),
      )
  );
}

/**
 * Resolve a stored relative filename against DATA_DIR/images, refusing any
 * path that escapes the root — lexically, and through symlinks by re-checking
 * the nearest existing ancestor. Containment only: flat legacy names and
 * _staging/ paths resolve too; the strict recipe-page naming contract lives
 * in isStoredPath at the call sites that need it. Returns null for unsafe
 * paths; every caller maps that failure into its own idiom.
 */
export function resolveStoredFilePath(imagesDir: string, filename: string): string | null {
  const resolved = path.resolve(imagesDir, filename);
  const relative = path.relative(imagesDir, resolved);
  if (relative.length === 0 || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  let existing = resolved;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  try {
    const realRoot = fs.realpathSync(imagesDir);
    const realExisting = fs.realpathSync(existing);
    if (realExisting !== realRoot && !realExisting.startsWith(`${realRoot}${path.sep}`)) {
      return null;
    }
  } catch {
    return null;
  }
  return resolved;
}
