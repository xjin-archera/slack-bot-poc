import { ensureClient, refreshTokens, type TokenSet } from "./oauth";
import { redis } from "./redis";

const TOKEN_PREFIX = "archera:tokens:";
const REFRESH_BUFFER_SECONDS = 60;

function key(slackUserId: string): string {
  return `${TOKEN_PREFIX}${slackUserId}`;
}

export async function saveTokens(slackUserId: string, tokens: TokenSet): Promise<void> {
  const r = await redis();
  await r.set(key(slackUserId), JSON.stringify(tokens));
}

export async function getTokens(slackUserId: string): Promise<TokenSet | null> {
  const r = await redis();
  const raw = await r.get(key(slackUserId));
  return raw ? (JSON.parse(raw) as TokenSet) : null;
}

export async function deleteTokens(slackUserId: string): Promise<void> {
  const r = await redis();
  await r.del(key(slackUserId));
}

export async function getValidAccessToken(
  slackUserId: string,
  redirectUri: string,
): Promise<string | null> {
  const tokens = await getTokens(slackUserId);
  if (!tokens) return null;
  const now = Math.floor(Date.now() / 1000);
  if (tokens.expiresAt - now > REFRESH_BUFFER_SECONDS) {
    return tokens.accessToken;
  }
  if (!tokens.refreshToken) {
    await deleteTokens(slackUserId);
    return null;
  }
  try {
    const client = await ensureClient(redirectUri);
    const refreshed = await refreshTokens({ client, refreshToken: tokens.refreshToken });
    await saveTokens(slackUserId, refreshed);
    return refreshed.accessToken;
  } catch (err) {
    console.error("[archera] token refresh failed", err);
    await deleteTokens(slackUserId);
    return null;
  }
}
