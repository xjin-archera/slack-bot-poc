import { anthropic } from "@ai-sdk/anthropic";
import type { SlackAdapter } from "@chat-adapter/slack";
import { createSlackAdapter } from "@chat-adapter/slack";
import { createRedisState } from "@chat-adapter/state-redis";
import { ToolLoopAgent } from "ai";
import type { Message, Thread } from "chat";
import { Chat } from "chat";
import { publicBaseUrl, redirectUri } from "./archera/config";
import { connectMcp } from "./archera/mcp";
import { deleteTokens, getValidAccessToken } from "./archera/tokens";
import { genericErrorCard, signInCard, signedInConfirmationCard } from "./cards";
import { buildChartTools } from "./chart-tool";
import {
  fetchThreadHistory,
  stripMentionTokens,
  type ConversationMessage,
} from "./thread-history";

export const bot = new Chat({
  userName: "archera_ai",
  adapters: {
    slack: createSlackAdapter(),
  },
  state: createRedisState(),
});

type AnyThread = Thread<unknown, unknown>;
type AnyMessage = Message<unknown>;

const ACK_EMOJI_FALLBACK = "speech_balloon";
const DONE_EMOJI = "ballot_box_with_check";
const ERROR_EMOJI = "warning";
const STATUS_LOADING_MESSAGES = [
  "looking through relevant context...",
  "checking your commitments and recommendations...",
  "running analysis...",
  "preparing your answer...",
];

const AGENT_INSTRUCTIONS = `You are an assistant for Archera, a cloud cost optimization platform.

TOOLS:
- Use the connected Archera MCP tools to fetch data about commitments, savings, plans, costs, resources, and invoices.
- Use render_table to display tabular data as a clean image. Prefer this over text tables.
- Use render_bar_chart for cost breakdowns by service, account, or region.
- Use render_line_chart for trends over time (savings, coverage, cost).
- Use render_donut_chart for portfolio composition (by term, by type, by pricing type).
- Use render_gauge for single metrics like coverage or utilization.
- render_chart is an escape hatch for arbitrary SVG; prefer the specific tools above.

FORMATTING:
- Use Slack mrkdwn for text responses (single asterisks for bold, backticks for code, no markdown headings).
- Bold key numbers: *$1,234/mo*.
- Keep text concise — let the charts do the heavy lifting.
- When showing plan comparisons, always include the upfront cost if non-zero.
- When showing commitments, color-code utilization and expiration dates.
- For savings, use green. For costs/risks, use red/yellow.

BEHAVIOR:
- For "how am I doing" / status questions → call overview, render key metrics + a gauge for coverage.
- For "what should I buy" → call commitment_plans_default, render a comparison table.
- For "what's expiring" → call commitments with end_date filter, render an expiring table.
- For "break down my costs" → call cost_explorer with group_by, render bar + donut charts.
- For "what if 1-year / 3-year" → call commitment_plan_comparison or commitment_comparison, render a before/after table.
- For trend questions → call daily_savings / daily_coverage / commitments_metrics, render a line chart.
- For portfolio overview → call commitments_summary, render a donut by term + summary text.

CONSTRAINTS:
- All financial values from MCP are 730-hour monthly rates unless the field name says otherwise (_period_total, _daily_total, _invoice_month).
- Upfront costs are one-time; do not add them to monthly figures.
- Use commitment_savings.net as the headline savings number — not gross.`;

bot.onNewMention(async (thread, message) => {
  // onNewMention already guarantees the bot was mentioned. Subscribe so we
  // see future messages (for history), then respond.
  await thread.subscribe();
  await route(thread, message);
});

bot.onSubscribedMessage(async (thread, message) => {
  // ONLY respond if this specific message @mentions the bot.
  // The chat library sets `message.isMention` to true when the bot itself
  // was mentioned (resolved against the bot's user id). Other messages are
  // ignored but still appear in the thread history fetched later.
  if (!message.isMention) return;
  await route(thread, message);
});

let _cachedBotUserId: string | null = null;

async function resolveBotUserId(): Promise<string | null> {
  if (_cachedBotUserId) return _cachedBotUserId;
  const slack = getSlackAdapter();
  if (!slack) return null;
  try {
    const auth = await slack.webClient.auth.test();
    _cachedBotUserId = (auth.user_id as string) ?? null;
    return _cachedBotUserId;
  } catch (err) {
    console.warn("[archera] auth.test failed while resolving bot user id", err);
    return null;
  }
}

