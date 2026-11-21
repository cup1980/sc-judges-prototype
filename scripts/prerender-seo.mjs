// prerender-seo.mjs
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
function render({ title, desc, canonical, jsonld, type, bodyHtml }) {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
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
const judges = readJSON(path.join(APPDATA, "judges.json"));
let nJudge = 0;
for (const j of judges) {
  const id = j.judgeId || j.id;
  if (!id) continue;
  const name = j.name || "";
  const bg = j.background || (j.backgrounds && j.backgrounds[0]) || "";
  const appointed = j.appointedDisp || "";
  const active = j.isActive ? "現職" : "退任";
  const role = j.role || "判事";
  const canonical = `${SITE_URL}/judge/${encodeURIComponent(id)}`;
  const title = `${clip(name, 20)}｜裁判官｜${SITE_NAME}`;
  const desc = clip(`${name}は${bg ? bg + "出身の" : ""}最高裁判所${role}（${active}）。${appointed ? appointed + "就任。" : ""}経歴・関与した判例・個別意見をまとめた${SITE_NAME}の裁判官ページ。`, 118);

  const career = Array.isArray(j.career) ? j.career : [];
  const careerHtml = career.length
    ? `<h2>経歴</h2><ul>${career.map(c => `<li>${esc(c.date || "")} ${esc(c.event || "")}</li>`).join("")}</ul>`
    : (j.previousPost ? `<p>前職：${esc(j.previousPost)}</p>` : "");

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

  const bodyHtml =
    `<article><h1>${esc(name)}</h1>` +
    `<p>最高裁判所${esc(role)}（${esc(active)}）${bg ? `・${esc(bg)}出身` : ""}${appointed ? `・${esc(appointed)}就任` : ""}</p>` +
    careerHtml +
    `<p><a href="${esc(canonical)}">${esc(name)}の詳細（経歴・個別意見・関与判例）を見る</a></p></article>`;

  writePage("judge", id, render({ title, desc, canonical, type: "profile", bodyHtml,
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
