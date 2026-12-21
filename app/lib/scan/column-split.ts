/**
 * OCR occasionally preserves side-by-side ingredient columns as one line.
 * Keep this policy scan-only: URL imports and saved-ingredient parsing have
 * their own, deliberately separate semantics.
 */
export const COLUMN_GAP_MIN_WHITESPACE = 4;

const OCR_FRACTION_DIGITS: Readonly<Record<string, string>> = {
  "2": "1/2",
  "3": "1/3",
  "4": "1/4",
  "8": "1/8",
};

const QUANTITY =
  String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+-\d+\/\d+|\d+|[¼½¾⅓⅔⅛])`;
const SCAN_QUANTITY = String.raw`(?:${QUANTITY}|[vV][2348])`;
const UNIT =
  String.raw`(?:cups?|c\.?|tablespoons?|tbsp\.?|teaspoons?|tsp\.?|ounces?|oz\.?|pounds?|lbs?\.?|grams?|g\.?|kilograms?|kg\.?|milliliters?|ml\.?|liters?|l\.?|cans?|cloves?|pinches?|packages?|pkgs?\.?|sticks?|slices?|heads?|bunch(?:es)?|large|medium|small)`;
const QUANTITY_UNIT = new RegExp(
  String.raw`^\s*(${SCAN_QUANTITY})\s+(${UNIT})(?=\s|$|[,.:;])`,
  "i",
);

/** Normalize only known OCR confusions at the start of an ingredient line. */
export function normalizeLeadingOcrFraction(text: string): string {
  return text.replace(/^(\s*)[vV]([2348])(?=$|\s|[.,])/u, (_match, space: string, digit: string) =>
    `${space}${OCR_FRACTION_DIGITS[digit]}`,
  );
}

function isQuantityLedIngredient(text: string): boolean {
  const match = QUANTITY_UNIT.exec(normalizeLeadingOcrFraction(text));
  if (!match) return false;
  return /[a-z]/i.test(text.slice(match[0].length));
}

function hasItemWordAfterQuantityAndUnit(text: string): boolean {
  const match = QUANTITY_UNIT.exec(text);
  if (!match) return false;
  const item = text.slice(match[0].length).trim();
  return item.split(/\s+/).some((word) => /[a-z]/i.test(word));
}

function parenthesisDepthAt(text: string, end: number): number {
  let depth = 0;
  for (const character of text.slice(0, end)) {
    if (character === "(") depth += 1;
    if (character === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

function hasConnectorBefore(text: string, start: number): boolean {
  const before = text.slice(0, start).trimEnd();
  return /(?:^|\s)(?:plus|and|or|about|approx(?:imately)?|around|roughly)$/i.test(before);
}

function splitAtWideGap(text: string): string[] | null {
  const gap = new RegExp(String.raw`[\t \f\v]{${COLUMN_GAP_MIN_WHITESPACE},}`);
  const match = gap.exec(text);
  if (!match || match.index === 0) return null;
  const left = text.slice(0, match.index).trim();
  const right = text.slice(match.index + match[0].length).trim();
  if (
    !isQuantityLedIngredient(left) ||
    !isQuantityLedIngredient(right)
  ) {
    return null;
  }
  return [left, right];
}

function splitAtSecondQuantity(text: string): string[] | null {
  const starts: number[] = [];
  const candidate = new RegExp(
    String.raw`(?:^|[\t \f\v])(?=${SCAN_QUANTITY}\s+${UNIT}(?=\s|$|[,.:;]))`,
    "gi",
  );
  for (const match of text.matchAll(candidate)) {
    const start = match.index! + (match[0].length > 0 && !/^\s/.test(match[0]) ? 0 : match[0].length);
    if (start > 0) starts.push(start);
  }
  for (const start of starts) {
    if (parenthesisDepthAt(text, start) > 0 || hasConnectorBefore(text, start)) {
      continue;
    }
    const left = text.slice(0, start).trim();
    const right = text.slice(start).trim();
    if (
      isQuantityLedIngredient(left) &&
      hasItemWordAfterQuantityAndUnit(left) &&
      isQuantityLedIngredient(right)
    ) {
      return [left, right];
    }
  }
  return null;
}

/** Split a scan ingredient line at a column gap, with a guarded OCR fallback. */
export function splitScanIngredientLine(text: string): string[] {
  const normalized = normalizeLeadingOcrFraction(text).trim();
  const wideGap = splitAtWideGap(normalized);
  const pieces = wideGap ?? splitAtSecondQuantity(normalized) ?? [normalized];
  return pieces.map((piece) => normalizeLeadingOcrFraction(piece).trim());
}
