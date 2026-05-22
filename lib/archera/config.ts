export function publicBaseUrl(): string {
  const explicit = process.env.PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  throw new Error("PUBLIC_BASE_URL is required (e.g. your ngrok https URL with no trailing slash)");
}

export function redirectUri(): string {
  return `${publicBaseUrl()}/api/auth/archera/callback`;
}
