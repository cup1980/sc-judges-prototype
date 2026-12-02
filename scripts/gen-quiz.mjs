// gen-quiz.mjs (v1)
// 「あなたに近い裁判官は？」（/shindan）用のデータ dist/app-data/quiz.json を生成する。
// vite build の後（dist/app-data が存在する状態）で実行する想定。Node 18+。
//
// 設問そのもの（背景・問い・選択肢・最高裁の結論がどちらか）は src/quiz.json に人が書く。
// ここでは、各設問の判例について「現職の誰が関与し、誰が反対意見を書いたか」を判例データから付ける。
//
// 設問に使える判例の条件（満たさないとビルドを止める。黙って誤った診断を出さないため）:
//   - 判例データにあること
//   - 反対意見が1件以上あること（全員一致の判例では、裁判官ごとの違いが出ない）
//   - 現職が1名以上関与していること
//
// 出力スキーマ:
//   items: [{ id, tag, bg, q, yes, no, majority,      … src/quiz.json のまま（minority / minorityLabel / also / note があればそれも）
//             dt, div, pn, dn,                         … 日付、法廷、裁判体の人数、反対意見の人数
//             members: [judgeId], dis: [judgeId],      … 現職のうち関与した人／そのうち反対意見を書いた人
//             disNames: [氏名] }]                       … 反対意見を書いた全員（退官者を含む。結果画面に出す）
// ※「意見」（結論は同じで理由が異なる）と補足意見は、多数側として数える（gen-report と同じ扱い）。

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国" };
const norm = (s) => String(s || "").replace(/[\s　]/g, "").replace(/./gu, (c) => ITAIJI[c] || c);

const items = readJSON(path.join("src", "quiz.json"));
const meta = readJSON(path.join(APPDATA, "meta.json"));
const shards = meta.shards || 50;
const actives = readJSON(path.join(APPDATA, "judges.json")).filter((j) => j.isActive === true || j.status === "現職");
const byId = new Map(actives.map((j) => [j.judgeId, j.judgeId]));
const byName = new Map(actives.map((j) => [norm(j.name), j.judgeId]));
const match = (name, judgeId) => byId.get(judgeId) || byName.get(norm(name)) || null;

const cache = new Map();
const caseOf = (id) => {
  const n = parseInt(id, 10) % shards;
  if (!cache.has(n)) cache.set(n, readJSON(path.join(APPDATA, "cases", `${n}.json`)));
  return cache.get(n)[id] || null;
};

const out = [], errors = [];
for (const it of items) {
  const c = caseOf(String(it.id));
  if (!c) { errors.push(`${it.id}: 判例データにありません`); continue; }
  if (!["yes", "no"].includes(it.majority)) { errors.push(`${it.id}: majority は "yes" か "no" にしてください`); continue; }
  const members = new Set(), dis = new Set(), disNames = [];
  for (const p of c.panel || []) { const m = match(p.name, p.judgeId); if (m) members.add(m); }
  for (const op of c.individualOpinions || []) {
    const authors = Array.isArray(op.judges) && op.judges.length ? op.judges : [{ name: op.judge, judgeId: op.judgeId }];
    const isDis = String(op.opinionType || "").includes("反対");
    for (const a of authors) {
      const m = match(a.name, a.judgeId);
      if (m) members.add(m);
      if (!isDis) continue;
      if (m) dis.add(m);
      if (a.name && !disNames.includes(a.name)) disNames.push(a.name);
    }
  }
  // 問いへの答えが結論と分かれる裁判官がいる設問（違憲としつつ結論には賛成した「意見」など）は、
  // src/quiz.json の minority（問いに少数側の答えをした裁判官の氏名）で数える（2026-12-02 外部レビュー。夫婦の名字・一票の格差）
  if (Array.isArray(it.minority) && it.minority.length) {
    const inPanel = new Set((c.panel || []).map((p) => norm(p.name)));
    dis.clear();
    disNames.length = 0;
    for (const nm of it.minority) {
      if (!inPanel.has(norm(nm))) { errors.push(`${it.id}: minority の「${nm}」が裁判体にいません`); continue; }
      disNames.push(nm);
      const m = match(nm, null);
      if (m) dis.add(m);
    }
  }
  if (!disNames.length) { errors.push(`${it.id}: 反対意見がありません（設問に使えません）`); continue; }
  if (!members.size) { errors.push(`${it.id}: 現職が関与していません（設問に使えません）`); continue; }
  out.push({ ...it, id: String(it.id), dt: c.date || "", div: c.division || "",
    pn: Array.isArray(c.panel) ? c.panel.length : 0, dn: disNames.length,
    members: [...members], dis: [...dis], disNames });
}
if (errors.length) { console.error("[quiz] 設問データに問題があります:\n  " + errors.join("\n  ")); process.exit(1); }

fs.writeFileSync(path.join(APPDATA, "quiz.json"), JSON.stringify({ generated: new Date().toISOString().slice(0, 10), items: out }));
const cover = Object.fromEntries(actives.map((j) => [j.name, out.filter((i) => i.members.includes(j.judgeId)).length]));
console.log(`[quiz] items=${out.length} 現職ごとの関与設問数: ${Object.entries(cover).map(([n, c]) => `${n.replace(/\s/g, "")}${c}`).join(" ")}`);