async function route(thread: AnyThread, message: AnyMessage) {
  const slackUserId = message.author.userId;
  if (!slackUserId) {
    await thread.post(
      genericErrorCard({
        title: "Couldn't identify you",
        detail: "Slack didn't include a user ID on this event.",
      }),
    );
    return;
  }

  const reactionTarget = getReactionTarget(thread, message);
  const ackEmojiUsed = await addReceiptReaction(reactionTarget);

  try {
    const accessToken = await getValidAccessToken(slackUserId, redirectUri());
    if (!accessToken) {
      await thread.post(signInCard(buildSignInUrl(slackUserId, thread.id)));
      return;
    }
    await runAgent(thread, slackUserId, accessToken, message.text);
    if (ackEmojiUsed) {
      await safeReaction(removeReaction(reactionTarget, ackEmojiUsed));
    }
    await safeReaction(addReaction(reactionTarget, DONE_EMOJI));
  } catch (err) {
    console.error("[archera] route failed", err);
    if (ackEmojiUsed) {
      await safeReaction(removeReaction(reactionTarget, ackEmojiUsed));
    }
    await safeReaction(addReaction(reactionTarget, ERROR_EMOJI));
    await thread.post(
      genericErrorCard({
        title: "Couldn't complete the request",
        detail: `\`${escapeMrkdwn(String((err as Error)?.message ?? err))}\``,
      }),
    );
  }
}

/**
 * Run a reaction op and swallow benign Slack errors (already_reacted, no_reaction).
 * Anything else still gets logged.
 */
async function safeReaction(p: Promise<unknown>): Promise<void> {
  try {
    await p;
  } catch (err) {
    const code = (err as { data?: { error?: string } })?.data?.error;
    if (code === "already_reacted" || code === "no_reaction") return;
    console.warn("[archera] reaction op failed", err);
  }
}

type ReactionTarget =
  | { kind: "slack-root"; channel: string; threadTs: string }
  | { kind: "message"; sent: ReturnType<AnyThread["createSentMessageFromMessage"]> };

function getReactionTarget(thread: AnyThread, message: AnyMessage): ReactionTarget {
  const decoded = decodeSlackThread(thread.id);
  if (decoded) {
    return { kind: "slack-root", channel: decoded.channel, threadTs: decoded.threadTs };
  }
  return { kind: "message", sent: thread.createSentMessageFromMessage(message) };
}

async function addReaction(target: ReactionTarget, emoji: string): Promise<void> {
  if (target.kind === "slack-root") {
    const slack = getSlackAdapter();
    if (!slack) return;
    await slack.webClient.reactions.add({
      channel: target.channel,
      timestamp: target.threadTs,
      name: emoji,
    });
    return;
  }
  await target.sent.addReaction(emoji);
}

async function removeReaction(target: ReactionTarget, emoji: string): Promise<void> {
  if (target.kind === "slack-root") {
    const slack = getSlackAdapter();
    if (!slack) return;
    await slack.webClient.reactions.remove({
      channel: target.channel,
      timestamp: target.threadTs,
      name: emoji,
    });
    return;
  }
  await target.sent.removeReaction(emoji);
}

async function addReceiptReaction(target: ReactionTarget): Promise<string | null> {
  try {
    await addReaction(target, ACK_EMOJI_FALLBACK);
    return ACK_EMOJI_FALLBACK;
  } catch (err) {
    const code = (err as { data?: { error?: string } })?.data?.error;
    if (code === "already_reacted") return ACK_EMOJI_FALLBACK;
    console.warn("[archera] add receipt reaction failed", err);
    return null;
  }
}

function buildSignInUrl(slackUserId: string, threadId: string): string {
  const params = new URLSearchParams({ slack_user: slackUserId, thread: threadId });
  return `${publicBaseUrl()}/api/auth/archera/start?${params.toString()}`;
}

