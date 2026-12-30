#!/usr/bin/env node
// prerender-cases-seo.mjs (v4)
// v4: 通称（src/case_aliases.json。Winny事件など）を title・h1・説明文・JSON-LD（alternateName）・パンくずに入れる。
// v4: 「この判例に関連するページ」（src/related.js。テーマ・解説・裁判官ごとの個別意見・同じ日の判決）と、テーマへのリンクを出力。
// v3: 「争点の条文と裁判官の読み分け」（editorial.json の cases[id].reading）も出力。
// v2: 運営者の「ここがポイント」と読み物への導線（src/editorial.json）を出力。
// index対象の判例（cases_index の ix。gen-indexable.mjs が付ける）だけを静的HTML化し dist/case/{id}/index.html を出力する。
// 既存 prerender-seo.mjs（判事・注目記事）は変更しない “追加ステップ”。
// build 例:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/prerender-seo.mjs && node scripts/prerender-cases-seo.mjs"
//
// v2の変更点:
//   - 個別意見に headline / summary / stance が入ったので本文に出す。
//     サイト最大の資産がクローラから見えていなかったのを解消する。
//   - 連名の共同意見は judges[] を持つため、代表1名ではなく全員を列挙する。
//     （夫婦別姓大法廷決定で7名の意見が4件にまとまり、3名が本文から欠けていた）
//   - JSON-LD に個別意見を載せ、descriptionは意見の見出しを織り込む。
//
// 前提（環境に合わせて要確認）:
//   - データは dist/app-data 配下（public/app-data が Vite で dist へコピーされる）。
//   - テンプレは dist/index.html。マウント点は <div id="root"></div>（createRoot 描画＝置換前提）。
//   - 異なる場合は DIST / ROOT_RE / APP の3点だけ直せば動く。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { buildRelatedContext, relatedFor, caseTopicsFor, caseTitle as relCaseTitle } from "../src/related.js"; // 関連の枠とタグ行（App.jsx と同じ中身）

// 運営者の原稿（src/editorial.json）：判例冒頭の「ここがポイント」と読み物への導線。App.jsx と同じ内容を出す
const EDITORIAL = (() => { try { return JSON.parse(readFileSync("src/editorial.json", "utf8")); } catch { return {}; } })();
// 判例の通称。{ "81846": { name: "Winny事件", aka: ["ウィニー事件"] } }。App.jsx の caseAlias と同じ
const ALIASES = (() => { try { return JSON.parse(readFileSync("src/case_aliases.json", "utf8")).cases || {}; } catch { return {}; } })();
const GUIDES_ALL = (() => { try { return JSON.parse(readFileSync("src/guides.json", "utf8")); } catch { return []; } })();
// 問いごとの答えと人数（画面の IssueVotes と同じ中身。判決原文で人数を確かめた判例だけ）
const issuesHtml = (rec) => {
  const list = Array.isArray(rec.issues) ? rec.issues : [];
  if (!list.length) return "";
  const side = (x, one) => `${esc(x.label)} ${x.n}人${one ? "（全員）" : x.names && x.names.length ? `（${x.names.map(esc).join("、")}）` : ""}`;
  return `<h2>問いごとの答えと裁判官の人数</h2><ul>` + list.map((it) => {
    const sp = it.split || [];
    return `<li>${esc(it.q)}<br>答え：${esc(it.a)}（${sp.map((x) => side(x, sp.length === 1)).join("／")}）</li>`;
  }).join("") + `</ul>`;
};

