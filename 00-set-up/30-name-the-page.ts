// Name the page in its HTML, not only after the script runs: link previews (Slack, iMessage) read the static <title> and
// meta tags and run no script. Exit 12N's shell keeps its own title; a build for an area (EXIT12N_AREA, 10-fetch-the-ground/
// 05-pick-the-area.py) takes the area's name as its title and its description (the area file's `description`) as the
// description and the preview's title and description.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";
import { receiverSource, rootMetadata } from "./45-domain-handoff";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The shell with the area's title and description in it; the shell as it was when there is no area. */
export function namedHtml(html: string, area: { name: string; shortName?: string; description?: string } | null): string {
  if (!area) return html;
  const name = escapeHtml(area.name);
  // the toolbar names the place from the first paint, not "EXIT 12N" until the script runs and says otherwise
  const place = escapeHtml(area.shortName ?? area.name);
  html = html.replace(/(<div class="logo"><b>)EXIT 12N(<\/b>)/, (_, open: string, close: string) => open + place + close);
  const meta = [`<meta property="og:title" content="${name}" />`, `<meta property="og:type" content="website" />`];
  if (area.description) {
    const d = escapeHtml(area.description);
    meta.unshift(`<meta name="description" content="${d}" />`);
    meta.push(`<meta property="og:description" content="${d}" />`);
  }
  return html.replace(/<title>[^<]*<\/title>/, `<title>${name}</title>\n    ${meta.join("\n    ")}`);
}

/** The area's own file, or null for Exit 12N (no EXIT12N_AREA) . */
export function areaFile(key: string, root = fileURLToPath(new URL("../", import.meta.url))): { name: string; shortName?: string; description?: string } | null {
  if (!key) return null;
  const path = `${root}10-fetch-the-ground/areas/${key}.json`;
  if (!existsSync(path)) throw new Error(`EXIT12N_AREA=${key}: no 10-fetch-the-ground/areas/${key}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as { name: string; shortName?: string; description?: string };
}

/** Exit 12N Tactical's name (40-vote-on-proposals/14-keep-it-tactical.ts), for its page built with VITE_VIEW=tactical. */
export const TACTICAL_PAGE = { name: "Exit 12N Tactical", shortName: "EXIT 12N TACTICAL", description: "Paint and other low-touch changes only: the Exit 12N proposals that can be done tactically, and a vote on each." };

/** The final map's name (40-vote-on-proposals/16-show-only-the-top.ts), for the map built with VITE_VIEW=final. */
export const FINAL_PAGE = { name: "Exit 12N: the final map", shortName: "EXIT 12N", description: "The top Exit 12N proposals on one map: the most voted that fit together, and a vote on each." };

/** What names the page: the area's file, Exit 12N Tactical's or the final map's name on its page, or null for Exit 12N's own shell. */
export function pageOf(areaKey: string, view: string | undefined): { name: string; shortName?: string; description?: string } | null {
  return areaFile(areaKey) ?? ({ tactical: TACTICAL_PAGE, final: FINAL_PAGE }[(view ?? "").trim()] ?? null);
}

export function nameThePage(): Plugin {
  return { name: "exit12n-name-the-page", transformIndexHtml: (html) => {
    const key = (process.env.EXIT12N_AREA ?? "").trim();
    const named = namedHtml(html, pageOf(key, process.env.VITE_VIEW));
    // an area's page is not on exit12n.org; Exit 12N's and its Tactical page are, and take the domain's tags and receiver
    if (areaFile(key) || process.env.EXIT12N_DOMAIN_EXPORT !== "1") return named;
    return rootMetadata(named, (process.env.EXIT12N_BASE_PATH || "/").replace(/\/?$/, "/")).replace("<head>", `<head><script>${receiverSource().replace(/<\/script/gi, "<\\/script")}</script>`);
  } };
}
