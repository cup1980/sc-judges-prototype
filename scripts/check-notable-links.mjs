#!/usr/bin/env node
// check-notable-links.mjs
// notable_opinions.json の hanreiUrl が、記事に書かれた事件番号と一致するか検証する。
//
// なぜ必要か:
//   注目記事は手で書いているため、判例ページのURLだけ別事件のIDのまま残ることがある。
//   実際に夫婦別姓の2記事（miura-fuufu / uga-fuufu）が令和1(行ツ)222 のページを指していた。
//   読者は一次情報を確認しに行くので、ここが違うと信頼を損なう。
//
// 判定:
//   URL内の判例ID → app-data から事件番号を引き、記事の caseNumber と突き合わせる。
//   caseNumber が空の記事はスキップ（照合できないため）。
//
// 実行: node scripts/check-notable-links.mjs
//   不一致があれば exit 1。CIやビルド前チェックに組み込める。
//   STRICT=0 を付けると警告のみで通す。
//
// 2026-12-09 追加:
//   - 裁判官の名前と意見の種類が、リンク先の判例の個別意見に実在するか
//     （terada-saikon / okabe-saikon が、事件番号は夫婦同氏の判決のまま、事件名と要約が再婚禁止期間の判決になっていた。
//       事件番号・日付・法廷の照合はすり抜けるため、少なくとも「その判決にその裁判官のその意見がある」ことを確かめる）
//   - quote（引用）が判決の原文（data/text_index.jsonl.gz）にそのままあるか
//     （3件で、原文にない言い回しが引用として載っていた）。句読点・全角半角・空白・頁番号の違いは無視する

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const NOTABLE = "src/notable_opinions.json";
const APP = existsSync("dist/app-data") ? "dist/app-data" : "public/app-data";
const STRICT = process.env.STRICT !== "0";

const readJSON = (p) => JSON.parse(readFileSync(p, "utf8"));
const normNo = (s) => String(s || "").replace(/\s+/g, "");

if (!existsSync(NOTABLE)) {
  console.log("[check-notable] notable_opinions.json がないためスキップします");
  process.exit(0);
}
const indexPath = join(APP, "cases_index.json");
if (!existsSync(indexPath)) {
  console.log("[check-notable] cases_index.json がないためスキップします");
  process.exit(0);
}

const notable = readJSON(NOTABLE);
const index = readJSON(indexPath);
const byId = new Map(index.map((c) => [String(c.id), c]));
const byNo = new Map();
for (const c of index) {
  const k = normNo(c.no);
  if (k && !byNo.has(k)) byNo.set(k, c);
}

