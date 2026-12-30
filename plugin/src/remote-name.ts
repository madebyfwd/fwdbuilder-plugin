/** git@github.com:A/B.git, https://github.com/a/b.git and https://github.com/a/b all become github.com/a/b. */
export function normalizeRemote(url: string): string {
  let s = url.trim();
  const scp = s.match(/^[^@/\s]+@([^:/\s]+):(.+)$/);
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]*@/, "");
  return s.replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
}
