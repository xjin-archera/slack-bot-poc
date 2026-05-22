import { ARCHERA_COLORS, CHART_PALETTE, pickColor } from "./colors";
import {
  escapeXml,
  formatCurrency,
  formatNumber,
  formatPercent,
  formatShortDate,
} from "./format";

type ValueFormat = "currency" | "percent" | "number";

function fmt(n: number, kind?: ValueFormat): string {
  switch (kind) {
    case "currency":
      return formatCurrency(n, { compact: true });
    case "percent":
      return formatPercent(n);
    default:
      return formatNumber(n);
  }
}

interface AxisInfo {
  min: number;
  max: number;
  ticks: number[];
}

function niceAxis(min: number, max: number, tickTarget = 5): AxisInfo {
  if (min === max) {
    if (max === 0) return { min: 0, max: 1, ticks: [0, 0.5, 1] };
    const pad = Math.abs(max) * 0.2;
    min = min - pad;
    max = max + pad;
  }
  // Ensure 0 baseline if all positive
  if (min > 0) min = 0;
  const range = max - min;
  const rawStep = range / tickTarget;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let step: number;
  if (norm < 1.5) step = mag;
  else if (norm < 3) step = 2 * mag;
  else if (norm < 7) step = 5 * mag;
  else step = 10 * mag;
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step / 2; v += step) {
    ticks.push(Number(v.toFixed(10)));
  }
  return { min: niceMin, max: niceMax, ticks };
}

/* ---------------------------------- Line ---------------------------------- */

export interface LineChartSeries {
  label: string;
  data: { x: string; y: number }[];
  color?: string;
}

export interface LineChartOptions {
  title?: string;
  width?: number;
  height?: number;
  yLabel?: string;
  yFormat?: ValueFormat;
  showDots?: boolean;
  showArea?: boolean;
}

