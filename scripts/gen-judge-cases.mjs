// gen-judge-cases.mjs (v1)
// 現職裁判官が関与した判例と、その判例での各裁判官の立場を dist/app-data/judge_cases.json に出す。
// vite build の後（dist/app-data が存在する状態）で実行する。gen-report.mjs と同じ範囲・同じ数え方。
//
// 使う画面:
//   - 裁判官ページ「関与した判例」（立場つきの一覧・絞り込み）
//   - 在任・国民審査タブ「判断の早見表」（意見が割れた判例 × 現職裁判官）
//   - prerender-seo.mjs / prerender-lists-seo.mjs（静的HTML）
//
// 立場の記号:
//   m … 多数意見（個別意見なし）
//   h … 補足意見（多数意見に加わったうえで付け足し）
//   i … 意見（結論は同じだが理由が異なる）
//   d … 反対意見
//   h と i は多数側として数える（gen-report.mjs・gen-copair.mjs と同じ扱い）。
//
// 出力スキーマ:
//   { generated, judges: [judgeId...],             … 現職（就任順）
//     cases: { [caseId]: { v: [多数側の人数, 反対の人数], p: { [judgeId]: "m"|"h"|"i"|"d" },
//                          c?: [judgeId...] } } }   … c は自分では書かず他の裁判官の意見に同調しただけの人（立場は同調先と同じ）
//   v は裁判体の全員（退官者を含む）で数える。p は現職だけ。

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
const norm = (s) => String(s || "").replace(/[\s　]/g, "").replace(/./gu, (c) => ITAIJI[c] || c);

const all = readJSON(path.join(APPDATA, "judges.json"));
const actives = all.filter((j) => j.isActive === true || j.status === "現職")
  .sort((a, b) => (a.appointedSort || 0) - (b.appointedSort || 0));
if (!actives.length) { console.error("[judge-cases] 現職が0名です"); process.exit(1); }
const activeById = new Map(actives.map((j) => [j.judgeId, j.judgeId]));
const activeByName = new Map(actives.map((j) => [norm(j.name), j.judgeId]));
const activeOf = (name, judgeId) => activeById.get(judgeId) || activeByName.get(norm(name)) || null;
// 裁判体の全員を数えるための名寄せキー（judgeId があればそれ、無ければ正規化した氏名）
const allByName = new Map(all.map((j) => [norm(j.name), j.judgeId]));
const keyOf = (name, judgeId) => judgeId || allByName.get(norm(name)) || `n:${norm(name)}`;

const RANK = { m: 0, h: 1, i: 2, d: 3 };
const kindOf = (t) => {
  t = String(t || "");
  if (t.includes("反対")) return "d";
  if (t.includes("補足")) return "h";
  return "i";
};

const cases = {};
const casesDir = path.join(APPDATA, "cases");
let scanned = 0, split = 0;
for (const f of fs.readdirSync(casesDir).filter((x) => /^\d+\.json$/.test(x))) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    scanned++;
    const pos = new Map();   // 名寄せキー → 立場
    const names = new Map(); // 名寄せキー → { name, judgeId }
    const put = (name, judgeId, k) => {
      const key = keyOf(name, judgeId);
      if (!names.has(key)) names.set(key, { name, judgeId });
      const cur = pos.get(key);
      if (cur == null || RANK[k] > RANK[cur]) pos.set(key, k);
    };
    for (const p of c.panel || []) put(p.name, p.judgeId, "m");
    const own = new Set(); // 自分で個別意見を書いた人
    for (const op of c.individualOpinions || []) {
      const k = kindOf(op.opinionType);
      const authors = Array.isArray(op.judges) && op.judges.length ? op.judges : [{ name: op.judge, judgeId: op.judgeId }];
      for (const a of authors) { put(a.name, a.judgeId, k); own.add(keyOf(a.name, a.judgeId)); }
    }
    // 同調（「裁判官Aは、裁判官Bの反対意見に同調する」）は同調先と同じ立場。自分では書いていないので c に記録する
    const concOnly = new Set();
    for (const cc of c.concurrences || []) {
      put(cc.judge, cc.judgeId || null, kindOf(cc.opinionType));
      const key = keyOf(cc.judge, cc.judgeId || null);
      if (!own.has(key)) concOnly.add(key);
    }

    const p = {};
    for (const [key, k] of pos) {
      const n = names.get(key);
      const a = activeOf(n.name, n.judgeId);
      if (a) p[a] = k;
    }
    if (!Object.keys(p).length) continue;
    const dis = [...pos.values()].filter((k) => k === "d").length;
    if (dis) split++;
    cases[id] = { v: [pos.size - dis, dis], p };
    const cj = [...concOnly].map((key) => { const n = names.get(key); return n ? activeOf(n.name, n.judgeId) : null; }).filter(Boolean);
    if (cj.length) cases[id].c = cj;
  }
}

const out = { generated: new Date().toISOString().slice(0, 10), judges: actives.map((j) => j.judgeId), cases };
const file = path.join(APPDATA, "judge_cases.json");
fs.writeFileSync(file, JSON.stringify(out));
console.log(`[judge-cases] scanned=${scanned} cases=${Object.keys(cases).length} split=${split} size=${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
