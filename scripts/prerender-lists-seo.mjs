// prerender-lists-seo.mjs (v2)
// v2: 検索対象外の判例（静的HTMLの無い /case/<id>）用の殻 dist/case-noindex.html を出力。vercel.json の rewrite で返す。
// 一覧系のタブ（/judges /cases /matrix /origins /timeline /shindan）を静的HTMLとして出力する。
//
// なぜ必要か（AdSense「有用性の低いコンテンツ」対策）:
//   これらのURLは静的HTMLが無く、Vercel の rewrite でトップの index.html が返っていた。
//   つまり JavaScript を動かさないクローラには「トップと同じ本文・canonical がトップ」のページに見え、
//   サイトマップに載せた5ページがトップの重複になっていた。
//
// 出力: dist/{judges,cases,matrix,timeline,shindan}/index.html
// 実行順: prerender-seo.mjs の後、prerender-home-seo.mjs の前（dist/index.html が素の雛形のうちに読むため）。

import fs from "node:fs";
import path from "node:path";
import { withCrumbs } from "./breadcrumb.mjs";
import { loadFacts, warekiOf, retirementOf } from "./judge-facts.mjs";
import { nameWithAlias } from "./case-alias.mjs"; // 一覧の見出しを「事件名（通称）」に

const SITE_URL = (process.env.SITE_URL || "https://sc-judges-prototype.vercel.app").replace(/\/+$/, "");
const SITE_NAME = "最高裁ウォッチ";
const SUFFIX = `｜${SITE_NAME}`;
const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const OG_IMAGE = `${SITE_URL}/og.png`;

const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fb; } };
const fmt = (n) => Number(n || 0).toLocaleString("ja-JP");

const template = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
if (/<div data-seo-prerender/.test(template)) {
  console.error("[prerender-lists] dist/index.html が素の雛形ではありません（prerender-home-seo.mjs より前に実行してください）");
  process.exit(1);
}

function render({ title, desc, canonical, jsonld, bodyHtml }) {
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  html = html.replace(/\s*<meta name="description"[^>]*>/i, "");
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
    `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>`,
  ].join("\n    ");
  html = html.replace(/<\/head>/i, `    ${meta}\n  </head>`);
  const seo = `<div data-seo-prerender>${bodyHtml}</div>`;
  if (/<div id="root">\s*<\/div>/i.test(html)) html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root">${seo}</div>`);
  else html = html.replace(/(<div id="root"[^>]*>)/i, `$1${seo}`);
  return html;
}
function writeList(slug, { title, desc, label, bodyHtml }) {
  const canonical = `${SITE_URL}/${slug}`;
  const jsonld = withCrumbs(
    { "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: canonical, description: desc, inLanguage: "ja" },
    [[SITE_NAME, `${SITE_URL}/`], [label, canonical]]);
  const dir = path.join(DIST, slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), render({ title, desc, canonical, jsonld, bodyHtml }));
}

const F = loadFacts();
const judgeLink = (j) => `<a href="${SITE_URL}/judge/${encodeURIComponent(j.judgeId)}">${esc(j.name)}</a>`;
const caseLink = (c) => `<a href="${SITE_URL}/case/${encodeURIComponent(c.id)}">${esc(c.q || nameWithAlias(c.name, c.id))}</a>`;
const bgsOf = (j) => (Array.isArray(j.backgrounds) && j.backgrounds.length ? j.backgrounds : [j.background]).filter(Boolean).join("・");
const active = F.judges.filter((j) => j.isActive).sort((a, b) => String(a.appointedSort).localeCompare(String(b.appointedSort)));
const retired = F.judges.filter((j) => !j.isActive).sort((a, b) => String(b.appointedSort).localeCompare(String(a.appointedSort)));
const out = [];

