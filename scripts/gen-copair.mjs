// gen-copair.mjs (v2)
// 現職裁判官15名の「対立/同調ペア集計」を前計算し dist/app-data/copair.json を生成する。
// vite build の後（dist/app-data が存在する状態）で実行する想定。Node 18+。
//
// 使い方（package.json の build。gen-sitemap の後ろ）:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/gen-copair.mjs && node scripts/prerender-seo.mjs && node scripts/prerender-cases-seo.mjs"
//
// 出力スキーマ:
//   judges: [{id, name}]          … 現職ロスター
//   pairs:  {"a|b": {n, o, d, s}} … n=同席, o=対立(片方のみ反対), d=共同反対, s=[[caseId, 反対者judgeId], ...]（対立事件のみ・新しい順）
//   cases:  {caseId: {t, dt, no}} … 対立事件の表示用情報（t=事件名, dt=日付, no=事件番号）
// ※「意見」（結論同旨・理由別）と「補足意見」は多数意見側として扱う。

import fs from "node:fs";
import path from "node:path";

const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

// ---- 現職ロスター ----
const judgesRaw = readJSON(path.join(APPDATA, "judges.json"));
const norm = (s) => String(s || "").replace(/[\s\u3000]/g, "");
const actives = judgesRaw
  .filter((j) => j.status === "現職" || j.isActive === true || j.status === "active")
  .map((j) => ({ id: j.judgeId || j.id, name: j.name, nn: j.nameNormalized || norm(j.name) }));
if (!actives.length) { console.error("[copair] 現職が0名です。judges.jsonの形式を確認してください"); process.exit(1); }

// ---- 名寄せ：judgeId一致 → 正規化名一致 → 1〜2字欠け（部分列）許容 ----
const isSubseq = (short, long) => {
  let i = 0;
  for (const ch of long) { if (ch === short[i]) i++; if (i === short.length) return true; }
  return i === short.length;
};
const matchActive = (name, judgeId) => {
  if (judgeId) { const hit = actives.find((a) => a.id === judgeId); if (hit) return hit.id; }
  const nn = norm(name);
  if (!nn) return null;
  let hit = actives.find((a) => a.nn === nn);
  if (hit) return hit.id;
  hit = actives.find((a) => a.nn.length - nn.length >= 1 && a.nn.length - nn.length <= 2 && isSubseq(nn, a.nn));
  return hit ? hit.id : null;
};

// ---- 和暦日付→ソートキー（新しい順に並べる用途のみの近似） ----
const ERA = { 令和: 2018, 平成: 1988, 昭和: 1925, 大正: 1911, 明治: 1867 };
const dateSortKey = (disp) => {
  const m = String(disp || "").match(/(令和|平成|昭和|大正|明治)(元|\d+)年(\d+)月(\d+)日/);
  if (!m) return 0;
  const y = ERA[m[1]] + (m[2] === "元" ? 1 : parseInt(m[2]));
  return y * 10000 + parseInt(m[3]) * 100 + parseInt(m[4]);
};

// ---- 全シャード走査 ----
const casesDir = path.join(APPDATA, "cases");
const shardFiles = fs.readdirSync(casesDir).filter((f) => /^\d+\.json$/.test(f));
const pairs = {}; // "a|b" → {n,o,d,s:[[id, dissenterId, sortKey]]}
const caseMeta = {}; // 対立事件のみ
const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
let scanned = 0, withPanel = 0, fuzzyHits = 0;

for (const f of shardFiles) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    scanned++;
    const panel = Array.isArray(c.panel) ? c.panel : [];
    if (panel.length < 2) continue;

    const members = [];
    for (const p of panel) {
      const beforeFuzzy = actives.some((a) => a.id === p.judgeId || a.nn === norm(p.name));
      const m = matchActive(p.name, p.judgeId);
      if (m && !members.includes(m)) { members.push(m); if (!beforeFuzzy) fuzzyHits++; }
    }
    if (members.length < 2) continue;
    withPanel++;

    const dissenters = new Set();
    for (const op of c.individualOpinions || []) {
      if (String(op.opinionType || "").includes("反対")) {
        const m = matchActive(op.judge, op.judgeId);
        if (m) dissenters.add(m);
      }
    }

    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i], b = members[j];
        const k = key(a, b);
        const rec = pairs[k] || (pairs[k] = { n: 0, o: 0, d: 0, s: [] });
        rec.n++;
        const da = dissenters.has(a), db = dissenters.has(b);
        if (da && db) rec.d++;
        else if (da || db) {
          rec.o++;
          rec.s.push([id, da ? a : b, dateSortKey(c.date)]);
          if (!caseMeta[id]) caseMeta[id] = { t: c.caseName || "", dt: c.date || "", no: c.caseNumber || "" };
        }
      }
    }
  }
}

// s を新しい順に整列し、ソートキーを落とす
for (const k of Object.keys(pairs)) {
  pairs[k].s.sort((x, y) => y[2] - x[2]);
  pairs[k].s = pairs[k].s.map(([id, dj]) => [id, dj]);
}

const out = {
  generated: new Date().toISOString().slice(0, 10),
  note: "n=同席, o=対立(片方のみ反対意見), d=共同反対。s=[caseId, 反対者judgeId]（新しい順）。意見・補足意見は多数側扱い。",
  judges: actives.map((a) => ({ id: a.id, name: a.name })),
  pairs,
  cases: caseMeta,
};
fs.writeFileSync(path.join(APPDATA, "copair.json"), JSON.stringify(out));
const bytes = fs.statSync(path.join(APPDATA, "copair.json")).size;
console.log(`[copair] scanned=${scanned} panels=${withPanel} pairs=${Object.keys(pairs).length} splitCases=${Object.keys(caseMeta).length} fuzzy=${fuzzyHits} size=${(bytes / 1024).toFixed(1)}KB`);
