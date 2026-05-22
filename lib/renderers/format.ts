export function formatCurrency(n: number, options?: { compact?: boolean }): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (options?.compact && abs >= 1000) {
    const units = [
      { v: 1e9, s: "B" },
      { v: 1e6, s: "M" },
      { v: 1e3, s: "K" },
    ];
    for (const u of units) {
      if (abs >= u.v) {
        const v = (n / u.v).toFixed(abs >= u.v * 10 ? 1 : 2);
        return `$${v}${u.s}`;
      }
    }
  }
  const rounded = Math.round(abs * 100) / 100;
  const str = rounded.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `($${str})` : `$${str}`;
}

export function formatPercent(n: number, fractionDigits = 1): string {
  if (!Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(fractionDigits)}%`;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US");
}

export function formatDate(s: string | Date): string {
  const d = typeof s === "string" ? new Date(s) : s;
  if (Number.isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatShortDate(s: string | Date): string {
  const d = typeof s === "string" ? new Date(s) : s;
  if (Number.isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function daysUntil(s: string | Date): number {
  const d = typeof s === "string" ? new Date(s) : s;
  if (Number.isNaN(d.getTime())) return NaN;
  return Math.ceil((d.getTime() - Date.now()) / 86_400_000);
}

export type FormatKind = "currency" | "percent" | "number" | "date" | "text";

export function formatValue(value: unknown, kind?: FormatKind): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (kind) {
    case "currency":
      return formatCurrency(Number(value));
    case "percent":
      return formatPercent(Number(value));
    case "number":
      return formatNumber(Number(value));
    case "date":
      return formatDate(String(value));
    default:
      return String(value);
  }
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
