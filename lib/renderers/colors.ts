export const ARCHERA_COLORS = {
  purple: "#6C5CE7",
  green: "#00B894",
  red: "#E74C3C",
  gray: "#636E72",
  blue: "#0984E3",
  yellow: "#FDCB6E",
  dark: "#1A1F36",
  light: "#F7F8FA",
  grid: "#E8E8E8",
  white: "#FFFFFF",
  textMuted: "#636E72",
} as const;

export const CHART_PALETTE = [
  ARCHERA_COLORS.purple,
  ARCHERA_COLORS.green,
  ARCHERA_COLORS.blue,
  ARCHERA_COLORS.yellow,
  ARCHERA_COLORS.red,
  ARCHERA_COLORS.gray,
  "#A29BFE",
  "#55EFC4",
  "#74B9FF",
  "#FAB1A0",
];

export function pickColor(index: number): string {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}

export function colorForUtilization(u: number): string {
  if (u < 0.5) return ARCHERA_COLORS.red;
  if (u < 0.8) return ARCHERA_COLORS.yellow;
  return ARCHERA_COLORS.green;
}

export function colorForDaysRemaining(days: number): string {
  if (days < 14) return ARCHERA_COLORS.red;
  if (days < 30) return ARCHERA_COLORS.yellow;
  return ARCHERA_COLORS.gray;
}
