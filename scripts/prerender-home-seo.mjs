// prerender-home-seo.mjs (v3)
// v3: 今週の3本（home.json の features）を先頭に
// v2: 今日の問い・新着の割れた判決・これからの最高裁・新着の判例・ランキング上位・お知らせも静的HTMLに入れる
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
import { nameWithAlias } from "./case-alias.mjs"; // 一覧の見出しを「事件名（通称）」に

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

// 解説の一覧は src/guides.json から（記事を足せば自動で載る）
const GUIDES = JSON.parse(fs.readFileSync("src/guides.json", "utf8")).filter(g => !g.draft).map(g => [g.slug, g.title.split(" — ")[0], g.desc]);
const RELATED_SITES = JSON.parse(fs.readFileSync("src/related_sites.json", "utf8")); // 関連サイト（画面のフッターと共用）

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

// ---- 毎日変わる部分（v2）----
// 画面では JS で読み込む「今日の問い」「新着の割れた判決」「これからの最高裁」「お知らせ」なども、
// 検索エンジンが最初に読むHTMLに入れる。毎日更新されていることと、判例ページへの入口を伝えるため。
const APPDATA = path.join(DIST, "app-data");
const home = readJSON(path.join(APPDATA, "home.json"), { cases: [] });
const homeCases = home.cases || [];
const caseIndex = readJSON(path.join(APPDATA, "cases_index.json"), []);
const ranking = readJSON(path.join(APPDATA, "ranking.json"), {});
const hearings = (readJSON(path.join(APPDATA, "hearings.json"), {}).items) || [];
// 日付が今日（日本時間）より先のお知らせは出さない（予約掲載。App.jsx の visibleNews と同じ）
const todayJst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const news = readJSON(path.join(DIST, "news.json"), []).filter((n) => n && n.date && n.text && String(n.date) <= todayJst);

// App.jsx の jstToday / splitLabel と同じ計算（画面と同じ1件・同じ表記になるように）
const jstNow = new Date(Date.now() + 9 * 3600 * 1000);
const jstToday = jstNow.getUTCFullYear() * 10000 + (jstNow.getUTCMonth() + 1) * 100 + jstNow.getUTCDate();
const splitLabel = (c) => {
  if (!c.dn) return c.opi ? `個別意見 ${c.opi}件` : "";
  if (c.pn > c.dn) return `${c.pn - c.dn}対${c.dn}`;
  return `反対意見 ${c.dn}人`;
};
// 答えの横に書く人数（App.jsx の answerVotes と同じ）。問いへの人数（iv）が分かればそれ、無ければ結論への賛否だと分かるように書く
const answerVotes = (c) => (c.iv != null ? c.iv : c.dn && c.pn > c.dn ? `結論は${splitLabel(c)}` : splitLabel(c));
const caseUrl = (id) => `${SITE_URL}/case/${encodeURIComponent(id)}`;
const sdDisp = (sd) => { const t = String(sd); return `${t.slice(0, 4)}年${+t.slice(4, 6)}月${+t.slice(6, 8)}日`; };
const ixIds = new Set(caseIndex.filter((c) => c.ix || (c.opi || 0) > 0).map((c) => String(c.id)));

// 今週の3本（home.json の features。v3・v1.0.38）。画面と同じ3本を、人数・見出し・補足・記事へのリンクで出す
const featHtml = (() => {
  const f = home && home.features;
  if (!f || !Array.isArray(f.items) || !f.items.length) return "";
  return `<h2>今週の3本</h2><ul>` + f.items.map((it) =>
    `<li><strong>${esc(it.slot)}</strong>（${esc([it.kicker, it.year].filter(Boolean).join("・"))}）<br>` +
    (it.figure ? it.figure.map((fg) => `${esc(fg.label)}：${fg.n}人（${fg.total}人中）`).join("／") + "<br>" : "") +
    `<a href="${SITE_URL}${esc(it.href)}">${esc(it.title)}</a><br>${esc(it.sub || "")}</li>`).join("") + `</ul>`;
})();

const todayQ = (() => {
  if (!homeCases.length) return null;
  const pool = [...homeCases].sort((a, b) => Number(a.id) - Number(b.id));
  return pool[(Math.imul(jstToday, 2654435761) >>> 0) % pool.length];
})();
const todayHtml = todayQ
  ? `<h2>今日の問い</h2><p><a href="${caseUrl(todayQ.id)}">${esc(todayQ.q)}</a><br>最高裁の答え：${esc(todayQ.a)}` +
    ((todayQ.dn || todayQ.iv) && answerVotes(todayQ) ? `（${esc(answerVotes(todayQ))}）` : "") + (todayQ.al ? `<br>あわせて：${esc(todayQ.al)}` : "") +
    `（${[todayQ.t, todayQ.dt].filter(Boolean).map(esc).join("・")}）</p>`
  : "";

const splitGroups = new Map();
for (const c of homeCases) {
  if (!c.dn) continue;
  const k = `${c.dt}|${c.t}`;
  if (!splitGroups.has(k) && splitGroups.size < 5) splitGroups.set(k, c);
}
const splitHtml = splitGroups.size
  ? `<h2>新着の割れた判決</h2><ul>` + [...splitGroups.values()].map((c) =>
      `<li><a href="${caseUrl(c.id)}">${esc(c.q)}</a>（${[c.dt, c.div].filter(Boolean).map(esc).join("・")}）` +
      `<br>最高裁の答え：${esc(c.a)}${answerVotes(c) ? `（${esc(answerVotes(c))}）` : ""}${c.al ? `<br>あわせて：${esc(c.al)}` : ""}${c.hl ? `<br>反対意見：${esc(c.hl)}` : ""}</li>`).join("") + `</ul>`
  : "";

