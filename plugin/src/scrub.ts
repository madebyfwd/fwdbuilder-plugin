// Pure helpers that run on every text field before it leaves the machine.

const R = "[redacted]";

// Case variants (UPPER, lower, Capitalized) so a name can be matched without the /i flag,
// which would break the camelCase start check below.
const kw = (w: string) => `(?:${w.toUpperCase()}|${w}|${w[0]?.toUpperCase()}${w.slice(1)})`;
// Long words match anywhere in a name when they end it (PGPASSWORD, mypassword, accesstoken);
// short ambiguous ones (key, pwd, auth) need a clean start; `pass` only inside a compound
// (DB_PASS, db-pass, dbPass), so "Tests pass: 81" is left alone.
const LONG_WORDS = [
  "password", "passwd", "passcode", "passphrase", "credential", "secret", "token",
  "apikey", "secretkey", "privatekey", "accesskey",
];
const SHORT_WORDS = ["key", "pwd", "auth"];
// A name starts after a non-alphanumeric (start, `_`, `-`, space, quote) or at a lower->upper
// camelCase change, so `API_KEY`, `apiKey`, `x-api-key` match but `monkey`, `keyboard` do not.
const NAME_START = "(?:(?<![A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z]))";
const COMPOUND_START = "(?:(?<=[_-])|(?<=[a-z0-9])(?=[A-Z]))";
const NAME_WORD =
  `(?:${LONG_WORDS.map(kw).join("|")}|${NAME_START}(?:${SHORT_WORDS.map(kw).join("|")})|${COMPOUND_START}${kw("pass")}|${NAME_START}${kw("pass")}(?==))`;
const QUOTED = `"(?:[^"\\\\\\n]|\\\\.){0,500}"|'(?:[^'\\\\\\n]|\\\\.){0,500}'`;
const NAME_VALUE_RE = new RegExp(
  `(${NAME_WORD}[sS]?(?:[_-][\\w-]{0,40})?["']?\\s{0,5}[:=]\\s{0,5})` +
    `(?:${QUOTED}|["']?[^\\s'",;]{1,2000})`,
  "g",
);
const NOT_ALNUM = "(?<![A-Za-z0-9])";

