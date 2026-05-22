import { redirect } from "next/navigation";
import { redirectUri } from "@/lib/archera/config";
import { buildAuthorizeUrl, ensureClient, newPkce, stashAuthState } from "@/lib/archera/oauth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const slackUserId = url.searchParams.get("slack_user");
  const threadId = url.searchParams.get("thread") ?? undefined;
  if (!slackUserId) {
    return new Response("Missing slack_user", { status: 400 });
  }

  const client = await ensureClient(redirectUri());
  const pkce = newPkce();
  await stashAuthState(pkce.state, {
    codeVerifier: pkce.codeVerifier,
    slackUserId,
    threadId,
  });

  const authorizeUrl = buildAuthorizeUrl({
    client,
    codeChallenge: pkce.codeChallenge,
    state: pkce.state,
  });
  redirect(authorizeUrl);
}
