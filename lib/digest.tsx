/** @jsxImportSource chat */
import { Actions, Button, Card, CardText, Divider, Section } from "chat";
import type { Thread } from "chat";
import type { ConnectedMcp } from "./archera/mcp";
import { renderLineChart } from "./renderers/charts";
import { postSvg } from "./chart-tool";
import { ARCHERA_COLORS } from "./renderers/colors";
import { formatCurrency, formatDate, formatPercent } from "./renderers/format";

type AnyThread = Thread<unknown, unknown>;

/**
 * Call an MCP tool from the connected tool record and unwrap the result.
 * MCP results land as `{ content: [...] }`; we look for the first JSON-y payload.
 */
async function callTool(
  mcp: ConnectedMcp,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const tool = mcp.tools[name];
  if (!tool) throw new Error(`MCP tool not available: ${name}`);
  const raw = await mcp.client.callTool({ name, arguments: args });
  void tool;
  return extractToolResult(raw);
}

function extractToolResult(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as { content?: unknown; structuredContent?: unknown };
  if (r.structuredContent) return r.structuredContent;
  if (Array.isArray(r.content)) {
    for (const part of r.content as Array<{ type?: string; text?: string; data?: unknown }>) {
      if (part?.type === "text" && typeof part.text === "string") {
        try {
          return JSON.parse(part.text);
        } catch {
          return part.text;
        }
      }
      if (part?.data) return part.data;
    }
  }
  return raw;
}

interface Overview {
  net_savings_monthly?: number;
  coverage?: number;
  utilization?: number;
  missed_savings_monthly?: number;
  recommended_actions?: Array<{ title?: string; description?: string }>;
}

interface CommitmentsSummary {
  total_count?: number;
  expiring_30d_count?: number;
  by_term?: Record<string, number>;
}

interface DailyPoint {
  date: string;
  value?: number;
  savings?: number;
  coverage?: number;
}

interface DigestInputs {
  provider: string;
  overview?: Overview;
  summary?: CommitmentsSummary;
  dailySavings?: DailyPoint[];
  dailyCoverage?: DailyPoint[];
}

export async function fetchDigest(mcp: ConnectedMcp, provider: string): Promise<DigestInputs> {
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 86_400_000);
  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);

  const safe = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (err) {
      console.warn("[digest] tool call failed", err);
      return undefined;
    }
  };

  const [overview, summary, dailySavings, dailyCoverage] = await Promise.all([
    safe(() => callTool(mcp, "overview", { provider }) as Promise<Overview>),
    safe(() => callTool(mcp, "commitments_summary", { provider }) as Promise<CommitmentsSummary>),
    safe(
      () =>
        callTool(mcp, "daily_savings", {
          provider,
          start_date: startStr,
          end_date: endStr,
        }) as Promise<DailyPoint[]>,
    ),
    safe(
      () =>
        callTool(mcp, "daily_coverage", {
          provider,
          start_date: startStr,
          end_date: endStr,
        }) as Promise<DailyPoint[]>,
    ),
  ]);

  return { provider, overview, summary, dailySavings, dailyCoverage };
}

export async function postDigest(thread: AnyThread, inputs: DigestInputs): Promise<void> {
  const { provider, overview, summary, dailySavings, dailyCoverage } = inputs;
  const today = new Date();

  // Compose 7-day trend chart (savings as area + coverage as line, dual-y is hard in SVG,
  // so just plot savings; coverage gets its own line below if available).
  const savingsSeries = dailySavings
    ? dailySavings.map((p) => ({ x: p.date, y: p.savings ?? p.value ?? 0 }))
    : [];
  const coverageSeries = dailyCoverage
    ? dailyCoverage.map((p) => ({ x: p.date, y: p.coverage ?? p.value ?? 0 }))
    : [];

  if (savingsSeries.length > 0) {
    const svg = renderLineChart(
      [{ label: "Net savings / day", data: savingsSeries, color: ARCHERA_COLORS.green }],
      { title: "Net savings — last 7 days", yFormat: "currency", showArea: true },
    );
    await postSvg(thread, { svg, filename: "digest-savings.svg" });
  }
  if (coverageSeries.length > 0) {
    const svg = renderLineChart(
      [{ label: "Coverage", data: coverageSeries, color: ARCHERA_COLORS.purple }],
      { title: "Coverage — last 7 days", yFormat: "percent" },
    );
    await postSvg(thread, { svg, filename: "digest-coverage.svg" });
  }

  const metricsLine = [
    overview?.net_savings_monthly !== undefined
      ? `*Savings:* ${formatCurrency(overview.net_savings_monthly)}/mo`
      : null,
    overview?.coverage !== undefined ? `*Coverage:* ${formatPercent(overview.coverage)}` : null,
    overview?.utilization !== undefined
      ? `*Utilization:* ${formatPercent(overview.utilization)}`
      : null,
  ]
    .filter(Boolean)
    .join("  |  ");

  const riskLine = [
    overview?.missed_savings_monthly !== undefined
      ? `*Missed savings:* ${formatCurrency(overview.missed_savings_monthly)}/mo available`
      : null,
    summary?.expiring_30d_count !== undefined
      ? `*Expiring (30d):* ${summary.expiring_30d_count} commitments`
      : null,
  ]
    .filter(Boolean)
    .join("  |  ");

  const actions = (overview?.recommended_actions ?? []).slice(0, 3);
  const actionsText =
    actions.length > 0
      ? actions
          .map((a, i) => `${i + 1}. *${a.title ?? "Action"}* — ${a.description ?? ""}`.trim())
          .join("\n")
      : "_No recommended actions right now._";

  await thread.post(
    <Card
      title={`Daily Archera Digest — ${formatDate(today)}`}
      subtitle={`Provider: ${provider.toUpperCase()}`}
    >
      {metricsLine ? <Section>{metricsLine}</Section> : null}
      {riskLine ? <Section>{riskLine}</Section> : null}
      <Divider />
      <Section>{`*Top recommended actions*\n${actionsText}`}</Section>
      <Divider />
      <CardText>{"Quick actions"}</CardText>
      <Actions>
        <Button id="archera.digest.plans" value={provider}>Show plan options</Button>
        <Button id="archera.digest.expiring" value={provider}>Show expiring</Button>
        <Button id="archera.digest.costs" value={provider}>Show cost breakdown</Button>
      </Actions>
    </Card>,
  );
}

/* -------------------------- Scheduling (in-memory) ------------------------ */

export interface DigestSchedule {
  channelId: string;
  cron: string;
  provider: string;
}

const SCHEDULE_KEY = "archera:digest:schedules";

/**
 * Persist a digest schedule to Redis (under the bot's state). The bot wires this up at startup.
 * Note: this stores intent only — actually firing the cron requires a separate scheduler/runtime.
 */
export async function scheduleDigest(
  redis: { get: (k: string) => Promise<string | null>; set: (k: string, v: string) => Promise<unknown> },
  schedule: DigestSchedule,
): Promise<void> {
  const existing = await redis.get(SCHEDULE_KEY);
  const list: DigestSchedule[] = existing ? JSON.parse(existing) : [];
  const filtered = list.filter((s) => s.channelId !== schedule.channelId);
  filtered.push(schedule);
  await redis.set(SCHEDULE_KEY, JSON.stringify(filtered));
}

export async function listDigestSchedules(
  redis: { get: (k: string) => Promise<string | null> },
): Promise<DigestSchedule[]> {
  const existing = await redis.get(SCHEDULE_KEY);
  return existing ? JSON.parse(existing) : [];
}
