/** @jsxImportSource chat */
import { Actions, Button, Card, CardText, Divider, Section } from "chat";
import type { Thread } from "chat";
import { renderTable, type TableColumn } from "../renderers/table";
import { postSvg } from "../chart-tool";
import { ARCHERA_COLORS } from "../renderers/colors";
import { daysUntil, formatCurrency } from "../renderers/format";

type AnyThread = Thread<unknown, unknown>;

export interface ExpiringCommitment {
  id?: string;
  display_name?: string;
  name?: string;
  type?: string;
  contract_term?: string;
  end_date?: string;
  monthly_net_savings?: number;
  utilization?: number;
}

const COLUMNS: TableColumn[] = [
  { key: "display_name", label: "Commitment", align: "left", width: 1.6 },
  { key: "type", label: "Type", align: "left", width: 1.1 },
  { key: "contract_term", label: "Term", align: "left" },
  {
    key: "end_date",
    label: "Ends On",
    align: "right",
    format: "date",
    colorScale: {
      // Used via daysRemaining sidecar — see preprocessing below
      thresholds: [14, 30],
      colors: [ARCHERA_COLORS.red, ARCHERA_COLORS.yellow, ARCHERA_COLORS.gray],
    },
  },
  { key: "monthly_net_savings", label: "Net Savings / mo", align: "right", format: "currency" },
  {
    key: "utilization",
    label: "Utilization",
    align: "right",
    format: "percent",
    colorScale: {
      thresholds: [0.5, 0.8],
      colors: [ARCHERA_COLORS.red, ARCHERA_COLORS.yellow, ARCHERA_COLORS.green],
    },
  },
];

export async function postExpiringCommitments(
  thread: AnyThread,
  provider: string,
  windowDays: number,
  commitments: ExpiringCommitment[],
): Promise<void> {
  // Inject a numeric "ends_in" sidecar field so colorScale on end_date works numerically.
  const rows = commitments.map((c) => {
    const remaining = c.end_date ? daysUntil(c.end_date) : NaN;
    return {
      ...c,
      display_name: c.display_name ?? c.name ?? "—",
      // For the color dot on end_date, push a numeric replacement via separate key
      end_date_days: remaining,
    };
  });

  // Replace the colorScale source on the end_date column by giving the renderer a numeric col.
  const columns = COLUMNS.map((c) =>
    c.key === "end_date"
      ? { ...c, key: "end_date", colorScale: c.colorScale }
      : c,
  );

  const totalSavings = commitments.reduce((s, c) => s + (c.monthly_net_savings ?? 0), 0);

  const svg = renderTable(columns, rows as unknown as Record<string, unknown>[], {
    title: `${provider.toUpperCase()} — Commitments expiring in ${windowDays} days`,
    subtitle: `${commitments.length} commitments  ·  ${formatCurrency(totalSavings)}/mo in savings at risk`,
    footerRow: {
      display_name: "TOTAL",
      monthly_net_savings: formatCurrency(totalSavings),
    },
  });
  await postSvg(thread, { svg, filename: "expiring.svg" });

  await thread.post(
    <Card title={`Expiring soon — ${provider.toUpperCase()}`}>
      <CardText>
        {commitments.length === 0
          ? `No commitments expire in the next ${windowDays} days.`
          : `*${commitments.length}* commitments expire in the next *${windowDays}* days, representing *${formatCurrency(totalSavings)}/mo* in savings at risk.`}
      </CardText>
      {commitments.length > 0 ? (
        <>
          <Divider />
          <Section>{"Want me to draft a renewal plan from these?"}</Section>
          <Actions>
            <Button id="archera.expiring.renew" value={provider}>Create renewal plan</Button>
          </Actions>
        </>
      ) : null}
    </Card>,
  );
}
