import { tool } from "ai";
import { z } from "zod";
import type { Thread } from "chat";
import {
  renderBarChart,
  renderDonutChart,
  renderGauge,
  renderLineChart,
  type BarChartDatum,
  type DonutSlice,
  type LineChartSeries,
} from "./renderers/charts";
import { renderTable, type TableColumn } from "./renderers/table";

type AnyThread = Thread<unknown, unknown>;

interface PostSvgOptions {
  svg: string;
  filename: string;
  caption?: string;
}

async function postSvg(thread: AnyThread, opts: PostSvgOptions): Promise<{ posted: true; filename: string }> {
  const filename = opts.filename.endsWith(".svg") ? opts.filename : `${opts.filename}.svg`;
  const data = Buffer.from(opts.svg, "utf8");
  await thread.post({
    markdown: opts.caption ?? " ",
    files: [{ data, filename, mimeType: "image/svg+xml" }],
  });
  return { posted: true, filename };
}

/**
 * Build the visualization tool set bound to a specific thread.
 * Returns a record of tools that can be merged into the agent's tools.
 */
export function buildChartTools(thread: AnyThread) {
  const renderChart = tool({
    description:
      "Post an arbitrary SVG image to the current Slack thread. Use only when none of the higher-level chart tools fit.",
    inputSchema: z.object({
      svg: z.string().describe("A complete <svg>...</svg> document."),
      filename: z.string().default("chart.svg"),
      caption: z.string().optional().describe("Optional text caption posted with the image."),
    }),
    execute: async ({ svg, filename, caption }) => postSvg(thread, { svg, filename, caption }),
  });

  const renderTableTool = tool({
    description:
      "Render structured tabular data as a styled image table and post it to the thread. Prefer this over text tables.",
    inputSchema: z.object({
      title: z.string().optional(),
      subtitle: z.string().optional(),
      caption: z.string().optional(),
      filename: z.string().default("table.svg"),
      columns: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          align: z.enum(["left", "right", "center"]).optional(),
          format: z.enum(["currency", "percent", "number", "date", "text"]).optional(),
          width: z.number().optional(),
        }),
      ),
      rows: z.array(z.record(z.string(), z.unknown())),
      footerRow: z.record(z.string(), z.string()).optional(),
    }),
    execute: async ({ title, subtitle, caption, filename, columns, rows, footerRow }) => {
      const svg = renderTable(columns as TableColumn[], rows, {
        title,
        subtitle,
        footerRow,
      });
      return postSvg(thread, { svg, filename, caption });
    },
  });

  const renderLine = tool({
    description:
      "Render a line chart of one or more time series (savings, coverage, cost trends) and post it.",
    inputSchema: z.object({
      title: z.string().optional(),
      caption: z.string().optional(),
      filename: z.string().default("line.svg"),
      yFormat: z.enum(["currency", "percent", "number"]).optional(),
      yLabel: z.string().optional(),
      showArea: z.boolean().optional(),
      series: z.array(
        z.object({
          label: z.string(),
          color: z.string().optional(),
          data: z.array(z.object({ x: z.string(), y: z.number() })),
        }),
      ),
    }),
    execute: async ({ title, caption, filename, yFormat, yLabel, showArea, series }) => {
      const svg = renderLineChart(series as LineChartSeries[], { title, yFormat, yLabel, showArea });
      return postSvg(thread, { svg, filename, caption });
    },
  });

  const renderBar = tool({
    description:
      "Render a bar chart (vertical or horizontal). Good for cost-by-service, savings-by-type, counts-by-term.",
    inputSchema: z.object({
      title: z.string().optional(),
      caption: z.string().optional(),
      filename: z.string().default("bar.svg"),
      yFormat: z.enum(["currency", "percent", "number"]).optional(),
      horizontal: z.boolean().optional(),
      data: z.array(
        z.object({
          label: z.string(),
          value: z.number(),
          color: z.string().optional(),
        }),
      ),
    }),
    execute: async ({ title, caption, filename, yFormat, horizontal, data }) => {
      const svg = renderBarChart(data as BarChartDatum[], { title, yFormat, horizontal });
      return postSvg(thread, { svg, filename, caption });
    },
  });

  const renderDonut = tool({
    description:
      "Render a donut chart for compositional breakdowns (by term, by pricing type, by provider).",
    inputSchema: z.object({
      title: z.string().optional(),
      caption: z.string().optional(),
      filename: z.string().default("donut.svg"),
      centerLabel: z.string().optional(),
      centerSubLabel: z.string().optional(),
      slices: z.array(
        z.object({
          label: z.string(),
          value: z.number(),
          color: z.string().optional(),
        }),
      ),
    }),
    execute: async ({ title, caption, filename, centerLabel, centerSubLabel, slices }) => {
      const svg = renderDonutChart(slices as DonutSlice[], { title, centerLabel, centerSubLabel });
      return postSvg(thread, { svg, filename, caption });
    },
  });

  const renderGaugeTool = tool({
    description: "Render a single-metric gauge (coverage, utilization, savings rate).",
    inputSchema: z.object({
      value: z.number(),
      max: z.number().optional(),
      label: z.string().optional(),
      format: z.enum(["percent", "currency", "number"]).optional(),
      caption: z.string().optional(),
      filename: z.string().default("gauge.svg"),
    }),
    execute: async ({ value, max, label, format, caption, filename }) => {
      const svg = renderGauge(value, { max, label, format });
      return postSvg(thread, { svg, filename, caption });
    },
  });

  return {
    render_chart: renderChart,
    render_table: renderTableTool,
    render_line_chart: renderLine,
    render_bar_chart: renderBar,
    render_donut_chart: renderDonut,
    render_gauge: renderGaugeTool,
  };
}

export { postSvg };
