// gen-home.mjs (v1)
// トップページ用の軽いデータ dist/app-data/home.json を生成する。
// vite build の後（dist/app-data が存在する状態）で実行する想定。Node 18+。
//
// 使い方（package.json の build。gen-copair の後ろ）:
//   "... && node scripts/gen-copair.mjs && node scripts/gen-home.mjs && ..."
//
// 中身: 問い形式タイトル（case_questions.py の出力）が付いた判例の一覧。
//   トップの「今日の問い」「新着の割れた判決」が使う。判例シャード（1本約0.7MB）を
//   トップで読ませないために、必要な項目だけを前計算しておく。
//
// 出力スキーマ:
//   cases: [{ id, q, a, t, dt, sd, div, f, o, opi, dn, pn, hl? }] … 新しい順
//     q/a=問いと最高裁の答え（やさしい版はトップで使わないので載せない）, t=事件名, dt=日付, sd=並べ替え用yyyymmdd,
//     div=法廷, f=分野, o=結果, opi=個別意見の数,
//     dn=反対意見を書いた裁判官の人数, pn=裁判体の人数（不明は0）,
//     hl=反対意見（無ければ最初の個別意見）の見出し, al=答えとは別の重要な判断（任意）
// ※ 問いが1件も無い場合も空の一覧を出力する（表示側はその場合ブロックを出さない）。

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const ERA = { 令和: 2018, 平成: 1988, 昭和: 1925, 大正: 1911, 明治: 1867 };
const dateSortKey = (disp) => {
  const m = String(disp || "").match(/(令和|平成|昭和|大正|明治)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日/);
  if (!m) return 0;
  const y = ERA[m[1]] + (m[2] === "元" ? 1 : parseInt(m[2]));
  return y * 10000 + parseInt(m[3]) * 100 + parseInt(m[4]);
};
const norm = (s) => String(s || "").replace(/[\s　]/g, "");
const isDissent = (op) => String(op.opinionType || "").includes("反対");
// 連名の意見は judges[] に全員が入っている（merge_opinion_summaries.py がまとめたもの）
const namesOf = (op) => (Array.isArray(op.judges) && op.judges.length ? op.judges.map((j) => j.name) : [op.judge]);

const casesDir = path.join(APPDATA, "cases");
const shardFiles = fs.readdirSync(casesDir).filter((f) => /^\d+\.json$/.test(f));
const out = [];

for (const f of shardFiles) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    if (!c.question || !c.answer) continue;
    const ops = c.individualOpinions || [];
    // 追加反対意見は、すでに反対意見を書いた裁判官が重ねて書くものなので、氏名で重複を除く
    const dissenters = new Set();
    for (const op of ops) if (isDissent(op)) for (const n of namesOf(op)) if (n) dissenters.add(norm(n));
    const lead = ops.find((op) => isDissent(op) && op.headline) || ops.find((op) => op.substantive && op.headline);
    const rec = {
      id, q: c.question, a: c.answer,
      t: c.caseName || "", dt: c.date || "", sd: dateSortKey(c.date),
      div: c.division || "", f: c.field || "", o: c.outcome || "",
      opi: ops.length, dn: dissenters.size, pn: Array.isArray(c.panel) ? c.panel.length : 0,
    };
    // やさしい版の問い・答え（トップの「今日の問い」はこちらを大きく出す。2026-12-03 外部レビュー8）
    if (c.questionEasy) rec.qe = c.questionEasy;
    if (c.answerEasy) rec.ae = c.answerEasy;
    if (lead) rec.hl = lead.headline;
    if (c.also) rec.al = c.also;
    out.push(rec);
  }
}

out.sort((x, y) => y.sd - x.sd || Number(y.id) - Number(x.id));
const file = path.join(APPDATA, "home.json");
fs.writeFileSync(file, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), cases: out }));
const split = out.filter((c) => c.dn > 0).length;
console.log(`[home] questions=${out.length} split=${split} withPanel=${out.filter((c) => c.pn > 0).length} size=${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
