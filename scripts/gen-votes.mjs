// gen-votes.mjs (v2)
// 判例ごとの人数 vt（[多数, 補足意見, 意見, 反対意見]）を、dist/app-data の cases_index.json・topics.json・ranking.json の各行に付ける。
// 画面の「人数の丸」（裁判官1人＝丸1つ。src/App.jsx の BenchDots）が読む。数え方は votes.mjs。
// 「問いごとの答えと人数」（issues）を持つ判例には、表示中の問いへの人数 iv も付ける（v2。votes.mjs の questionVotes）。
// あわせて issues の入力の誤り（人数の合計・裁判官名）を調べ、あればビルドを止める。
// vite build の後、gen-indexable.mjs の次に実行する（どちらも dist の cases_index.json を書き直すため、並べて置く）。Node 18+。
//
// トップ（home.json）の vt は gen-home.mjs、解説の一覧は vite.config.js で付ける。
// 裁判体のデータが無い判例（主に2000年より前）には vt を付けない。画面はこれまでどおり「個別意見 N本・執筆M人」を出す。

import fs from "node:fs";
import path from "node:path";
import { votesOf, questionVotes, issueErrors } from "./votes.mjs";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const votes = new Map();
const qv = new Map(); // 表示中の問いへの人数
const bad = [];
const skipped = { "name-mismatch": [], "bench-size": [] };
const casesDir = path.join(APPDATA, "cases");
for (const f of fs.readdirSync(casesDir).filter((x) => /^\d+\.json$/.test(x))) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const { vt, reason } = votesOf(shard[id]);
    if (vt) votes.set(id, vt);
    else if (skipped[reason]) skipped[reason].push(id);
    const iv = questionVotes(shard[id]);
    if (iv != null) { qv.set(id, iv); for (const e of issueErrors(shard[id])) bad.push(`${id}: ${e}`); }
  }
}

if (bad.length) {
  console.error(`[votes] 「問いごとの答えと人数」に誤りがあります（data/case_questions.json の issues）\n  ${bad.join("\n  ")}`);
  process.exit(1);
}

// rows … 判例の行の配列。vt を付けた件数を返す
const attach = (rows) => {
  let n = 0;
  for (const c of rows || []) {
    const vt = votes.get(String(c.id));
    if (vt) { c.vt = vt; n++; } else delete c.vt;
    const iv = qv.get(String(c.id));
    if (iv != null) c.iv = iv; else delete c.iv;
  }
  return n;
};
const update = (name, rowsOf) => {
  const file = path.join(APPDATA, name);
  if (!fs.existsSync(file)) return { n: 0, total: 0 };
  const data = readJSON(file);
  const rows = rowsOf(data);
  const n = attach(rows);
  fs.writeFileSync(file, JSON.stringify(data));
  return { n, total: rows.length };
};

const index = update("cases_index.json", (d) => d);
const topics = update("topics.json", (d) => (d.topics || []).flatMap((t) => t.cases || []));
const rank = update("ranking.json", (d) => d.cases || []);

console.log(`[votes] 人数の丸を出す判例 ${index.n} / ${index.total}件、テーマ別 ${topics.n} / ${topics.total}件、ランキング ${rank.n} / ${rank.total}件 / 問いごとの人数がある判例 ${qv.size}件`);
for (const [reason, ids] of Object.entries(skipped)) {
  if (ids.length) console.log(`[votes] ${reason === "name-mismatch" ? "個別意見の氏名が裁判体と合わない" : "裁判体の人数が合わない"}ため出さない判例 ${ids.length}件: ${ids.slice(0, 10).join(", ")}`);
}
