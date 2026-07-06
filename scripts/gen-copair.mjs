// gen-copair.mjs
// 現職裁判官15名の「対立/同調ペア集計」を前計算し dist/app-data/copair.json を生成する。
// vite build の後（dist/app-data が存在する状態）で実行する想定。Node 18+。
//
// 使い方（package.json の build に追記。gen-sitemap の後ろでよい）:
//   "build": "vite build && node scripts/gen-sitemap.mjs && node scripts/gen-copair.mjs && node scripts/prerender-seo.mjs && node scripts/prerender-cases-seo.mjs"
//
// 集計定義（1事件の合議体に現職ペア(A,B)が同席していた場合）:
//   n = 同席回数
//   o = 対立回数（片方だけが反対意見）
//   d = 共同反対回数（両方が反対意見＝同じ側で少数派）
// ※「意見」（結論同旨・理由別）と「補足意見」は多数意見側として扱う。

import fs from "node:fs";
import path from "node:path";

const DIST = "dist";
const APPDATA = path.join(DIST, "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

// ---- 現職15名のロスター ----
const judgesRaw = readJSON(path.join(APPDATA, "judges.json"));
const norm = (s) => String(s || "").replace(/[\s\u3000]/g, "");
const actives = judgesRaw
  .filter((j) => j.status === "現職" || j.isActive === true || j.status === "active")
  .map((j) => ({ id: j.judgeId || j.id, name: j.name, nn: j.nameNormalized || norm(j.name) }));
if (!actives.length) { console.error("[copair] 現職が0名です。judges.jsonの形式を確認してください"); process.exit(1); }

// ---- 名寄せ：judgeId一致 → 正規化名一致 → 1字欠け（部分列）許容 ----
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
  // 表記欠け対応（例:「渡惠理子」→「渡邉惠理子」）。1〜2字差の部分列のみ許容
  hit = actives.find((a) => a.nn.length - nn.length >= 1 && a.nn.length - nn.length <= 2 && isSubseq(nn, a.nn));
  return hit ? hit.id : null;
};

// ---- 全シャード走査 ----
const casesDir = path.join(APPDATA, "cases");
const shardFiles = fs.readdirSync(casesDir).filter((f) => /^\d+\.json$/.test(f));
const pairs = {}; // "a|b"（id昇順）→ [n, o, d]
const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
let scanned = 0, withPanel = 0, fuzzyHits = 0;

for (const f of shardFiles) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    scanned++;
    const panel = Array.isArray(c.panel) ? c.panel : [];
    if (panel.length < 2) continue;

    // 合議体の現職メンバー
    const members = [];
    for (const p of panel) {
      const beforeFuzzy = actives.some((a) => a.id === p.judgeId || a.nn === norm(p.name));
      const m = matchActive(p.name, p.judgeId);
      if (m && !members.includes(m)) { members.push(m); if (!beforeFuzzy) fuzzyHits++; }
    }
    if (members.length < 2) continue;
    withPanel++;

    // 反対意見者（現職のみ）
    const dissenters = new Set();
    for (const op of c.individualOpinions || []) {
      if (String(op.opinionType || "").includes("反対")) {
        const m = matchActive(op.judge, op.judgeId);
        if (m) dissenters.add(m);
      }
    }

    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const k = key(members[i], members[j]);
        const rec = pairs[k] || (pairs[k] = [0, 0, 0]);
        rec[0]++;
        const da = dissenters.has(members[i]), db = dissenters.has(members[j]);
        if (da && db) rec[2]++;
        else if (da || db) rec[1]++;
      }
    }
  }
}

const out = {
  generated: new Date().toISOString().slice(0, 10),
  note: "n=同席, o=対立(片方のみ反対意見), d=共同反対(両方反対意見)。意見・補足意見は多数側扱い。",
  judges: actives.map((a) => ({ id: a.id, name: a.name })),
  pairs,
};
fs.writeFileSync(path.join(APPDATA, "copair.json"), JSON.stringify(out));
console.log(`[copair] scanned=${scanned} panels=${withPanel} pairs=${Object.keys(pairs).length} fuzzy=${fuzzyHits} actives=${actives.length}`);
