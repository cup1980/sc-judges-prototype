// prerender-guides-seo.mjs (v5)
// v5: ブロック courts（審級ごとの判断）に対応。下書き（draft: true）は一覧に載せず、ページは noindex。
// v4: 憲法の条文の枠に「原文どおりの表記」の注記。
// v3: 読み物の署名をやめ「公開日（更新日）」表示に。JSON-LD の author も外した。
// v2: 読み物（kind:"article"）の署名・リード・ブロック law / timeline / refs / note見出しに対応。
// 解説ページ（/guide, /guide/<slug>）を、初回HTMLに固有の title / description / canonical /
// OGP / JSON-LD / 本文テキストを埋め込んだ静的HTMLとして出力する。
// SPAはそのまま起動して、この本文を置き換える（prerender-topics-seo.mjs と同じ方式）。
//
//  - 本文は src/guides.json（手で編集）。画面側の描画は src/App.jsx の StaticPage / GuideBlock。
//  - 「実例」の判例は cases_index.json から選ぶ。選び方は App.jsx の pickGuideCases と同じにしておく。
//  - 出力: dist/guide/index.html, dist/guide/<slug>/index.html
//
// 実行: vite build の後（package.json の build）。

import fs from "node:fs";
import { guideImage } from "../src/guide-images.js";
import path from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { nameWithAlias } from "./case-alias.mjs"; // 一覧の見出しを「事件名（通称）」に

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const DIST = "dist";
const OG_IMAGE = `${SITE_URL}/og.png`;

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const guidesAll = readJSON("src/guides.json");
const guides = guidesAll.filter(g => !g.draft); // 一覧に載せるもの（下書きを除く）
const idxPath = path.join(DIST, "app-data", "cases_index.json");
const idxRaw = fs.existsSync(idxPath) ? readJSON(idxPath) : [];
const casesIndex = Array.isArray(idxRaw) ? idxRaw : (idxRaw.cases || []);
const template = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

function pickGuideCases(query, limit) {
  const q = query || {};
  if (q.ids) {
    const by = new Map(casesIndex.map(c => [c.id, c]));
    return q.ids.map(id => by.get(String(id))).filter(Boolean);
  }
  const out = [];
  for (const c of casesIndex) {
    if (!c.q || !c.a) continue;
    if (q.sym && !(c.no || "").includes(`(${q.sym})`)) continue;
    if (q.div && c.div !== q.div) continue;
    if (q.outcome && c.outcome !== q.outcome) continue;
    if (q.outcomePrefix && !(c.outcome || "").startsWith(q.outcomePrefix)) continue;
    out.push(c);
    if (out.length >= (limit || 5)) break;
  }
  return out;
}

