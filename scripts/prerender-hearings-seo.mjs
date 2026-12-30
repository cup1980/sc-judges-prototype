// prerender-hearings-seo.mjs (v1)
// 判決・弁論の予定（/hearing）と、事案ごとの固定ページ（/hearing/<slug>）を、初回HTMLに
// title / description / canonical / OGP / JSON-LD / 本文を埋め込んだ静的HTMLとして出力する。画面（src/App.jsx の HearingPage・HearingList）と同じ中身。
//
//  - データは dist/app-data/hearing_pages.json（gen-hearings.mjs が結果・これまでの判決などを足したもの）。状態の決め方と文言は src/hearing.js を共用。
//  - 事案どうしがあとで1つにまとまったとき、使わなくなったほうのURL（aliases）でも同じページを開けるようにする（canonical は今のURL）。
//  - 問いや説明がまだ無いページと、結果が出て60日を過ぎたページ（ix が false）は noindex。
//  - 広告コードは limit-ads.mjs が外す。
//
// 実行: vite build の後（package.json の build。prerender-topics-seo.mjs の次）。

import fs from "node:fs";
import path from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { hearingState, hearingNotice, hearingMoved, hearingLog, hearingHead, hearingLists, hearingListHead, HEARING_LEAD, hearingTitle, hearingName, hearingNo, lowerLine, ymdLong, weekday, isoLong } from "../src/hearing.js";

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const DIST = "dist";
const FILE = path.join(DIST, "app-data", "hearing_pages.json");
const OG_IMAGE = `${SITE_URL}/og.png`;
const OFFICIAL = "https://www.courts.go.jp/saikosai/kengaku/saikousai_kijitsu/index.html";

if (!fs.existsSync(FILE)) { console.log("[prerender-hearings] hearing_pages.json がないためスキップします"); process.exit(0); }
const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
const pages = data.pages || [];
const template = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
const jst = new Date(Date.now() + 9 * 3600e3);
const today = jst.getUTCFullYear() * 10000 + (jst.getUTCMonth() + 1) * 100 + jst.getUTCDate();

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function render({ title, desc, canonical, jsonld, bodyHtml, noindex }) {
  const full = `${title}｜${SITE_NAME}`;
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(full)}</title>`);
  html = html.replace(/\s*<meta name="description"[^>]*>/i, ""); // 雛形の description と二重にしない
  const meta = [
    `<meta name="description" content="${esc(desc)}">`,
    ...(noindex ? [`<meta name="robots" content="noindex,follow">`] : []),
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(full)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:image" content="${esc(OG_IMAGE)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(full)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>`,
  ].join("\n    ");
  html = html.replace(/<\/head>/i, `    ${meta}\n  </head>`);
  const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
  return /<div id="root">\s*<\/div>/i.test(html)
    ? html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`)
    : html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
}
const write = (segments, html) => {
  const dir = path.join(DIST, ...segments);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
};

const caseUrl = (id) => `${SITE_URL}/case/${encodeURIComponent(id)}`;
const pageUrl = (slug) => `${SITE_URL}/hearing/${encodeURIComponent(slug)}`;
const answer = (r) => `${esc(r.a)}${r.v ? `（${esc(r.v)}）` : ""}${r.al ? `<br>あわせて：${esc(r.al)}` : ""}`;

function pageBody(p, st) {
  const { cur, res, phase } = st;
  const notice = hearingNotice(p, st);
  const log = hearingLog(p, st);
  const band = phase === "result"
    ? `<h2>最高裁の答え</h2><p>${res.q ? `${esc(res.q)}<br>` : ""}${res.a ? answer(res) : "判決文が公開されました。答えの要約は準備中です。"}</p>` +
      `<p>${esc(ymdLong(res.sd))}・${esc(res.div)}　<a href="${caseUrl(res.id)}">判例ページで理由と各裁判官の意見を読む</a></p>` +
      (p.res.length > 1 ? `<p>同じ日に出た同種の判決：${p.res.slice(1).map((r) => `<a href="${caseUrl(r.id)}">${esc(r.q || r.name)}</a>`).join("／")}</p>` : "")
    : phase === "upcoming"
    ? `<p><strong>${esc(ymdLong(cur.d))}（${weekday(cur.d)}）${esc(cur.t)}　${esc(cur.kind)}</strong><br>${esc(cur.div)}${cur.presiding ? `（裁判長 ${esc(cur.presiding)}）` : ""}${cur.note ? `　傍聴：${esc(cur.note)}` : ""}${hearingMoved(p, st) ? `<br>${esc(hearingMoved(p, st))}` : ""}</p>`
    : notice ? `<p><strong>${esc(notice.head)}</strong><br>${esc(notice.text)}</p>` : "";
  const lowers = (p.lowers || []).map(lowerLine).filter(Boolean);
  return `<article><h1>${p.label && p.label !== hearingTitle(p) ? `${esc(p.label)}<br>` : ""}${esc(hearingTitle(p))}</h1>` +
    `<p>${[hearingName(p) !== hearingTitle(p) && hearingName(p), hearingNo(p)].filter(Boolean).map(esc).join("／")}</p>` +
    `<ol>${st.steps.map((s) => `<li>${esc(s.label)}：${esc(s.sub)}</li>`).join("")}</ol>` +
    band +
    (p.sum ? `<h2>${phase === "result" ? "何が争われたか" : "何が争われているか"}</h2><p>${esc(p.sum)}</p>` : phase === "result" ? "" : `<h2>何が争われているか</h2><p>争点は、裁判所が「事案の概要」を公表したらここに載せます。</p>`) +
    (p.lower || lowers.length ? `<h2>これまでの裁判所の判断</h2>${p.lower ? `<p>${esc(p.lower)}</p>` : ""}${lowers.length ? `<ul>${lowers.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` : "") +
    (log.length ? `<h2>期日の経過</h2><ul>${log.map((x) => `<li>${esc(x.when)}　${esc(x.kind)}・${esc(x.div)}${x.note ? `　${esc(x.note)}` : ""}</li>`).join("")}</ul>` : "") +
    (p.past ? `<h2>同じ争点のこれまでの判決</h2><ul>${p.past.map((c) => `<li>${esc(c.elec ? `${c.elec}（${c.date}判決）` : `${c.date}・${c.div}`)}<br><a href="${caseUrl(c.id)}">${esc(c.q)}</a> → ${answer(c)}</li>`).join("")}</ul>` : "") +
    (p.judges ? `<h2>${esc(cur.div)}の裁判官</h2><p>${p.judges.map((j) => `<a href="${SITE_URL}/judge/${encodeURIComponent(j.id)}">${esc(j.name)}</a>`).join("、")}</p>` : "") +
    (p.links ? `<h2>関連する解説</h2><ul>${p.links.map((l) => `<li><a href="${SITE_URL}${esc(l.href)}">${esc(l.label)}</a></li>`).join("")}</ul>` : "") +
    `<h2>公式資料</h2><ul>${p.gaiyo && phase === "upcoming" ? `<li><a href="${esc(p.gaiyo)}">事案の概要（裁判所のPDF）</a></li>` : ""}<li><a href="${OFFICIAL}">開廷期日情報（裁判所）</a></li></ul>` +
    (p.sum ? `<p>${p.hand ? "説明は判決文と公的な資料をもとにこのサイトがまとめたものです。" : "問いと説明は、裁判所が公表した「事案の概要」をもとにAIが作成したものです。"}${phase === "result" ? "説明は判決の前に書いたものです。" : ""}</p>` : "") +
    (phase === "result" ? "" : `<p>期日は${isoLong(data.asOf)}に裁判所の一覧で確認しました。日時や傍聴の方法は変わることがあります。</p>`) +
    `<p><a href="${SITE_URL}/hearing">判決・弁論の予定の一覧</a></p></article>`;
}

