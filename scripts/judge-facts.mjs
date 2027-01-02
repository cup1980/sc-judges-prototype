// judge-facts.mjs (v1)
// 裁判官ページ・一覧系ページの静的HTML（prerender-seo.mjs / prerender-lists-seo.mjs）で共有する集計。
// dist/app-data の既存データだけを使う（新しいデータは作らない）。
//
//   - 和暦の日付、定年（満70歳＝70歳の誕生日の前日に退官）の予定日
//   - 裁判官ごと: 個別意見（judge_index）、分野の内訳、裁判体（panel）で同席が多い裁判官、
//     現職の「判断の記録」（report.json）
//     現職の関与判例と立場（judge_cases.json）
//
// 定年日の計算は、三浦守判事（昭和31年10月23日生・2026/10/22退官）の実データと一致することを確認済み。

import fs from "node:fs";
import path from "node:path";

const APPDATA = path.join("dist", "app-data");
const readJSON = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fb; } };

export const normJ = (s) => String(s || "").replace(/[\s　]/g, "");
// 異体字をそろえた氏名。判決文の表記（金谷利廣・山崎敏充）と名簿の表記（金谷利広・山﨑敏充）が違っても同じ人として数えるため。
// 対応表は gen-judge-cases.mjs の ITAIJI と同じ（直すときは両方）
const ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
const foldJ = (s) => normJ(s).replace(/./gu, (c) => ITAIJI[c] || c);

// ---- 日付 ----
export function wareki(y, m, d) {
  const key = y * 10000 + m * 100 + d;
  let era, ey;
  if (key >= 20190501) { era = "令和"; ey = y - 2018; }
  else if (key >= 19890108) { era = "平成"; ey = y - 1988; }
  else if (key >= 19261225) { era = "昭和"; ey = y - 1925; }
  else return `${y}年${m}月${d}日`;
  return `${era}${ey === 1 ? "元" : ey}年${m}月${d}日`;
}
// "2026/10/22" / 20261022 → 和暦
export function warekiOf(s) {
  const t = String(s || "").replace(/\D/g, "");
  if (t.length !== 8) return "";
  return wareki(+t.slice(0, 4), +t.slice(4, 6), +t.slice(6, 8));
}
// 生年月日 → 定年退官の予定日（70歳の誕生日の前日）。{ disp, sort }
export function retirementOf(j) {
  const b = j && j.birth;
  if (!b || !b.seireki || !b.month || !b.day) return null;
  const dt = new Date(Date.UTC(b.seireki + 70, b.month - 1, b.day - 1));
  const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
  return { disp: wareki(y, m, d), sort: y * 10000 + m * 100 + d };
}

