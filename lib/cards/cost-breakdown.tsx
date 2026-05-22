/** @jsxImportSource chat */
import { Card, CardText, Divider, Section } from "chat";
import type { Thread } from "chat";
import { renderBarChart, renderDonutChart } from "../renderers/charts";
import { postSvg } from "../chart-tool";
import { ARCHERA_COLORS } from "../renderers/colors";
import { formatCurrency, formatPercent } from "../renderers/format";

type AnyThread = Thread<unknown, unknown>;

export interface CostByService {
  service: string;
  cost: number;
}

export interface PricingSplit {
  on_demand: number;
  committed: number;
  spot: number;
}

export async function postCostBreakdown(
  thread: AnyThread,
  provider: string,
  range: { start: string; end: string },
  topServices: CostByService[],
  pricingSplit: PricingSplit,
): Promise<void> {
  const total =
    pricingSplit.on_demand + pricingSplit.committed + pricingSplit.spot ||
    topServices.reduce((s, x) => s + x.cost, 0) ||
    1;

  const barSvg = renderBarChart(
    topServices.map((s) => ({ label: s.service, value: s.cost })),
    {
      title: `Top services by cost — ${range.start} → ${range.end}`,
      yFormat: "currency",
      horizontal: true,
    },
  );
  await postSvg(thread, { svg: barSvg, filename: "cost-by-service.svg" });

  const donutSvg = renderDonutChart(
    [
      { label: "On-Demand", value: pricingSplit.on_demand, color: ARCHERA_COLORS.red },
      { label: "Committed", value: pricingSplit.committed, color: ARCHERA_COLORS.green },
      { label: "Spot", value: pricingSplit.spot, color: ARCHERA_COLORS.blue },
    ],
    {
      title: "Spend by pricing type",
      centerLabel: formatCurrency(total, { compact: true }),
      centerSubLabel: "Total spend",
    },
  );
  await postSvg(thread, { svg: donutSvg, filename: "pricing-split.svg" });

  const topService = topServices[0];
  const committedShare = pricingSplit.committed / total;

  await thread.post(
    <Card title={`Cost breakdown — ${provider.toUpperCase()}`}>
      <CardText>
        {`Total spend: *${formatCurrency(total)}* (${range.start} → ${range.end}).`}
      </CardText>
      {topService ? (
        <Section>
          {`Top service: *${topService.service}* at *${formatCurrency(topService.cost)}* (${formatPercent(topService.cost / total)}).`}
        </Section>
      ) : null}
      <Divider />
      <Section>
        {`*${formatPercent(committedShare)}* of spend is covered by commitments; *${formatPercent(pricingSplit.on_demand / total)}* still on-demand.`}
      </Section>
    </Card>,
  );
}
