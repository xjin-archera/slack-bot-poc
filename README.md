# Archera Slack Bot

A Slack assistant for the [Archera](https://archera.ai) cloud cost optimization platform. It connects to the **Archera Architect MCP server** (`https://mcp.archera.ai/mcp`) on each user's behalf, fetches commitments / savings / coverage / cost data, and renders the answers as native Slack messages with inline chart and table images.

Built on **Next.js (App Router)**, the **Vercel AI SDK** (`ToolLoopAgent`), Anthropic Claude, and the `chat` / `@chat-adapter/slack` libraries. The overall shape follows Vercel's [How to build an AI agent for Slack with Chat SDK and AI SDK](https://vercel.com/kb/guide/how-to-build-an-ai-agent-for-slack-with-chat-sdk-and-ai-sdk) guide — read that first if you're new to the stack.

For the design rationale and component map of *this* app specifically, see [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Features

- OAuth-based sign-in to Archera (Dynamic Client Registration + PKCE) — per-user identity, no shared API keys
- Per-turn MCP connection scoped to the user's bearer token
- Conversation memory pulled directly from Slack thread history (no separate session store)
- Strict `@mention` gating — bot only responds when explicitly tagged in a thread
- Inline SVG charts and tables rendered server-side and uploaded as Slack files
- Action-button cards for plan comparison, expiring commitments, cost breakdown, what-if scenarios
- Composable daily-digest pipeline ready for cron

---

## Prerequisites

- **Node.js 20+** (Node 24 LTS recommended)
- **Redis 6+** running locally or via a managed provider (Upstash, etc.)
- **ngrok** (or any HTTPS tunnel) for local Slack webhook delivery
- A **Slack app** with the right scopes and event subscriptions (see below)
- An **Anthropic API key**
- An Archera account with MCP access (the OAuth flow handles client registration automatically)

---

## 1. Slack app setup

Create a new app at <https://api.slack.com/apps> (From scratch). Then configure:

### Bot Token Scopes (OAuth & Permissions)

```
app_mentions:read
assistant:write
channels:history
chat:write
files:write
groups:history
im:history
im:write
mpim:history
reactions:read
reactions:write
users:read
```

### Event Subscriptions

Enable events and set the **Request URL** to:

```
https://<your-public-url>/api/webhooks/slack
```

Subscribe to these bot events:

```
app_mention
assistant_thread_started
assistant_thread_context_changed
message.channels
message.groups
message.im
message.mpim
```

### Interactivity & Shortcuts

**This is required for card buttons (sign in, plan comparison, what-if, etc.) to work.** Enable Interactivity and set the **Request URL** to the same endpoint:

```
https://<your-public-url>/api/webhooks/slack
```

### App-Level Settings

- Enable **Agents & AI Apps** (so the assistant pane appears)
- Optional: set the bot's display name to `archera_ai` to match the in-code mention check

Install the app to your workspace. Copy the **Bot User OAuth Token** (`xoxb-…`) and the **Signing Secret** — you'll need them in the next step.

---

## 2. Clone & install

```bash
git clone <repo-url>
cd archera-ai-slack-app
npm install      # or: pnpm install / yarn install
```

---

## 3. Environment variables

Create `.env.local` in the repo root:

```bash
# Slack
SLACK_BOT_TOKEN=xoxb-...               # Bot User OAuth Token
SLACK_SIGNING_SECRET=...               # Signing Secret from Basic Information

# Model provider — pick one:
#   (a) Direct Anthropic key (what this repo uses today via @ai-sdk/anthropic)
ANTHROPIC_API_KEY=sk-ant-...
#   (b) Or, the Vercel AI Gateway (recommended on Vercel — supports OIDC and
#       lets you swap providers without code changes). To use it, replace
#       `anthropic("claude-sonnet-4-6")` in lib/bot.ts with a gateway model
#       string and set:
# AI_GATEWAY_API_KEY=...

# Redis — used for OAuth client cache, PKCE state, user tokens, chat state
REDIS_URL=redis://localhost:6379

# Public HTTPS base URL for this app (no trailing slash).
# Locally this is your ngrok URL. In production it's your deployed domain.
PUBLIC_BASE_URL=https://<your-ngrok-subdomain>.ngrok.app
```

`PUBLIC_BASE_URL` must match exactly what Slack calls and what you configure as your OAuth `redirect_uri` (the app derives `/api/auth/archera/callback` from it automatically).

---

## 4. Start Redis

If you don't already have one running:

```bash
# macOS (Homebrew)
brew services start redis

# or Docker
docker run -d --name redis -p 6379:6379 redis:7-alpine
```

Confirm with `redis-cli ping` → `PONG`.

---

## 5. Run a tunnel

In a separate terminal:

```bash
ngrok http 3000
```

Copy the `https://….ngrok.app` URL. Put it in `.env.local` as `PUBLIC_BASE_URL`, and update the Slack **Event Subscriptions Request URL** to `<that-url>/api/webhooks/slack`. Slack will re-verify.

> If your ngrok URL changes on each restart (free tier), you'll need to update Slack and `.env.local` each time. Consider a reserved domain or a service like Cloudflare Tunnel for a stable URL.

---

## 6. Run the dev server

```bash
npm run dev
```

The app listens on `http://localhost:3000`. Slack will POST events to your ngrok URL, which forwards to the local server.

Other scripts:

```bash
npm run build        # production build
npm start            # serve production build
npm run lint         # eslint
```

---

## 7. First-run sanity check

1. Invite the bot to a channel (`/invite @archera_ai`), then open the **Agents & AI Apps** pane or @-mention the bot directly.
2. The bot replies with a **Sign in to Archera** card. Click it.
3. You're redirected to Archera, sign in, and bounced back to `/api/auth/archera/callback`. The token is persisted to Redis under your Slack user ID.
4. Return to Slack and ask something like:
   - `What commitment plans are available for AWS?`
   - `What's expiring in the next 30 days?`
   - `Break down my AWS spend for the last 30 days.`
   - `Give me today's digest.`

You should see a 💬 reaction appear on your message while the bot works, then ☑️ when done, with a rendered table or chart inline.

If something fails the bot reacts with ⚠️ and posts an error card; check the dev server logs for the underlying cause.

---

## 8. How the bot decides what to do

The bot uses a single Claude `ToolLoopAgent` with two tool families merged together:

- **MCP tools** discovered at runtime from `https://mcp.archera.ai/mcp` (commitments, plans, savings, cost explorer, …)
- **Visualization tools** built into this app: `render_table`, `render_line_chart`, `render_bar_chart`, `render_donut_chart`, `render_gauge`, `render_chart`

The system prompt (in `lib/bot.ts`) tells the model which visualization tool to reach for in each common scenario. Each visualization tool generates SVG locally, uploads it via the Slack files API, and returns success — the model never sees the SVG itself.

Mention behavior:

- **First @-mention** in a thread → bot subscribes and replies.
- **Subsequent messages** in the same thread → ignored unless they explicitly mention the bot.
- **Follow-up @-mentions** → bot fetches the full Slack thread history (via `conversations.replies`) and passes it to the model so it has the prior turns as context.

---

## 9. Project layout

```
app/
  api/auth/archera/start/route.ts      OAuth start (PKCE)
  api/auth/archera/callback/route.ts   OAuth callback → token persist
  api/webhooks/[platform]/route.ts     Slack event ingress
lib/
  bot.ts                               Chat instance, event handlers, runAgent
  cards.tsx                            System cards (signin, error)
  chart-tool.ts                        Visualization tools bound to a thread
  digest.tsx                           Daily digest composer + schedule store
  thread-history.ts                    Slack → ConversationMessage[] adapter
  archera/
    config.ts                          publicBaseUrl, redirectUri
    mcp.ts                             connectMcp() — per-turn MCP client
    oauth.ts                           DCR, PKCE, code exchange, refresh
    redis.ts                           Redis client factory
    tokens.ts                          Token persistence + refresh
  renderers/                           Pure SVG renderers (no I/O)
  cards/                               Rich domain cards (plan, expiring, etc.)
```

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full design write-up.

---

## 10. Deploying to Vercel

This app runs unchanged on Vercel Fluid Compute. The flow below mirrors the [Vercel Slack agent guide](https://vercel.com/kb/guide/how-to-build-an-ai-agent-for-slack-with-chat-sdk-and-ai-sdk).

```bash
vercel link
vercel env add SLACK_BOT_TOKEN
vercel env add SLACK_SIGNING_SECRET
vercel env add ANTHROPIC_API_KEY      # or AI_GATEWAY_API_KEY if you switched providers
vercel env add REDIS_URL
vercel env add PUBLIC_BASE_URL        # set to https://<your-vercel-domain>
vercel deploy
```

Then in the Slack app config update **both** the Event Subscriptions Request URL **and** the Interactivity Request URL to:

```
https://<your-vercel-domain>/api/webhooks/slack
```

**Redis on Vercel:** the [Upstash Redis integration](https://vercel.com/marketplace/upstash) auto-injects a compatible `REDIS_URL`. Alternative providers (Redis Cloud, Railway, etc.) work fine too — anything reachable from your Vercel functions.

**AI Gateway (optional):** if you'd rather not manage Anthropic keys yourself, swap the model line in `lib/bot.ts` to a gateway model string and set `AI_GATEWAY_API_KEY`. On Vercel, OIDC-based auth means you don't even need the key — see the Vercel guide for details.

Long-running agent turns are handled with Next's `after()` (see `app/api/webhooks/[platform]/route.ts`), so they work on the default Fluid Compute runtime without manual streaming wiring.

---

## 11. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Bot doesn't respond to a follow-up | The follow-up didn't @-mention the bot. Tag the bot explicitly. |
| `PUBLIC_BASE_URL is required` on startup | Missing/empty `PUBLIC_BASE_URL` in `.env.local`. |
| Sign-in loop / `401` from MCP | Token expired and refresh failed. Click "Sign out and retry" on the error card. |
| `already_reacted` warnings in logs | Benign — happens when the same emoji is added twice to a root message. Filtered to debug-level by `safeReaction()`. |
| Slack URL verification fails | Request URL doesn't match `PUBLIC_BASE_URL`, ngrok session is down, or the signing secret is wrong. |
| Card buttons (sign-in, plan comparison, etc.) don't fire | Interactivity & Shortcuts is disabled, or its Request URL isn't pointed at `/api/webhooks/slack`. Re-check section 1. |
| No chart appears in Slack | Check `files:write` scope, and that the bot is a member of the channel. |
| Empty thread history | `channels:history` / `groups:history` / `im:history` / `mpim:history` scopes missing for the channel type. |

For deeper debugging, the per-turn flow logs `[archera] route failed`, `[archera] reaction op failed`, and `[mcp] close error` — grep those tags in the dev server output.
# slack-bot-poc
