// Telling a full space apart from any other 409. No imports: the web app's tests run every cap reply through this.

/** The kinds of space cap the server names in a 409's `cap` field (apps/web limits.ts). */
const CAP_KINDS = ["apps", "records", "token"];
/** The server's words, for a server older than the `cap` field: "This space has reached its limit of 10 connected Macs." */
const CAP_MESSAGE = /^This space has reached its limit of [\d,]+ [A-Za-z ]+\.$/;

/** True for a 409 whose JSON body names a space cap (`cap`), or carries the cap message as its `error`. */
export function isSpaceFullReply(status: number, body: string): boolean {
  if (status !== 409) return false;
  try {
    const b = JSON.parse(body);
    if (!b || typeof b !== "object") return false;
    if (typeof b.cap === "string") return CAP_KINDS.includes(b.cap);
    return typeof b.error === "string" && CAP_MESSAGE.test(b.error);
  } catch {
    return false;
  }
}