function editorialHtml(id) {
  const ed = (EDITORIAL.cases || {})[String(id)];
  if (!ed) return "";
  const siteUrl = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
  const e = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let h = "";
  if (ed.points && ed.points.length) {
    h += `<h2>ここがポイント</h2>` + ed.points.map((t) => `<p>${e(t)}</p>`).join("") +
      ((ed.sources || []).length ? `<p>出典：${ed.sources.map((x) => `<a href="${e(x.href)}">${e(x.label)}</a>`).join("／")}</p>` : "");
  }
  const r = ed.reading;
  if (r) {
    h += `<h2>${e(r.title || "争点の条文と裁判官の読み分け")}</h2>` +
      `<p>争点の条文：${e(r.articleLabel)}${(r.articles || []).length ? `（${r.articles.map((a) => `<a href="${siteUrl}/guide/${a.slug}">${e(a.label)}の解説</a>`).join("・")}）` : ""}</p>` +
      (r.sameAs ? `<p>同じ日に出た判決（<a href="${siteUrl}/case/${r.sameAs}">${r.sameAs}</a>）と同じ内容です。</p>` : "") +
      (r.paras || []).map((t) => `<p>${e(t)}</p>`).join("") +
      (r.table ? `<table><thead><tr>${r.table.head.map((x) => `<th>${e(x)}</th>`).join("")}</tr></thead><tbody>${r.table.rows.map((row) => `<tr>${row.map((c) => `<td>${e(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "") +
      (r.after || []).map((t) => `<p>${e(t)}</p>`).join("") +
      (r.point ? `<p>読みどころ：${e(r.point)}</p>` : "") +
      ((r.related || []).length ? `<p>あわせて読む：${r.related.map((id) => `<a href="${siteUrl}/case/${id}">${e((REL.byId.get(String(id)) && relCaseTitle(REL.byId.get(String(id)), REL)) || `判例 ${id}`)}</a>`).join("／")}</p>` : "") +
      ((r.sources || []).length ? `<p>出典：${r.sources.map((x) => `<a href="${e(x.href)}">${e(x.label)}</a>`).join("／")}</p>` : "");
  }
  const art = ed.article && GUIDES_ALL.find((g) => g.slug === ed.article && !g.draft);
  if (art) h += `<p>読み物：<a href="${siteUrl}/guide/${art.slug}">${e(art.title)}</a></p>`;
  return h;
}

const DIST = "dist";
const APP = join(DIST, "app-data");
const ROOT_RE = /(<div id="root">)(<\/div>)/i;        // マウント点（必要なら id を変更）
const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/$/, "");
const SITE_NAME = "最高裁ウォッチ";
const TITLE_MAX = 20;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n = TITLE_MAX) => { s = String(s || ""); return s.length > n ? s.slice(0, n) + "…" : s; };
const isoFromSd = (sd) => { const t = String(sd || ""); return /^\d{8}$/.test(t) ? `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}` : undefined; };

// 連名の共同意見は judges[] を持つ。単独なら judge から組み立てる
const namesOf = (o) => (o.judges && o.judges.length)
  ? o.judges.map((j) => j.name).filter(Boolean)
  : [o.judge].filter(Boolean);

// ---- データ ----
const meta = JSON.parse(readFileSync(join(APP, "meta.json"), "utf8"));
const SHARDS = meta.shards || 50;
const index = JSON.parse(readFileSync(join(APP, "cases_index.json"), "utf8"));
const template = readFileSync(join(DIST, "index.html"), "utf8");

const shardCache = {};
const loadShard = (n) => (shardCache[n] ??= JSON.parse(readFileSync(join(APP, "cases", `${n}.json`), "utf8")));

// 下級審（地裁・高裁）の判決要約。判例IDごとの配列
let lower = {};
try { lower = JSON.parse(readFileSync(join(APP, "lower_courts.json"), "utf8")); } catch { lower = {}; }

// 関連の枠（v4）：テーマ・解説・注目の個別意見・裁判官ごとの個別意見・同じ日の判決。App.jsx の RelatedPages と同じ
const readOr = (path, dflt) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return dflt; } };
const REL = buildRelatedContext({
  casesIndex: index,
  topics: readOr(join(APP, "topics.json"), { topics: [] }),
  guides: GUIDES_ALL,
  editorial: EDITORIAL,
  notable: readOr("src/notable_opinions.json", []),
  aliases: ALIASES,
  judgeIndex: readOr(join(APP, "judge_index.json"), {}),
  judges: readOr(join(APP, "judges.json"), []),
});
const relatedHtml = (id, rec) => {
  const groups = relatedFor(id, rec, REL);
  if (!groups.length) return "";
  return `<h2>この判例に関連するページ</h2>` + groups.map((g) =>
    `<h3>${esc(g.title)}</h3><ul>` +
    g.items.map((it) => `<li><a href="${SITE_URL}${esc(it.href)}">${esc(it.title)}</a>${it.sub || it.type ? `（${esc([it.type, it.sub].filter(Boolean).join("・"))}）` : ""}</li>`).join("") +
    `</ul>` + (g.more ? `<p><a href="${SITE_URL}${esc(g.more.href)}">${esc(g.more.label)}</a></p>` : "")
  ).join("");
};
const tagsHtml = (id) => {
  const tps = caseTopicsFor(id, REL);
  return tps.length ? `<p>テーマ：${tps.map((t) => `<a href="${SITE_URL}/topics/${esc(t.slug)}">${esc(t.label)}</a>`).join("／")}</p>` : "";
};

// ---- 対象: index対象（gen-indexable.mjs が付ける ix）。ix が無ければ従来どおり個別意見あり ----
const hasIx = index.some((c) => c.ix);
const targets = index.filter((c) => hasIx ? c.ix : (parseInt(c.opi, 10) || 0) > 0);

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
  const opinions = rec.individualOpinions || [];
  const hasSummary = opinions.some((o) => o.summary || o.headline);

  // 意見ごとに見出しと要約まで出す。ここがこのサイト固有の内容になる
  const opsHtml = opinions.map((o) => {
    const names = namesOf(o).join("・");
    const label = `${esc(o.opinionType || "個別意見")}：${esc(names)}`;
    const head = o.headline ? `<br><strong>${esc(o.headline)}</strong>` : "";
    const stance = o.stance ? `（${esc(o.stance)}）` : "";
    const body = o.summary ? `<br>${esc(o.summary)}` : "";
    return `<li>${label}${stance}${head}${body}</li>`;
  }).join("");

  const panel = (rec.panel || []).map((p) => esc(p.name) + (p.presiding ? "（裁判長）" : "")).join("、");

  // 下級審の判決（何が訴えられ、どう判断されたか）
  const lowerHtml = (lower[String(c.id)] || []).map((l) =>
    `<li>${esc(l.role || "")}：${esc(l.court || "")} ${esc(l.date || "")}${l.outcome ? `（${esc(l.outcome)}）` : ""}` +
    `${l.claim ? `<br>訴え：${esc(l.claim)}` : ""}${l.ruling ? `<br>判断：${esc(l.ruling)}` : ""}</li>`).join("");

  const al = ALIASES[String(c.id)];
  return `
  <article>
    <h1>${al ? `${esc(al.name)}${rec.question ? "<br>" : ""}` : ""}${al && !rec.question ? "" : esc(rec.question || rec.caseName || c.name)}</h1>
    ${rec.question || al ? `<p>${esc(rec.caseName || c.name)}</p>` : ""}
    ${al && (al.aka || []).length ? `<p>別名：${(al.aka || []).map(esc).join("、")}</p>` : ""}
    ${rec.question && rec.answer ? `<h2>最高裁の答え</h2><p>${esc(rec.answer)}${rec.also ? `<br>あわせて：${esc(rec.also)}` : ""}</p>` : ""}
    ${issuesHtml(rec)}
    ${editorialHtml(c.id)}
    ${tagsHtml(c.id)}
    <p>${esc(rec.court || "")} ${esc(rec.division || "")}／${esc(rec.date || c.date || "")}／${esc(rec.caseNumber || c.no || "")}／${esc(rec.outcome || c.outcome || "")}</p>
    ${rec.summary ? `<h2>ひとことで言うと</h2><p>${esc(rec.summary)}</p>` : ""}
    ${rec.summaryEasy ? `<h2>やさしい解説</h2><p>${esc(rec.summaryEasy)}</p>` : ""}
    ${rec.legalPoint ? `<h2>判決のポイント</h2><p>${esc(rec.legalPoint)}</p>` : ""}
    ${(!hasSummary && rec.dissent) ? `<h2>個別意見</h2><p>${esc(rec.dissent)}</p>` : ""}
    ${opsHtml ? `<h2>個別意見（${opinions.length}件）</h2><ul>${opsHtml}</ul>` : ""}
    ${lowerHtml ? `<h2>この事件の下級審の判決</h2><ul>${lowerHtml}</ul>` : ""}
    ${panel ? `<p>裁判体：${panel}</p>` : ""}
    <p><a href="${esc(pdf)}">判決全文（PDF）</a> ／ <a href="${esc(detail)}">裁判所の判例ページ</a></p>
    <p>要約・判決のポイントはAIによる要約・編集です。正確な内容は判決全文をご確認ください。</p>
    ${relatedHtml(c.id, rec)}
  </article>`;
};

const buildHtml = (rec, c) => {
  const id = c.id;
  const url = `${SITE_URL}/case/${id}`;
  const pdf = `${meta.pdfBase}${id}.pdf`;
  const detail = `${meta.detailBase}${id}/detail2/index.html`;
  // 問い形式タイトルがあればそれを主見出しにする（事件名は「損害賠償請求事件」等の重複が多く区別できないため）
  const al = ALIASES[String(id)];
  // 通称があれば先頭に（「Winny事件｜問い｜最高裁ウォッチ」）。App.jsx の title と同じ形
  const title = al
    ? `${al.name}｜${clip(rec.question || rec.caseName || c.name, Math.max(12, 32 - al.name.length))}｜${SITE_NAME}`
    : rec.question
    ? `${clip(rec.question, 32)}｜${SITE_NAME}`
    : `${clip(rec.caseName || c.name)}｜判例｜${SITE_NAME}`;

  // 意見の見出しがあれば説明文に織り込む。「誰がどう割れたか」は検索結果での訴求力が高い。
  // 要約をそのまま入れると110字で尽きて見出しが載らないため、見出しの分だけ先に切り詰める。
  const opinions = rec.individualOpinions || [];
  const heads = opinions.map((o) => o.headline).filter(Boolean).slice(0, 2);
  const base = rec.summary || rec.legalPoint || rec.caseName || c.name || "";
  const headPart = heads.join("／");
  // 通称があれば「Winny事件（平成23年12月19日 最高裁第三小法廷決定）。」を先頭に置く
  const pre = al ? `${al.name}（${rec.date || c.date || ""} 最高裁${rec.division || ""}${rec.judgeKind || ""}）。` : "";
  const room = 110 - pre.length;
  const desc = pre + (heads.length
    ? clip(`${clip(base, Math.max(30, room - 2 - headPart.length))}／${headPart}`, room)
    : clip(base, room));

  const jsonld = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: rec.question || rec.caseName || c.name,
    ...(rec.question ? { alternativeHeadline: rec.caseName || c.name } : {}),
    ...(al ? { name: al.name, alternateName: [al.name, ...(al.aka || [])] } : {}),
    description: desc,
    datePublished: isoFromSd(c.sd),
    url,
    publisher: { "@type": "Organization", name: SITE_NAME },
    isAccessibleForFree: true,
  };
  // 個別意見を著者付きのコメントとして構造化する
  if (opinions.length) {
    jsonld.commentCount = opinions.length;
    jsonld.comment = opinions.slice(0, 20).map((o) => ({
      "@type": "Comment",
      author: namesOf(o).map((nm) => ({ "@type": "Person", name: nm })),
      name: o.headline || o.opinionType || undefined,
      text: o.summary || undefined,
    }));
  }

  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, "");                 // 既存titleを除去
  html = html.replace(/<meta\s+name=["']description["'][^>]*>/i, "");   // 既存descriptionを除去（重複防止）
  html = html.replace(/<\/head>/i, `  ${headInject({ title, desc, url,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["判例を探す", `${SITE_URL}/cases`], [(al && al.name) || rec.question || rec.caseName || c.name, url]]) })}\n</head>`);
  html = html.replace(ROOT_RE, `$1${bodyInject(rec, c, pdf, detail)}$2`);
  return html;
};

let written = 0, missing = 0, withOps = 0;
for (const c of targets) {
  const shard = loadShard((parseInt(c.id, 10) || 0) % SHARDS);
  const rec = shard[c.id];
  if (!rec) { missing++; continue; }
  if ((rec.individualOpinions || []).some((o) => o.summary)) withOps++;
  const out = join(DIST, "case", String(c.id), "index.html");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildHtml(rec, c), "utf8");
  written++;
}
console.log(`[prerender-cases] targets=${targets.length} written=${written} missing=${missing} 意見要約あり=${withOps}`);
