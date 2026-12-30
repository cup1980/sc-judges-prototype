// votes.mjs (v2)
// 裁判体の人数を「意見の種類」ごとに数える共通部品（v1.0.50 の人数の丸が使う）。画面の部品は src/App.jsx の BenchDots。
//
// 使う側:
//   - gen-votes.mjs   … 判例の一覧（cases_index.json）とランキング（ranking.json）
//   - gen-home.mjs    … トップ（home.json）と、特集の図の色
//   - vite.config.js  … 解説の一覧（guideVotes。アプリ本体に埋め込む）
//
// 数え方は gen-judge-cases.mjs・App.jsx の casePositions と同じ:
//   - 1人は1回だけ数える。複数の意見を書いた人は 反対意見 ＞ 意見 ＞ 補足意見 の順で強い方に入れる
//   - 同調（自分では書かず、他の裁判官の意見に加わった人）は、加わった意見の側に入れる
//
// 戻り値の vt は [多数, 補足意見, 意見, 反対意見] の人数。次の判例は null（画面では丸を出さず、これまでの文字だけにする）:
//   - 裁判体のデータが無い（主に2000年より前）
//   - 個別意見の氏名が裁判体の名前と合わない、または人数が法廷の定員を超える（読み取り漏れ・表記ずれ）

import fs from "node:fs";
import path from "node:path";

const ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
export const normName = (s) => String(s || "").replace(/[\s　]/g, "").replace(/./gu, (c) => ITAIJI[c] || c);

// 種別の文字 → 0 多数 / 1 補足意見 / 2 意見 / 3 反対意見（「追加反対意見」「共同補足意見」なども文字で見分ける）
export const kindOf = (t) => (String(t || "").includes("反対") ? 3 : String(t || "").includes("補足") ? 1 : 2);

const BENCH_MAX = (division) => (division === "大法廷" ? 15 : 5);

// 判例1件（cases/*.json の値）→ { 氏名（正規化） → 0〜3 }。数えられないときは { positions: null, reason }
export function positionsOf(c) {
  const panel = (c && c.panel) || [];
  if (!panel.length) return { positions: null, reason: "no-panel" };
  const positions = new Map(panel.map((p) => [normName(p.name), 0]));
  const size = positions.size;
  const put = (name, k) => {
    const key = normName(name);
    if (!positions.has(key) || k > positions.get(key)) positions.set(key, k);
  };
  for (const op of c.individualOpinions || []) {
    const authors = Array.isArray(op.judges) && op.judges.length ? op.judges : [{ name: op.judge }];
    for (const a of authors) put(a.name, kindOf(op.opinionType));
  }
  for (const cc of c.concurrences || []) put(cc.judge, kindOf(cc.opinionType));
  if (positions.size !== size) return { positions: null, reason: "name-mismatch" };
  if (size < 3 || size > BENCH_MAX(c.division)) return { positions: null, reason: "bench-size" };
  return { positions, reason: null };
}

export function votesOf(c) {
  const { positions, reason } = positionsOf(c);
  if (!positions) return { vt: null, reason };
  const vt = [0, 0, 0, 0];
  for (const k of positions.values()) vt[k]++;
  return { vt, reason: null };
}

// 表示中の問い（question）への人数（iv）。「問いごとの答えと人数」（issues。判決原文で確かめて手で入れたもの）を持つ判例だけ（v2）
// 結論への賛否（N対M）は、問いへの人数とは限らない。反対した裁判官が、賠償や差し戻しなど別の点で反対していることがあるため
// （例：92527 性別変更の手術要件。違憲は15人全員、反対の3人は「差し戻さず認めるべき」）。
//   main の付いた問いがある … その問いの人数。"11対4"・"全員一致"・"14人中9人"（3つ以上に分かれたとき）
//   main の付いた問いが無い … ""（答えが2つの争点にまたがるなど。人数は書かない）
//   issues が無い           … null（画面は「結論は12対3」と、結論への賛否だと分かるように書く）
export function questionVotes(c) {
  const issues = (c && c.issues) || [];
  if (!issues.length) return null;
  const m = issues.find((x) => x.main);
  if (!m) return "";
  const n = (m.split || []).map((x) => x.n || 0);
  if (n.length === 1) return "全員一致";
  return n.length === 2 ? `${n[0]}対${n[1]}` : `${n.reduce((a, b) => a + b, 0)}人中${n[0]}人`;
}
// issues の入力の誤り（人数の合計が裁判体と合わない・裁判体に無い名前・main が2つ以上）を文で返す。無ければ空（v2）
export function issueErrors(c) {
  const out = [];
  const issues = (c && c.issues) || [];
  const panel = ((c && c.panel) || []).map((p) => normName(p.name));
  if (issues.filter((x) => x.main).length > 1) out.push("main が2つ以上あります");
  issues.forEach((x, i) => {
    const split = x.split || [];
    const sum = split.reduce((a, s) => a + (s.n || 0), 0);
    if (panel.length && sum !== panel.length) out.push(`問い${i + 1}の人数の合計 ${sum}人が裁判体の${panel.length}人と違います`);
    for (const s of split) {
      if (s.names && s.names.length !== s.n) out.push(`問い${i + 1}「${s.label}」は${s.n}人なのに名前が${s.names.length}人です`);
      for (const nm of s.names || []) if (panel.length && !panel.includes(normName(nm))) out.push(`問い${i + 1}「${s.label}」の${nm}が裁判体にいません`);
    }
  });
  return out;
}

// 解説の一覧（/guide）に出す人数。{ 解説の slug: [{ id, y, label, vt, iv? }] }（古い順）
// ひも付けは src/editorial.json の cases[判例ID].article。1本で複数の判例を扱うものは、年（同じ年なら通称）を頭に付ける。
// 同じ年に同じ割れ方の判決が並ぶときは1つにまとめる。
export function guideVotes(root = ".") {
  const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
  const editorial = read("src/editorial.json").cases || {};
  const aliases = read("src/case_aliases.json").cases || {};
  const shards = new Map();
  const caseOf = (id) => {
    const n = parseInt(id, 10) % 50;
    if (!shards.has(n)) shards.set(n, read(`public/app-data/cases/${n}.json`));
    return shards.get(n)[id];
  };
  const ERA = { 令和: 2018, 平成: 1988, 昭和: 1925 };
  const yearOf = (disp) => {
    const m = String(disp || "").match(/(令和|平成|昭和)\s*(元|\d+)年/);
    return m ? ERA[m[1]] + (m[2] === "元" ? 1 : parseInt(m[2], 10)) : 0;
  };
  const out = {};
  for (const [id, ed] of Object.entries(editorial)) {
    if (!ed || !ed.article) continue;
    const c = caseOf(id);
    const { vt } = c ? votesOf(c) : { vt: null };
    if (!vt) continue;
    const iv = questionVotes(c);
    (out[ed.article] = out[ed.article] || []).push({ id, y: yearOf(c.date), vt, ...(iv != null ? { iv } : {}) });
  }
  for (const slug of Object.keys(out)) {
    const list = out[slug].sort((a, b) => a.y - b.y || Number(a.id) - Number(b.id))
      .filter((x, i, arr) => !arr.slice(0, i).some((p) => p.y === x.y && p.vt.join() === x.vt.join()));
    const sameYear = new Set(list.map((x) => x.y)).size < list.length;
    out[slug] = list.map((x) => {
      const alias = aliases[x.id] && aliases[x.id].name.replace(/（.*/, "");
      return { ...x, label: list.length < 2 ? "" : sameYear && alias ? alias : `${x.y}年` };
    });
  }
  return out;
}
