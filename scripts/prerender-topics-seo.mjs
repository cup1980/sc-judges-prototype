// prerender-topics-seo.mjs
// テーマ別ページ（/topics, /topics/<slug>）を、初回HTMLに
// 固有の title / description / canonical / OGP / JSON-LD / 本文テキスト
// を埋め込んだ静的HTMLとして出力する。SPAはそのままハイドレートして引き継ぐ。
//
// なぜ必要か:
//   一般の人は「最高裁 判例」ではなく「NHK 受信料 判決」「旧統一教会 解散命令」で
//   検索する。テーマページはその検索語と本文が一致する唯一の入口になる。
//   SPAのままだとクローラが中身を取得できず、この入口が機能しない。
//
//  - dist/index.html を雛形として使う（prerender-seo.mjs と同じ）。
//  - 出力: dist/topics/index.html, dist/topics/<slug>/index.html
//  - 判例リストは本文に問いと答え（無ければ事件名と一行要約）・日付まで含める（クローラが読める形にする）。
//    問い・答え・事件番号は scripts/gen-votes.mjs が dist の topics.json に付けたものを読む。
//  - 解説（topics_essays.json 由来）があれば本文の先頭に出す。判例の要約ではなく編集記事であり、
//    このページ固有の内容として最も重要な部分。descriptionにも解説の冒頭を使う。
//
// 実行: vite build の後（package.json の build で他のprerenderと一緒に）。

import fs from "node:fs";
import path from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { nameWithAlias } from "./case-alias.mjs"; // 一覧の見出しを「事件名（通称）」に

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const TOPICS = path.join(APPDATA, "topics.json");
const OG_IMAGE = `${SITE_URL}/og.png`;

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

if (!fs.existsSync(TOPICS)) {
  console.log("[prerender-topics] topics.json がないためスキップします");
  process.exit(0);
}

const template = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

function headMeta({ title, desc, canonical, jsonld, type = "website" }) {
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="${type}">`,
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
}

function render({ title, desc, canonical, jsonld, type, bodyHtml }) {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  html = html.replace(/\s*<meta name="description"[^>]*>/i, ""); // 雛形の description と二重にしない
  const meta = headMeta({ title, desc, canonical, jsonld, type });
  html = html.replace(/<\/head>/i, `    ${meta}\n  </head>`);
  const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
  if (/<div id="root">\s*<\/div>/i.test(html)) {
    html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`);
  } else {
    html = html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
  }
  return html;
}

function writePage(segments, html) {
  const dir = path.join(DIST, ...segments);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
}

const data = readJSON(TOPICS);
const topics = data.topics || [];

// ---------- テーマ一覧 /topics ----------
{
  const canonical = `${SITE_URL}/topics`;
  const title = `テーマ別で読む最高裁判例｜${SITE_NAME}`;
  const desc = clip(
    `NHK受信料・旧統一教会・一票の格差・政教分離など、争点ごとに最高裁の判例をまとめました。` +
    `全${data.topicCount || topics.length}テーマ・延べ${data.caseCount || 0}件。事件名だけでは分からない判例の中身がわかります。`, 118);

  const jsonld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "name": title,
    "description": desc,
    "url": canonical,
    "hasPart": topics.map(t => ({
      "@type": "CollectionPage",
      "name": `${t.label}の最高裁判例`,
      "url": `${SITE_URL}/topics/${encodeURIComponent(t.slug)}`,
    })),
  };

  const listHtml = topics.map(t =>
    `<li><a href="${SITE_URL}/topics/${encodeURIComponent(t.slug)}">${esc(t.label)}</a>（${t.count}件` +
    `${t.span ? `・${esc(t.span)}` : ""}）${t.lead ? `<br>${esc(t.lead)}` : ""}</li>`
  ).join("");

  const bodyHtml =
    `<article><h1>テーマ別で読む最高裁判例</h1>` +
    `<p>最高裁の事件名は「損害賠償請求事件」のような法律上の名称のため、一覧を見ても何が争われたのか分かりません。` +
    `ここでは判決本文をもとに、争点ごとに判例を束ねています。</p>` +
    `<ul>${listHtml}</ul></article>`;

  writePage(["topics"], render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["テーマ別", canonical]]) }));
}