export function renderLineChart(series: LineChartSeries[], options?: LineChartOptions): string {
  const width = options?.width ?? 760;
  const height = options?.height ?? 380;
  const title = options?.title;
  const yFormat = options?.yFormat;
  const showDots = options?.showDots ?? true;
  const showArea = options?.showArea ?? false;

  const m = { top: title ? 50 : 24, right: 24, bottom: 50, left: 70 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;

  // X labels from first series (assume aligned)
  const xLabels = series[0]?.data.map((d) => d.x) ?? [];
  const n = xLabels.length;

  // Y range
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const s of series) {
    for (const d of s.data) {
      if (d.y < yMin) yMin = d.y;
      if (d.y > yMax) yMax = d.y;
    }
  }
  if (!Number.isFinite(yMin)) {
    yMin = 0;
    yMax = 1;
  }
  const yAxis = niceAxis(yMin, yMax);
  const yScale = (v: number) =>
    m.top + plotH - ((v - yAxis.min) / (yAxis.max - yAxis.min || 1)) * plotH;
  const xScale = (i: number) => m.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${ARCHERA_COLORS.white}"/>`);

  if (title) {
    parts.push(
      `<text x="${width / 2}" y="26" font-size="15" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(title)}</text>`,
    );
  }

  // Y gridlines + labels
  for (const t of yAxis.ticks) {
    const y = yScale(t);
    parts.push(
      `<line x1="${m.left}" y1="${y}" x2="${m.left + plotW}" y2="${y}" stroke="${ARCHERA_COLORS.grid}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${m.left - 8}" y="${y + 4}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" text-anchor="end">${escapeXml(fmt(t, yFormat))}</text>`,
    );
  }

  // X labels (sparsified)
  const maxLabels = 8;
  const step = Math.max(1, Math.ceil(n / maxLabels));
  for (let i = 0; i < n; i += step) {
    const x = xScale(i);
    parts.push(
      `<text x="${x}" y="${m.top + plotH + 18}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle">${escapeXml(formatShortDate(xLabels[i]))}</text>`,
    );
  }

  // Series
  for (let si = 0; si < series.length; si++) {
    const s = series[si];
    const color = s.color ?? pickColor(si);
    const points = s.data.map((d, i) => `${xScale(i)},${yScale(d.y)}`);
    if (showArea && points.length > 1) {
      const areaPath = [
        `M ${m.left},${m.top + plotH}`,
        ...points.map((p) => `L ${p}`),
        `L ${m.left + plotW},${m.top + plotH}`,
        "Z",
      ].join(" ");
      parts.push(`<path d="${areaPath}" fill="${color}" fill-opacity="0.12"/>`);
    }
    if (points.length > 1) {
      parts.push(
        `<polyline points="${points.join(" ")}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
    }
    if (showDots) {
      for (let i = 0; i < s.data.length; i++) {
        parts.push(
          `<circle cx="${xScale(i)}" cy="${yScale(s.data[i].y)}" r="3" fill="${color}"/>`,
        );
      }
    }
  }

  // Legend
  if (series.length > 1) {
    let legendX = m.left;
    const legendY = height - 14;
    for (let si = 0; si < series.length; si++) {
      const color = series[si].color ?? pickColor(si);
      const label = series[si].label;
      parts.push(`<rect x="${legendX}" y="${legendY - 8}" width="10" height="10" fill="${color}" rx="2"/>`);
      parts.push(
        `<text x="${legendX + 14}" y="${legendY + 1}" font-size="11" fill="${ARCHERA_COLORS.dark}">${escapeXml(label)}</text>`,
      );
      legendX += 22 + label.length * 6.5;
    }
  }

  if (options?.yLabel) {
    parts.push(
      `<text x="14" y="${m.top + plotH / 2}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" transform="rotate(-90 14 ${m.top + plotH / 2})" text-anchor="middle">${escapeXml(options.yLabel)}</text>`,
    );
  }

  parts.push(`</svg>`);
  return parts.join("");
}

/* ---------------------------------- Bar ----------------------------------- */

export interface BarChartDatum {
  label: string;
  value: number;
  color?: string;
}

export interface BarChartOptions {
  title?: string;
  width?: number;
  height?: number;
  yFormat?: ValueFormat;
  horizontal?: boolean;
  highlightIndex?: number;
}

export function renderBarChart(data: BarChartDatum[], options?: BarChartOptions): string {
  const horizontal = options?.horizontal ?? false;
  const width = options?.width ?? (horizontal ? 760 : 720);
  const height = options?.height ?? (horizontal ? Math.max(220, 36 * data.length + 90) : 360);
  const title = options?.title;
  const yFormat = options?.yFormat;

  const m = horizontal
    ? { top: title ? 50 : 24, right: 80, bottom: 30, left: 180 }
    : { top: title ? 50 : 24, right: 24, bottom: 70, left: 70 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;

  const max = Math.max(...data.map((d) => d.value), 0);
  const min = Math.min(...data.map((d) => d.value), 0);
  const axis = niceAxis(min, max);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${ARCHERA_COLORS.white}"/>`);
  if (title) {
    parts.push(
      `<text x="${width / 2}" y="26" font-size="15" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(title)}</text>`,
    );
  }

  if (horizontal) {
    const xScale = (v: number) =>
      m.left + ((v - axis.min) / (axis.max - axis.min || 1)) * plotW;
    // Axis ticks
    for (const t of axis.ticks) {
      const x = xScale(t);
      parts.push(
        `<line x1="${x}" y1="${m.top}" x2="${x}" y2="${m.top + plotH}" stroke="${ARCHERA_COLORS.grid}" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="${x}" y="${m.top + plotH + 18}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle">${escapeXml(fmt(t, yFormat))}</text>`,
      );
    }
    const bandH = plotH / data.length;
    const barH = Math.min(28, bandH * 0.7);
    for (let i = 0; i < data.length; i++) {
      const d = data[i];
      const yMid = m.top + i * bandH + bandH / 2;
      const y = yMid - barH / 2;
      const x0 = xScale(0);
      const x1 = xScale(d.value);
      const color =
        options?.highlightIndex === i ? ARCHERA_COLORS.purple : d.color ?? pickColor(i);
      parts.push(
        `<rect x="${Math.min(x0, x1)}" y="${y}" width="${Math.abs(x1 - x0)}" height="${barH}" fill="${color}" rx="3"/>`,
      );
      parts.push(
        `<text x="${m.left - 10}" y="${yMid + 4}" font-size="12" fill="${ARCHERA_COLORS.dark}" text-anchor="end">${escapeXml(d.label)}</text>`,
      );
      parts.push(
        `<text x="${x1 + 6}" y="${yMid + 4}" font-size="11" fill="${ARCHERA_COLORS.textMuted}">${escapeXml(fmt(d.value, yFormat))}</text>`,
      );
    }
  } else {
    const yScale = (v: number) =>
      m.top + plotH - ((v - axis.min) / (axis.max - axis.min || 1)) * plotH;
    for (const t of axis.ticks) {
      const y = yScale(t);
      parts.push(
        `<line x1="${m.left}" y1="${y}" x2="${m.left + plotW}" y2="${y}" stroke="${ARCHERA_COLORS.grid}" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="${m.left - 8}" y="${y + 4}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" text-anchor="end">${escapeXml(fmt(t, yFormat))}</text>`,
      );
    }
    const bandW = plotW / data.length;
    const barW = Math.min(60, bandW * 0.7);
    for (let i = 0; i < data.length; i++) {
      const d = data[i];
      const xMid = m.left + i * bandW + bandW / 2;
      const x = xMid - barW / 2;
      const y0 = yScale(0);
      const y1 = yScale(d.value);
      const color =
        options?.highlightIndex === i ? ARCHERA_COLORS.purple : d.color ?? pickColor(i);
      parts.push(
        `<rect x="${x}" y="${Math.min(y0, y1)}" width="${barW}" height="${Math.abs(y1 - y0)}" fill="${color}" rx="3"/>`,
      );
      parts.push(
        `<text x="${xMid}" y="${m.top + plotH + 18}" font-size="11" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle">${escapeXml(truncate(d.label, 14))}</text>`,
      );
      parts.push(
        `<text x="${xMid}" y="${Math.min(y0, y1) - 6}" font-size="11" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(fmt(d.value, yFormat))}</text>`,
      );
    }
  }

  parts.push(`</svg>`);
  return parts.join("");
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/* --------------------------------- Donut ---------------------------------- */

export interface DonutSlice {
  label: string;
  value: number;
  color?: string;
}

export interface DonutOptions {
  title?: string;
  size?: number;
  centerLabel?: string;
  centerSubLabel?: string;
}

export function renderDonutChart(slices: DonutSlice[], options?: DonutOptions): string {
  const size = options?.size ?? 320;
  const title = options?.title;
  const titleH = title ? 36 : 16;
  const legendW = 220;
  const width = size + legendW;
  const height = Math.max(size + titleH + 16, 60 + slices.length * 22);

  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  const cx = size / 2;
  const cy = titleH + size / 2;
  const r = size / 2 - 16;
  const innerR = r * 0.6;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${ARCHERA_COLORS.white}"/>`);
  if (title) {
    parts.push(
      `<text x="${size / 2}" y="22" font-size="15" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(title)}</text>`,
    );
  }

  let startAngle = -Math.PI / 2;
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const frac = Math.max(0, s.value) / total;
    const endAngle = startAngle + frac * Math.PI * 2;
    const color = s.color ?? pickColor(i);
    const large = frac > 0.5 ? 1 : 0;
    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    const xi1 = cx + innerR * Math.cos(endAngle);
    const yi1 = cy + innerR * Math.sin(endAngle);
    const xi2 = cx + innerR * Math.cos(startAngle);
    const yi2 = cy + innerR * Math.sin(startAngle);
    const path = [
      `M ${x1} ${y1}`,
      `A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`,
      `L ${xi1} ${yi1}`,
      `A ${innerR} ${innerR} 0 ${large} 0 ${xi2} ${yi2}`,
      "Z",
    ].join(" ");
    parts.push(`<path d="${path}" fill="${color}"/>`);
    startAngle = endAngle;
  }

  if (options?.centerLabel) {
    parts.push(
      `<text x="${cx}" y="${cy - 2}" font-size="18" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(options.centerLabel)}</text>`,
    );
  }
  if (options?.centerSubLabel) {
    parts.push(
      `<text x="${cx}" y="${cy + 18}" font-size="12" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle">${escapeXml(options.centerSubLabel)}</text>`,
    );
  }

  // Legend
  const legendX = size + 8;
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const color = s.color ?? pickColor(i);
    const y = titleH + 12 + i * 22;
    const pct = ((Math.max(0, s.value) / total) * 100).toFixed(1);
    parts.push(`<rect x="${legendX}" y="${y}" width="12" height="12" fill="${color}" rx="2"/>`);
    parts.push(
      `<text x="${legendX + 18}" y="${y + 10}" font-size="12" fill="${ARCHERA_COLORS.dark}">${escapeXml(truncate(s.label, 22))} <tspan fill="${ARCHERA_COLORS.textMuted}">${pct}%</tspan></text>`,
    );
  }

  parts.push(`</svg>`);
  return parts.join("");
}

/* --------------------------------- Gauge ---------------------------------- */

export interface GaugeOptions {
  label?: string;
  max?: number;
  format?: "percent" | "currency" | "number";
  thresholds?: { value: number; color: string }[];
  size?: number;
}

export function renderGauge(value: number, options?: GaugeOptions): string {
  const size = options?.size ?? 220;
  const width = size;
  const height = size * 0.7 + 30;
  const max = options?.max ?? 1;
  const ratio = Math.max(0, Math.min(1, value / max));
  const cx = size / 2;
  const cy = size * 0.58;
  const r = size / 2 - 18;

  const fmtKind = options?.format ?? "percent";
  const valueLabel =
    fmtKind === "currency"
      ? formatCurrency(value, { compact: true })
      : fmtKind === "number"
        ? formatNumber(value)
        : formatPercent(value / (fmtKind === "percent" && max === 1 ? 1 : max));

  // pick color from thresholds (sorted ascending by value)
  const thresholds = (options?.thresholds ?? [
    { value: 0.5, color: ARCHERA_COLORS.red },
    { value: 0.8, color: ARCHERA_COLORS.yellow },
    { value: 1.01, color: ARCHERA_COLORS.green },
  ]).slice().sort((a, b) => a.value - b.value);
  let arcColor = thresholds[thresholds.length - 1].color;
  for (const t of thresholds) {
    if (ratio < t.value) {
      arcColor = t.color;
      break;
    }
  }

  const startAngle = Math.PI;
  const endAngle = Math.PI + ratio * Math.PI;
  const bgEnd = 2 * Math.PI;

  const arc = (a0: number, a1: number) => {
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
  };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${ARCHERA_COLORS.white}"/>`);
  parts.push(
    `<path d="${arc(startAngle, bgEnd)}" stroke="${ARCHERA_COLORS.grid}" stroke-width="18" fill="none" stroke-linecap="round"/>`,
  );
  if (ratio > 0) {
    parts.push(
      `<path d="${arc(startAngle, endAngle)}" stroke="${arcColor}" stroke-width="18" fill="none" stroke-linecap="round"/>`,
    );
  }
  parts.push(
    `<text x="${cx}" y="${cy + 4}" font-size="26" font-weight="700" fill="${ARCHERA_COLORS.dark}" text-anchor="middle">${escapeXml(valueLabel)}</text>`,
  );
  if (options?.label) {
    parts.push(
      `<text x="${cx}" y="${cy + 30}" font-size="13" fill="${ARCHERA_COLORS.textMuted}" text-anchor="middle">${escapeXml(options.label)}</text>`,
    );
  }
  parts.push(`</svg>`);
  return parts.join("");
}

export { CHART_PALETTE };
