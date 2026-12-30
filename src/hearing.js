// 判決・弁論の予定の固定ページ（/hearing/<slug>）の、状態の決め方と文言（v1.0.66）
// 画面（src/App.jsx の HearingPage・HearingList）と静的HTML（scripts/prerender-hearings-seo.mjs）で同じ結果を出すため、ここにまとめる。
// React に依存しない素の JavaScript（Node からも import する）。
//
// データは app-data/hearing_pages.json（scripts/hearings.py publish が作り、ビルド時に scripts/gen-hearings.mjs が結果・裁判官・これまでの判決を足す）。
// 今日（today）は日本時間の yyyymmdd の数値で渡す。日付が変われば、データを作り直さなくても表示が進む。
//
// 状態（phase）
//   upcoming … これから。cur が次の期日
//   oralDone … 弁論の日を過ぎた。判決の期日はまだ一覧に無い
//   waiting  … 判決の日を過ぎた。判決文がまだ判例データに無い（言い渡されたとは書かない。確かめられるのは原文が載ったとき）
//   result   … 判決文が載った（res[0] が判例）
//   gone     … 期日が来る前に裁判所の一覧から消えた（変更か取消）

const parts = (d) => [Math.floor(d / 10000), Math.floor(d / 100) % 100, d % 100];
export const ymdLong = (d) => { const [y, m, dd] = parts(d); return `${y}年${m}月${dd}日`; };
export const ymdShort = (d) => { const [, m, dd] = parts(d); return `${m}/${dd}`; };
export const weekday = (d) => { const [y, m, dd] = parts(d); return "日月火水木金土"[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]; };
export const isoLong = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[1]}年${+m[2]}月${+m[3]}日` : ""; };

// 裁判所の一覧の事件名は「選挙無効等」のように「請求事件」が省かれている。補わずに「事件」だけ付ける
// 「選挙無効等」と「選挙無効」のように「等」だけが違う名前は、1つにまとめる
export const hearingName = (p) => (p.names || []).filter((n, i, all) => !all.includes(`${n}等`)).map((n) => (/事件$/.test(n) ? n : `${n}事件`)).join("・");
// 「令和8年(行ツ)第254号 ほか17件」
export const hearingNo = (p) => {
  const first = String((p.nos || [])[0] || "").replace(/\s*外\s*\d+\s*件/, "");
  return first && p.n > 1 ? `${first} ほか${p.n - 1}件` : first;
};
// 見出し：問い → 結果の問い → 通称 → 事件名
export const hearingTitle = (p) => p.q || ((p.res || [])[0] || {}).q || p.label || hearingName(p) || "最高裁の期日";

export function hearingState(p, today) {
  const dates = p.dates || [];
  const live = dates.filter((x) => !x.gone);
  const last = live[live.length - 1] || null;
  const next = live.find((x) => x.d >= today) || null;
  const oral = [...live].reverse().find((x) => x.kind === "弁論") || null;
  const judg = [...live].reverse().find((x) => x.kind !== "弁論") || null;
  const res = (p.res || [])[0] || null;
  const phase = res ? "result" : !live.length ? "gone" : next ? "upcoming" : last.kind === "弁論" ? "oralDone" : "waiting";
  const cur = next || last || dates[dates.length - 1] || null;
  const when = (x) => `${ymdLong(x.d)}${x.t ? ` ${x.t}` : ""}`;

  // 3つの段階。mark … done 済み / now いまここ / todo これから
  const doc = { label: "原文公開", sub: res ? "判例ページで読めます" : "判例ページへのリンクを表示", mark: res ? "done" : "todo" };
  let steps;
  if (oral) {
    steps = [
      { label: "弁論", sub: when(oral), mark: oral.d >= today && !res ? "now" : "done" },
      res ? { label: "言い渡し", sub: ymdLong(res.sd), mark: "done" }
        : judg ? { label: judg.d >= today ? "判決の予定" : "言い渡しの期日", sub: judg.d >= today ? when(judg) : `${ymdLong(judg.d)}。判決文の公開待ち`, mark: "now" }
        : { label: "判決", sub: "期日は未公表", mark: oral.d >= today ? "todo" : "now" },
      doc,
    ];
  } else if (judg) {
    steps = [
      { label: "判決の予定", sub: when(judg), mark: phase === "upcoming" ? "now" : "done" },
      res ? { label: "言い渡し", sub: ymdLong(res.sd), mark: "done" }
        : { label: "言い渡し", sub: phase === "waiting" ? "判決文の公開待ち" : "答えと人数をここに表示", mark: phase === "waiting" ? "now" : "todo" },
      doc,
    ];
  } else {
    steps = [{ label: `${(cur && cur.kind) || "判決"}の予定`, sub: "変更か取消", mark: "todo" },
      res ? { label: "言い渡し", sub: ymdLong(res.sd), mark: "done" } : { label: "言い渡し", sub: "答えと人数をここに表示", mark: "todo" }, doc];
  }
  return { phase, cur, oral, judg, res, steps };
}

// 期日の帯の見出しと文（upcoming と result 以外。画面と静的HTMLで同じ文を出す）
export function hearingNotice(p, st) {
  if (st.phase === "waiting") return {
    head: "判決文の公開を待っています",
    text: `言い渡しの期日は${ymdLong(st.cur.d)}でした。判決文が裁判所のサイトに載ったら、最高裁の答えと人数をここに載せます。`,
  };
  if (st.phase === "oralDone") return {
    head: "判決の期日はまだ公表されていません",
    text: `弁論の期日は${ymdLong(st.cur.d)}でした。判決の期日が公表されたらここに載せます。`,
  };
  if (st.phase === "gone") return {
    head: `${ymdLong(st.cur.d)}の${st.cur.kind || "期日"}は、裁判所の一覧から消えました`,
    text: `${isoLong(st.cur.gone)}に確認しました。変更か取消の可能性があります。新しい期日が公表されたらここに載せます。`,
  };
  return null;
}

// 期日が変わったとき、新しい期日のそばに書く文（前の期日を書いた投稿などから来た人のため）。変わっていなければ空
export function hearingMoved(p, st) {
  if (st.phase !== "upcoming") return "";
  const old = (p.dates || []).filter((x) => x.gone && x.kind === st.cur.kind && x.d !== st.cur.d).pop();
  return old ? `期日が変わりました（前の期日：${ymdLong(old.d)}）` : "";
}

// 期日の経過（弁論と判決があるとき、変更があったときだけ出す）
export function hearingLog(p, st) {
  const ds = p.dates || [];
  if (ds.length < 2 && !ds.some((x) => x.gone)) return [];
  return ds.map((x) => ({
    when: `${ymdLong(x.d)}（${weekday(x.d)}）${x.t ? ` ${x.t}` : ""}`, kind: x.kind, div: x.div,
    note: x.gone ? `${isoLong(x.gone)}に裁判所の一覧から消えました（変更か取消）` : "",
  }));
}

// 「第一審 東京地裁 令和4年(ワ) 第9123号 第二審 東京高裁 令和5年(ネ) 第3040号」→「東京地裁（令和4年(ワ)第9123号）→ 東京高裁（令和5年(ネ)第3040号）」
export function lowerLine(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/第[一二三]審\s*(\S+)\s*(.*?)(?=\s*第[一二三]審|$)/g)) {
    const no = m[2].replace(/\)\s+第/g, ")第").replace(/、\s+/g, "、").trim();
    out.push(no ? `${m[1]}（${no}）` : m[1]);
  }
  return out.length ? out.join(" → ") : String(text || "").trim();
}

const clip = (s, n) => { const t = String(s || "").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
// ページの title と description（サイト名は呼ぶ側で付ける）
export function hearingHead(p, st) {
  const name = p.label || clip(hearingTitle(p), 26);
  const { cur, res, phase } = st;
  const title = phase === "result" ? `${name}｜${ymdLong(res.sd)}の最高裁判決`
    : phase === "gone" ? `${name}｜最高裁の期日の変更・取消`
    : phase === "oralDone" ? `${name}｜${ymdLong(cur.d)}に最高裁で弁論`
    : phase === "waiting" ? `${name}｜${ymdLong(cur.d)}の最高裁判決`
    : `${name}｜${ymdLong(cur.d)}に最高裁${cur.kind === "弁論" ? "で弁論" : "判決"}`;
  const lead = phase === "result" ? `${hearingTitle(p)}${res.a ? `　最高裁の答え：${res.a}。` : ""}`
    : phase === "upcoming" ? `${ymdLong(cur.d)}${cur.t ? ` ${cur.t}` : ""}に最高裁${cur.div}で${cur.kind}。`
    : `${hearingTitle(p)}　`;
  const desc = clip(`${lead}${p.sum || `${hearingName(p)}（${hearingNo(p)}）の期日と、判決が出たあとの結果を載せるページです。`}`.replace(/\s+/g, " "), 110);
  return { title, desc };
}
// 一覧（/hearing）の並べ方と title・description
// 判決文が裁判所のサイトに載らないまま過ぎた事件がたまらないように、待っている事件は期日から120日までにする（ページ自体は残る）
const PENDING_DAYS = 120;
const toMs = (d) => { const [y, m, dd] = parts(d); return Date.UTC(y, m - 1, dd); };
export function hearingLists(pages, today) {
  const rows = (pages || []).map((p) => ({ p, st: hearingState(p, today) })).filter((x) => x.st.cur || x.st.res);
  const recent = (x) => toMs(today) - toMs(x.st.cur.d) <= PENDING_DAYS * 864e5;
  return {
    upcoming: rows.filter((x) => x.st.phase === "upcoming").sort((a, b) => a.st.cur.d - b.st.cur.d || String(a.st.cur.t).localeCompare(String(b.st.cur.t))),
    pending: rows.filter((x) => ["waiting", "oralDone", "gone"].includes(x.st.phase) && recent(x)).sort((a, b) => b.st.cur.d - a.st.cur.d),
    done: rows.filter((x) => x.st.phase === "result").sort((a, b) => b.st.res.sd - a.st.res.sd),
  };
}
export const HEARING_LEAD = "最高裁が公表している判決と弁論の予定です。判決が出た事件は答えと判例ページへのリンクに変わります。";
export function hearingListHead(lists) {
  const n = lists.upcoming[0];
  return {
    title: "最高裁の判決・弁論の予定",
    desc: `最高裁が公表している判決と弁論の予定を、争点が分かる問いにして載せています。${n ? `次は${ymdLong(n.st.cur.d)}の${n.st.cur.kind}（${n.p.label || hearingTitle(n.p)}）。` : ""}判決が出た事件は答えと判例ページへのリンクに変わります。`,
  };
}
