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

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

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
  ok++;
}

console.log(`[check-notable] ok=${ok} 不一致=${ng} 照合不可=${skip}`);
if (ng && STRICT) {
  console.error("注目記事のリンク先が誤っています。notable_opinions.json の hanreiUrl を直してください。");
  process.exit(1);
}
