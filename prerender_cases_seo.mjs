#!/usr/bin/env node
// prerender_cases_seo_v1.mjs
// 価値ある判例（個別意見あり = cases_index の opi>0）だけを静的HTML化し dist/case/{id}/index.html を出力する。
// 既存 prerender-seo.mjs（判事・注目記事）は変更しない “追加ステップ”。
// build 例:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/prerender-seo.mjs && node scripts/prerender-cases-seo.mjs"
//
// 前提（環境に合わせて要確認）:
//   - データは dist/app-data 配下（public/app-data が Vite で dist へコピーされる）。
//   - テンプレは dist/index.html。マウント点は <div id="root"></div>（createRoot 描画＝置換前提）。
//   - 異なる場合は DIST / ROOT_RE / APP の3点だけ直せば動く。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";

const DIST = "dist";
const APP = join(DIST, "app-data");
const ROOT_RE = /(<div id="root">)(<\/div>)/i;        // マウント点（必要なら id を変更）
const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/$/, "");
const SITE_NAME = "最高裁ウォッチ";
const TITLE_MAX = 20;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n = TITLE_MAX) => { s = String(s || ""); return s.length > n ? s.slice(0, n) + "…" : s; };
const isoFromSd = (sd) => { const t = String(sd || ""); return /^\d{8}$/.test(t) ? `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}` : undefined; };

// ---- データ ----
const meta = JSON.parse(readFileSync(join(APP, "meta.json"), "utf8"));
const SHARDS = meta.shards || 50;
const index = JSON.parse(readFileSync(join(APP, "cases_index.json"), "utf8"));
const template = readFileSync(join(DIST, "index.html"), "utf8");

const shardCache = {};
const loadShard = (n) => (shardCache[n] ??= JSON.parse(readFileSync(join(APP, "cases", `${n}.json`), "utf8")));

// ---- 対象: 個別意見あり ----
const targets = index.filter((c) => (parseInt(c.opi, 10) || 0) > 0);

// ---- <head> 差し込み ----
const headInject = ({ title, desc, url, jsonld }) => [
  `<title>${esc(title)}</title>`,
  `<meta name="description" content="${esc(desc)}">`,
  `<link rel="canonical" href="${esc(url)}">`,
  `<meta property="og:type" content="article">`,
  `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
  `<meta property="og:title" content="${esc(title)}">`,
  `<meta property="og:description" content="${esc(desc)}">`,
  `<meta property="og:url" content="${esc(url)}">`,
  `<meta name="twitter:card" content="summary">`,
  `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>`,
].join("\n  ");

// ---- #root 本文（クローラ向け。マウント時に React が置換） ----
const bodyInject = (rec, c, pdf, detail) => {
  const ops = (rec.individualOpinions || []).map((o) => `<li>${esc(o.opinionType)}：${esc(o.judge)}</li>`).join("");
  const panel = (rec.panel || []).map((p) => esc(p.name) + (p.presiding ? "（裁判長）" : "")).join("、");
  return `
  <article>
    <h1>${esc(rec.caseName || c.name)}</h1>
    <p>${esc(rec.court || "")} ${esc(rec.division || "")}／${esc(rec.date || c.date || "")}／${esc(rec.caseNumber || c.no || "")}／${esc(rec.outcome || c.outcome || "")}</p>
    ${rec.summary ? `<h2>ひとことで言うと</h2><p>${esc(rec.summary)}</p>` : ""}
    ${rec.legalPoint ? `<h2>判決のポイント</h2><p>${esc(rec.legalPoint)}</p>` : ""}
    ${rec.dissent ? `<h2>個別意見</h2><p>${esc(rec.dissent)}</p>` : ""}
    ${ops ? `<h2>個別意見を述べた裁判官</h2><ul>${ops}</ul>` : ""}
    ${panel ? `<p>裁判体：${panel}</p>` : ""}
    <p><a href="${esc(pdf)}">判決全文（PDF）</a> ／ <a href="${esc(detail)}">裁判所の判例ページ</a></p>
    <p>要約・判決のポイントはAIによる要約・編集です。正確な内容は判決全文をご確認ください。</p>
  </article>`;
};

const buildHtml = (rec, c) => {
  const id = c.id;
  const url = `${SITE_URL}/case/${id}`;
  const pdf = `${meta.pdfBase}${id}.pdf`;
  const detail = `${meta.detailBase}${id}/detail2/index.html`;
  const title = `${clip(rec.caseName || c.name)}｜判例｜${SITE_NAME}`;
  const desc = clip(rec.summary || rec.legalPoint || rec.caseName || c.name || "", 110);
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: rec.caseName || c.name,
    description: desc,
    datePublished: isoFromSd(c.sd),
    url,
    publisher: { "@type": "Organization", name: SITE_NAME },
    isAccessibleForFree: true,
  };
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, "");                 // 既存titleを除去
  html = html.replace(/<meta\s+name=["']description["'][^>]*>/i, "");   // 既存descriptionを除去（重複防止）
  html = html.replace(/<\/head>/i, `  ${headInject({ title, desc, url, jsonld })}\n</head>`);
  html = html.replace(ROOT_RE, `$1${bodyInject(rec, c, pdf, detail)}$2`);
  return html;
};

let written = 0, missing = 0;
for (const c of targets) {
  const shard = loadShard((parseInt(c.id, 10) || 0) % SHARDS);
  const rec = shard[c.id];
  if (!rec) { missing++; continue; }
  const out = join(DIST, "case", String(c.id), "index.html");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildHtml(rec, c), "utf8");
  written++;
}
console.log(`[prerender-cases] targets=${targets.length} written=${written} missing=${missing}`);
