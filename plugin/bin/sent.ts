import { lastSent, sentDir } from "../src/sent-log.ts";

// /fwdbuilder:sent (spec §5.7): prints the last body this computer posted to fwdbuilder, and where the others are kept, so
// it can be checked against fwdbuilder.com/what-we-send. Strings over 2 KB (logos) are kept cut; the token never is.

const dir = sentDir();
const last = lastSent();
if (!last) {
  console.log(`Nothing sent yet. Once this computer posts to fwdbuilder, each post's body is kept in ${dir} (the last 50).`);
} else {
  let route = "";
  let at = "";
  try {
    const parsed = JSON.parse(last.text);
    route = typeof parsed.route === "string" ? parsed.route : "";
    at = typeof parsed.at === "string" ? parsed.at : "";
  } catch {}
  console.log(`The last post${route ? ` to ${route}` : ""}${at ? ` at ${at}` : ""}:`);
  console.log(last.text.trimEnd());
  console.log("");
  console.log(`The last 50 posts are kept in ${dir} (strings over 2 KB, like logos, are cut; your token and the connect secret are never kept).`);
  console.log("Every field is explained at https://fwdbuilder.com/what-we-send.");
}
