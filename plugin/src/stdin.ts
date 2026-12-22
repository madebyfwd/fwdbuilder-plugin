/**
 * A hook's payload holds what the tool returned or what was pasted (a whole file, a screenshot), so it can be several MB.
 * Nothing of that is sent; a lower cap only lost the session's status.
 */
const MAX_MB = 32;
const MAX_BYTES = MAX_MB * 1024 * 1024;
const READ_MS = 2000;

/** Reads stdin up to 32 MB, or rejects after 2 s / when too big. */
export function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const done = (fn: () => void) => {
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.destroy();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error("timed out reading stdin"))), READ_MS);
    process.stdin.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BYTES) return done(() => reject(new Error(`stdin over ${MAX_MB} MB`)));
      chunks.push(c);
    });
    process.stdin.on("end", () => done(() => resolve(Buffer.concat(chunks).toString("utf8"))));
    process.stdin.on("error", (e) => done(() => reject(e)));
  });
}

/** What a command got through a heredoc: all of stdin (64 KB at most), or "" when it's a terminal or nothing arrives within a few seconds. */
export function readText(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let text = "";
    const done = () => { clearTimeout(timer); resolve(text); };
    const timer = setTimeout(done, 3000);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c: string) => { if (text.length < 64 * 1024) text += c; });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}
