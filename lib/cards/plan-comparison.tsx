/** @jsxImportSource chat */
import { Actions, Button, Card, CardText, Divider, Section } from "chat";
import type { Thread } from "chat";
import { renderTable, type TableColumn } from "../renderers/table";
import { postSvg } from "../chart-tool";
import { formatCurrency, formatPercent } from "../renderers/format";

type AnyThread = Thread<unknown, unknown>;

export interface CommitmentPlan {
  id?: string;
  name: string;
  contract_term?: string;
  monthly_net_savings?: number;
  monthly_cost?: number;
  upfront_cost?: number;
  breakeven_days?: number;
  coverage_current?: number;
  coverage_projected?: number;
}

const COLUMNS: TableColumn[] = [
  { key: "name", label: "Plan", align: "left", width: 1.4 },
  { key: "contract_term", label: "Term", align: "left" },
  { key: "monthly_net_savings", label: "Net Savings / mo", align: "right", format: "currency" },
  { key: "monthly_cost", label: "Cost / mo", align: "right", format: "currency" },
  { key: "upfront_cost", label: "Upfront", align: "right", format: "currency" },
  { key: "breakeven_days", label: "Breakeven (d)", align: "right", format: "number" },
  { key: "coverage_projected", label: "Coverage", align: "right", format: "percent" },
];

/**
 * Render plan comparison: posts an SVG table + a Block Kit card with action buttons.
 */
export async function postPlanComparison(
  thread: AnyThread,
  provider: string,
  plans: CommitmentPlan[],
): Promise<void> {
  const svg = renderTable(COLUMNS, plans as unknown as Record<string, unknown>[], {
    title: `Commitment Plan Options — ${provider.toUpperCase()}`,
    subtitle: "Net savings, cost, and coverage at 730 monthly hours.",
  });
  await postSvg(thread, { svg, filename: "plan-comparison.svg" });

  const top = plans[0];
  const summary = top
    ? `*${top.name}* saves *${formatCurrency(top.monthly_net_savings ?? 0)}/mo* on a ${top.contract_term ?? "n/a"} term` +
      (top.coverage_projected
        ? ` and lifts projected coverage to *${formatPercent(top.coverage_projected)}*.`
        : ".")
    : "No plans available.";

  await thread.post(
    <Card title={`Commitment plans — ${provider.toUpperCase()}`}>
      <CardText>{summary}</CardText>
      <Divider />
      <Section>{"Pick an action to dig deeper:"}</Section>
      <Actions>
        <Button id="archera.plan.details" value={top?.id ?? ""}>Show recommended details</Button>
        <Button id="archera.plan.compare1y" value={top?.id ?? ""}>Compare 1-year</Button>
        <Button id="archera.plan.compare3y" value={top?.id ?? ""}>Compare 3-year</Button>
      </Actions>
    </Card>,
  );
}
