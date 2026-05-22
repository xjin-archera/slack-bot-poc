import { redirectUri } from "@/lib/archera/config";
import { ensureClient, exchangeCode, popAuthState } from "@/lib/archera/oauth";
import { saveTokens } from "@/lib/archera/tokens";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    return htmlPage(
      "Sign-in cancelled",
      `Archera returned an error: <code>${escape(error)}</code>. You can close this tab and try again from Slack.`,
    );
  }
  if (!code || !state) {
    return htmlPage("Sign-in failed", "Missing <code>code</code> or <code>state</code> in the callback URL.");
  }

  const stash = await popAuthState(state);
  if (!stash) {
    return htmlPage("Sign-in expired", "Your sign-in link expired or was already used. Return to Slack and click sign in again.");
  }

  const client = await ensureClient(redirectUri());
  try {
    const tokens = await exchangeCode({ client, code, codeVerifier: stash.codeVerifier });
    await saveTokens(stash.slackUserId, tokens);
  } catch (err) {
    console.error("[archera] token exchange failed", err);
    return htmlPage("Sign-in failed", `Could not exchange the authorization code for tokens. ${escape(String(err))}`);
  }

  return htmlPage(
    "Signed in",
    "You're connected to Archera. <strong>Return to Slack</strong> and mention the bot again — it'll have your access now.",
  );
}

function htmlPage(title: string, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escape(title)} · Archera Slack Bot</title>
    <style>
      :root { color-scheme: light dark; }
      body { font-family: -apple-system, system-ui, sans-serif; max-width: 480px; margin: 80px auto; padding: 0 20px; line-height: 1.5; }
      h1 { font-size: 22px; margin-bottom: 8px; }
      p { color: #555; }
      code { background: #f4f4f4; padding: 2px 6px; border-radius: 4px; font-size: 13px; }
    </style>
  </head>
  <body>
    <h1>${escape(title)}</h1>
    <p>${body}</p>
  </body>
</html>`;
  return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