// ---------- 固定ページ ----------
let n = 0, nix = 0;
for (const p of pages) {
  const st = hearingState(p, today);
  const { title, desc } = hearingHead(p, st);
  const canonical = pageUrl(p.slug);
  const jsonld = { "@context": "https://schema.org", "@type": "WebPage", name: `${title}｜${SITE_NAME}`, description: desc, url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
    ...(st.res ? { mentions: { "@type": "WebPage", name: st.res.q || st.res.name, url: caseUrl(st.res.id) } } : {}) };
  const html = render({ title, desc, canonical, bodyHtml: pageBody(p, st), noindex: !p.ix,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["判決・弁論の予定", `${SITE_URL}/hearing`], [p.label || hearingTitle(p), canonical]]) });
  for (const slug of [p.slug, ...(p.aliases || [])]) write(["hearing", slug], html);
  n++; if (!p.ix) nix++;
}

// ---------- 一覧 /hearing ----------
{
  const lists = hearingLists(pages, today);
  const { upcoming, pending, done } = lists;
  const canonical = `${SITE_URL}/hearing`;
  const { title, desc } = hearingListHead(lists);
  const li = ({ p, st }) => `<li>${esc(ymdLong(st.cur.d))}（${weekday(st.cur.d)}）${esc(st.cur.t)}　${esc(st.cur.kind)}・${esc(st.cur.div)}${p.n > 1 ? `・同種${p.n}件` : ""}<br><a href="${pageUrl(p.slug)}">${esc(hearingTitle(p))}</a>${p.lower ? `<br>${esc(p.lower)}` : ""}</li>`;
  const bodyHtml = `<article><h1>判決・弁論の予定</h1><p>${HEARING_LEAD}</p>` +
    (upcoming.length ? `<h2>これからの期日</h2><ul>${upcoming.map(li).join("")}</ul>` : "") +
    (pending.length ? `<h2>判決や判決文の公開を待っている事件</h2><ul>${pending.map(li).join("")}</ul>` : "") +
    (done.length ? `<h2>判決が出た事件</h2><ul>${done.map(({ st }) => `<li>${esc(ymdLong(st.res.sd))}・${esc(st.res.div)}<br><a href="${caseUrl(st.res.id)}">${esc(st.res.q || st.res.name)}</a>${st.res.a ? ` → ${answer(st.res)}` : ""}</li>`).join("")}</ul>` : "") +
    `<p>${isoLong(data.asOf)}に<a href="${OFFICIAL}">裁判所の開廷期日情報</a>で確認しました。日時や傍聴の方法は変わることがあります。</p></article>`;
  const jsonld = { "@context": "https://schema.org", "@type": "CollectionPage", name: `${title}｜${SITE_NAME}`, description: desc, url: canonical,
    hasPart: upcoming.map(({ p }) => ({ "@type": "WebPage", name: hearingTitle(p), url: pageUrl(p.slug) })) };
  write(["hearing"], render({ title, desc, canonical, bodyHtml, jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["判決・弁論の予定", canonical]]) }));
}
console.log(`[prerender-hearings] 一覧1件 / 固定ページ${n}件（noindex ${nix}件）を出力しました`);
