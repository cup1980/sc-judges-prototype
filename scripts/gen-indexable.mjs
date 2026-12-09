// gen-indexable.mjs (v3)
// v3: 通称（src/case_aliases.json。Winny事件など）がある判例も index 対象に。下書きの解説（draft: true）の実例は数えない。
// v2: 運営者の原稿（src/editorial.json）で扱う判例・出典の判決も index 対象に（理由は guide として数える）。
// 検索エンジンに登録させる判例（index対象）を決め、dist/app-data/cases_index.json の各行に ix:1 を付ける。
// vite build の直後（gen-sitemap より前）に実行する。Node 18+。
//
// index対象の条件（どれか1つでも当てはまれば対象）:
//   1. 個別意見がある（opi>0）            … 従来の条件
//   2. 問い形式のタイトルがある（q）
//   3. テーマ別のページに載っている       … topics.json
//   4. 下級審の判決を載せている           … lower_courts.json
//   5. ランキングに入っている             … ranking.json（実際に読まれているページ）
//   6. 判決日が直近1年以内                … 新しい判例は検索されやすい
//   7. 解説（/guide）の実例で紹介している  … src/guides.json の cases ブロック（ids 指定）
//   8. 通称がある                        … src/case_aliases.json（「〇〇事件」で検索されるため）
// 当てはまらない判例は、これまでどおり noindex（App側）・サイトマップ対象外・静的HTMLなし。
//
// ix を使う場所:
//   - src/App.jsx           … noindex の付け外し
//   - gen-sitemap.mjs       … sitemap-cases-pri.xml への掲載
//   - prerender-cases-seo.mjs … 静的HTMLの出力
//   - scripts/update_lastmod.py は全件を扱うので ix に依存しない

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fb; } };

const indexPath = path.join(APPDATA, "cases_index.json");
const cases = readJSON(indexPath, null);
if (!Array.isArray(cases)) {
  console.log("[indexable] cases_index.json がないためスキップします");
  process.exit(0);
}

const topicIds = new Set();
for (const t of (readJSON(path.join(APPDATA, "topics.json"), {}).topics || [])) {
  for (const c of (t.cases || [])) if (c.id != null) topicIds.add(String(c.id));
}
const lowerIds = new Set(Object.keys(readJSON(path.join(APPDATA, "lower_courts.json"), {})));
// 解説（src/guides.json）の「実例」で紹介している判例
const guideIds = new Set();
for (const g of readJSON("src/guides.json", [])) {
  if (g.draft) continue;
  for (const sec of (g.sections || [])) for (const b of (sec.blocks || [])) {
    if (b.t === "cases" && b.query && Array.isArray(b.query.ids)) for (const id of b.query.ids) guideIds.add(String(id));
  }
}
// 運営者の原稿（src/editorial.json）で扱う判例と、出典に挙げた判決PDF（hanrei-pdf-<id>）の判例も対象にする
{
  const ed = readJSON("src/editorial.json", {});
  for (const id of Object.keys(ed.cases || {})) guideIds.add(String(id));
  for (const m of JSON.stringify(ed).matchAll(/hanrei-pdf-(\d+)\.pdf/g)) guideIds.add(m[1]);
}
const aliasIds = new Set(Object.keys(readJSON("src/case_aliases.json", {}).cases || {}));
const rankIds = new Set(((readJSON(path.join(APPDATA, "ranking.json"), {}).cases) || []).map((c) => String(c.id)));

const d = new Date(Date.now() - 365 * 864e5);
const recentFrom = d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();

const count = { opi: 0, q: 0, topic: 0, lower: 0, rank: 0, recent: 0, guide: 0, alias: 0 };
let ix = 0;
for (const c of cases) {
  const id = String(c.id);
  const why = {
    opi: (parseInt(c.opi, 10) || 0) > 0,
    q: !!c.q,
    topic: topicIds.has(id),
    lower: lowerIds.has(id),
    rank: rankIds.has(id),
    recent: (c.sd || 0) >= recentFrom,
    guide: guideIds.has(id),
    alias: aliasIds.has(id),
  };
  if (Object.values(why).some(Boolean)) {
    c.ix = 1; ix++;
    for (const k of Object.keys(why)) if (why[k]) count[k]++;
  } else {
    delete c.ix;
  }
}

fs.writeFileSync(indexPath, JSON.stringify(cases));
console.log(`[indexable] index対象 ${ix} / ${cases.length}件（条件ごと: ${JSON.stringify(count)}）`);