// ---------- 個別テーマ /topics/<slug> ----------
let n = 0;
for (const t of topics) {
  if (!t.slug) continue;
  const canonical = `${SITE_URL}/topics/${encodeURIComponent(t.slug)}`;
  const title = `${clip(t.label, 24)}の最高裁判例${t.count ? `${t.count}件` : ""}｜${SITE_NAME}`;
  // 解説があればその冒頭を説明文に使う（判例の要約より内容が濃く、検索結果での訴求力も高い）
  const lead0 = (t.essay && t.essay[0]) ? t.essay[0] : "";
  const desc = clip(
    lead0 || `${t.lead || ""}最高裁の判例${t.count}件を新しい順にまとめています。${t.span ? `対象期間は${t.span}。` : ""}`,
    118);

  const cases = t.cases || [];
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "name": title,
    "description": desc,
    "url": canonical,
    "isPartOf": { "@type": "WebSite", "name": SITE_NAME, "url": SITE_URL },
    "mainEntity": {
      "@type": "ItemList",
      "numberOfItems": cases.length,
      "itemListElement": cases.slice(0, 50).map((c, i) => ({
        "@type": "ListItem",
        "position": i + 1,
        "name": c.q || c.name || "",
        "url": `${SITE_URL}/case/${encodeURIComponent(c.id)}`,
      })),
    },
  };

  // 本文に問いと答え（無ければ事件名と一行要約）・日付・選挙の種類まで入れる。クローラはここを読む。画面（App.jsx の TopicCases）と同じ中身。
  const titleOf = (c) => c.q || nameWithAlias(c.name, c.id) || "（事件名なし）";
  const metaOf = (c) => [
    [c.elec, c.seat].filter(Boolean).join("・"),
    c.q ? nameWithAlias(c.name, c.id) : "",
    `${c.date || ""}${c.elec ? "判決" : ""}${c.div ? `・${c.div}` : ""}`, // 選挙の年と区別するため「判決」と書く。ほかのテーマは決定もあるので書かない
    c.gc ? `原審 ${c.gc}` : "",
    c.no || "",
    c.outcome || "",
  ].filter(Boolean).map(esc).join("／");
  const listHtml = cases.map(c =>
    `<li><a href="${SITE_URL}/case/${encodeURIComponent(c.id)}">${esc(titleOf(c))}</a>` +
    `${c.q && c.a ? ` → ${esc(c.a)}` : ""}<br>${metaOf(c)}` +
    `${!c.q && c.gist ? `<br>${esc(c.gist)}` : ""}</li>`
  ).join("");
  // まず読む判例（人が選んだ判例と、その理由）
  const byId = new Map(cases.map((c) => [String(c.id), c]));
  const picks = (t.picks || []).filter((p) => byId.has(String(p.id)));
  const picksHtml = picks.length
    ? `<h2>まず読む判例</h2><ul>` + picks.map((p) => {
        const c = byId.get(String(p.id));
        return `<li><a href="${SITE_URL}/case/${encodeURIComponent(c.id)}">${esc(p.why)}</a><br>${[c.elec, `${c.date || ""}判決`].filter(Boolean).map(esc).join("／")}</li>`;
      }).join("") + `</ul>`
    : "";

  // 解説（運営者による編集記事）。判例リストより前に置く。
  // クローラにも審査にも、ここがこのページ固有の内容として読まれる。
  const essay = t.essay || [];
  const essayHtml = essay.length
    ? (t.essayTitle ? `<h2>${esc(t.essayTitle)}</h2>` : "") +
      essay.map((para) => `<p>${esc(para)}</p>`).join("")
    : "";

  const bodyHtml =
    `<article><h1>${esc(t.label)}の最高裁判例</h1>` +
    (t.lead ? `<p>${esc(t.lead)}</p>` : "") +
    essayHtml +
    picksHtml +
    `<h2>このテーマの判例（${t.count}件${t.span ? `・${esc(t.span)}` : ""}）</h2>` +
    `<ul>${listHtml}</ul>` +
    `<p><a href="${SITE_URL}/topics">ほかのテーマを見る</a></p></article>`;

  if (essay.length) {
    jsonld.mainEntityOfPage = {
      "@type": "Article",
      "headline": t.essayTitle || `${t.label}の最高裁判例`,
      "articleBody": essay.join("\n"),
      "publisher": { "@type": "Organization", "name": SITE_NAME },
    };
  }

  writePage(["topics", t.slug], render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["テーマ別", `${SITE_URL}/topics`], [t.label, canonical]]) }));
  n++;
}

console.log(`[prerender-topics] テーマ一覧1件 / 個別テーマ${n}件 を出力しました`);
