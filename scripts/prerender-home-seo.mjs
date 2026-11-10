// prerender-home-seo.mjs
// トップページ（/）に、サイトの趣旨・テーマ解説・注目の個別意見への静的リンクを
// 初回HTMLとして埋め込む。SPAはそのままハイドレートして引き継ぐ。
//
// なぜ必要か:
//   クローラや審査員が最初に見るのはトップ。JS実行前は本文が空だと、
//   解説記事や意見要約といった独自コンテンツの存在がトップから見えない。
//
//  - dist/index.html を上書きする（他のprerenderと同じく vite build の後に実行）。
//  - 入力: dist/app-data/topics.json（テーマ・解説）, src/notable_opinions.json（注目の意見）
//  - 実行順: prerender-topics-seo の後ろでも前でもよいが、dist/index.html を雛形に使う
//    他スクリプトより「後」に実行すること（雛形にトップ本文が混ざるのを防ぐ）。

import fs from "node:fs";
import path from "node:path";

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const DIST = "dist";
const TOPICS = path.join(DIST, "app-data", "topics.json");
const NOTABLE = path.join("src", "notable_opinions.json");
const OG_IMAGE = `${SITE_URL}/og.png`;

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fb; } };

const indexPath = path.join(DIST, "index.html");
if (!fs.existsSync(indexPath)) {
  console.log("[prerender-home] dist/index.html がないためスキップします");
  process.exit(0);
}

const topicsData = readJSON(TOPICS, { topics: [] });
const topics = topicsData.topics || [];
const notable = readJSON(NOTABLE, []);

const GUIDES = [
  ["kokumin-shinsa", "国民審査とは", "最高裁裁判官を国民がチェックする制度のしくみ"],
  ["saikosai", "最高裁のしくみ", "大法廷・小法廷、15人の裁判官、裁判の流れ"],
  ["kobetsu-iken", "個別意見の読み方", "反対意見・補足意見・意見の違い"],
];

const title = `${SITE_NAME}｜最高裁判所の裁判官・判例データベース`;
const desc = clip(
  "最高裁判所の裁判官ごとの経歴・個別意見・判決結果を調べられる非公式データベース。" +
  "NHK受信料・旧統一教会など争点別の解説と、個別意見の要約を掲載しています。", 118);
const canonical = `${SITE_URL}/`;

const jsonld = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "name": SITE_NAME,
  "url": canonical,
  "description": desc,
  "inLanguage": "ja",
};

const topicsHtml = topics.map(t =>
  `<li><a href="${SITE_URL}/topics/${encodeURIComponent(t.slug)}">${esc(t.label)}</a>` +
  `${t.essayTitle ? ` — ${esc(t.essayTitle)}` : (t.lead ? ` — ${esc(clip(t.lead, 60))}` : "")}</li>`
).join("");

const guidesHtml = GUIDES.map(([slug, label, note]) =>
  `<li><a href="${SITE_URL}/guide/${slug}">${esc(label)}</a> — ${esc(note)}</li>`).join("");

const notableHtml = notable.map(o =>
  `<li><a href="${SITE_URL}/opinion/${encodeURIComponent(o.id)}">${esc(o.caseName)}</a>` +
  `（${esc(o.judgeName)}判事・${esc(o.opinionType)}・${esc(o.date)}）` +
  `${o.aiSummary ? `<br>${esc(clip(o.aiSummary, 90))}` : ""}</li>`).join("");

const bodyHtml =
  `<article><h1>${esc(SITE_NAME)} — 最高裁判所の裁判官と判例を調べる</h1>` +
  `<p>最高裁ウォッチは、最高裁判所の裁判官ごとの経歴、個別意見（反対意見・補足意見・意見）、判決結果を調べられる、個人運営の非公式データベースです。` +
  `裁判所の公開情報をもとに、事件名だけでは分からない判例の中身を、一般の方にも読める形で整理しています。</p>` +
  `<p>判例は争点ごとに束ね、運営者による解説記事を付けています。個別意見には一つずつ要約を付け、専門用語を避けた「やさしい」表示にも切り替えられます。</p>` +
  (topics.length ? `<h2>テーマ別に読む</h2><ul>${topicsHtml}</ul>` : "") +
  `<h2>基礎から知る</h2><ul>${guidesHtml}</ul>` +
  (notable.length ? `<h2>注目の個別意見</h2><ul>${notableHtml}</ul>` : "") +
  `<p><a href="${SITE_URL}/about">このサイトについて</a></p></article>`;

let html = fs.readFileSync(indexPath, "utf8");
html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
// 既存のdescription/canonical/OGPを除去してから入れ直す（二重出力を避ける）
html = html
  .replace(/\s*<meta\s+name="description"[^>]*>/gi, "")
  .replace(/\s*<link\s+rel="canonical"[^>]*>/gi, "")
  .replace(/\s*<meta\s+property="og:[^"]*"[^>]*>/gi, "")
  .replace(/\s*<meta\s+name="twitter:[^"]*"[^>]*>/gi, "");
const meta = [
  `<meta name="description" content="${esc(desc)}">`,
  `<link rel="canonical" href="${esc(canonical)}">`,
  `<meta property="og:type" content="website">`,
  `<meta property="og:title" content="${esc(title)}">`,
  `<meta property="og:description" content="${esc(desc)}">`,
  `<meta property="og:url" content="${esc(canonical)}">`,
  `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
  `<meta property="og:image" content="${esc(OG_IMAGE)}">`,
  `<meta name="twitter:card" content="summary_large_image">`,
  `<meta name="twitter:title" content="${esc(title)}">`,
  `<meta name="twitter:description" content="${esc(desc)}">`,
  `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>`,
].join("\n    ");
html = html.replace(/<\/head>/i, `    ${meta}\n  </head>`);

const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
if (/<div id="root">\s*<\/div>/i.test(html)) {
  html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`);
} else {
  html = html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
}

fs.writeFileSync(indexPath, html);
console.log(`[prerender-home] トップに本文を出力しました（テーマ${topics.length} / 解説${GUIDES.length} / 注目${notable.length}）`);
