/** Where sign-in codes may be sent. Shared by the server and the sign-in page so both apply the same rule. */
const HOSTS = new Set(["claude.ai", "claude.com", "www.claude.ai", "chatgpt.com"]);

/** Only the big AI apps and local tools may receive codes. Anything else (including javascript: and data: links) is refused. */
export function redirectAllowed(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.hash) return false;
    if (u.protocol === "https:") return HOSTS.has(u.hostname);
    if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1";
    return false;
  } catch {
    return false;
  }
}
