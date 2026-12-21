# ADR-0012: Split scan ingredient columns conservatively

Date: 2026-12-20
Status: Accepted

## Context

OCR can flatten side-by-side ingredient columns into one line. Treating that
line as one ingredient makes the recognized Draft harder to review and can
persist unrelated quantities together. The correction belongs at scan draft
parsing: URL imports and the shared saved-ingredient quantity parser must keep
their existing behavior.

## Decision

- Apply **Column split** only while parsing scan ingredient lines. Never split
  instruction text or change URL-import behavior.
- Prefer a clear internal column gap (four or more whitespace characters) when
  both sides look like ingredient lines. Without a gap, split only at a second
  quantity-and-unit segment when the left side already contains an item word;
  do not split inside parentheses or after connector/approximation words.
- Normalize only a small, extendable set of leading OCR-confused fraction
  tokens (`v`/`V` followed by 2, 3, 4, or 8) into `1/<digit>`. Do not infer a
  fraction from an unmarked leading digit.
- Existing scans may be reprocessed only when they have no accepted training
  sample and no human `revise` save event. The operation has a dry-run, uses
  stored page OCR text when available, and OCRs retained source PDFs when page
  records are absent. It keeps samples unaccepted and records no human revise
  event.

## Consequences

- Split pieces are ordinary editable ingredient lines and are reproduced by
  the existing reparse path.
- The dedicated `reprocess:column-split` command previews eligible and skipped
  recipes before its explicit execute run.
- Conservative fraction normalization avoids changing ordinary quantities or
  the quantity semantics used when saving recipes.
