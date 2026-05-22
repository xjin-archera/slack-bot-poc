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

export const bot = new Chat({
  userName: "archera_ai",
  adapters: {
    slack: createSlackAdapter(),
  },
  state: createRedisState(),
});

type AnyThread = Thread<unknown, unknown>;
type AnyMessage = Message<unknown>;

const ACK_EMOJI = "eyes";
const DONE_EMOJI = "white_check_mark";
const ERROR_EMOJI = "warning";
const STATUS_LOADING_MESSAGES = [
  "looking through relevant context...",
  "checking your commitments and recommendations...",
  "running analysis...",
  "preparing your answer...",
];

bot.onNewMention(async (thread, message) => {
  await thread.subscribe();
  await route(thread, message);
});

bot.onSubscribedMessage(async (thread, message) => {
  await route(thread, message);
});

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

  const userMsg = thread.createSentMessageFromMessage(message);
  await safe(userMsg.addReaction(ACK_EMOJI));

  try {
    const accessToken = await getValidAccessToken(slackUserId, redirectUri());
    if (!accessToken) {
      await thread.post(signInCard(buildSignInUrl(slackUserId, thread.id)));
      return;
    }
    await runAgent(thread, slackUserId, accessToken, message.text);
    await safe(userMsg.addReaction(DONE_EMOJI));
  } catch (err) {
    console.error("[archera] route failed", err);
    await safe(userMsg.addReaction(ERROR_EMOJI));
    await thread.post(
      genericErrorCard({
        title: "Couldn't complete the request",
        detail: `\`${escapeMrkdwn(String((err as Error)?.message ?? err))}\``,
      }),
    );
  } finally {
    await safe(userMsg.removeReaction(ACK_EMOJI));
  }
}

async function safe(p: Promise<unknown>): Promise<void> {
  try {
    await p;
  } catch (err) {
    console.warn("[archera] reaction op failed", err);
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

    const agent = new ToolLoopAgent({
      model: anthropic("claude-sonnet-4-6"),
      instructions:
        "You are an assistant for Archera, a cloud cost optimization platform. " +
        "Answer using the connected Archera MCP tools when the user asks about commitments, " +
        "savings, recommendations, or cost data. Be concise and use Slack mrkdwn.",
      tools: mcp.tools,
    });

    const result = await agent.stream({ prompt });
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
      {
        title: "Commitment summary",
        message: "Summarize my current commitments and key risks.",
      },
      {
        title: "Top savings",
        message: "Show my top savings opportunities right now.",
      },
      {
        title: "What changed",
        message: "What changed in my cloud spend in the last 7 days?",
      },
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
