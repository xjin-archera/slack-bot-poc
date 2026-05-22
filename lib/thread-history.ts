import type { SlackAdapter } from "@chat-adapter/slack";

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Remove Slack mention tokens like <@U12345> from text.
 */
export function stripMentionTokens(text: string): string {
  return text.replace(/<@[A-Z0-9]+>/g, "").trim();
}

/**
 * Fetch all messages in a Slack thread and map them to a conversation history
 * array suitable for passing to the AI agent.
 */
export async function fetchThreadHistory(
  slack: SlackAdapter,
  channelId: string,
  threadTs: string,
  botUserId: string,
  maxMessages: number = 40,
): Promise<ConversationMessage[]> {
  const result = await slack.webClient.conversations.replies({
    channel: channelId,
    ts: threadTs,
    inclusive: true,
    limit: 200,
  });

  if (!result.messages || result.messages.length === 0) return [];

  const history: ConversationMessage[] = [];

  for (const msg of result.messages as Array<{
    subtype?: string;
    text?: string;
    user?: string;
    bot_id?: string;
  }>) {
    // Skip system messages (channel_join, etc). Allow bot_message subtype.
    if (msg.subtype && msg.subtype !== "bot_message") continue;
    if (!msg.text || !msg.text.trim()) continue;

    const isBotMessage = msg.user === botUserId || msg.bot_id != null;
    const cleanText = isBotMessage ? msg.text.trim() : stripMentionTokens(msg.text.trim());
    if (!cleanText) continue;

    history.push({
      role: isBotMessage ? "assistant" : "user",
      content: cleanText,
    });
  }

  return history.slice(-maxMessages);
}
