// prerender-seo.mjs (v4)
// v2: 判事ページの本文を拡充（判断の記録・個別意見の見出し一覧・同席の多い裁判官・定年予定日）。
// v4: 運営者の紹介文（src/editorial.json）を「紹介」として出力。
// v3: judges.json の noindex（gen-thin-judges.mjs）が付いた裁判官ページに robots noindex を出力。
// B: 重要ページ（判事ページ・注目の個別意見）を、初回HTMLに
//    固有の title / description / canonical / OGP / JSON-LD / 本文テキスト
//    を埋め込んだ静的HTMLとして出力する。SPAはそのままハイドレートして引き継ぐ。
//
//  - dist/index.html を雛形として使う（ビルド後に実行するので、ハッシュ付きの
//    <script>/<link> はそのまま流用される）。
//  - 出力: dist/judge/<id>/index.html, dist/opinion/<id>/index.html
//  - Vercelはファイルシステムをrewriteより優先するため、これらが配信される。
//
// 実行: vite build の後（package.json の build で gen-sitemap.mjs と一緒に）。

import fs from "node:fs";
import path from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { loadFacts, normJ, warekiOf } from "./judge-facts.mjs";
import { nameWithAlias } from "./case-alias.mjs"; // 一覧の見出しを「事件名（通称）」に

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const NOTABLE = "src/notable_opinions.json";
const OG_IMAGE = `${SITE_URL}/og.png`; // public/og.png を置いた場合

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

const template = fs.readFileSync(path.join(DIST, "index.html"), "utf8");

// head に差し込むメタ群を生成
function headMeta({ title, desc, canonical, jsonld, type = "website" }) {
  const tags = [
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
  ];
  return tags.join("\n    ");
}

