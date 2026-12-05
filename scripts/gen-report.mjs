// gen-report.mjs (v1)
// 現職裁判官の「判断の記録」を集計し、dist/app-data/report.json を生成する。
// vite build の後（dist/app-data が存在する状態）で実行する想定。Node 18+。
//
// 使い方（package.json の build。gen-home の後ろ）:
//   "... && node scripts/gen-home.mjs && node scripts/gen-report.mjs && ..."
//
// 何を数えるか:
//   裁判所サイトに掲載された判例のうち、その裁判官が裁判体（判決書の末尾の署名）に入っているもの。
//   掲載されない事件（大半の上告棄却決定など）は含まない。評価ではなく件数の記録。
//
// 対象を現職に限る理由:
//   裁判体は令和の判例では全件で取れているが、平成は約6割、昭和はほぼ取れていない。
//   現職は全員が令和元年以降の就任なので、関与件数を分母にした割合を出せる。
//
// 出力スキーマ:
//   avg:    { n, op, dis }                  … 現職全員の合計（平均の割合を出すための分子・分母）
//   judges: { [judgeId]: {
//     n,                                    … 関与した掲載判例
//     op, dis, iken, hosoku, lone,          … 個別意見を書いた判例／反対意見／意見／補足意見／単独の反対意見
//     split, splitDis,                      … 反対意見が付いた判例に関与した数／うち自分が反対側
//     fields: { 民事|刑事|行政: { n, dis, iken, hosoku } },
//     rivals: [{ id, o, n }],               … 判断が分かれた相手（片方だけが反対意見。o=件数, n=同席）上位3
//     allies: [{ id, d, n }],               … 一緒に反対意見を書いた相手（d=件数）上位3
//     from, to                              … 集計に入った判例の最初と最後の日付（yyyymmdd）
//   } }
// ※「意見」（結論は同じで理由が異なる）と補足意見は、多数側として数える（gen-copair と同じ扱い）。
// ※ 同調（他の裁判官の意見に加わっただけ）は「書いた」件数（op・dis・iken・hosoku）に入れない。
//    反対意見への同調は反対側として split・splitDis・ペアの集計に数える（gen-judge-cases の c と同じ考え方）。

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

// 氏名の突き合わせ（App.jsx の normJ と同じ対応表）。判例側と名簿側で字体が違うことがある
const ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
const norm = (s) => String(s || "").replace(/[\s　]/g, "").replace(/./gu, (c) => ITAIJI[c] || c);

const ERA = { 令和: 2018, 平成: 1988, 昭和: 1925, 大正: 1911, 明治: 1867 };
const dateKey = (disp) => {
  const m = String(disp || "").match(/(令和|平成|昭和|大正|明治)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日/);
  if (!m) return 0;
  return (ERA[m[1]] + (m[2] === "元" ? 1 : parseInt(m[2]))) * 10000 + parseInt(m[3]) * 100 + parseInt(m[4]);
};

const actives = readJSON(path.join(APPDATA, "judges.json")).filter((j) => j.isActive === true || j.status === "現職");
if (!actives.length) { console.error("[report] 現職が0名です。judges.json の形式を確認してください"); process.exit(1); }
const byId = new Map(actives.map((j) => [j.judgeId, j.judgeId]));
const byName = new Map(actives.map((j) => [norm(j.name), j.judgeId]));
const match = (name, judgeId) => byId.get(judgeId) || byName.get(norm(name)) || null;

const FIELDS = ["民事", "刑事", "行政"];
const blank = () => ({ n: 0, op: 0, dis: 0, iken: 0, hosoku: 0, lone: 0, split: 0, splitDis: 0,
  fields: Object.fromEntries(FIELDS.map((f) => [f, { n: 0, dis: 0, iken: 0, hosoku: 0 }])), from: 0, to: 0 });
