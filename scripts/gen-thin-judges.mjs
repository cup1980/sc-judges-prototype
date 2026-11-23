// gen-thin-judges.mjs (v1)
// データの乏しい退任裁判官に noindex を付ける（AdSense「有用性の低いコンテンツ」対策）。
//
// 対象: 退任済み かつ 個別意見0件 かつ 裁判体（panel）で確認できた関与0件。
//       本文が「就任年と前職」程度しか作れないページ。データが増えれば自動で対象から外れる。
// 出力: dist/app-data/judges.json の該当裁判官に noindex: true を付ける（ビルド成果物だけを書き換え、public/ は触らない）。
// 利用: gen-sitemap.mjs（サイトマップから除外）、prerender-seo.mjs（robots メタ）、App.jsx（表示時の robots メタ）。
// 実行順: gen-indexable.mjs の後、gen-sitemap.mjs の前。

import fs from "node:fs";
import path from "node:path";
import { loadFacts } from "./judge-facts.mjs";

const FILE = path.join("dist", "app-data", "judges.json");
const F = loadFacts();
const thin = [];
for (const j of F.judges) {
  const fx = F.judgeFacts(j);
  const isThin = !j.isActive && fx.ops.length === 0 && fx.panelN === 0;
  if (isThin) { j.noindex = true; thin.push(j.name); }
  else delete j.noindex;
}
fs.writeFileSync(FILE, JSON.stringify(F.judges));
console.log(`[thin-judges] noindex ${thin.length}/${F.judges.length}名: ${thin.join("、")}`);
