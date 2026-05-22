/** @jsxImportSource chat */
import { Actions, Button, Card, CardText, Divider, Section } from "chat";
import type { Thread } from "chat";
import { renderTable, type TableColumn } from "../renderers/table";
import { postSvg } from "../chart-tool";
import { ARCHERA_COLORS } from "../renderers/colors";
import { formatCurrency, formatPercent } from "../renderers/format";

type AnyThread = Thread<unknown, unknown>;

export interface Totals {
  monthly_commitment_cost?: number;
  monthly_net_savings?: number;
  upfront_cost?: number;
  coverage?: number;
}

export interface WhatIfInput {
  /** "plan" comparison (apply different term to one plan) or "portfolio" comparison (rebalance current commitments). */
  kind: "plan" | "portfolio";
  scenarioLabel: string;
  current: Totals;
  hypothetical: Totals;
  /** Optional notes: e.g. "3 of 5 commitments would move to 3-year". */
  notes?: string;
  /** Plan id, only used for the "apply" button when kind=plan. */
  planId?: string;
  targetContractTerm?: string;
}

const COLUMNS: TableColumn[] = [
  { key: "metric", label: "Metric", align: "left", width: 1.4 },
  { key: "current", label: "Current", align: "right" },
  { key: "hypothetical", label: "Scenario", align: "right" },
  { key: "delta", label: "Δ", align: "right" },
];

function fmt(value: number | undefined, kind: "currency" | "percent"): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return "—";
  return kind === "currency" ? formatCurrency(value) : formatPercent(value);
}

function delta(curr: number | undefined, hyp: number | undefined, kind: "currency" | "percent"): {
  text: string;
  better: boolean;
} {
  if (curr === undefined || hyp === undefined) return { text: "—", better: false };
  const d = hyp - curr;
  const text = (d >= 0 ? "+" : "") + (kind === "currency" ? formatCurrency(Math.abs(d)) : formatPercent(d, 1));
  return { text, better: d >= 0 };
}

export async function postWhatIf(thread: AnyThread, input: WhatIfInput): Promise<void> {
  const { current, hypothetical } = input;

  const savingsDelta = delta(current.monthly_net_savings, hypothetical.monthly_net_savings, "currency");
  const costDelta = delta(current.monthly_commitment_cost, hypothetical.monthly_commitment_cost, "currency");
  const upfrontDelta = delta(current.upfront_cost, hypothetical.upfront_cost, "currency");
  const coverageDelta =
    current.coverage !== undefined && hypothetical.coverage !== undefined
      ? delta(current.coverage, hypothetical.coverage, "percent")
      : null;

  const rows: Record<string, unknown>[] = [
    {
      metric: "Monthly commitment cost",
      current: fmt(current.monthly_commitment_cost, "currency"),
      hypothetical: fmt(hypothetical.monthly_commitment_cost, "currency"),
      delta: costDelta.text,
    },
    {
      metric: "Monthly net savings",
      current: fmt(current.monthly_net_savings, "currency"),
      hypothetical: fmt(hypothetical.monthly_net_savings, "currency"),
      delta: savingsDelta.text,
    },
    {
      metric: "Upfront cost",
      current: fmt(current.upfront_cost, "currency"),
      hypothetical: fmt(hypothetical.upfront_cost, "currency"),
      delta: upfrontDelta.text,
    },
  ];
  if (coverageDelta) {
    rows.push({
      metric: "Coverage",
      current: fmt(current.coverage, "percent"),
      hypothetical: fmt(hypothetical.coverage, "percent"),
      delta: coverageDelta.text,
    });
  }

  const tint = savingsDelta.better ? "#E8FCF5" : "#FDEDEC";
  const svg = renderTable(COLUMNS, rows, {
    title: `What-if: ${input.scenarioLabel}`,
    subtitle: input.notes,
    // Highlight the savings row (index 1)
    rowTints: { 1: tint },
  });
  await postSvg(thread, { svg, filename: "what-if.svg" });

  const verdict = savingsDelta.better
    ? `Net savings improve by *${savingsDelta.text}/mo*.`
    : `Net savings *decrease* by *${savingsDelta.text}/mo*.`;

  await thread.post(
    <Card title={`Scenario: ${input.scenarioLabel}`}>
      <CardText>{verdict}</CardText>
      {input.notes ? <Section>{input.notes}</Section> : null}
      {input.kind === "plan" && input.planId && input.targetContractTerm ? (
        <>
          <Divider />
          <Actions>
            <Button
              id="archera.whatif.apply"
              value={`${input.planId}|${input.targetContractTerm}`}
              style={savingsDelta.better ? "primary" : undefined}
            >
              Copy plan with this term
            </Button>
          </Actions>
        </>
      ) : null}
    </Card>,
  );
  void ARCHERA_COLORS;
}
