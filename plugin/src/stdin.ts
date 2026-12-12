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