// 解説・読み物の日付の行（App.jsx の guideDates と同じ）。読み物は公開日と更新日、制度の解説は内容の確認日
const jpDate = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[1]}年${+m[2]}月${+m[3]}日` : ""; };
function guideDates(g) {
  if (g.kind !== "article") return g.updated ? `内容の確認：${jpDate(g.updated)}` : "";
  const pub = jpDate(g.published || g.updated);
  if (!pub) return "";
  const upd = g.updated && g.published && g.updated > g.published ? jpDate(g.updated) : "";
  return `公開：${pub}${upd ? `　更新：${upd}` : ""}`;
}

// 問いごとの答えと人数（gen-home.mjs が dist/app-data/issues.json に書き出す）
const ISSUES = (() => { const p = path.join(DIST, "app-data", "issues.json"); return fs.existsSync(p) ? readJSON(p) : {}; })();
function blockHtml(b) {
  if (b.t === "p") return `<p>${esc(b.text)}</p>`;
  if (b.t === "note") return (b.title ? `<h3>${esc(b.title)}</h3>` : "") + `<p>${esc(b.text)}</p>`;
  if (b.t === "law") return `<blockquote><p>${b.label ? esc(b.label) + "：" : ""}${esc(b.title)}</p>` +
    b.items.map(x => `<p>${x.no ? esc(x.no) + "　" : ""}${esc(x.text)}</p>`).join("") +
    (/憲法/.test(b.title || "") ? `<p>※ 条文は公布時（昭和21年）の原文どおりの表記です。</p>` : "") + `</blockquote>` + (b.note ? `<p>${esc(b.note)}</p>` : "");
  if (b.t === "timeline") return `<ol>${b.items.map(x => `<li><strong>${esc(x.date)}　${esc(x.title)}</strong> ${esc(x.text)}` +
    (x.href ? ` <a href="${encodeURI(x.href.startsWith("/") ? SITE_URL + x.href : x.href)}">${esc(x.linkLabel || "判例ページを見る")}</a>` : "") + `</li>`).join("")}</ol>`;
  if (b.t === "branch") return `<p>${esc(b.start)}（${b.panels.map(esc).join("・")}）</p><ul>${b.routes.map(r => `<li><strong>${esc(r.title)}</strong> ${esc(r.text)}</li>`).join("")}</ul>`;
  if (b.t === "numbers") return `<ul>${b.items.map(x => `<li><strong>${esc(x.n)}${esc(x.unit)}</strong> ${esc(x.label)}</li>`).join("")}</ul>`;
  if (b.t === "details") return `<h3>${esc(b.summary)}</h3><p>${esc(b.text)}</p>`;
  if (b.t === "refs") return (b.title ? `<p>${esc(b.title)}</p>` : "") +
    `<ul>${b.items.map(x => `<li><a href="${encodeURI(x.href.startsWith("/") ? SITE_URL + x.href : x.href)}">${esc(x.label)}</a></li>`).join("")}</ul>`;
  if (b.t === "list") return `<ul>${b.items.map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
  if (b.t === "table") {
    return `<table><thead><tr>${b.head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>` +
      b.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") + `</tbody></table>`;
  }
  if (b.t === "flow") return `<ol>${b.steps.map(s => `<li><strong>${esc(s.label)}　${esc(s.title)}</strong> ${esc(s.text)}</li>`).join("")}</ol>`;
  if (b.t === "courts") return `<ol>${b.items.map((x, i) => `<li><strong>${esc(x.court)}　${esc(x.date)}${x.judge ? "　" + esc(x.judge) : ""}：${esc(x.result)}</strong>` +
    (x.text ? `<br>${esc(x.text)}` : "") + (x.source ? `<br>${esc(x.source)}` : "") +
    (x.href ? ` <a href="${encodeURI(x.href.startsWith("/") ? SITE_URL + x.href : x.href)}">${esc(x.linkLabel || "判例ページを見る")}</a>` : "") +
    (i < b.items.length - 1 && b.arrows && b.arrows[i] ? `<br>↓ ${esc(b.arrows[i])}` : "") + `</li>`).join("")}</ol>`;
  // v1.0.38：votes（判例の「問いごとの答えと人数」）・viewpoints（裁判官の視点：氏名→意見の種類→立場→要約→原文）
  if (b.t === "votes") {
    const rec = ISSUES[String(b.caseId)];
    if (!rec) return "";
    return `<ul>` + rec.issues.map((it) => `<li>${esc(it.q)} → ${esc(it.a)}（${esc((it.split || []).length === 1 ? `${it.split[0].label} ${it.split[0].n}人（全員）` : (it.split || []).map((x) => `${x.label} ${x.n}人`).join("／"))}）</li>`).join("") + `</ul>`;
  }
  if (b.t === "viewpoints") return (b.note ? `<p>${esc(b.note)}</p>` : "") + b.items.map((x) =>
    `<h3>${esc(x.names.join("・"))}裁判官（${esc(x.type)}／${esc(x.stance)}）</h3><p>${esc(x.text)}</p>` +
    (x.href ? `<p><a href="${esc(x.href)}">${esc(x.linkLabel || "原文で読む")}</a></p>` : "")).join("") +
    (b.foot ? `<p>${esc(b.foot)}${b.footHref ? ` <a href="${SITE_URL}${esc(b.footHref)}">${esc(b.footLabel || "")}</a>` : ""}</p>` : "");
  // bars（横棒）・issues（争点ごとの割れ方）・years（年と倍率）は、同じ数字を表と文で書き出す
  if (b.t === "bars") {
    const show = (v) => `${v.toLocaleString("ja-JP", { minimumFractionDigits: b.digits || 0, maximumFractionDigits: b.digits || 0 })}${b.unit || ""}`;
    return `<table><caption>${esc(b.title)}</caption>${b.keys ? `<thead><tr><th></th>${b.keys.map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead>` : ""}<tbody>` +
      b.rows.map((r) => `<tr><td>${esc(r.label)}${r.note ? `（${esc(r.note)}）` : ""}</td>${(r.vals || [r.v]).map((v) => `<td>${esc(show(v))}</td>`).join("")}</tr>`).join("") + `</tbody></table>${b.note ? `<p>${esc(b.note)}</p>` : ""}`;
  }
  if (b.t === "issues") return `<ul>` + b.items.map((x) => `<li><strong>${esc(x.q)}</strong> → ${esc(x.a)}（${b.judges.length - x.against.length}対${x.against.length}。反対：${esc(x.against.join("・"))}）${esc(x.text)}</li>`).join("") + `</ul>`;
  if (b.t === "years") {
    const label = { ok: "合憲", state: "違憲状態", bad: "違憲（選挙は有効）" };
    return `<table><caption>${esc(b.title)}</caption><thead><tr><th>選挙</th><th>最大格差</th><th>最高裁の判断</th></tr></thead><tbody>` +
      b.points.map((p) => `<tr><td>${p.x}年</td><td>${p.t || p.y}倍</td><td>${label[p.k]}（${p.d}年）</td></tr>`).join("") + `</tbody></table>`;
  }
  if (b.t === "links") return `<p>${b.items.map(x => `<a href="${encodeURI(x.href.startsWith("/") ? SITE_URL + x.href : x.href)}">${esc(x.label)}</a>`).join(" ／ ")}</p>`;
  if (b.t === "cases") {
    const list = pickGuideCases(b.query, b.limit);
    if (!list.length) return "";
    return `<p>実例：${esc(b.title)}</p><ul>` + list.map(c =>
      `<li><a href="${SITE_URL}/case/${encodeURIComponent(c.id)}">${esc(c.q || nameWithAlias(c.name, c.id))}</a>` +
      `${c.a ? ` → ${esc(c.a)}` : ""}${c.a && c.al ? `。あわせて：${esc(c.al)}` : ""}（${esc(c.date)}・${esc(c.div)}${c.outcome ? `・${esc(c.outcome)}` : ""}・${esc(c.no)}）</li>`).join("") + `</ul>`;
  }
  return "";
}

function headMeta({ title, desc, canonical, jsonld, art, type = "website" }) {
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:image" content="${esc(art ? SITE_URL + art.src : OG_IMAGE)}">`,
    ...(art ? [`<meta property="og:image:alt" content="${esc(art.alt)}">`,
      '<meta property="og:image:width" content="1440">',
      '<meta property="og:image:height" content="810">'] : []),
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>`,
  ].join("\n    ");
}

function render({ title, desc, canonical, jsonld, type, art, bodyHtml, noindex }) {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  // 雛形（トップ用）の description / canonical / OGP が残っていれば外してから入れ直す
  html = html.replace(/\s*<meta name="description"[^>]*>/gi, "").replace(/\s*<link rel="canonical"[^>]*>/gi, "")
    .replace(/\s*<meta property="og:[^>]*>/gi, "").replace(/\s*<meta name="twitter:[^>]*>/gi, "");
  html = html.replace(/<\/head>/i, `    ${headMeta({ title, desc, canonical, jsonld, type, art })}${noindex ? '\n    <meta name="robots" content="noindex,follow">' : ""}\n  </head>`);
  const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
  if (/<div id="root">\s*<\/div>/i.test(html)) html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`);
  else html = html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
  return html;
}

