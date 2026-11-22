// gen-sitemap.mjs (v3)
// A-1: robots.txt と sitemap（index + main + cases-pri + cases）を dist/ に生成する。
// Vercelのビルド（vite build の後）で実行する想定。Node 18+。
//
// 使い方（package.json の build に追記）:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/prerender-seo.mjs"
//
// 公開URL（canonical）は環境変数 SITE_URL で指定。未設定なら既定の vercel ドメイン。
//   Vercel: Settings → Environment Variables に SITE_URL = https://example.com など。
//
// v3 変更点（AdSense「有用性の低いコンテンツ」対策）:
//   - opi=0 の判例（約28,600件）をsitemapから完全除外（App側でnoindexも付与済み）
//   - 固定ページ（/about /privacy /contact /guide/*）を追加
// v2 変更点:
//   - 静的ページに /timeline を追加
//   - 個別意見あり（opi>0・静的化済み）= sitemap-cases-pri.xml（priority 0.6・lastmodあり）
//   - テーマ別（/topics/<slug>）= main（priority 0.8・検索語と一致しやすい入口のため高め）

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
for (const p of ["/", "/opinions", "/judges", "/cases", "/matrix", "/timeline", "/topics"]) {
  mainUrls.push(urlTag(`${SITE_URL}${p}`, TODAY, p === "/" ? "1.0" : "0.8"));
}
// 解説は src/guides.json から（記事を足せば自動で載る）
const GUIDE_SLUGS = JSON.parse(fs.readFileSync("src/guides.json", "utf8")).map(g => g.slug);
for (const p of ["/about", "/privacy", "/contact", "/shindan", "/ranking", "/guide", ...GUIDE_SLUGS.map(s => "/guide/" + s)]) {
  mainUrls.push(urlTag(`${SITE_URL}${p}`, TODAY, "0.6"));
}
for (const j of judges) {
  const id = j.judgeId || j.id;
  if (!id) continue;
  mainUrls.push(urlTag(`${SITE_URL}/judge/${enc(id)}`, TODAY, "0.7"));
}
// ---- テーマ別（/topics/<slug>）----
// 「NHK 受信料 判決」のような検索語と一致する入口になるため優先度は高め。
let topics = [];
try { topics = (readJSON(path.join(APPDATA, "topics.json")).topics) || []; } catch { topics = []; }
for (const t of topics) {
  if (!t.slug) continue;
  mainUrls.push(urlTag(`${SITE_URL}/topics/${enc(t.slug)}`, TODAY, "0.8"));
}

for (const o of opinions) {
  if (!o.id) continue;
  mainUrls.push(urlTag(`${SITE_URL}/opinion/${enc(o.id)}`, o.dateISO || TODAY, "0.9"));
}

// ---- cases sitemap（opi>0＝静的化済みの価値ある判例のみ。opi=0はnoindexのため掲載しない）----
const casePriUrls = [];
for (const c of cases) {
  if (c.id == null) continue;
  if ((c.opi || 0) > 0) {
    casePriUrls.push(urlTag(`${SITE_URL}/case/${enc(c.id)}`, TODAY, "0.6"));
  }
}

// ---- 出力 ----
fs.writeFileSync(path.join(DIST, "sitemap-main.xml"), sitemapDoc(mainUrls));
fs.writeFileSync(path.join(DIST, "sitemap-cases-pri.xml"), sitemapDoc(casePriUrls));
// v3: sitemap-cases.xml（opi=0）は生成しない。過去分が残っている場合に備えindexからも除外
try { fs.unlinkSync(path.join(DIST, "sitemap-cases.xml")); } catch {}

const index = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${SITE_URL}/sitemap-main.xml</loc><lastmod>${TODAY}</lastmod></sitemap>\n  <sitemap><loc>${SITE_URL}/sitemap-cases-pri.xml</loc><lastmod>${TODAY}</lastmod></sitemap>\n</sitemapindex>\n`;
fs.writeFileSync(path.join(DIST, "sitemap.xml"), index);

fs.writeFileSync(path.join(DIST, "robots.txt"),
  `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);

console.log(`[sitemap] main=${mainUrls.length} cases-pri=${casePriUrls.length} (opi=0 excluded) site=${SITE_URL}`);