// これからの最高裁：今日以降の期日（早い順）と、直近14日に出た判決
const recentFrom = (() => { const d = new Date(jstNow.getTime() - 14 * 864e5); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); })();
const upcoming = hearings.filter((h) => h.d >= jstToday).sort((a, b) => a.d - b.d).slice(0, 5);
const decided = hearings.filter((h) => h.d < jstToday && h.d >= recentFrom && h.kind === "判決" && h.caseId).sort((a, b) => b.d - a.d).slice(0, 5);
const hearingItem = (h, done) => {
  const q = h.rq || h.q;
  const name = `${esc(h.name || "")}事件`;
  // 判決文が載ったものは判例ページへ、予定は事案ごとの固定ページ（/hearing/…）へ
  const href = done && h.caseId ? caseUrl(h.caseId) : h.slug ? `${SITE_URL}/hearing/${encodeURIComponent(h.slug)}` : "";
  const link = (text) => (href ? `<a href="${href}">${text}</a>` : text);
  const label = `${sdDisp(h.d)} ${esc(h.div || "")}・${esc(h.kind || "")}：${q ? name : link(name)}`;
  const qPart = q ? `<br>${link(esc(q))}` : "";
  const aPart = done && h.ra ? `<br>最高裁の答え：${esc(h.ra)}` : "";
  return `<li>${label}${qPart}${aPart}</li>`;
};
const scheduleHtml = (upcoming.length || decided.length)
  ? `<h2>これからの最高裁</h2>` +
    (upcoming.length ? `<h3>予定されている判決・弁論</h3><ul>${upcoming.map((h) => hearingItem(h, false)).join("")}</ul>` : "") +
    (decided.length ? `<h3>判決が出ました</h3><ul>${decided.map((h) => hearingItem(h, true)).join("")}</ul>` : "") +
    `<p><a href="${SITE_URL}/hearing">判決・弁論の予定と結果をすべて見る</a></p>`
  : "";

// 新着の判例：index対象の判例を新しい順に10件
const latest = caseIndex.filter((c) => ixIds.has(String(c.id)) && c.sd).sort((a, b) => b.sd - a.sd).slice(0, 10);
const latestHtml = latest.length
  ? `<h2>新着の判例</h2><ul>` + latest.map((c) =>
      `<li><a href="${caseUrl(c.id)}">${esc(c.q || nameWithAlias(c.name, c.id))}</a>（${[c.q && nameWithAlias(c.name, c.id), c.date, c.div, c.outcome].filter(Boolean).map(esc).join("・")}）</li>`).join("") +
    `</ul><p><a href="${SITE_URL}/cases">判例を探す</a></p>`
  : "";

// よく見られている判例（ランキングの上位5件）
const rankCases = (ranking.cases || []).slice(0, 5);
const rankHtml = rankCases.length
  ? `<h2>よく見られている判例</h2><ol>` + rankCases.map((c) =>
      `<li><a href="${caseUrl(c.id)}">${esc(c.q || nameWithAlias(c.name, c.id))}</a>（${[c.q && nameWithAlias(c.name, c.id), c.date, c.div].filter(Boolean).map(esc).join("・")}）</li>`).join("") +
    `</ol><p><a href="${SITE_URL}/ranking">ランキングをすべて見る</a></p>`
  : "";

// お知らせ（新しい3件）。本文中の [見出し](/path) はリンクにする
const newsText = (t) => esc(t).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, label, href) => `<a href="${SITE_URL}${href}">${label}</a>`);
const newsHtml = news.length
  ? `<h2>お知らせ</h2><ul>` + news.slice(0, 3).map((n) => `<li>${esc(n.date)}　${newsText(n.text)}</li>`).join("") + `</ul>`
  : "";

const bodyHtml =
  `<article><h1>${esc(SITE_NAME)} — 最高裁判所の裁判官と判例を調べる</h1>` +
  `<p>最高裁ウォッチは、最高裁判所の裁判官ごとの経歴、個別意見（反対意見・補足意見・意見）、判決結果を調べられる、個人運営の非公式データベースです。` +
  `裁判所の公開情報をもとに、事件名だけでは分からない判例の中身を、一般の方にも読める形で整理しています。</p>` +
  `<p>判例は争点ごとに束ね、運営者による解説記事を付けています。個別意見には一つずつ要約を付け、専門用語を避けた「やさしい」表示にも切り替えられます。</p>` +
  featHtml + scheduleHtml + todayHtml + splitHtml + latestHtml + rankHtml +
  (topics.length ? `<h2>テーマ別に読む</h2><ul>${topicsHtml}</ul>` : "") +
  `<h2>基礎から知る</h2><ul>${guidesHtml}</ul>` +
  (notable.length ? `<h2>注目の個別意見</h2><ul>${notableHtml}</ul>` : "") +
  newsHtml +
  `<p><a href="${SITE_URL}/about">このサイトについて</a></p>` +
  `<p>関連サイト：${RELATED_SITES.map((s) => `<a href="${esc(s.url)}">${esc(s.name)}</a>（${esc(s.note)}）`).join("／")}</p></article>`;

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
console.log(`[prerender-home] トップに本文を出力しました（テーマ${topics.length} / 解説${GUIDES.length} / 注目${notable.length} / 割れた判決${splitGroups.size} / 期日${upcoming.length + decided.length} / 新着${latest.length} / ランキング${rankCases.length} / お知らせ${Math.min(3, news.length)}）`);
