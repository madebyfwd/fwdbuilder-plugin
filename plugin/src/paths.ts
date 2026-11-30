// A home folder name is personal: it must not reach the server inside a quote, a summary or a description.
// Matches only where "/Users" or "/home" starts a path, so a URL like https://example.com/home/foo is left alone
// (there the slash follows a host name character).
const HOME = /(?<![\w.~-])\/(?:Users|home)\/[^/\s"'\]),;:<>]+/g;

/** Replaces `/Users/<name>` and `/home/<name>` with `~`, wherever they end (slash, space, quote, bracket, end of text). */
export function stripHomePaths(text: string): string {
  return text.replace(HOME, "~");
}

/** stripHomePaths on every string inside a value (objects and arrays are copied, other values kept). */
export function stripHomePathsDeep<T>(value: T): T {
  if (typeof value === "string") return (value.startsWith("data:") ? value : stripHomePaths(value)) as T;
  if (Array.isArray(value)) return value.map(stripHomePathsDeep) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripHomePathsDeep(v)])) as T;
  }
  return value;
}
