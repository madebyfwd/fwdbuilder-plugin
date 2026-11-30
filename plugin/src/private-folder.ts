import { execFileSync } from "node:child_process";

// On a Mac and Linux, ~/.fwdbuilder is 0700 and its files 0600. On Windows those modes do nothing; what keeps the
// folder private is Windows' own rule for a user folder: only you, the system and administrators can open it (D-029).
// Before /fwdbuilder:connect saves a token there, this checks that nobody opened the folder up to everyone.

/** Groups that mean "other people on this PC (or domain)", by their Windows security id, short SDDL name included. */
const BROAD: [RegExp, string][] = [
  [/^(WD|S-1-1-0)$/i, "Everyone"],
  [/^(AU|S-1-5-11)$/i, "Authenticated Users"],
  [/^(BU|S-1-5-32-545)$/i, "Users"],
  [/^(BG|S-1-5-32-546)$/i, "Guests"],
  [/^(IU|S-1-5-4)$/i, "Interactive users"],
  [/^(AN|S-1-5-7)$/i, "Anonymous"],
  [/^(DU|S-1-5-21-[\d-]+-513)$/i, "Domain Users"],
];

/**
 * The broad groups a folder's permissions let in, from its SDDL text (what `(Get-Acl).Sddl` prints, the same in every
 * Windows language). Only "allow" entries of the folder's access list (the `D:` part) count.
 */
export function openTo(sddl: string): string[] {
  // "O:BAG:SYD:AI(…)(…)S:(…)": owner and group run straight into "D:", so the access list is the first "D:" followed by
  // its flags and a run of (…) entries; the audit list after "S:" is left out.
  const dacl = sddl.match(/D:[A-Z_]*((?:\([^()]*\))+)/)?.[1] ?? "";
  const found = new Set<string>();
  for (const m of dacl.matchAll(/\(([^;()]*);[^;()]*;[^;()]*;[^;()]*;[^;()]*;([^;()]*)(?:;[^()]*)?\)/g)) {
    if (m[1].toUpperCase() !== "A") continue;
    const hit = BROAD.find(([re]) => re.test(m[2].trim()));
    if (hit) found.add(hit[1]);
  }
  return [...found];
}

/** The folder's SDDL, from PowerShell; the path goes in an environment variable, so no quoting can go wrong. */
function readSddl(dir: string): string {
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "(Get-Acl -LiteralPath $env:FWDBUILDER_ACL_PATH).Sddl"],
    { encoding: "utf8", timeout: 15_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, FWDBUILDER_ACL_PATH: dir } },
  );
}

export type FolderCheck = { ok: true; note?: string } | { ok: false; error: string };

/**
 * Whether `dir` may hold the token. Not Windows: always (the 0700 mode does the job). Windows: not when a broad
 * group can open it. When the check can't run (no PowerShell), the token is saved with a note: the folder is still
 * a user folder, private by default.
 */
export function checkPrivateFolder(dir: string, platform: NodeJS.Platform = process.platform, read: (dir: string) => string = readSddl): FolderCheck {
  if (platform !== "win32") return { ok: true };
  let sddl: string;
  try {
    sddl = read(dir);
  } catch {
    return { ok: true, note: `Couldn't check who can open ${dir}; it is inside your user folder, which Windows keeps private.` };
  }
  const groups = openTo(sddl);
  if (!groups.length) return { ok: true };
  return {
    ok: false,
    error: `Not saving the connection: ${groups.join(", ")} can open ${dir}, and it would hold your fwdbuilder token. ` +
      `Remove that access (right-click the folder, Properties, Security), or delete the folder, then run /fwdbuilder:connect again.`,
  };
}