// 雛形に title / head / #root本文 を流し込む
function render({ title, desc, canonical, jsonld, type, bodyHtml, robots }) {
  let html = template;
  if (robots) html = html.replace(/<\/head>/i, `    <meta name="robots" content="${robots}">\n  </head>`);
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  // 雛形（index.html）の description は消す（ページ固有のものと二重になるため）
  html = html.replace(/\s*<meta name="description"[^>]*>/i, "");
  const meta = headMeta({ title, desc, canonical, jsonld, type });
  html = html.replace(/<\/head>/i, `    ${meta}\n  </head>`);
  // 初回表示用の本文を #root に入れる（マウント時にReactが置き換える＝クローラは本文を取得できる）
  const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
  if (/<div id="root">\s*<\/div>/i.test(html)) {
    html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`);
  } else {
    html = html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
  }
  return html;
}

function writePage(routeDir, id, html) {
  const dir = path.join(DIST, routeDir, String(id));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), html);
}

// ---------- 判事ページ ----------
// v2: 経歴だけだった本文に、判断の記録・個別意見の一覧（見出しつき）・同席の多い裁判官・定年予定日を追加。
//     集計は scripts/judge-facts.mjs（一覧系ページと共有）。
const POS_LABEL = { m: "多数意見", h: "補足意見", i: "意見", d: "反対意見" };
const voteText = (v) => (v && v[1] > 0 ? `${v[0]}対${v[1]}` : "全員一致");
// 判例の見出し（問い）のそばに書くとき。問いへの人数 iv が結論への賛否と違う判例は「反対意見3人」と書く（App.jsx の voteTextNear と同じ）
const voteTextNear = (v, c) => (c && c.iv != null && v && v[1] > 0 && c.iv !== voteText(v) ? `反対意見${v[1]}人` : voteText(v));
const F = loadFacts();
const judges = F.judges;
const caseTitle = (c) => (c && (c.q || nameWithAlias(c.name, c.id))) || "";
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "—");
const nameLink = (j, label) => j ? `<a href="${SITE_URL}/judge/${encodeURIComponent(j.judgeId)}">${esc(label || j.name)}</a>` : esc(label);
const OPS_MAX = 30; // 本文に載せる個別意見の上限（新しい順）
const NOTABLE_ALL = readJSON(NOTABLE);
const EDITORIAL = (() => { try { return JSON.parse(fs.readFileSync("src/editorial.json", "utf8")); } catch { return {}; } })(); // 運営者の紹介文
let nJudge = 0;
for (const j of judges) {
  const id = j.judgeId || j.id;
  if (!id) continue;
  const name = j.name || "";
  const bg = [j.background, ...(j.backgrounds || [])].find((b) => b && b !== "—") || ""; // 「—」（不明）は出身なし扱い
  const bgs = (Array.isArray(j.backgrounds) && j.backgrounds.length ? j.backgrounds : [bg]).filter((b) => b && b !== "—");
  const appointed = j.appointedDisp || "";
  // 判事から長官に昇任した人（v1.0.38）：判事就任と長官就任を分けて書く
  const chiefLater = j.chiefDisp && j.chiefSort && j.chiefSort !== j.appointedSort;
  const active = j.isActive ? "現職" : "退任";
  const role = j.role || "判事";
  const canonical = `${SITE_URL}/judge/${encodeURIComponent(id)}`;
  const fx = F.judgeFacts(j);
  const opTotal = fx.ops.length;
  const title = `${clip(name, 20)}｜裁判官｜${SITE_NAME}`;
  // description：個別意見のない裁判官は短くなりがち（Bingの「too short」指摘）なので、
  // 前職・在任期間・関与件数を足して80字程度以上にする。
  // 退官日は就任日の表記（西暦「1997年9月」/和暦「令和元年9月2日」）に合わせる
  const retiredDisp = (() => {
    const t = String(j.retired || "").replace(/\D/g, "");
    if (t.length !== 8) return "";
    return /^(令和|平成|昭和)/.test(appointed) ? warekiOf(t) : `${+t.slice(0, 4)}年${+t.slice(4, 6)}月`;
  })();
  const tenure = j.isActive
    ? `${appointed ? appointed + "就任" : ""}${fx.retirement ? `${appointed ? "、" : ""}${fx.retirement.disp}に定年退官予定` : ""}`
    : `${appointed ? appointed + "就任" : ""}${retiredDisp ? `${appointed ? "、" : ""}${retiredDisp}退官` : ""}`;
  const desc = clip(`${name}は${bg ? bg + "出身の" : ""}最高裁判所${role}（${active}）。` +
    `${j.previousPost ? `前職は${j.previousPost}。` : ""}${tenure ? tenure + "。" : ""}` +
    (fx.panelN ? `当サイト掲載の判例${fx.panelN}件に関与。` : "") +
    (opTotal ? `個別意見${opTotal}件（${["反対意見", "補足意見", "意見"].filter((t) => fx.typeCount[t]).map((t) => `${t}${fx.typeCount[t]}件`).join("・")}）の要点と、` : "") +
    `経歴・関与した判例をまとめています。`, 118);

  // 概要（データから組み立てる文章）
  const lead = [];
  lead.push(chiefLater
    ? `${name}${j.reading ? `（${j.reading}）` : ""}は、${appointed}に最高裁判所判事に就任し、${j.chiefDisp}に長官に就任した${bgs.length ? bgs.join("・") + "出身の" : ""}裁判官です。`
    : `${name}${j.reading ? `（${j.reading}）` : ""}は、${appointed ? `${appointed}に` : ""}最高裁判所${role}に就任した${bgs.length ? bgs.join("・") + "出身の" : ""}裁判官です。`);
  if (j.isActive) {
    if (j.division && j.division !== "None") lead.push(`現在は${j.division}に所属しています。`);
    if (fx.retirement) lead.push(`最高裁の裁判官は70歳で定年となるため、${fx.retirement.disp}に退官する予定です。`);
  } else if (j.retired) {
    lead.push(`${warekiOf(j.retired)}に退官しました。`);
  }
  if (fx.panelN) lead.push(`当サイトで裁判体（その判決に加わった裁判官）を確認できた判例のうち、${fx.panelN}件に関与しています。`);
  if (opTotal) {
    const parts = ["反対意見", "補足意見", "意見"].filter((t) => fx.typeCount[t]).map((t) => `${t}${fx.typeCount[t]}件`);
    lead.push(`判決に自分の考えを書き添えた個別意見は${opTotal}件で、内訳は${parts.join("・")}です。`);
  } else {
    lead.push(`当サイトに掲載している判例の中には、この裁判官の個別意見は見つかっていません。`);
  }
  let h = `<article><h1>${esc(name)}</h1>` +
    `<p>最高裁判所${esc(role)}（${esc(active)}）${bgs.length ? `・${esc(bgs.join("・"))}出身` : ""}${chiefLater ? `・最高裁判事就任 ${esc(appointed)}・長官就任 ${esc(j.chiefDisp)}` : appointed ? `・${esc(appointed)}就任` : ""}</p>` +
    (() => {
      // 運営者が書いた紹介文（src/editorial.json）
      const ed = (EDITORIAL.judges || {})[id];
      if (!ed) return "";
      return `<h2>紹介</h2><p>${esc(ed.text.join(""))}</p>` +
        ((ed.sources || []).length ? `<p>出典：${ed.sources.map((x) => {
          const m = x.href.match(/hanrei-pdf-(\d+)\.pdf/);
          return `<a href="${esc(x.href)}">${esc(x.label)}</a>` + (m ? `（<a href="${SITE_URL}/case/${m[1]}">判例ページ</a>）` : "");
        }).join("／")}</p>` : "");
    })() +
    `<h2>概要</h2><p>${esc(lead.join(""))}</p>`;

  // 判断の記録（現職：report.json）
  const r = fx.report;
  if (r && r.n) {
    const avg = F.report.avg;
    h += `<h2>判断の記録</h2><p>裁判所のサイトに掲載された判例のうち、この裁判官が関与したもの（${esc(warekiOf(r.from))}〜${esc(warekiOf(r.to))}）の集計です。</p>` +
      `<table><thead><tr><th>項目</th><th>件数</th><th>割合</th></tr></thead><tbody>` +
      `<tr><td>関与した判例</td><td>${r.n}件</td><td>—</td></tr>` +
      `<tr><td>個別意見を書いた判例</td><td>${r.op}件</td><td>${pct(r.op, r.n)}${avg ? `（現職の平均 ${pct(avg.op, avg.n)}）` : ""}</td></tr>` +
      `<tr><td>反対意見が付いた判例</td><td>${r.split}件</td><td>多数側 ${r.split - r.splitDis}件・反対側 ${r.splitDis}件${r.lone ? `（うち1人だけの反対 ${r.lone}件）` : ""}</td></tr>` +
      `</tbody></table>`;
    const fields = ["民事", "刑事", "行政"].filter((f) => r.fields && r.fields[f] && r.fields[f].n);
    if (fields.length) {
      h += `<h3>分野ごとの内訳</h3><table><thead><tr><th>分野</th><th>関与</th><th>反対意見</th><th>意見</th><th>補足意見</th></tr></thead><tbody>` +
        fields.map((f) => { const x = r.fields[f]; return `<tr><td>${f}</td><td>${x.n}</td><td>${x.dis}</td><td>${x.iken}</td><td>${x.hosoku}</td></tr>`; }).join("") +
        `</tbody></table>`;
    }
    const rivals = (r.rivals || []).filter((x) => x.o >= 2);
    if (rivals.length) {
      h += `<h3>判断が分かれた相手</h3><p>どちらか一方だけが反対意見を書いた判例の件数です。</p><ul>` +
        rivals.map((x) => { const o = F.byId.get(x.id); return `<li>${nameLink(o, o ? o.name : x.id)}：${x.o}件（同席${x.n}件）</li>`; }).join("") + `</ul>`;
    }
    if ((r.allies || []).length) {
      h += `<h3>一緒に反対意見を書いた相手</h3><ul>` +
        r.allies.map((x) => { const o = F.byId.get(x.id); return `<li>${nameLink(o, o ? o.name : x.id)}：${x.d}件</li>`; }).join("") + `</ul>`;
    }
    h += `<p>※ 最高裁の事件の大半は裁判所のサイトに掲載されないため、ここにあるのは一部です。件数は判断の記録であり、裁判官の評価ではありません。</p>`;
  } else if (Object.keys(fx.fieldCount).length) {
    h += `<h2>個別意見の分野</h2><ul>` +
      Object.entries(fx.fieldCount).sort((a, b) => b[1] - a[1]).map(([f, n]) => `<li>${esc(f)}：${n}件</li>`).join("") + `</ul>`;
  }

  // 判断が分かれた判例での立場（現職：judge_cases.json）。画面の「関与した判例」の要点
  {
    const jcs = Object.entries((F.judgeCases && F.judgeCases.cases) || {})
      .filter(([, c]) => c.p && c.p[j.judgeId] && c.v[1] > 0)
      .map(([id, c]) => ({ id, pos: c.p[j.judgeId], v: c.v, meta: F.caseById.get(id) }))
      .sort((a, b) => ((b.meta && b.meta.sd) || 0) - ((a.meta && a.meta.sd) || 0));
    if (jcs.length) {
      h += `<h2>判断が分かれた判例での立場</h2><p>反対意見が付いた判例${jcs.length}件で、この裁判官がどちらの側に立ったかの一覧です（新しい順）。</p><ul>` +
        jcs.map((x) => `<li>${x.meta ? `${esc(x.meta.date)}・` : ""}<a href="${SITE_URL}/case/${encodeURIComponent(x.id)}">${esc(x.meta ? (x.meta.q || nameWithAlias(x.meta.name, x.id)) : x.id)}</a>（${voteTextNear(x.v, x.meta)}）：${POS_LABEL[x.pos]}</li>`).join("") +
        `</ul>`;
    }
  }

  // 個別意見の一覧（見出しつき・新しい順）
  if (opTotal) {
    h += `<h2>個別意見（${opTotal}件）</h2>` +
      (opTotal > OPS_MAX ? `<p>新しい順に${OPS_MAX}件を載せています。</p>` : "") + `<ul>` +
      fx.ops.slice(0, OPS_MAX).map((o) => {
        const hd = F.opinionHeadline(o.id, fx.nn);
        const c = o.c;
        return `<li><a href="${SITE_URL}/case/${encodeURIComponent(o.id)}">${esc(caseTitle(c) || `判例 ${o.id}`)}</a>` +
          `（${esc(o.type || "")}${c && c.date ? `・${esc(c.date)}` : ""}${c && c.div ? `・${esc(c.div)}` : ""}）` +
          (hd && hd.headline ? `：${esc(hd.headline)}` : "") + `</li>`;
      }).join("") + `</ul>`;
  }

  // 同じ裁判体に入ることが多かった裁判官
  if (fx.coSit.length) {
    h += `<h2>同じ裁判体に入ることが多かった裁判官</h2><ul>` +
      fx.coSit.map((x) => `<li>${nameLink(x.judge, x.judge ? x.judge.name : x.name)}：${x.n}件</li>`).join("") + `</ul>`;
  }

  // 解説記事（注目の個別意見）
  const notable = NOTABLE_ALL.filter((o) => o.id && normJ(o.judgeName) === fx.nn);
  if (notable.length) {
    h += `<h2>解説記事</h2><ul>` + notable.map((o) =>
      `<li><a href="${SITE_URL}/opinion/${encodeURIComponent(o.id)}">${esc(o.caseName)}</a>（${esc(o.opinionType || "")}・${esc(o.date || "")}）</li>`).join("") + `</ul>`;
  }

  const career = Array.isArray(j.career) ? j.career : [];
  h += career.length
    ? `<h2>経歴</h2><ul>${career.map(c => `<li>${esc(c.date || "")} ${esc(c.event || "")}</li>`).join("")}</ul>`
    : (j.previousPost ? `<h2>経歴</h2><p>前職：${esc(j.previousPost)}</p>` : "");
  h += `<p>出典：裁判所ウェブサイト（裁判官の経歴・判例）。集計・見出しは${SITE_NAME}による。</p></article>`;

  const jsonld = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "mainEntity": {
      "@type": "Person",
      "name": name,
      "jobTitle": `最高裁判所${role}`,
      "worksFor": { "@type": "Organization", "name": "最高裁判所" },
    },
    "url": canonical,
  };

  writePage("judge", id, render({ title, desc, canonical, type: "profile", bodyHtml: h, robots: j.noindex ? "noindex,follow" : null,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["裁判官一覧", `${SITE_URL}/judges`], [name, canonical]]) }));
  nJudge++;
}

// ---------- 注目の個別意見 ----------
const opinions = readJSON(NOTABLE);

// 一覧（/opinions）
{
  const canonical = `${SITE_URL}/opinions`;
  const title = `注目の個別意見｜${SITE_NAME}`;
  const desc = "最高裁判所の判決に付された反対意見・補足意見・意見のうち、注目されたものを背景や意義の解説つきで紹介します。";
  const bodyHtml = `<article><h1>注目の個別意見</h1><p>${esc(desc)}</p><ul>` + opinions.filter(o => o.id).map(o =>
    `<li><a href="${SITE_URL}/opinion/${encodeURIComponent(o.id)}">${esc(o.caseName)}</a>（${o.judgeName ? `${esc(o.judgeName)}判事・` : ""}${esc(o.opinionType || "")}・${esc(o.date || "")}）</li>`).join("") + `</ul></article>`;
  const dir = path.join(DIST, "opinions"); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), render({ title, desc, canonical, bodyHtml,
    jsonld: withCrumbs({ "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: canonical, description: desc, inLanguage: "ja" },
      [[SITE_NAME, `${SITE_URL}/`], ["注目の個別意見", canonical]]) }));
}
let nOp = 0;
for (const o of opinions) {
  if (!o.id) continue;
  const canonical = `${SITE_URL}/opinion/${encodeURIComponent(o.id)}`;
  const hasJudge = !!o.judgeName;
  const title = `${clip(o.caseName, 20)}｜注目の個別意見｜${SITE_NAME}`;
  const desc = clip(o.aiSummary || o.significance || o.caseName, 118);

  const jsonld = {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": clip(title, 110),
    "description": desc,
    "datePublished": o.dateISO || undefined,
    "about": o.topic || undefined,
    "isPartOf": { "@type": "WebSite", "name": SITE_NAME, "url": SITE_URL },
    "publisher": { "@type": "Organization", "name": SITE_NAME },
    "url": canonical,
  };

  const sec = (h, t) => t ? `<h2>${esc(h)}</h2><p>${esc(t)}</p>` : "";
  const bodyHtml =
    `<article><h1>${esc(o.caseName)}</h1>` +
    `<p>${esc(o.date || "")}　${esc(o.court || "")}${o.caseNumber ? `　${esc(o.caseNumber)}` : ""}` +
    `${hasJudge ? `　／　${esc(o.judgeName)}判事の${esc(o.opinionType)}` : "　／　裁判官全員一致"}</p>` +
    sec("ひとことで言うと", o.aiSummary) +
    sec("事件の背景", o.background) +
    sec("多数意見（裁判所の判断）", o.majority) +
    (hasJudge ? sec(`${o.judgeName}判事の${o.opinionType}`, o.dissent) : "") +
    sec("この判断の意義", o.significance) +
    `<p><a href="${esc(canonical)}">この記事を${SITE_NAME}で読む</a></p></article>`;

  writePage("opinion", o.id, render({ title, desc, canonical, type: "article", bodyHtml,
    jsonld: withCrumbs(jsonld, [[SITE_NAME, `${SITE_URL}/`], ["注目の個別意見", `${SITE_URL}/opinions`], [o.caseName, canonical]]) }));
  nOp++;
}

console.log(`[prerender] judges=${nJudge} opinions=${nOp} site=${SITE_URL}`);
