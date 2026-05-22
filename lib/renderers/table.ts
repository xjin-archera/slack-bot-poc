import { ARCHERA_COLORS } from "./colors";
import { escapeXml, formatValue, type FormatKind } from "./format";

export interface TableColumn {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  format?: FormatKind;
  /** Optional width hint (relative weight). */
  width?: number;
  /** Optional cell color coding by numeric value. */
  colorScale?: {
    thresholds: number[];
    colors: string[];
  };
}

export interface TableOptions {
  title?: string;
  subtitle?: string;
  width?: number;
  rowHeight?: number;
  headerBg?: string;
  headerFg?: string;
  altRowBg?: string;
  accentColor?: string;
  fontSize?: number;
  maxRows?: number;
  footerRow?: Record<string, string>;
  /** Per-row optional color tints (key=row index) */
  rowTints?: Record<number, string>;
}

interface ResolvedOptions extends Required<Omit<TableOptions, "footerRow" | "rowTints" | "subtitle" | "title">> {
  title?: string;
  subtitle?: string;
  footerRow?: Record<string, string>;
  rowTints?: Record<number, string>;
}

function resolve(options?: TableOptions): ResolvedOptions {
  return {
    title: options?.title,
    subtitle: options?.subtitle,
    width: options?.width ?? 880,
    rowHeight: options?.rowHeight ?? 36,
    headerBg: options?.headerBg ?? ARCHERA_COLORS.dark,
    headerFg: options?.headerFg ?? ARCHERA_COLORS.white,
    altRowBg: options?.altRowBg ?? ARCHERA_COLORS.light,
    accentColor: options?.accentColor ?? ARCHERA_COLORS.purple,
    fontSize: options?.fontSize ?? 13,
    maxRows: options?.maxRows ?? 20,
    footerRow: options?.footerRow,
    rowTints: options?.rowTints,
  };
}

function pickCellColor(col: TableColumn, raw: unknown): string | undefined {
  if (!col.colorScale) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const { thresholds, colors } = col.colorScale;
  for (let i = 0; i < thresholds.length; i++) {
    if (n < thresholds[i]) return colors[i];
  }
  return colors[thresholds.length];
}

