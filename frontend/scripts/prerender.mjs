// Runs after `vite build`: writes real HTML for every public page.
import { readFileSync, writeFileSync } from "node:fs";
import { SITE, PAGES } from "../src/public/content.js";

const shell = readFileSync("dist/index.html", "utf8");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const ROOT = /<!--root-start-->[\s\S]*<!--root-end-->/;
if (!ROOT.test(shell)) throw new Error("root markers missing from index.html");

// app.html serves the private portal routes (/login, /admin ...)
writeFileSync("dist/app.html", shell
  .replace('content="index, follow"', 'content="noindex, follow"')
  .replace(/<link rel="canonical"[^>]*>/, ""));

for (const page of PAGES) {
  const url = SITE.url + page.path;
  const nav = [...PAGES, { path: "/login", nav: "Portal Login" }]
    .map((p) => `<a href="${p.path}">${p.nav}</a>`).join(" | ");
  const body = page.sections.map((s) =>
    `<h2>${esc(s.heading)}</h2>${s.text.map((t) => `<p>${esc(t)}</p>`).join("")}`).join("");

  const html = shell
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(page.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, a) => a + esc(page.description))
    .replace(/(<meta property="og:title" content=")[^"]*/, (_, a) => a + esc(page.title))
    .replace(/(<meta property="og:description" content=")[^"]*/, (_, a) => a + esc(page.description))
    .replace(/(<meta property="og:url" content=")[^"]*/, (_, a) => a + url)
    .replace(/(<link rel="canonical" href=")[^"]*/, (_, a) => a + url)
    .replace(ROOT, () => `<div style="padding:1rem"><nav>${nav}</nav><h1>${esc(page.heading)}</h1>${body}</div>`);

  writeFileSync(page.path === "/" ? "dist/index.html" : `dist${page.path}.html`, html);
}

writeFileSync("dist/sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  PAGES.map((p) => `  <url><loc>${SITE.url}${p.path}</loc></url>`).join("\n") +
  `\n</urlset>\n`);

console.log(`Prerendered ${PAGES.length} public pages`);