function writePage(segments, html) {
  const dir = path.join(DIST, ...segments);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
}

// 一覧
{
  const canonical = `${SITE_URL}/guide`;
  const title = `基礎から知る（解説一覧）｜${SITE_NAME}`;
  const desc = "最高裁と下級裁判所の違い、事件番号の読み方、棄却・破棄の意味、憲法の条文と判例など、最高裁の判例を読むときの疑問を実際の判例を例に基礎から解説します。";
  const bodyHtml = `<h1>基礎から知る</h1><ul>` + guides.map(g =>
    `<li><a href="${SITE_URL}/guide/${g.slug}">${esc(g.title.split(" — ")[0])}</a> — ${g.hook ? `${esc(g.hook.head)}${g.hook.sub ? esc(g.hook.sub) : ""}` : esc(g.desc)}</li>`).join("") + `</ul>`;
  writePage(["guide"], render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs({ "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: canonical, description: desc, inLanguage: "ja" },
      [[SITE_NAME, `${SITE_URL}/`], ["基礎から知る", canonical]]) }));
}

// 記事末尾の「次に読む」（guides.json の next。無ければ related の最初の解説）
const bySlug = new Map(guidesAll.map((x) => [x.slug, x]));
function nextOf(g) {
  if (g.next && bySlug.get(g.next.slug) && !bySlug.get(g.next.slug).draft) return { g: bySlug.get(g.next.slug), reason: g.next.reason };
  const r = (g.related || []).find((x) => x.page && x.page.startsWith("guide-") && bySlug.get(x.page.slice(6)) && !bySlug.get(x.page.slice(6)).draft);
  if (!r) return null;
  const t = bySlug.get(r.page.slice(6));
  return { g: t, reason: (t.hook && t.hook.head) || "" };
}
function nextHtml(g) {
  const n = nextOf(g);
  if (!n) return "";
  return `<h2>次に読む</h2><p>${n.reason ? esc(n.reason) + "：" : ""}<a href="${SITE_URL}/guide/${n.g.slug}">${esc(n.g.title)}</a></p>`;
}
for (const g of guidesAll) {
  const canonical = `${SITE_URL}/guide/${g.slug}`;
  const title = `${g.title}｜${SITE_NAME}`;
  const sections = g.sections.map(sec =>
    `<h2>${esc(sec.h)}</h2>` + (sec.blocks || []).map(blockHtml).join("") + (sec.p || []).map(t => `<p>${esc(t)}</p>`).join("")).join("");
  const art = guideImage(g.slug);
  const isArticle = g.kind === "article";
  const bodyHtml = `<p><a href="${SITE_URL}/guide">基礎から知る</a>${g.group ? ` / ${esc(g.group)}` : ""}${g.series ? `（${esc(g.series)}）` : ""}</p><h1>${esc(g.title)}</h1>` +
    (isArticle && g.meta ? `<p>${esc(g.meta)}</p>` : "") +
    (guideDates(g) ? `<p>${esc(guideDates(g))}</p>` : "") +
    (g.lead ? `<p>${esc(g.lead)}</p>` : "") +
    (art ? `<figure style="max-width:640px;margin:0 auto 20px"><img src="${art.src}" srcset="${art.srcSet}" sizes="${art.sizes}" width="1440" height="810" style="width:100%;height:auto;display:block;border-radius:8px" alt="${esc(art.alt)}"><figcaption>イメージ（AI生成）</figcaption></figure>` : "") +
    (g.points ? `<ul>${g.points.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "") + sections + nextHtml(g);
  const jsonld = { "@context": "https://schema.org", "@type": "Article", headline: g.title, description: g.desc, url: canonical,
    ...(art ? { image: SITE_URL + art.src } : {}),
    inLanguage: "ja", ...(g.updated ? { dateModified: g.updated } : {}), ...(g.published ? { datePublished: g.published } : {}),
    publisher: { "@type": "Organization", name: SITE_NAME } };
  writePage(["guide", g.slug], render({ title, desc: g.desc, canonical, type: "article", bodyHtml, art, noindex: !!g.draft,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["基礎から知る", `${SITE_URL}/guide`], [g.title.split(" — ")[0], canonical]]) }));
}
// ランキング（/ranking）。build_ranking.py が作る ranking.json から
{
  const rp = path.join(DIST, "app-data", "ranking.json");
  const r = fs.existsSync(rp) ? readJSON(rp) : {};
  const cases = r.cases || r.month || [];
  const judges = r.judges || [];
  const canonical = `${SITE_URL}/ranking`;
  const title = `よく見られている判例・裁判官｜${SITE_NAME}`;
  const desc = "最高裁ウォッチで直近30日によく読まれている最高裁の判例と裁判官のランキング。いま関心を集めている判決や裁判官がひと目で分かります。毎日更新しています。";
  const asOf = r.generated ? `（${r.generated.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, d) => `${y}年${+m}月${+d}日`)}時点）` : "";
  const bodyHtml = `<h1>よく見られている判例・裁判官</h1><p>${esc(desc)}${esc(asOf)}</p>` +
    (cases.length ? `<h2>判例</h2><ol>` + cases.map(c => {
      const split = c.dn ? (c.pn > c.dn ? `${c.pn - c.dn}対${c.dn}` : `反対意見 ${c.dn}人`) : "";
      // 答えの横に書く人数。問いへの人数（iv）が分かればそれ、無ければ結論への賛否だと分かるように書く（App.jsx の CaseRankRow と同じ）
      const onAnswer = c.iv != null ? c.iv : split && c.pn > c.dn ? `結論は${split}` : split;
      const gist = c.a ? `最高裁の答え：${c.a}${onAnswer ? `（${onAnswer}）` : ""}${c.al ? `　あわせて：${c.al}` : ""}` : c.s;
      return `<li><a href="${SITE_URL}/case/${encodeURIComponent(c.id)}">${esc(c.q || nameWithAlias(c.name, c.id))}</a>（${[c.q && nameWithAlias(c.name, c.id), c.date, c.div, c.outcome, !c.a && split].filter(Boolean).map(esc).join("・")}）` +
        (gist ? `<br>${esc(gist)}` : "") + `</li>`;
    }).join("") + `</ol>` : "") +
    (judges.length ? `<h2>裁判官</h2><ol>` + judges.map(j =>
      `<li><a href="${SITE_URL}/judge/${encodeURIComponent(j.id)}">${esc(j.name)}</a>（${j.bg ? esc(j.bg) + "出身・" : ""}${j.active ? "現職" : "退官"}）</li>`).join("") + `</ol>` : "") +
    `<p>順位はこのサイト内での閲覧の多さで、判例の重要度や裁判官の評価を表すものではありません。</p>`;
  writePage(["ranking"], render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs({ "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: canonical, description: desc, inLanguage: "ja" },
      [[SITE_NAME, `${SITE_URL}/`], ["よく見られている判例・裁判官", canonical]]) }));
}
// お知らせ（/news）。public/news.json の掲載済み分（日付が先の予約分は出さない）
{
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const nw = (fs.existsSync("public/news.json") ? readJSON("public/news.json") : []).filter((n) => n && n.date && n.text && String(n.date) <= today);
  const linkify = (t) => esc(t).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, label, href) => `<a href="${SITE_URL}${href}">${label}</a>`);
  const canonical = `${SITE_URL}/news`;
  const title = `お知らせ｜${SITE_NAME}`;
  const desc = "最高裁ウォッチの更新のお知らせ。新しい解説・読み物、機能の追加、データの更新などをまとめています。";
  const bodyHtml = `<h1>お知らせ</h1><ul>` + nw.map((n) => `<li>${esc(n.date)}　${linkify(n.text)}</li>`).join("") + `</ul>`;
  writePage(["news"], render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs({ "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: canonical, description: desc, inLanguage: "ja" },
      [[SITE_NAME, `${SITE_URL}/`], ["お知らせ", canonical]]) }));
}
// サイト情報（/about /privacy /contact）。本文は src/site_pages.json（App と共用）
{
  const OPERATOR = process.env.VITE_SITE_OPERATOR || "ゆうさく";
  const CONTACT_FORM_LINK = "https://forms.gle/Q1fapeYZPQG7Fu1G8"; // App.jsx の CONTACT_FORM_LINK と同じ
  const info = JSON.parse(fs.readFileSync("src/site_pages.json", "utf8"));
  const linkify = (t) => esc(t).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, label, href) => `<a href="${SITE_URL}${href}">${label}</a>`);
  for (const key of ["about", "privacy", "contact"]) {
    const pg = JSON.parse(JSON.stringify(info[key]).split("{{OPERATOR}}").join(OPERATOR));
    const canonical = `${SITE_URL}/${key}`;
    const bodyHtml = `<h1>${esc(pg.title)}</h1>` +
      pg.sections.map(sec => `<h2>${esc(sec.h)}</h2>` + (sec.p || []).map(t => `<p>${linkify(t)}</p>`).join("")).join("") +
      (pg.contactForm ? `<p><a href="${CONTACT_FORM_LINK}">お問い合わせ・削除依頼フォームを開く</a></p>` : "");
    writePage([key], render({ title: `${pg.title}｜${SITE_NAME}`, desc: pg.desc, canonical, bodyHtml,
      jsonld: withCrumbs({ "@context": "https://schema.org", "@type": "WebPage", name: pg.title, url: canonical, description: pg.desc, inLanguage: "ja" },
        [[SITE_NAME, `${SITE_URL}/`], [pg.title, canonical]]) }));
  }
}
console.log(`[prerender-guides] 解説 ${guides.length} 本と一覧、ランキングを出力しました`);