async function runAgent(
  thread: AnyThread,
  slackUserId: string,
  accessToken: string,
  prompt: string,
) {
  let mcp: Awaited<ReturnType<typeof connectMcp>> | null = null;
  const slack = getSlackAdapter();
  const assistantThread = decodeSlackThread(thread.id);
  try {
    if (slack && assistantThread) {
      await safeStatusUpdate(
        slack,
        assistantThread.channel,
        assistantThread.threadTs,
        "working on it...",
        STATUS_LOADING_MESSAGES,
      );
    }

    mcp = await connectMcp(accessToken);
    if (slack && assistantThread) {
      await safeStatusUpdate(
        slack,
        assistantThread.channel,
        assistantThread.threadTs,
        "running analysis...",
      );
    }

    let messages: ConversationMessage[] = [];
    if (slack && assistantThread) {
      const botUserId = await resolveBotUserId();
      if (botUserId) {
        try {
          messages = await fetchThreadHistory(
            slack,
            assistantThread.channel,
            assistantThread.threadTs,
            botUserId,
          );
        } catch (err) {
          console.warn("[archera] fetchThreadHistory failed; falling back to single prompt", err);
        }
      }
    }
    if (messages.length === 0) {
      messages = [{ role: "user", content: stripMentionTokens(prompt) }];
    }

    const chartTools = buildChartTools(thread);
    const agent = new ToolLoopAgent({
      model: anthropic("claude-sonnet-4-6"),
      instructions: AGENT_INSTRUCTIONS,
      tools: { ...mcp.tools, ...chartTools },
    });

    const result = await agent.stream({ messages });
    await thread.post(result.fullStream);
  } catch (err) {
    if (isUnauthorized(err)) {
      await deleteTokens(slackUserId);
      await thread.post(signInCard(buildSignInUrl(slackUserId, thread.id)));
      return;
    }
    throw err;
  } finally {
    await mcp?.close();
  }
}

function getSlackAdapter(): SlackAdapter | null {
  try {
    return bot.getAdapter("slack") as SlackAdapter;
  } catch {
    return null;
  }
}

function decodeSlackThread(threadId: string): { channel: string; threadTs: string } | null {
  const slack = getSlackAdapter();
  if (!slack) return null;
  try {
    return slack.decodeThreadId(threadId);
  } catch {
    return null;
  }
}

async function safeStatusUpdate(
  slack: SlackAdapter,
  channelId: string,
  threadTs: string,
  status: string,
  loadingMessages?: string[],
): Promise<void> {
  try {
    await slack.setAssistantStatus(channelId, threadTs, status, loadingMessages);
  } catch (err) {
    console.warn("[archera] assistant status update failed", err);
  }
}

function isUnauthorized(err: unknown): boolean {
  const msg = String((err as Error)?.message ?? err);
  return /401|unauthor|invalid_token|expired/i.test(msg);
}

function escapeMrkdwn(s: string): string {
  return s.replace(/`/g, "'").slice(0, 500);
}

bot.onAction("archera.signin.help", async (event) => {
  if (!event.thread) return;
  await event.thread.post(
    "This connects to the Archera MCP server at `https://mcp.archera.ai/mcp` using OAuth (PKCE). " +
      "Your access token is stored only in this bot's Redis, scoped to your Slack user ID.",
  );
});

bot.onAction("archera.signout", async (event) => {
  if (!event.thread || !event.user.userId) return;
  await deleteTokens(event.user.userId);
  await event.thread.post("Signed out. Mention me again to start a new sign-in.");
});

bot.onAssistantThreadStarted(async (event) => {
  const slack = getSlackAdapter();
  if (!slack) return;

  await bot
    .thread(`slack:${event.channelId}:${event.threadTs}`)
    .post("Your question was sent! The answer will be posted here.")
    .catch((err) => {
      console.warn("[archera] assistant thread acknowledgment failed", err);
    });

  await safeStatusUpdate(slack, event.channelId, event.threadTs, "looking through relevant context...");
  await slack
    .setSuggestedPrompts(event.channelId, event.threadTs, [
      { title: "Daily digest", message: "Give me today's digest." },
      { title: "Plan comparison", message: "What commitment plans are available for AWS?" },
      { title: "Expiring soon", message: "What commitments are expiring in the next 30 days?" },
      { title: "Cost breakdown", message: "Break down my AWS spend for the last 30 days." },
      { title: "Coverage trend", message: "Show my coverage trend for the last 60 days." },
      { title: "What if 1-year", message: "What would my savings look like if everything were 1-year GRI?" },
    ])
    .catch((err) => {
      console.warn("[archera] set suggested prompts failed", err);
    });
});

bot.onAssistantContextChanged(async (event) => {
  const slack = getSlackAdapter();
  if (!slack) return;
  await safeStatusUpdate(slack, event.channelId, event.threadTs, "updating context...");
});

export { signedInConfirmationCard };
