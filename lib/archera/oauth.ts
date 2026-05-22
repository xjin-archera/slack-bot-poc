import { createHash, randomBytes } from "node:crypto";
import { redis } from "./redis";

const AUTHORIZATION_SERVER = "https://api.archera.ai";
const REGISTER_URL = `${AUTHORIZATION_SERVER}/oauth/register`;
const AUTHORIZE_URL = `${AUTHORIZATION_SERVER}/oauth/authorize`;
const TOKEN_URL = `${AUTHORIZATION_SERVER}/oauth/token`;
const DEFAULT_SCOPE = "archera:read archera:write";

const CLIENT_CACHE_PREFIX = "archera:client:";
const PKCE_STATE_PREFIX = "archera:pkce:";
const PKCE_TTL_SECONDS = 600;

export type OAuthClient = {
  client_id: string;
  redirect_uri: string;
};

export async function ensureClient(redirectUri: string): Promise<OAuthClient> {
  const r = await redis();
  const cached = await r.get(`${CLIENT_CACHE_PREFIX}${redirectUri}`);
  if (cached) return { client_id: cached, redirect_uri: redirectUri };

  const response = await fetch(REGISTER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Archera Slack Bot",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: DEFAULT_SCOPE,
    }),
  });
  if (!response.ok) {
    throw new Error(`DCR failed: ${response.status} ${await response.text()}`);
  }
  const data = (await response.json()) as { client_id: string };
  await r.set(`${CLIENT_CACHE_PREFIX}${redirectUri}`, data.client_id);
  return { client_id: data.client_id, redirect_uri: redirectUri };
}

export type PkceContext = {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
};

export function newPkce(): PkceContext {
  const codeVerifier = base64url(randomBytes(32));
  const codeChallenge = base64url(createHash("sha256").update(codeVerifier).digest());
  const state = base64url(randomBytes(16));
  return { codeVerifier, codeChallenge, state };
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export type StashedAuthState = {
  codeVerifier: string;
  slackUserId: string;
  threadId?: string;
  returnText?: string;
};

export async function stashAuthState(state: string, value: StashedAuthState): Promise<void> {
  const r = await redis();
  await r.set(`${PKCE_STATE_PREFIX}${state}`, JSON.stringify(value), { EX: PKCE_TTL_SECONDS });
}

export async function popAuthState(state: string): Promise<StashedAuthState | null> {
  const r = await redis();
  const key = `${PKCE_STATE_PREFIX}${state}`;
  const raw = await r.get(key);
  if (!raw) return null;
  await r.del(key);
  return JSON.parse(raw) as StashedAuthState;
}

export function buildAuthorizeUrl(input: {
  client: OAuthClient;
  codeChallenge: string;
  state: string;
  scope?: string;
}): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: input.client.client_id,
    redirect_uri: input.client.redirect_uri,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    state: input.state,
    scope: input.scope ?? DEFAULT_SCOPE,
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export type TokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

export async function exchangeCode(input: {
  client: OAuthClient;
  code: string;
  codeVerifier: string;
}): Promise<TokenSet> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.client.redirect_uri,
    client_id: input.client.client_id,
    code_verifier: input.codeVerifier,
  });
  return postToken(body);
}

export async function refreshTokens(input: {
  client: OAuthClient;
  refreshToken: string;
}): Promise<TokenSet> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.client.client_id,
  });
  return postToken(body);
}

async function postToken(body: URLSearchParams): Promise<TokenSet> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new Error(`Token endpoint ${response.status}: ${await response.text()}`);
  }
  const data = (await response.json()) as TokenResponse;
  const expiresIn = data.expires_in ?? 3600;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
    scope: data.scope,
  };
}

export { DEFAULT_SCOPE };