// ---- データ ----
export function loadFacts() {
  const judges = readJSON(path.join(APPDATA, "judges.json"), []);
  const judgeIndex = readJSON(path.join(APPDATA, "judge_index.json"), {});
  const report = readJSON(path.join(APPDATA, "report.json"), { judges: {}, avg: null });
  const copair = readJSON(path.join(APPDATA, "copair.json"), { judges: [], pairs: {} });
  const quiz = readJSON(path.join(APPDATA, "quiz.json"), { items: [] });
  const judgeCases = readJSON(path.join(APPDATA, "judge_cases.json"), { judges: [], cases: {} });
  const casesIndex = readJSON(path.join(APPDATA, "cases_index.json"), []);
  const meta = readJSON(path.join(APPDATA, "meta.json"), {});
  const SHARDS = meta.shards || 50;

  const caseById = new Map(casesIndex.map((c) => [String(c.id), c]));
  const byNorm = new Map(judges.map((j) => [j.nameNormalized || normJ(j.name), j]));
  const byId = new Map(judges.map((j) => [j.judgeId, j]));
  // 判決文の氏名 → 名簿の表記（nameNormalized）。名簿にない氏名はそのまま
  const rosterName = new Map(judges.map((j) => [foldJ(j.name), j.nameNormalized || normJ(j.name)]));
  const canonJ = (name) => rosterName.get(foldJ(name)) || normJ(name);

  // 判例本体（個別意見の見出し・裁判体）。50分割を一度だけ読む
  const shardCache = {};
  const detailOf = (id) => {
    const n = (parseInt(id, 10) || 0) % SHARDS;
    shardCache[n] ??= readJSON(path.join(APPDATA, "cases", `${n}.json`), {});
    return shardCache[n][String(id)] || null;
  };

  // 裁判体（panel）が分かる判例から、関与件数と同席の多い相手を数える
  const panelCount = new Map();     // norm -> 件数
  const coSit = new Map();          // norm -> Map(norm -> 件数)
  const panelRange = new Map();     // norm -> [minSd, maxSd]
  for (let n = 0; n < SHARDS; n++) {
    shardCache[n] ??= readJSON(path.join(APPDATA, "cases", `${n}.json`), {});
    for (const [id, c] of Object.entries(shardCache[n])) {
      const names = (Array.isArray(c.panel) ? c.panel : []).map((p) => canonJ(p && p.name)).filter(Boolean);
      if (!names.length) continue;
      const sd = (caseById.get(id) || {}).sd || 0;
      for (const a of names) {
        panelCount.set(a, (panelCount.get(a) || 0) + 1);
        if (sd) {
          const r = panelRange.get(a) || [sd, sd];
          panelRange.set(a, [Math.min(r[0], sd), Math.max(r[1], sd)]);
        }
        let m = coSit.get(a); if (!m) coSit.set(a, (m = new Map()));
        for (const b of names) if (b !== a) m.set(b, (m.get(b) || 0) + 1);
      }
    }
  }

  // 裁判官1人分のまとめ
  function judgeFacts(j) {
    const nn = j.nameNormalized || normJ(j.name);
    const ops = (judgeIndex[nn] || [])
      .map((o) => ({ ...o, c: caseById.get(String(o.id)) || null }))
      .sort((a, b) => ((b.c && b.c.sd) || 0) - ((a.c && a.c.sd) || 0));
    const typeCount = { 反対意見: 0, 補足意見: 0, 意見: 0, その他: 0 };
    for (const o of ops) {
      const t = o.type || "";
      if (t.includes("反対")) typeCount["反対意見"]++;
      else if (t.includes("補足")) typeCount["補足意見"]++;
      else if (t.includes("意見")) typeCount["意見"]++;
      else typeCount["その他"]++;
    }
    const fieldCount = {};
    for (const o of ops) { const f = o.c && o.c.field; if (f) fieldCount[f] = (fieldCount[f] || 0) + 1; }
    const co = [...((coSit.get(nn) || new Map()).entries())]
      .sort((a, b) => b[1] - a[1]).slice(0, 6)
      .map(([name, n]) => ({ name, n, judge: byNorm.get(name) || null }));
    return {
      nn, ops, typeCount, fieldCount,
      panelN: panelCount.get(nn) || 0,
      panelRange: panelRange.get(nn) || null,
      coSit: co,
      report: (report.judges || {})[j.judgeId] || null,
      retirement: j.isActive ? retirementOf(j) : null,
    };
  }

  // 個別意見の見出し（判例本体から、その裁判官の分を探す）
  function opinionHeadline(caseId, nn) {
    const d = detailOf(caseId);
    if (!d) return null;
    for (const o of d.individualOpinions || []) {
      const names = (o.judges && o.judges.length ? o.judges.map((x) => x.name) : [o.judge]).map(canonJ);
      if (names.includes(nn)) return { headline: o.headline || "", stance: o.stance || "" };
    }
    return null;
  }

  return { judges, judgeIndex, report, copair, quiz, judgeCases, casesIndex, caseById, byNorm, byId, judgeFacts, opinionHeadline, detailOf };
}
