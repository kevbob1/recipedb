import type { CSSProperties } from "react";

export const colors = {
  bg: "#fdfcf8",
  surface: "#fffdf9",
  surfaceMuted: "#f7f3ea",
  ink: "#1f1d1a",
  muted: "#6b655c",
  faint: "#8f877c",
  line: "#e3ddd2",
  lineStrong: "#c9c1b1",
  accent: "#b04a2f",
  accentDark: "#8d3822",
  accentSoft: "#fdf1ec",
  warnBg: "#fff4d6",
  warnInk: "#805b00",
  readyBg: "#eef7ee",
  readyInk: "#3f7a3f",
  danger: "#9a3030",
  dangerBg: "#fbeceb",
} as const;

export const fonts = {
  body: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  display: 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
} as const;

export const radii = {
  small: 8,
  medium: 12,
  large: 18,
  pill: 999,
} as const;

export const layout = {
  wide: 1120,
  page: 1000,
  form: 680,
} as const;

export const focusRing = "0 0 0 3px rgba(176, 74, 47, 0.22)";

export const inputStyle: CSSProperties = {
  width: "100%",
  minHeight: 44,
  boxSizing: "border-box",
  padding: "10px 12px",
  border: `1px solid ${colors.lineStrong}`,
  borderRadius: radii.medium,
  background: colors.surface,
  color: colors.ink,
  font: `15px ${fonts.body}`,
};

export const primaryBtn: CSSProperties = {
  appearance: "none",
  display: "inline-flex",
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
  padding: "10px 18px",
  border: `1px solid ${colors.accent}`,
  borderRadius: radii.pill,
  background: colors.accent,
  color: "#fff",
  font: `600 14px ${fonts.body}`,
  cursor: "pointer",
};

export const ghostBtn: CSSProperties = {
  appearance: "none",
  display: "inline-flex",
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
  padding: "10px 18px",
  border: `1px solid ${colors.lineStrong}`,
  borderRadius: radii.pill,
  background: colors.surface,
  color: colors.ink,
  font: `500 14px ${fonts.body}`,
  cursor: "pointer",
};

export const dangerBtn: CSSProperties = {
  ...ghostBtn,
  borderColor: colors.danger,
  background: colors.dangerBg,
  color: colors.danger,
};

export const cardStyle: CSSProperties = {
  border: `1px solid ${colors.line}`,
  borderRadius: radii.medium,
  background: colors.surface,
  padding: 16,
};

export const fieldLabelStyle: CSSProperties = {
  display: "block",
  marginBottom: 5,
  color: colors.muted,
  font: `600 13px ${fonts.body}`,
};

export const pageStyle: CSSProperties = {
  width: "100%",
  maxWidth: layout.page,
  boxSizing: "border-box",
  margin: "0 auto",
  padding: "20px 16px 96px",
  color: colors.ink,
  fontFamily: fonts.body,
  fontSize: 15,
};