const stats = Object.fromEntries(actives.map((j) => [j.judgeId, blank()]));
const pairs = {}; // "a|b" → { n, o, d }
const pkey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const casesDir = path.join(APPDATA, "cases");
let scanned = 0, used = 0;
for (const f of fs.readdirSync(casesDir).filter((x) => /^\d+\.json$/.test(x))) {
  const shard = readJSON(path.join(casesDir, f));
  for (const id of Object.keys(shard)) {
    const c = shard[id];
    scanned++;
    const members = new Set();
    for (const p of c.panel || []) { const m = match(p.name, p.judgeId); if (m) members.add(m); }

    // この判例で各裁判官が書いた個別意見の種類。連名は judges[] に全員が入っている
    const wrote = new Map(); // judgeId → Set("dis"|"iken"|"hosoku")
    let anyDissent = false;
    for (const op of c.individualOpinions || []) {
      const t = String(op.opinionType || "");
      const kind = t.includes("反対") ? "dis" : t.includes("補足") ? "hosoku" : "iken";
      if (kind === "dis") anyDissent = true;
      const authors = Array.isArray(op.judges) && op.judges.length ? op.judges : [{ name: op.judge, judgeId: op.judgeId }];
      for (const a of authors) {
        const m = match(a.name, a.judgeId);
        if (!m) continue;
        members.add(m); // 裁判体の読み取りから漏れていても、意見を書いていれば関与している
        if (!wrote.has(m)) wrote.set(m, new Set());
        wrote.get(m).add(kind);
      }
    }
    // 同調（自分では書かず、他の裁判官の反対意見などに加わった）は、書いた件数には入れないが立場（反対側か）には数える
    const concDis = new Set();
    for (const cc of c.concurrences || []) {
      const m = match(cc.judge, cc.judgeId);
      if (!m) continue;
      members.add(m);
      if (String(cc.opinionType || "").includes("反対")) { concDis.add(m); anyDissent = true; }
    }
    if (!members.size) continue;
    used++;
    const sd = dateKey(c.date);
    const dissenters = [...members].filter((m) => wrote.get(m)?.has("dis") || concDis.has(m));
    for (const m of members) {
      const s = stats[m], w = wrote.get(m);
      const fs_ = s.fields[c.field];
      s.n++;
      if (fs_) fs_.n++;
      if (sd) { if (!s.from || sd < s.from) s.from = sd; if (sd > s.to) s.to = sd; }
      if (anyDissent) { s.split++; if (w?.has("dis") || concDis.has(m)) s.splitDis++; }
      if (!w) continue;
      s.op++;
      for (const k of ["dis", "iken", "hosoku"]) if (w.has(k)) { s[k]++; if (fs_) fs_[k]++; }
      if (w.has("dis") && dissenters.length === 1) s.lone++;
    }
    const ms = [...members];
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const k = pkey(ms[i], ms[j]);
      const r = pairs[k] || (pairs[k] = { n: 0, o: 0, d: 0 });
      r.n++;
      const da = dissenters.includes(ms[i]), db = dissenters.includes(ms[j]);
      if (da && db) r.d++; else if (da || db) r.o++;
    }
  }
}

for (const j of actives) {
  const me = j.judgeId, rel = [];
  for (const [k, r] of Object.entries(pairs)) {
    const [a, b] = k.split("|");
    if (a === me || b === me) rel.push({ id: a === me ? b : a, ...r });
  }
  stats[me].rivals = rel.filter((r) => r.o > 0).sort((x, y) => y.o - x.o || y.o / y.n - x.o / x.n).slice(0, 3).map(({ id, o, n }) => ({ id, o, n }));
  stats[me].allies = rel.filter((r) => r.d > 0).sort((x, y) => y.d - x.d || y.n - x.n).slice(0, 3).map(({ id, d, n }) => ({ id, d, n }));
}
const avg = { n: 0, op: 0, dis: 0 };
for (const s of Object.values(stats)) { avg.n += s.n; avg.op += s.op; avg.dis += s.dis; }

const out = { generated: new Date().toISOString().slice(0, 10), avg, judges: stats };
const file = path.join(APPDATA, "report.json");
fs.writeFileSync(file, JSON.stringify(out));
console.log(`[report] scanned=${scanned} used=${used} judges=${actives.length} avgDissent=${(avg.dis / Math.max(avg.n, 1) * 100).toFixed(1)}% size=${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