// 判決の原文（本文インデックス）。引用の照合に使う。無い環境では照合を飛ばす
const TEXT_INDEX = "data/text_index.jsonl.gz";
const wantText = new Set(notable.map((o) => (/\/hanrei\/(\d+)\//.exec(o.hanreiUrl || "") || [])[1]).filter(Boolean));
const texts = new Map();
if (existsSync(TEXT_INDEX)) {
  for (const line of gunzipSync(readFileSync(TEXT_INDEX)).toString("utf8").split("\n")) {
    if (!line) continue;
    const m = /"hanreiId":\s*"(\d+)"/.exec(line.slice(0, 80));
    if (!m || !wantText.has(m[1])) continue;
    try { texts.set(m[1], JSON.parse(line).text || ""); } catch { /* 壊れた行は無視 */ }
  }
}
const normText = (s) => String(s || "").normalize("NFKC")
  .replace(/-\s*\d+\s*-/g, "")                         // 頁番号「- 4 -」
  .replace(/[\s、，,。．.・「」『』（）()…―−ー-]/g, "");
// 判例シャード（個別意見の一覧）
const meta = existsSync(join(APP, "meta.json")) ? readJSON(join(APP, "meta.json")) : {};
const SHARDS = meta.shards || 50;
const shardCache = new Map();
const caseRec = (id) => {
  const n = (parseInt(id, 10) || 0) % SHARDS;
  if (!shardCache.has(n)) { const p = join(APP, "cases", `${n}.json`); shardCache.set(n, existsSync(p) ? readJSON(p) : {}); }
  return shardCache.get(n)[String(id)] || null;
};
const normName = (s) => String(s || "").replace(/[\s\u3000]/g, "");
const typeOk = (want, have) => have === want || (want.startsWith("意見") && have.startsWith("意見"));

let ng = 0, skip = 0, ok = 0;
for (const o of notable) {
  const m = /\/hanrei\/(\d+)\//.exec(o.hanreiUrl || "");
  const cn = normNo(o.caseNumber);
  if (!m || !cn) { skip++; continue; }

  const target = byId.get(m[1]);
  if (!target) {
    ng++;
    console.error(`  ✘ ${o.id}: リンク先の判例ID ${m[1]} がデータに存在しません`);
    continue;
  }
  if (normNo(target.no) !== cn) {
    ng++;
    const right = byNo.get(cn);
    console.error(
      `  ✘ ${o.id}: 事件番号が一致しません\n` +
      `      記事      : ${cn}（${o.caseName || ""}）\n` +
      `      リンク先  : ${target.no}（${target.name || ""}）id=${m[1]}\n` +
      `      正しいid  : ${right ? right.id : "見つかりません"}`
    );
    continue;
  }
  // 日付・法廷もリンク先の判例とそろっているか（2026-11-23 追加。
  // uga-osaki が事件番号・URLとも別の決定を指し、照合をすり抜けていたため）
  const sd = String(target.sd || "");
  const iso = sd.length === 8 ? `${sd.slice(0, 4)}-${sd.slice(4, 6)}-${sd.slice(6, 8)}` : "";
  const di = String(o.dateISO || "");
  if (iso && di && di !== iso) {
    // 日が不明な記事は 1日で代用しているので、年月が合っていれば警告だけにする
    if (di.endsWith("-01") && di.slice(0, 7) === iso.slice(0, 7)) {
      console.warn(`  △ ${o.id}: 日付が月までしか一致しません（記事 ${di} ／ 判例 ${iso}）`);
    } else {
      ng++;
      console.error(`  ✘ ${o.id}: 日付が一致しません（記事 ${di} ／ 判例 ${target.date || iso}）id=${m[1]}`);
      continue;
    }
  }
  if (target.div && o.court && !normNo(o.court).includes(normNo(target.div))) {
    ng++;
    console.error(`  ✘ ${o.id}: 法廷が一致しません（記事 ${o.court} ／ 判例 ${target.div}）id=${m[1]}`);
    continue;
  }
  // 裁判官とその意見がリンク先の判例にあるか（全員一致の解説記事は裁判官名が空なので対象外）
  const jn = normName(o.judgeName);
  const rec = caseRec(m[1]);
  if (jn && rec && !String(o.opinionType || "").startsWith("多数意見")) {
    const mine = (rec.individualOpinions || []).filter((x) =>
      ((x.judges && x.judges.length) ? x.judges.map((j) => j.name) : [x.judge]).some((nm) => normName(nm) === jn)
      || ((rec.concurrences || []).some((c) => normName(c.judge || c.name) === jn)));
    if (!mine.length || !mine.some((x) => typeOk(String(o.opinionType || ""), String(x.opinionType || "")))) {
      ng++;
      console.error(`  ✘ ${o.id}: ${o.judgeName}の「${o.opinionType}」がリンク先の判例（id=${m[1]}）に見つかりません（判例の個別意見: ${(rec.individualOpinions || []).map((x) => `${x.judge}・${x.opinionType}`).join("／") || "なし"}）`);
      continue;
    }
  }
  // 記事が挙げる条文（「民法733条」など）が、リンク先の判決の原文に出てくるか。
  // 別の事件の内容を書いてしまったときの手がかりになる（再婚禁止期間の記事が「民法733条」を挙げていたが、リンク先は民法750条の判決だった）
  if (texts.has(m[1])) {
    const body = String(texts.get(m[1])).normalize("NFKC").replace(/\s/g, "");
    const fields = [o.background, o.aiSummary, o.majority].filter(Boolean).join(" ").normalize("NFKC");
    const refs = [...new Set([...fields.matchAll(/(民法|刑法|刑事訴訟法|民事訴訟法|国家賠償法|国家公務員法|公職選挙法|放送法|特例法|著作権法)(\d+)条/g)].map((x) => x[0]))];
    const missing = refs.filter((r) => !body.includes(r));
    if (missing.length) {
      ng++;
      console.error(`  ✘ ${o.id}: 記事が挙げる条文（${missing.join("・")}）がリンク先の判決（id=${m[1]}）の原文に出てきません。別の事件の内容になっていないか確かめてください`);
      continue;
    }
  }
  // 引用が原文にそのままあるか
  if (o.quote && texts.has(m[1]) && !normText(texts.get(m[1])).includes(normText(o.quote))) {
    ng++;
    console.error(`  ✘ ${o.id}: 引用（quote）が判決の原文に見つかりません。原文どおりに直すか、引用を外してください：${String(o.quote).slice(0, 40)}…`);
    continue;
  }
  ok++;
}

console.log(`[check-notable] ok=${ok} 不一致=${ng} 照合不可=${skip}`);
if (ng && STRICT) {
  console.error("注目記事に誤りがあります。notable_opinions.json を判決の原文で確かめて直してください。");
  process.exit(1);
}