// 国民審査の済/待ち：画面（App.jsx の GENERAL_ELECTIONS）と同じ表を読む（二重管理しない）
const appSrc = fs.readFileSync("src/App.jsx", "utf8");
const elections = [...(appSrc.match(/const GENERAL_ELECTIONS = \[([\s\S]*?)\];/) || ["", ""])[1]
  .matchAll(/election:\s*"(\d{4})-(\d{2})-(\d{2})",\s*announce:\s*"(\d{4})-(\d{2})-(\d{2})"/g)]
  .map((m) => ({ election: +`${m[1]}${m[2]}${m[3]}`, announce: +`${m[4]}${m[5]}${m[6]}` }));
const reviewedOf = (j) => elections.some((e) => +j.appointedSort < e.announce);

// ---------- /judges ----------
{
  const bgCount = {};
  for (const j of active) for (const b of (j.backgrounds && j.backgrounds.length ? j.backgrounds : [j.background])) if (b) bgCount[b] = (bgCount[b] || 0) + 1;
  const desc = "現職・退任を含む最高裁判所の裁判官一覧。裁判官・弁護士・検察官・行政官・学者といった出身や就任時期から探せ、各裁判官のページでは関与した判例と個別意見を確認できます。";
  let h = `<article><h1>裁判官一覧</h1>` +
    `<p>最高裁判所の裁判官は、長官1名と判事14名の計15名です。当サイトでは現職${active.length}名と、退任した${retired.length}名の計${F.judges.length}名を掲載しています。` +
    `現職の出身分野は${Object.entries(bgCount).sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b}${n}名`).join("・")}です（複数の分野を経た人は重複して数えています）。</p>` +
    `<h2>現職の裁判官（${active.length}名）</h2><table><thead><tr><th>氏名</th><th>役職</th><th>出身</th><th>就任</th><th>所属</th><th>定年予定</th><th>個別意見</th></tr></thead><tbody>` +
    active.map((j) => {
      const fx = F.judgeFacts(j); const rt = retirementOf(j);
      return `<tr><td>${judgeLink(j)}</td><td>${esc(j.role || "判事")}</td><td>${esc(bgsOf(j))}</td><td>${esc(j.appointedDisp || "")}</td>` +
        `<td>${esc(j.division && j.division !== "None" ? j.division : "")}</td><td>${esc(rt ? rt.disp : "")}</td><td>${fx.ops.length}件</td></tr>`;
    }).join("") + `</tbody></table>` +
    `<h2>退任した裁判官（${retired.length}名）</h2><p>就任が新しい順です。</p><ul>` +
    retired.map((j) => `<li>${judgeLink(j)}（${esc(bgsOf(j) || "出身不明")}・${esc(j.appointedDisp || "")}就任${j.retired ? `〜${esc(warekiOf(j.retired))}退官` : ""}）</li>`).join("") +
    `</ul></article>`;
  writeList("judges", { title: "裁判官一覧" + SUFFIX, desc, label: "裁判官一覧", bodyHtml: h });
  out.push("judges");
}

// ---------- /cases ----------
{
  const all = F.casesIndex;
  const byField = {}; const byDiv = {}; const byEra = {};
  for (const c of all) {
    byField[c.field || "分類なし"] = (byField[c.field || "分類なし"] || 0) + 1;
    byDiv[c.div || "不明"] = (byDiv[c.div || "不明"] || 0) + 1;
    const y = c.y || Math.floor((c.sd || 0) / 10000);
    const era = y >= 2019 ? "令和" : y >= 1989 ? "平成" : y >= 1926 ? "昭和" : "不明";
    byEra[era] = (byEra[era] || 0) + 1;
  }
  const withOp = all.filter((c) => c.opi).length;
  const recent = [...all].sort((a, b) => (b.sd || 0) - (a.sd || 0)).slice(0, 20);
  const manyOps = all.filter((c) => c.opi).sort((a, b) => (b.opi || 0) - (a.opi || 0) || (b.sd || 0) - (a.sd || 0)).slice(0, 10);
  const topics = (readJSON(path.join(APPDATA, "topics.json"), {}).topics || []);
  const desc = `最高裁判所の判例（約${fmt(Math.round(all.length / 1000) * 1000)}件）を、事件名・分野・法廷・キーワードで検索できます。判例ごとに要旨・判決結果・関与した裁判官と個別意見をまとめています。`;
  const tbl = (obj, order) => `<table><tbody>${(order || Object.keys(obj).sort((a, b) => obj[b] - obj[a])).filter((k) => obj[k]).map((k) => `<tr><td>${esc(k)}</td><td>${fmt(obj[k])}件</td></tr>`).join("")}</tbody></table>`;
  let h = `<article><h1>判例を探す</h1>` +
    `<p>裁判所のウェブサイトに掲載されている最高裁判所の判例${fmt(all.length)}件を、事件名・分野・法廷・キーワードで検索できます。` +
    `このうち、裁判官が反対意見・補足意見などの個別意見を書いた判例は${fmt(withOp)}件です。判例ごとに、争点を問いの形にした見出し、判決の要点、個別意見の要約を載せています。</p>` +
    `<h2>掲載している判例の内訳</h2><h3>分野別</h3>${tbl(byField)}<h3>法廷別</h3>${tbl(byDiv, ["大法廷", "第一小法廷", "第二小法廷", "第三小法廷"])}<h3>時代別</h3>${tbl(byEra, ["令和", "平成", "昭和"])}` +
    `<h2>新着の判例</h2><ul>` + recent.map((c) => `<li>${caseLink(c)}（${esc(c.date || "")}・${esc(c.div || "")}${c.a ? `・最高裁の答え：${esc(c.a)}` : ""}）</li>`).join("") + `</ul>` +
    `<h2>個別意見が多い判例</h2><ul>` + manyOps.map((c) => `<li>${caseLink(c)}（${esc(c.date || "")}・${esc(c.div || "")}・個別意見${c.opi}件）</li>`).join("") + `</ul>` +
    (topics.length ? `<h2>テーマ別に読む</h2><ul>` + topics.map((t) => `<li><a href="${SITE_URL}/topics/${encodeURIComponent(t.slug)}">${esc(t.label)}</a>（${t.count}件）：${esc(t.lead || "")}</li>`).join("") + `</ul>` : "") +
    `</article>`;
  writeList("cases", { title: "判例検索" + SUFFIX, desc, label: "判例を探す", bodyHtml: h });
  out.push("cases");
}

// ---------- /matrix ----------
{
  const topicOf = (c) => (c && c.tags && c.tags.length ? c.tags[0] : (c && c.field === "刑事" ? "刑事" : "その他"));
  const rows = active.map((j) => {
    const cnt = {};
    for (const o of F.judgeFacts(j).ops) { const t = topicOf(o.c); cnt[t] = (cnt[t] || 0) + 1; }
    return { j, cnt, total: Object.values(cnt).reduce((a, b) => a + b, 0) };
  });
  const colTotal = {};
  for (const r of rows) for (const [t, n] of Object.entries(r.cnt)) colTotal[t] = (colTotal[t] || 0) + n;
  const cols = Object.keys(colTotal).sort((a, b) => colTotal[b] - colTotal[a]).slice(0, 8);
  const cp = F.copair || { pairs: {} };
  const name = (id) => { const j = F.byId.get(id); return j ? judgeLink(j) : esc(id); };
  const pairs = Object.entries(cp.pairs || {}).map(([k, v]) => ({ a: k.split("|")[0], b: k.split("|")[1], ...v }));
  const split = pairs.filter((p) => p.o > 0).sort((x, y) => y.o - x.o || y.n - x.n).slice(0, 10);
  const close = pairs.filter((p) => p.o === 0).sort((x, y) => y.n - x.n).slice(0, 5);
  const desc = "裁判官×分野（人権・家族・労働など）で反対意見・補足意見などの個別意見の件数を一覧にし、どの裁判官がどの分野で独自の意見を書いてきたかを比べられます。";
  let h = `<article><h1>分野別マトリクス</h1>` +
    `<p>現職の裁判官が、どの分野の判例で個別意見（反対意見・意見・補足意見）を書いているかを集計した表です。件数が多い分野ほど、その裁判官が自分の考えを書き添えることが多い分野といえます。</p>` +
    `<h2>裁判官×分野の個別意見の件数</h2><table><thead><tr><th>裁判官</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}<th>合計</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${judgeLink(r.j)}</td>${cols.map((c) => `<td>${r.cnt[c] || 0}</td>`).join("")}<td>${r.total}</td></tr>`).join("") +
    `</tbody></table>` +
    (split.length ? `<h2>判断が分かれたことがある組み合わせ</h2><p>同じ判決に加わり、どちらか一方だけが反対意見を書いた件数です。</p><ul>` +
      split.map((p) => `<li>${name(p.a)}と${name(p.b)}：${p.o}件（同席${p.n}件${p.d ? `・共同で反対${p.d}件` : ""}）</li>`).join("") + `</ul>` : "") +
    (close.length ? `<h2>同席が多く、判断が分かれていない組み合わせ</h2><ul>` +
      close.map((p) => `<li>${name(p.a)}と${name(p.b)}：同席${p.n}件</li>`).join("") + `</ul>` : "") +
    `<p>※ 裁判所のサイトに掲載された判例のみの集計です。件数は判断の記録であり、裁判官の評価ではありません。</p></article>`;
  writeList("matrix", { title: "分野別マトリクス" + SUFFIX, desc, label: "分野別マトリクス", bodyHtml: h });
  out.push("matrix");
}

// ---------- /origins（出身分野で比べる。App.jsx の OriginsView と同じ数え方）----------
{
  const GROUPS = ["裁判官", "弁護士", "検察官", "行政官", "学者"];
  const yr = (n) => (n ? Math.floor(n / 10000) + (Math.floor(n / 100) % 100 - 1) / 12 + ((n % 100) - 1) / 365 : null);
  const d = new Date();
  const now = d.getFullYear() + d.getMonth() / 12 + (d.getDate() - 1) / 365;
  const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
  const rows = F.judges.filter((j) => GROUPS.includes(j.background) && j.scFrom).map((j) => {
    const from = yr(j.scFrom), to = j.isActive ? now : yr(j.scTo);
    const ops = F.judgeIndex[j.nameNormalized] || [];
    return { j, g: j.background, from, yrs: Math.max((to || from) - from, 0.1),
      dis: ops.filter((o) => (o.type || "").includes("反対")).length,
      con: ops.filter((o) => (o.type || "").includes("補足")).length,
      opi: ops.filter((o) => !/(反対|補足)/.test(o.type || "")).length };
  }).filter((r) => r.from != null);
  const pool = rows.filter((r) => r.from >= 1990);
  const line = (g) => {
    const grp = pool.filter((r) => r.g === g);
    const y = grp.reduce((s, r) => s + r.yrs, 0);
    const c = (k) => grp.reduce((s, r) => s + r[k], 0);
    return `<tr><td>${esc(g)}</td><td>${grp.length}人</td><td>${(y ? c("dis") / y : 0).toFixed(2)}本</td><td>${med(grp.map((r) => r.dis / r.yrs)).toFixed(2)}本</td><td>${grp.filter((r) => r.dis === 0).length}人</td><td>${(y ? c("con") / y : 0).toFixed(2)}本</td></tr>`;
  };
  const act = rows.filter((r) => r.j.isActive).sort((a, b) => a.from - b.from);
  const desc = "最高裁判所の判事を裁判官・弁護士・検察官・行政官・学者の出身分野ごとに並べ、在任1年あたりに書いた反対意見・補足意見・意見の本数を比べます。";
  const h = `<article><h1>出身分野で比べる</h1>` +
    `<p>最高裁の判事は慣行として裁判官・弁護士・検察官・行政官・学者の各分野から選ばれます。1990年以降に就任した判事${pool.length}人について、出身分野ごとに在任1年あたりに書いた個別意見の本数を比べました。</p>` +
    `<h2>出身分野ごとの反対意見・補足意見（1990年以降に就任）</h2><table><thead><tr><th>出身分野</th><th>人数</th><th>反対意見（分野全体・1年あたり）</th><th>反対意見（中央値・1年あたり）</th><th>反対意見0本の人</th><th>補足意見（分野全体・1年あたり）</th></tr></thead><tbody>` +
    GROUPS.map(line).join("") + `</tbody></table>` +
    `<h2>現職${act.length}人の個別意見</h2><table><thead><tr><th>氏名</th><th>出身分野</th><th>在任</th><th>反対意見</th><th>補足意見</th><th>意見</th></tr></thead><tbody>` +
    act.map((r) => `<tr><td>${judgeLink(r.j)}</td><td>${esc(r.g)}</td><td>${r.yrs.toFixed(1)}年</td><td>${r.dis}本</td><td>${r.con}本</td><td>${r.opi}本</td></tr>`).join("") + `</tbody></table>` +
    `<p>※ 出身分野は最高裁判所の「最高裁判所判事一覧表」の前職によります（現職は経歴から）。本数は裁判所サイトに掲載された判例で数えています。掲載されない事件が大半のため、実際に書いた数とは異なります。本数は判断の記録であり、裁判官の評価ではありません。</p></article>`;
  writeList("origins", { title: "出身分野で比べる" + SUFFIX, desc, label: "出身分野で比べる", bodyHtml: h });
  out.push("origins");
}

// ---------- /timeline ----------
{
  const rows = active.map((j) => ({ j, rt: retirementOf(j), reviewed: reviewedOf(j) }))
    .sort((a, b) => ((a.rt && a.rt.sort) || 99999999) - ((b.rt && b.rt.sort) || 99999999));
  const pending = rows.filter((r) => !r.reviewed);
  const next = rows.find((r) => r.rt);
  const desc = "現職の最高裁判所裁判官の任命から定年（70歳）までを時間軸で一覧にしました。次の衆院選で国民審査を受ける裁判官や、これまでの国民審査の結果もわかります。";
  let h = `<article><h1>在任タイムライン・国民審査</h1>` +
    `<p>最高裁判所の裁判官は70歳で定年となり、70歳の誕生日の前日に退官します。現職${rows.length}名の就任日と定年予定日を、退官が近い順に並べました。` +
    (next ? `次に定年を迎えるのは${esc(next.j.name)}（${esc(next.rt.disp)}）です。` : "") + `</p>` +
    `<table><thead><tr><th>氏名</th><th>出身</th><th>就任</th><th>定年予定</th><th>国民審査</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${judgeLink(r.j)}</td><td>${esc(bgsOf(r.j))}</td><td>${esc(r.j.appointedDisp || "")}</td><td>${esc(r.rt ? r.rt.disp : "")}</td><td>${r.reviewed ? "審査済み" : "次の総選挙で審査"}</td></tr>`).join("") +
    `</tbody></table>` +
    `<h2>国民審査</h2><p>最高裁判所の裁判官は、任命後はじめて行われる衆議院議員総選挙のときに国民審査を受けます（その後は10年を経過するごとの総選挙で再審査）。` +
    (pending.length ? `次の総選挙で審査を受ける裁判官は${pending.length}名（${pending.map((r) => esc(r.j.name)).join("、")}）です。` : "現職の裁判官は全員が審査を受けています。") +
    `総選挙の期日は未定です。</p>` +
    (() => {
      // 判断の早見表（judge_cases.json）：反対意見が付いた判例 × 現職
      const cols = (rows.slice().sort((a, b) => String(a.j.appointedSort).localeCompare(String(b.j.appointedSort)))).map((r) => r.j);
      const sp = Object.entries((F.judgeCases && F.judgeCases.cases) || {}).filter(([, c]) => c.v && c.v[1] > 0)
        .map(([id, c]) => ({ id, ...c, meta: F.caseById.get(id) }))
        .sort((a, b) => ((b.meta && b.meta.sd) || 0) - ((a.meta && a.meta.sd) || 0));
      if (!sp.length) return "";
      const SHORT = { m: "多数", h: "補足", i: "意見", d: "反対" };
      return `<h2>判断の早見表</h2><p>反対意見が付いた（判断が分かれた）判例${sp.length}件で、現職の裁判官がどちらの側に立ったかの一覧です。「多数」は多数意見、「補足」は補足意見、「意見」は結論は同じで理由が異なる意見、「反対」は反対意見。空欄は裁判体に入っていなかったことを示します。</p>` +
        `<table><thead><tr><th>判例</th><th>割れ方</th>${cols.map((j) => `<th>${esc(String(j.name).split(/[\s\u3000]/)[0])}</th>`).join("")}</tr></thead><tbody>` +
        sp.map((x) => `<tr><td>${x.meta ? `${esc(x.meta.date)}・${caseLink(x.meta)}` : esc(x.id)}</td><td>${x.meta && x.meta.iv != null && x.meta.iv !== `${x.v[0]}対${x.v[1]}` ? `反対意見${x.v[1]}人` : `${x.v[0]}対${x.v[1]}`}</td>${cols.map((j) => `<td>${x.p[j.judgeId] ? SHORT[x.p[j.judgeId]] : ""}</td>`).join("")}</tr>`).join("") +
        `</tbody></table><p>※ 裁判所のサイトに掲載された判例のみです。判断の記録であり、裁判官の評価や国民審査での投票をすすめるものではありません。</p>`;
    })() +
    `<p>国民審査のしくみは<a href="${SITE_URL}/guide/kokumin-shinsa">国民審査とは</a>で解説しています。</p></article>`;
  writeList("timeline", { title: "在任タイムライン・国民審査" + SUFFIX, desc, label: "在任タイムライン・国民審査", bodyHtml: h });
  out.push("timeline");
}

// ---------- /shindan ----------
{
  const items = (F.quiz && F.quiz.items) || [];
  const desc = "最高裁で意見が分かれた実際の事件について、あなたならどう判断するかを答えると、同じ結論だった現職の裁判官と、事件ごとの結果が分かります。";
  let h = `<article><h1>あなたの考えに近い裁判官は？</h1>` +
    `<p>${esc(desc)}設問は、最高裁で裁判官の意見が分かれた${items.length}件の事件から作っています。答えた結論と、各事件に加わった現職の裁判官の結論を比べ、一致した数が多い裁判官を表示します。</p>` +
    `<h2>設問になっている事件</h2><ol>` +
    items.map((q) => { const c = F.caseById.get(String(q.id)); return `<li>【${esc(q.tag || "")}】${esc(q.q || "")}${c ? `（${caseLink(c)}・${esc(q.dt || c.date || "")}）` : ""}</li>`; }).join("") +
    `</ol><p>※ 診断は判断の傾向を比べる読み物です。裁判官の評価や、国民審査での投票をすすめるものではありません。</p></article>`;
  writeList("shindan", { title: "あなたの考えに近い裁判官は？" + SUFFIX, desc, label: "あなたの考えに近い裁判官は？", bodyHtml: h });
  out.push("shindan");
}

// ---------- 検索対象外の判例用の殻（/case/<id> で静的HTMLが無いもの）----------
// 従来はトップの index.html（canonical がトップ・本文もトップ）が返り、JavaScript を動かさないクローラには
// トップの重複が約2.8万件あるように見えていた。noindex 付き・canonical なしの殻を返す。
{
  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>判例${esc(SUFFIX)}</title>`);
  html = html.replace(/\s*<meta name="description"[^>]*>/i, "");
  html = html.replace(/<\/head>/i, `    <meta name="robots" content="noindex,follow">\n    <meta name="description" content="最高裁判所の判例の詳細ページです。">\n  </head>`);
  const body = `<article><h1>最高裁判所の判例</h1><p>判例の詳細を読み込んでいます。表示されない場合は<a href="${SITE_URL}/cases">判例を探す</a>から検索してください。</p></article>`;
  html = html.replace(/<div id="root">\s*<\/div>/i, `<div id="root"><div data-seo-prerender>${body}</div></div>`);
  fs.writeFileSync(path.join(DIST, "case-noindex.html"), html);
  out.push("case-noindex.html");
}

console.log(`[prerender-lists] ${out.map((s) => "/" + s).join(" ")} を出力しました（国民審査の総選挙 ${elections.length}回分を App.jsx から読込）`);
