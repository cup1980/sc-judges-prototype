// gen-hearings.mjs (v1)
// 判決・弁論の予定の固定ページ（/hearing/<slug>）のデータ dist/app-data/hearing_pages.json に、ビルド時に分かることを足す。
// vite build の後、gen-votes.mjs の次に実行する（判例の人数 vt・iv とテーマの問いを使うため）。Node 18+。
//
// 元のデータは scripts/hearings.py publish が作る public/app-data/hearing_pages.json（期日・問い・説明・判例ID）。ここで足すもの:
//   res     … この事案の判決（判例の問い・答え・人数 v・日付）。先頭が代表
//   judges  … 期日の法廷にいる現職の裁判官（判決が出たあとは付けない。判例ページに実際の構成が載るため）
//   past    … 同じ争点のこれまでの判決。data/hearing_notes.json の related（判例ID）か、topic と elec・seat（テーマの判例から選挙ごとに1件）
//   links   … 関連する解説（notes の guides。弁論があるときは「弁論が開かれる」とは、を足す）
//   ix      … 検索エンジンに出すか。問いと説明があり、結果が出てから60日以内のものだけ（それより後は判例ページに任せる）
// あわせて dist/app-data/topics.json の各テーマに、これからの期日（hearing）を付ける（テーマのページの上に予定を出すため）。

import fs from "node:fs";
import path from "node:path";
import { hearingTitle } from "../src/hearing.js";

const APPDATA = path.join("dist", "app-data");
const FILE = path.join(APPDATA, "hearing_pages.json");
const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { if (fb === undefined) throw e; return fb; } };
if (!fs.existsSync(FILE)) { console.log("[hearings] hearing_pages.json がないためスキップします"); process.exit(0); }

const data = readJSON(FILE);
const pages = data.pages || [];
const index = new Map(readJSON(path.join(APPDATA, "cases_index.json")).map((c) => [String(c.id), c]));
const judges = readJSON(path.join(APPDATA, "judges.json"), []).filter((j) => j.isActive);
const topicsFile = path.join(APPDATA, "topics.json");
const topicsData = readJSON(topicsFile, { topics: [] });
const topicBy = new Map((topicsData.topics || []).map((t) => [t.slug, t]));
const guides = new Map(readJSON("src/guides.json").filter((g) => !g.draft).map((g) => [g.slug, g]));

const jst = new Date(Date.now() + 9 * 3600e3);
const ymd = (d) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
const today = ymd(jst);
const since60 = ymd(new Date(jst.getTime() - 60 * 864e5));

// 答えの横に書く人数（App.jsx の answerVotes と同じ決まり）。問いへの人数（iv）が分かればそれ、無ければ結論への賛否だと分かるように書く
const votesOf = (c) => {
  if (c.iv != null) return c.iv;
  const pn = c.vt ? c.vt.reduce((a, b) => a + b, 0) : 0, dn = c.vt ? c.vt[3] : 0;
  if (dn && pn > dn) return `結論は${pn - dn}対${dn}`;
  if (c.opi) return `個別意見 ${c.opi}件`;
  return c.vt ? "全員一致" : "";
};
const caseRow = (c) => ({ id: String(c.id), name: c.name || "", date: c.date || "", sd: c.sd, div: c.div || "",
  ...(c.q ? { q: c.q } : {}), ...(c.a ? { a: c.a } : {}), ...(c.al ? { al: c.al } : {}), ...(votesOf(c) ? { v: votesOf(c) } : {}) });
// 「これまでの判決」の行。人数は、割れ方が分かるものだけ（「個別意見 1件」は、答えの横に書いても意味が伝わらないので省く）
const pastRow = (c) => { const r = caseRow(c); if (/^個別意見/.test(r.v || "")) delete r.v; return r; };
const elecKind = (e) => (/衆院選$/.test(e || "") ? "衆院選" : /参院選$/.test(e || "") ? "参院選" : e ? "地方議会" : "");
const PAST_MAX = 4;

for (const p of pages) {
  const first = Math.min(...p.dates.map((x) => x.d));
  const res = (p.results || []).map((id) => index.get(String(id))).filter(Boolean).map(caseRow);
  delete p.results;
  if (res.length) p.res = res;

  // 同じ争点のこれまでの判決（この期日より前に出たものだけ）
  let past = [];
  if (p.related) past = p.related.map((id) => index.get(String(id))).filter(Boolean).map(pastRow);
  else if (p.topic && topicBy.has(p.topic)) {
    const seen = new Set();
    for (const c of topicBy.get(p.topic).cases || []) {
      if (!c.q || !c.a || (p.elec && elecKind(c.elec) !== p.elec) || (p.seat && c.seat !== p.seat)) continue;
      const k = c.elec || c.id;
      if (seen.has(k)) continue; // 同じ選挙の判決は1件だけ
      if (c.sd >= first) continue;
      seen.add(k);
      past.push({ ...pastRow(c), ...(c.elec ? { elec: c.elec } : {}) });
      if (past.length >= PAST_MAX) break;
    }
  }
  if (past.length) p.past = past;

  const live = p.dates.filter((x) => !x.gone);
  const cur = live.find((x) => x.d >= today) || live[live.length - 1];
  if (!res.length && cur && cur.d >= since60) {
    const js = judges.filter((j) => cur.div === "大法廷" || j.division === cur.div).map((j) => ({ id: j.judgeId, name: j.name }));
    if (js.length) p.judges = js;
  }

  const slugs = [...(p.guides || []), ...(p.dates.some((x) => x.kind === "弁論") ? ["benron"] : [])];
  for (const s of slugs) if (!guides.has(s)) { console.error(`[hearings] ${p.slug}: 解説 ${s} がありません（data/hearing_notes.json の guides）`); process.exit(1); }
  if (slugs.length) p.links = [...new Set(slugs)].map((s) => ({ href: `/guide/${s}`, label: guides.get(s).title }));
  delete p.guides;

  p.ix = !!(p.q && p.sum) && (!res.length || res[0].sd >= since60);
}
fs.writeFileSync(FILE, JSON.stringify(data));

// テーマのページの上に出す予定（これからの期日があるものだけ）
let onTopics = 0;
for (const t of topicsData.topics || []) {
  delete t.hearing;
  const list = pages.filter((p) => p.topic === t.slug && !p.res).map((p) => {
    const d = p.dates.filter((x) => !x.gone && x.d >= today)[0];
    return d && { slug: p.slug, title: hearingTitle(p), ...(p.label ? { label: p.label } : {}), d: d.d, t: d.t, kind: d.kind, div: d.div };
  }).filter(Boolean);
  if (list.length) { t.hearing = list; onTopics += list.length; }
}
if (fs.existsSync(topicsFile)) fs.writeFileSync(topicsFile, JSON.stringify(topicsData));

console.log(`[hearings] 固定ページ ${pages.length}件（結果あり ${pages.filter((p) => p.res).length} / 検索対象 ${pages.filter((p) => p.ix).length}）／テーマのページに出す予定 ${onTopics}件`);