export function renderTable(
  columns: TableColumn[],
  rows: Record<string, unknown>[],
  options?: TableOptions,
): string {
  const opts = resolve(options);
  const width = opts.width;
  const padding = 14;
  const titleHeight = opts.title ? 30 : 0;
  const subtitleHeight = opts.subtitle ? 20 : 0;
  const headerTop = titleHeight + subtitleHeight + (opts.title || opts.subtitle ? 12 : 0);
  const headerHeight = opts.rowHeight;

  const truncated = rows.length > opts.maxRows;
  const visible = truncated ? rows.slice(0, opts.maxRows) : rows;
  const truncatedNote = truncated ? `and ${rows.length - opts.maxRows} more…` : null;

  const bodyTop = headerTop + headerHeight;
  const bodyRows = visible.length + (truncatedNote ? 1 : 0);
  const bodyHeight = bodyRows * opts.rowHeight;
  const footerHeight = opts.footerRow ? opts.rowHeight + 2 : 0;
  const totalHeight = bodyTop + bodyHeight + footerHeight + 8;

  // Compute column widths
  const totalWeight = columns.reduce((s, c) => s + (c.width ?? 1), 0);
  const colXs: number[] = [];
  const colWs: number[] = [];
  let cursor = 0;
  for (const c of columns) {
    const w = ((c.width ?? 1) / totalWeight) * width;
    colXs.push(cursor);
    colWs.push(w);
    cursor += w;
  }

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${totalHeight}" fill="${ARCHERA_COLORS.white}"/>`);

  if (opts.title) {
    parts.push(
      `<text x="${padding}" y="22" font-size="18" font-weight="700" fill="${ARCHERA_COLORS.dark}">${escapeXml(opts.title)}</text>`,
    );
  }
  if (opts.subtitle) {
    parts.push(
      `<text x="${padding}" y="${titleHeight + 16}" font-size="12" fill="${ARCHERA_COLORS.textMuted}">${escapeXml(opts.subtitle)}</text>`,
    );
  }

  // Header
  parts.push(
    `<rect x="0" y="${headerTop}" width="${width}" height="${headerHeight}" fill="${opts.headerBg}"/>`,
  );
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const align = col.align ?? "left";
    const x = textX(colXs[i], colWs[i], align, padding);
    const anchor = align === "right" ? "end" : align === "center" ? "middle" : "start";
    parts.push(
      `<text x="${x}" y="${headerTop + headerHeight / 2 + 4}" font-size="${opts.fontSize}" font-weight="600" fill="${opts.headerFg}" text-anchor="${anchor}">${escapeXml(col.label)}</text>`,
    );
  }

  // Body rows
  for (let r = 0; r < visible.length; r++) {
    const row = visible[r];
    const y = bodyTop + r * opts.rowHeight;
    const tint = opts.rowTints?.[r];
    if (tint) {
      parts.push(`<rect x="0" y="${y}" width="${width}" height="${opts.rowHeight}" fill="${tint}"/>`);
    } else if (r % 2 === 1) {
      parts.push(`<rect x="0" y="${y}" width="${width}" height="${opts.rowHeight}" fill="${opts.altRowBg}"/>`);
    }
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const raw = row[col.key];
      const formatted = formatValue(raw, col.format);
      const align = col.align ?? "left";
      const anchor = align === "right" ? "end" : align === "center" ? "middle" : "start";
      const x = textX(colXs[i], colWs[i], align, padding);

      const tagColor = pickCellColor(col, raw);
      if (tagColor) {
        // colored dot indicator
        const dotR = 4;
        const dotX = align === "right" ? x - measureText(formatted, opts.fontSize) - dotR - 6 : x - dotR - 6;
        const dotXFinal = align === "left" ? colXs[i] + padding - 2 : dotX;
        parts.push(
          `<circle cx="${dotXFinal}" cy="${y + opts.rowHeight / 2}" r="${dotR}" fill="${tagColor}"/>`,
        );
      }

      parts.push(
        `<text x="${tagColor && align === "left" ? x + 12 : x}" y="${y + opts.rowHeight / 2 + 4}" font-size="${opts.fontSize}" fill="${ARCHERA_COLORS.dark}" text-anchor="${anchor}">${escapeXml(formatted)}</text>`,
      );
    }
  }

  if (truncatedNote) {
    const y = bodyTop + visible.length * opts.rowHeight;
    parts.push(
      `<text x="${width / 2}" y="${y + opts.rowHeight / 2 + 4}" font-size="${opts.fontSize}" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle" font-style="italic">${escapeXml(truncatedNote)}</text>`,
    );
  }

  // Footer
  if (opts.footerRow) {
    const y = bodyTop + bodyHeight + 2;
    parts.push(
      `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="${opts.accentColor}" stroke-width="2"/>`,
    );
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const value = opts.footerRow[col.key];
      if (value === undefined) continue;
      const align = col.align ?? "left";
      const anchor = align === "right" ? "end" : align === "center" ? "middle" : "start";
      const x = textX(colXs[i], colWs[i], align, padding);
      parts.push(
        `<text x="${x}" y="${y + opts.rowHeight / 2 + 4}" font-size="${opts.fontSize}" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="${anchor}">${escapeXml(value)}</text>`,
      );
    }
  }

  parts.push(`</svg>`);
  return parts.join("");
}

function textX(colX: number, colW: number, align: "left" | "right" | "center", padding: number): number {
  switch (align) {
    case "right":
      return colX + colW - padding;
    case "center":
      return colX + colW / 2;
    default:
      return colX + padding;
  }
}

// Rough text width approximation for layout decisions (not perfect, but good enough).
function measureText(s: string, fontSize: number): number {
  return s.length * fontSize * 0.55;
}
