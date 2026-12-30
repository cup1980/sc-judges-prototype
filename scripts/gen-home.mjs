// gen-home.mjs (v5)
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
//     dn=反対の側の裁判官の人数, pn=裁判体の人数（不明は0）,
//     hl=反対意見（無ければ最初の個別意見）の見出し, al=答えとは別の重要な判断（任意）,
//     vt=人数の丸 [多数, 補足意見, 意見, 反対意見]（v4。数え方は votes.mjs。裁判体のデータが無い判例には付けない）,
//     iv=表示中の問いへの人数（v5。「問いごとの答えと人数」を持つ判例だけ。votes.mjs の questionVotes）
//   features: { updated, items: [...] } … トップの「今週の3本」（src/features.json に人数図の人数を付けたもの。v2）
//     figure[].kinds=その側の人の意見の種類（0 多数 / 1 補足意見 / 2 意見 / 3 反対意見。図の丸の色に使う。v4）
//   topics: [{ slug, label, n }] … トップの「テーマから探す」（topics.json から名前と件数だけ。v3）
// 別に dist/app-data/issues.json（問いごとの答えと人数を持つ判例だけ）も書き出す（v2）
// ※ 問いが1件も無い場合も空の一覧を出力する（表示側はその場合ブロックを出さない）。

import fs from "node:fs";
import path from "node:path";
import { votesOf, positionsOf, normName, questionVotes } from "./votes.mjs";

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
    const { vt } = votesOf(c);
    // 反対意見に同調しただけの人（82565・81379）も反対の側に数える。以前は書いた人だけを数えて「4対1」になり、判例ページの「3対2」と違っていた
    if (vt) { rec.vt = vt; rec.dn = vt[3]; }
    const iv = questionVotes(c);
    if (iv != null) rec.iv = iv;
    out.push(rec);
  }
}

out.sort((x, y) => y.sd - x.sd || Number(y.id) - Number(x.id));

// ---- v2（v1.0.38）：「問いごとの答えと人数」を持つ判例の一覧（issues.json）と、トップの「今週の3本」（features） ----
// issues.json … 解説・読み物の部品 votes（{t:"votes", caseId}）とトップの人数図が使う。判例シャードを読ませないための抜き出し
const issues = {};
const positions = {}; // 特集の図の丸の色に使う（氏名 → 意見の種類）
for (const f of shardFiles) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    if (!Array.isArray(c.issues) || !c.issues.length) continue;
    positions[id] = positionsOf(c).positions;
    issues[id] = { t: c.caseName || "", dt: c.date || "", div: c.division || "", pn: Array.isArray(c.panel) ? c.panel.length : 0, issues: c.issues };
  }
}
fs.writeFileSync(path.join(APPDATA, "issues.json"), JSON.stringify(issues));
// features … src/features.json に、人数（figure）を判例データから付けたもの。side が見つからなければビルドを止める
const FEAT = readJSON(path.join("src", "features.json"));
const ids = new Set();
const features = { updated: FEAT.updated, items: (FEAT.items || []).map((it, i) => {
  const o = { ...it };
  if (it.caseId) {
    if (ids.has(it.caseId)) throw new Error(`[home] features: 同じ事件（${it.caseId}）が2本入っています`);
    ids.add(it.caseId);
  }
  if (it.figure) {
    const rec = issues[it.caseId];
    if (!rec) throw new Error(`[home] features[${i}]: 判例 ${it.caseId} に「問いごとの答えと人数」がありません`);
    o.figure = it.figure.map((fg) => {
      const iss = rec.issues[fg.issue];
      const side = iss && (iss.split || []).find((x) => x.label === fg.side);
      if (!side) throw new Error(`[home] features[${i}]: 判例 ${it.caseId} の問い${fg.issue + 1} に「${fg.side}」の立場がありません`);
      const total = (iss.split || []).reduce((a, x) => a + (x.n || 0), 0);
      // 氏名が無い側（多数側は氏名を書いていない）は 0（多数）として数える
      const names = side.names || [];
      const kinds = Array.from({ length: side.n }, (_, k) => (positions[it.caseId] && positions[it.caseId].get(normName(names[k]))) || 0).sort();
      return { label: fg.label, n: side.n, total, names, kinds };
    });
    // 図の2つの側で名前が違う人（夫婦別姓なら、違憲としたが受理は命じない1人）
    if (o.figure.length === 2) {
      const [a, b] = o.figure;
      o.diff = a.names.filter((n) => !b.names.includes(n));
      o.diffKinds = o.diff.map((n) => (positions[it.caseId] && positions[it.caseId].get(normName(n))) || 0);
    }
    o.date = rec.dt; o.div = rec.div;
  }
  return o;
}) };
if (features.items.length !== 3) console.warn(`[home] features: ${features.items.length}本（3本の想定）`);

// topics … トップの「テーマから探す」（v3・v1.0.39）。topics.json の並び（件数の多い順）のまま、名前と件数だけ
const topicsFile = path.join(APPDATA, "topics.json");
const TOPICS = fs.existsSync(topicsFile) ? readJSON(topicsFile) : null;
const topics = ((TOPICS && TOPICS.topics) || []).map((t) => ({ slug: t.slug, label: t.label, n: t.count || (t.cases || []).length }));

const file = path.join(APPDATA, "home.json");
fs.writeFileSync(file, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), cases: out, features, topics }));
const split = out.filter((c) => c.dn > 0).length;
console.log(`[home] questions=${out.length} split=${split} withPanel=${out.filter((c) => c.pn > 0).length} size=${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