// Order matters: private keys, URL credentials and name=value come before the generic patterns.
// Rules are length-bounded so 60,000-character input cannot cause heavy backtracking.
const RULES: [RegExp, string][] = [
  // Whole PEM private key block; a truncated one (no END) goes with what follows, up to a bound.
  [
    /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,10000}?-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|[\s\S]{0,10000})/g,
    R,
  ],
  // NAME=scheme://user:pass@host...: the whole value goes (credentialed URL in a variable).
  [/\b([\w.-]{1,60}=)[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{0,100}:[^\s/@]{1,200}@\S*/gi, `$1${R}`],
  // scheme://user:pass@ (user may be empty) -> scheme://[redacted]@
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/:@]{0,100}:[^\s/@]{1,200}@/gi, `$1${R}@`],
  [/\bsk-[\w-]{20,}/g, R],
  [new RegExp(`${NOT_ALNUM}[spr]k_(?:live|test)_[A-Za-z0-9]{10,}`, "g"), R],
  [/\bgh[pousr]_[A-Za-z0-9_]{20,}/g, R],
  [new RegExp(`${NOT_ALNUM}github_pat_[A-Za-z0-9_]{20,}`, "g"), R],
  [new RegExp(`${NOT_ALNUM}xox[abprs]-[A-Za-z0-9-]{10,}`, "g"), R],
  // Slack incoming-webhook URLs: the whole URL is the secret.
  [/\bhttps?:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9\/_-]{10,200}/gi, R],
  // SendGrid: SG.<id>.<secret>
  [new RegExp(`${NOT_ALNUM}SG\\.[\\w-]{16,100}\\.[\\w-]{16,100}`, "g"), R],
  [new RegExp(`${NOT_ALNUM}glpat-[\\w-]{20,}`, "g"), R],
  [new RegExp(`${NOT_ALNUM}npm_[A-Za-z0-9]{20,}`, "g"), R],
  [new RegExp(`${NOT_ALNUM}hf_[A-Za-z0-9]{30,}`, "g"), R],
  [new RegExp(`${NOT_ALNUM}AIza[\\w-]{35}(?![\\w-])`, "g"), R],
  // AKIA = long-lived AWS key, ASIA = temporary.
  [/\bA[SK]IA[0-9A-Z]{16}\b/g, R],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{1,}/g, R],
  [/\b(Bearer\s{1,5})[\w.~+/=-]{1,2000}/gi, `$1${R}`],
  // Authorization: <known scheme> <value>: keep the scheme.
  [/\b(Authorization["']?\s{0,5}[:=]\s{0,5}(?:Bearer|Basic|Token|Digest|Negotiate)\s{1,5})[^\s'",;]{1,2000}/gi, `$1${R}`],
  // Authorization: <credential-looking value> (20+ characters, no scheme).
  [/\b(Authorization["']?\s{0,5}[:=]\s{0,5})(?=[^\s'",;]{20,})[^\s'",;]{1,2000}/gi, `$1${R}`],
  // key|secret|token|password|pass|pwd|credential|auth names followed by : or =: keep the name.
  [NAME_VALUE_RE, `$1${R}`],
  // "the password is hunter2": one word after "is"; trailing punctuation stays.
  [/\b((?:password|passcode|passphrase|passwd)\s{1,5}is\s{1,5})[^\s'",;]{1,200}?(?=[.!?)]*(?:\s|$))/gi, `$1${R}`],
  // --password hunter2 (space form; the = form is handled above)
  [/(--(?!no-)(?:[a-z]{1,15}-){0,3}(?:password|passwd|pass|pwd|token|secret|api-key)\s{1,5})(?!-)[^\s'",;]{1,2000}/gi, `$1${R}`],
  // mysql/psql style `-u user -pPASSWORD`. A bare `-p<value>` elsewhere is too ambiguous to catch.
  [/(\s-u\s?[\w.@-]{1,50}\s{1,5}-p)[^\s'",;]{1,200}/g, `$1${R}`],
  // Emails: all or nothing. Not scp-style `user@host:path`, not `pkg@1.2.3` (last label must be
  // letters). The lookahead also stops the match shrinking to a partial domain.
  [
    /[\w.+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,10}\.[A-Za-z]{2,24}(?![A-Za-z0-9-]|\.[A-Za-z0-9]|:[A-Za-z\/~._-])/g,
    R,
  ],
  // Phone numbers with parentheses or dots.
  [/\(\d{3}\)[ .-]?\d{3}[ .-]\d{4}(?!\d)/g, R],
  [/(?<![\w.])\d{3}\.\d{3}\.\d{4}(?![\w.])/g, R],
  // 9+ digits, optionally with single spaces or dashes between them (cards, phones, accounts).
  // Kept: lower-case uuids, 0x hex and whole lower-case hex words (7+ chars, 2+ letters a-f,
  // a digit: git shas). Upper-case ones are usually account ids, so they are redacted.
  [
    new RegExp(
      "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|" +
        "(?<![A-Za-z0-9_])0x[0-9a-f]{7,64}(?![A-Za-z0-9_])|" +
        "(?<![A-Za-z0-9_])(?=[0-9a-f]{0,63}[a-f][0-9a-f]{0,63}[a-f])(?=[0-9a-f]{0,64}\\d)[0-9a-f]{7,64}(?![A-Za-z0-9_]))" +
        "|(?<!\\d)\\d(?:[ -]?\\d){8,}",
      "g",
    ),
    "",
  ],
];

export function scrub(text: string): string {
  let out = text;
  for (const [re, to] of RULES) {
    // Rules with an empty replacement keep group 1 (a protected span) and redact other matches.
    out = to === "" ? out.replace(re, (m, keep?: string) => keep ?? R) : out.replace(re, to);
  }
  return out;
}

export function capQuote(text: string, max = 300): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  // The cut is clean if the next character already starts a new word.
  if (/\s/.test(text[max - 1] ?? "")) return `${head.trimEnd()}…`;
  const space = head.search(/\s\S*$/);
  const cut = space > 0 ? head.slice(0, space) : head;
  return `${cut.trimEnd()}…`;
}

const normalize = (s: string): string => s.replace(/\s+/g, " ").trim();

export function quoteFound(quote: string, chunkText: string): boolean {
  const q = normalize(normalize(quote).replace(/(?:…|\.\.\.)$/, ""));
  if (q.length < 12) return false;
  return normalize(chunkText).includes(q);
}
