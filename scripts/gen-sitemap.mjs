// gen-sitemap.mjs (v6)
// v6 変更点: 判決・弁論の予定（/hearing）と、問いのある固定ページを追加
// v5 変更点: judges.json の noindex（データの乏しい退任裁判官）は載せない
// v4 変更点: lastmod を実際に変わった日にした（data/lastmod.json）。index対象の判例は cases_index の ix で判定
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
const TODAY = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 日本時間の今日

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
// 実際に中身が変わった日の台帳（scripts/update_lastmod.py が日次更新で作る）。無いページはビルド日
let LASTMOD = {};
try { LASTMOD = readJSON("data/lastmod.json"); } catch { LASTMOD = {}; }
const lm = (key) => (LASTMOD[key] && LASTMOD[key][1]) || TODAY;
const maxDate = (arr) => arr.filter(Boolean).sort().pop() || null;

// ---- main sitemap（静的ページ＋判事＋注目記事）----
const mainUrls = [];
// lastmod は「実際に変わった日」だけを書く（毎日今日にすると Google が lastmod を信用しなくなる）。
// トップと判例検索は毎日の新着で変わるので今日。それ以外の一覧は変わった日が分からないため書かない。
const LIST_LASTMOD = { "/": TODAY, "/cases": TODAY };
for (const p of ["/", "/opinions", "/judges", "/cases", "/matrix", "/origins", "/timeline"]) {
  mainUrls.push(urlTag(`${SITE_URL}${p}`, LIST_LASTMOD[p] || null, p === "/" ? "1.0" : "0.8"));
}
// 解説は src/guides.json から（記事を足せば自動で載る）。更新日は各記事の updated
// 下書き（draft: true）は載せない
const GUIDES = JSON.parse(fs.readFileSync("src/guides.json", "utf8")).filter(g => !g.draft);
let ranking = {};
try { ranking = readJSON(path.join(APPDATA, "ranking.json")); } catch { ranking = {}; }
mainUrls.push(urlTag(`${SITE_URL}/ranking`, ranking.generated || null, "0.6"));
mainUrls.push(urlTag(`${SITE_URL}/guide`, maxDate(GUIDES.map(g => g.updated)), "0.6"));
for (const g of GUIDES) mainUrls.push(urlTag(`${SITE_URL}/guide/${g.slug}`, g.updated || null, "0.6"));
// お知らせ（/news）。更新日は掲載済みのお知らせの最新日（日付が先の予約分は数えない）
{
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  let nw = [];
  try { nw = JSON.parse(fs.readFileSync("public/news.json", "utf8")); } catch { nw = []; }
  mainUrls.push(urlTag(`${SITE_URL}/news`, maxDate(nw.map((n) => n && n.date).filter((d) => d && d <= today)), "0.5"));
}
for (const p of ["/about", "/privacy", "/contact", "/shindan"]) {
  mainUrls.push(urlTag(`${SITE_URL}${p}`, null, "0.6"));
}
for (const j of judges) {
  const id = j.judgeId || j.id;
  if (!id || j.noindex) continue; // データの乏しい退任裁判官は載せない（gen-thin-judges.mjs）
  mainUrls.push(urlTag(`${SITE_URL}/judge/${enc(id)}`, lm(`judge/${id}`), "0.7"));
}
// ---- テーマ別（/topics/<slug>）----
// 「NHK 受信料 判決」のような検索語と一致する入口になるため優先度は高め。
let topics = [];
try { topics = (readJSON(path.join(APPDATA, "topics.json")).topics) || []; } catch { topics = []; }
mainUrls.push(urlTag(`${SITE_URL}/topics`, maxDate(topics.map(t => t.slug && lm(`topic/${t.slug}`))), "0.8"));
for (const t of topics) {
  if (!t.slug) continue;
  mainUrls.push(urlTag(`${SITE_URL}/topics/${enc(t.slug)}`, lm(`topic/${t.slug}`), "0.8"));
}

// ---- 判決・弁論の予定（/hearing）----
// 一覧と、問い・説明のある固定ページ（gen-hearings.mjs の ix）。問いがまだ無いものと、結果が出て60日を過ぎたものは載せない
{
  let hr = { pages: [] };
  try { hr = readJSON(path.join(APPDATA, "hearing_pages.json")); } catch { /* まだ無い環境 */ }
  if ((hr.pages || []).length) mainUrls.push(urlTag(`${SITE_URL}/hearing`, maxDate(hr.pages.map((p) => lm(`hearing/${p.slug}`))), "0.7"));
  for (const p of hr.pages || []) if (p.ix) mainUrls.push(urlTag(`${SITE_URL}/hearing/${enc(p.slug)}`, lm(`hearing/${p.slug}`), "0.7"));
}

for (const o of opinions) {
  if (!o.id) continue;
  mainUrls.push(urlTag(`${SITE_URL}/opinion/${enc(o.id)}`, o.dateISO || TODAY, "0.9"));
}

// ---- cases sitemap（opi>0＝静的化済みの価値ある判例のみ。opi=0はnoindexのため掲載しない）----
const casePriUrls = [];
const hasIx = cases.some((c) => c.ix);
for (const c of cases) {
  if (c.id == null) continue;
  if (hasIx ? c.ix : (c.opi || 0) > 0) {
    casePriUrls.push(urlTag(`${SITE_URL}/case/${enc(c.id)}`, lm(`case/${c.id}`), "0.6"));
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

console.log(`[sitemap] main=${mainUrls.length} cases-pri=${casePriUrls.length} (index対象のみ) site=${SITE_URL}`);
