// gen-sitemap.mjs
// A-1: robots.txt と sitemap（index + main + cases-pri + cases）を dist/ に生成する。
// Vercelのビルド（vite build の後）で実行する想定。Node 18+。
//
// 使い方（package.json の build に追記）:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/prerender-seo.mjs"
//
// 公開URL（canonical）は環境変数 SITE_URL で指定。未設定なら既定の vercel ドメイン。
//   Vercel: Settings → Environment Variables に SITE_URL = https://example.com など。
//
// v2 変更点:
//   - 静的ページに /timeline を追加（App v0.1.13 の在任・国民審査タブ）
//   - 判例sitemapを2分割: 個別意見あり（opi>0・静的化済み）= sitemap-cases-pri.xml（priority 0.6・lastmodあり）
//                         それ以外 = sitemap-cases.xml（priority 0.3）

import fs from "node:fs";
import path from "node:path";

// ---- 設定（必要に応じてパスを調整）----
const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const NOTABLE = "src/notable_opinions.json"; // アプリと共有する記事データ
const TODAY = new Date().toISOString().slice(0, 10);

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const enc = (s) => encodeURIComponent(String(s));
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function urlTag(loc, lastmod, priority) {
  return `  <url>\n    <loc>${xmlEsc(loc)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ""}${priority ? `\n    <priority>${priority}</priority>` : ""}\n  </url>`;
}
function sitemapDoc(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

// ---- データ読込 ----
const judges = readJSON(path.join(APPDATA, "judges.json"));
const opinions = readJSON(NOTABLE);
let cases = [];
try { cases = readJSON(path.join(APPDATA, "cases_index.json")); } catch { cases = []; }

// ---- main sitemap（静的ページ＋判事＋注目記事）----
const mainUrls = [];
for (const p of ["/", "/judges", "/cases", "/matrix", "/timeline"]) {
  mainUrls.push(urlTag(`${SITE_URL}${p}`, TODAY, p === "/" ? "1.0" : "0.8"));
}
for (const j of judges) {
  const id = j.judgeId || j.id;
  if (!id) continue;
  mainUrls.push(urlTag(`${SITE_URL}/judge/${enc(id)}`, TODAY, "0.7"));
}
for (const o of opinions) {
  if (!o.id) continue;
  mainUrls.push(urlTag(`${SITE_URL}/opinion/${enc(o.id)}`, o.dateISO || TODAY, "0.9"));
}

// ---- cases sitemap（2分割: 静的化済み＝優先 / 残り＝長い尾）----
// prerender-cases-seo.mjs と同じ条件（opi>0）で優先側に振り分ける
const casePriUrls = [];
const caseUrls = [];
for (const c of cases) {
  if (c.id == null) continue;
  if ((c.opi || 0) > 0) {
    casePriUrls.push(urlTag(`${SITE_URL}/case/${enc(c.id)}`, TODAY, "0.6"));
  } else {
    caseUrls.push(urlTag(`${SITE_URL}/case/${enc(c.id)}`, undefined, "0.3"));
  }
}

// ---- 出力 ----
fs.writeFileSync(path.join(DIST, "sitemap-main.xml"), sitemapDoc(mainUrls));
fs.writeFileSync(path.join(DIST, "sitemap-cases-pri.xml"), sitemapDoc(casePriUrls));
fs.writeFileSync(path.join(DIST, "sitemap-cases.xml"), sitemapDoc(caseUrls));

const index = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${SITE_URL}/sitemap-main.xml</loc><lastmod>${TODAY}</lastmod></sitemap>\n  <sitemap><loc>${SITE_URL}/sitemap-cases-pri.xml</loc><lastmod>${TODAY}</lastmod></sitemap>\n  <sitemap><loc>${SITE_URL}/sitemap-cases.xml</loc><lastmod>${TODAY}</lastmod></sitemap>\n</sitemapindex>\n`;
fs.writeFileSync(path.join(DIST, "sitemap.xml"), index);

fs.writeFileSync(path.join(DIST, "robots.txt"),
  `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

console.log(`[sitemap] main=${mainUrls.length} cases-pri=${casePriUrls.length} cases=${caseUrls.length} site=${SITE_URL}`);
