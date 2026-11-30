// A home folder name is personal: it must not reach the server inside a quote, a summary or a description.
// Three shapes are caught, each only where it starts a path:
//   Mac and Linux:   /Users/<name>, /home/<name>
//   Windows:         C:\Users\<name>, C:/Users/<name>, and C:\\Users\\<name> as JSON text writes it
//   Git Bash:        /c/Users/<name> (Claude Code runs its shell commands in Git Bash on Windows)
// A URL like https://example.com/home/foo is left alone: there the slash follows a host name character.
const NAME = String.raw`[^/\\\s"'\]),;:<>|]+`;
const POSIX = String.raw`(?<![\w.~-])\/(?:Users|home)\/${NAME}`;
const WINDOWS = String.raw`(?<![\w.~-])[A-Za-z]:[\\/]+[Uu][Ss][Ee][Rr][Ss][\\/]+${NAME}`;
const GIT_BASH = String.raw`(?<![\w.~-])\/[A-Za-z]\/[Uu]sers\/${NAME}`;
const HOME = new RegExp(`${WINDOWS}|${GIT_BASH}|${POSIX}`, "g");

/** Replaces a home folder (Mac, Linux or Windows) with `~`, wherever it ends (slash, space, quote, bracket, end of text). */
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

const WINDOWS_PATH = /^[A-Za-z]:[\\/]/;

/**
 * One spelling per folder, so the same folder always compares equal on the server: a Windows path gets forward
 * slashes and a capital drive letter (`c:\Users\ana\app` and git's `C:/Users/ana/app` both become `C:/Users/ana/app`),
 * and loses a trailing slash. Mac and Linux paths are returned as they are.
 */
export function portablePath(p: string): string {
  if (!WINDOWS_PATH.test(p)) return p;
  const s = p.replace(/\\/g, "/").replace(/\/+/g, "/");
  const t = s.length > 3 ? s.replace(/\/+$/, "") : s;
  return t[0].toUpperCase() + t.slice(1);
}

/** An absolute folder on Mac, Linux or Windows (`/…`, `C:\…`, `C:/…`). */
export const isAbsoluteFolder = (p: string): boolean => p.startsWith("/") || WINDOWS_PATH.test(p);
