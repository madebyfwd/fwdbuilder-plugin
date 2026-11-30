const MAX_BYTES = 64 * 1024;
const READ_MS = 2000;

/** Reads stdin up to 64 KB, or rejects after 2 s / when too big. */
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
      if (size > MAX_BYTES) return done(() => reject(new Error("stdin over 64 KB")));
      chunks.push(c);
    });
    process.stdin.on("end", () => done(() => resolve(Buffer.concat(chunks).toString("utf8"))));
    process.stdin.on("error", (e) => done(() => reject(e)));
  });
}
