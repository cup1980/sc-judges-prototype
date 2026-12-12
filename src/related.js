// 判例ページの「この判例に関連するページ」と上部のタグ行（v1.0.34）
// 画面（src/App.jsx）と静的HTML（scripts/prerender-cases-seo.mjs）で同じ結果を出すため、ここにまとめる。
// React に依存しない素の JavaScript（Node からも import する）。
//
// 出すもの（上から）
//   1. この判例を扱う解説・読み物 … guides.json の cases ブロック（query.ids）と本文中の /case/ID、editorial.json の article、注目の個別意見
//   2. 同じテーマの判例 … topics.json。テーマに入っていない判例は分類タグ（cases_index の tags。分野マトリクスと同じ12種）で補う
//   3. ○○裁判官のほかの個別意見 … judge_index.json（個別意見を書いた裁判官ごと。最大3人）
//   4. 同じ日に出た判決 … 同じ判決日のうち、事件名が同じもの・問いか通称があるもの
// 候補は「通称か問いがある判例」を先に出す（事件名だけの判例は押されにくいため）。同じ判例・同じ見出しは1回だけ出す。

const NAME_ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
export const normName = (s) => String(s || "").replace(/\s+/g, "").replace(/./g, (c) => NAME_ITAIJI[c] || c);

const GUIDES_MAX = 4;
const TOPIC_ITEMS = 3;
const TOPIC_GROUPS = 2;
const TAG_ITEMS = 3;
const JUDGE_GROUPS = 3;
const JUDGE_ITEMS = 2;
const SAMEDAY_ITEMS = 3;

// 解説・読み物1本が取り上げている判例ID
export function guideCaseIds(g) {
  const ids = new Set();
  const walk = (v) => {
    if (!v || typeof v !== "object") {
      if (typeof v === "string") for (const m of v.matchAll(/\/case\/(\d+)/g)) ids.add(m[1]);
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v.t === "cases" && v.query && Array.isArray(v.query.ids)) v.query.ids.forEach((x) => ids.add(String(x)));
    Object.values(v).forEach(walk);
  };
  walk(g.sections || []);
  walk(g.lead || "");
  return ids;
}

// 和暦の日付（"平成23年12月19日"）はそのまま使う。sub 行は「日付・法廷」
const subOf = (c) => [c.date, c.div].filter(Boolean).join("・");

export function buildRelatedContext({ casesIndex, topics, guides, editorial, notable, aliases, judgeIndex, judges }) {
  const byId = new Map();
  const bySd = new Map();
  for (const c of casesIndex || []) {
    const id = String(c.id);
    byId.set(id, c);
    if (c.sd) { if (!bySd.has(c.sd)) bySd.set(c.sd, []); bySd.get(c.sd).push(c); }
  }
  // 判例ID → テーマ（topics.json）
  const topicsByCase = new Map();
  for (const tp of (topics && topics.topics) || []) {
    for (const c of tp.cases || []) {
      const id = String(c.id);
      if (!topicsByCase.has(id)) topicsByCase.set(id, []);
      topicsByCase.get(id).push(tp);
    }
  }
  // 判例ID → 解説・読み物（下書きは除く）
  const guidesByCase = new Map();
  const add = (id, item) => {
    id = String(id);
    if (!guidesByCase.has(id)) guidesByCase.set(id, []);
    const arr = guidesByCase.get(id);
    if (!arr.some((x) => x.href === item.href)) arr.push(item);
  };
  const pub = (guides || []).filter((g) => !g.draft);
  const guideItem = (g, lead) => ({ href: `/guide/${g.slug}`, title: g.title, kicker: g.group || (g.kind === "article" ? "読み物" : "解説"), lead: !!lead, article: g.kind === "article" });
  // 運営者の原稿で「この判例の読み物」と決めたものを先頭に
  for (const [id, ed] of Object.entries((editorial && editorial.cases) || {})) {
    const g = ed && ed.article && pub.find((x) => x.slug === ed.article);
    if (g) add(id, guideItem(g, true));
  }
  for (const g of pub) for (const id of guideCaseIds(g)) add(id, guideItem(g, false));
  // 注目の個別意見（判例のURLから判例IDを取る）
  for (const op of notable || []) {
    const m = String(op.hanreiUrl || "").match(/hanrei\/(\d+)\//);
    if (!m) continue;
    add(m[1], { href: `/opinion/${op.id}`, title: op.caseName, kicker: "注目の個別意見", sub: [op.judgeName, op.opinionType].filter(Boolean).join("・") });
  }
  for (const arr of guidesByCase.values()) {
    arr.sort((a, b) => (b.lead - a.lead) || ((b.article ? 1 : 0) - (a.article ? 1 : 0)));
  }
  // 氏名 → 裁判官（URLの id と judge_index のキー）
  const judgeByName = new Map();
  for (const j of judges || []) {
    const rec = { id: j.judgeId || j.id, name: String(j.name || "").replace(/\s+/g, ""), key: j.nameNormalized || String(j.name || "").replace(/\s+/g, "") };
    for (const k of [j.name, j.nameNormalized]) if (k) judgeByName.set(normName(k), rec);
  }
  return { byId, bySd, topicsByCase, guidesByCase, aliases: aliases || {}, judgeIndex: judgeIndex || {}, judgeByName };
}

// 一覧の見出し：通称 → 問い → 事件名
export function caseTitle(c, ctx) {
  const al = ctx.aliases[String(c.id)];
  if (al) return al.name;
  return c.q || c.name || `判例 ${c.id}`;
}
// 候補の優先度（小さいほど先）：通称か問いがある → index対象 → その他
const rank = (c, ctx) => (ctx.aliases[String(c.id)] || c.q ? 0 : c.ix ? 1 : 2);
const caseItem = (c, ctx, extra) => ({ href: `/case/${c.id}`, title: caseTitle(c, ctx), sub: subOf(c), ...(extra || {}) });

// 上部のタグ行に出すテーマ
export const caseTopicsFor = (id, ctx) => (ctx && ctx.topicsByCase.get(String(id))) || [];

// 判例IDと判例データ（individualOpinions を使う）から、関連の枠をまとめて返す
// [{ key, title, icon, more?: { href, label }, items: [{ href, title, sub?, kicker?, type? }] }]
// 同じ判例は1回だけ出す（同じ日の判決 → テーマ → 裁判官の順に取り、表示はテーマ → 裁判官 → 同じ日の順）。
// 見出しが同じ判例（同じ日の同種事件で通称が同じなど）も1回だけ。
const TYPE_ORDER = { "反対意見": 0, "意見": 1, "補足意見": 2 };
export function relatedFor(id, rec, ctx) {
  if (!ctx) return [];
  id = String(id);
  const self = ctx.byId.get(id) || null;
  const shownIds = new Set([id]);
  const shownTitles = new Set();
  // 候補を順に見て、まだ出していない判例を n 件まで取る（取ったものは出したことにする）
  const take = (list, n, getCase = (x) => x) => {
    const out = [];
    for (const x of list) {
      if (out.length >= n) break;
      const c = getCase(x);
      const t = caseTitle(c, ctx);
      if (shownIds.has(String(c.id)) || shownTitles.has(t)) continue;
      shownIds.add(String(c.id)); shownTitles.add(t);
      out.push(x);
    }
    return out;
  };
  const byPriorityNear = (cands) => {
    const sd = self ? self.sd || 0 : 0;
    return cands.map((c) => ({ c, r: rank(c, ctx), d: Math.abs((c.sd || 0) - sd) })).sort((a, b) => a.r - b.r || a.d - b.d).map((x) => x.c);
  };
  const newestFirst = (arr, getCase = (x) => x) => arr.slice().sort((a, b) => (getCase(b).sd || 0) - (getCase(a).sd || 0));

  // 4. 同じ日に出た判決（事件名が同じもの、問いか通称があるもの）。先に取っておく
  let sameday = null;
  if (self && self.sd) {
    const sibs = (ctx.bySd.get(self.sd) || [])
      .filter((c) => String(c.id) !== id && (c.name === self.name || rank(c, ctx) === 0))
      .map((c) => ({ c, s: (c.name === self.name ? 0 : 2) + (c.div === self.div ? 0 : 1) }))
      .sort((a, b) => a.s - b.s || rank(a.c, ctx) - rank(b.c, ctx))
      .map((x) => x.c);
    const items = take(sibs, SAMEDAY_ITEMS).map((c) => caseItem(c, ctx, { sub: c.div || "" }));
    if (items.length) sameday = { key: "sameday", icon: "calendarDays", title: "同じ日に出た判決", items };
  }

  const groups = [];
  // 1. 解説・読み物
  const gs = (ctx.guidesByCase.get(id) || []).slice(0, GUIDES_MAX);
  if (gs.length) groups.push({ key: "guides", icon: "book", title: "この判例を扱う解説・読み物", items: gs });

  // 2. 同じテーマ（無ければ分類タグ）
  const tps = (ctx.topicsByCase.get(id) || []).slice(0, TOPIC_GROUPS);
  for (const tp of tps) {
    const cands = (tp.cases || []).map((x) => ctx.byId.get(String(x.id))).filter(Boolean);
    const items = newestFirst(take(byPriorityNear(cands), TOPIC_ITEMS)).map((c) => caseItem(c, ctx));
    if (items.length) groups.push({ key: `topic-${tp.slug}`, icon: "tag", title: `同じテーマ「${tp.label}」の判例`, more: { href: `/topics/${tp.slug}`, label: `テーマを見る（${tp.count || (tp.cases || []).length}件）` }, items });
  }
  if (!tps.length && self && self.tags && self.tags.length) {
    const tag = self.tags[0];
    const cands = [];
    for (const c of ctx.byId.values()) {
      if (!c.tags || !c.tags.includes(tag)) continue;
      if (rank(c, ctx) === 0) cands.push(c); // 分類タグは件数が多いので、通称か問いがある判例だけ
    }
    const items = newestFirst(take(byPriorityNear(cands), TAG_ITEMS)).map((c) => caseItem(c, ctx));
    if (items.length) groups.push({ key: "tag", icon: "tag", title: `同じ分類「${tag}」の判例`, items });
  }

  // 3. 個別意見を書いた裁判官のほかの個別意見（反対意見 → 意見 → 補足意見を書いた人の順に、最大3人）
  const writers = [];
  for (const o of (rec && rec.individualOpinions) || []) {
    const ns = (o.judges && o.judges.length) ? o.judges.map((j) => j.name) : [o.judge];
    const pr = TYPE_ORDER[o.opinionType] ?? 3;
    for (const n of ns) {
      if (!n) continue;
      const w = writers.find((x) => normName(x.n) === normName(n));
      if (w) w.pr = Math.min(w.pr, pr); else writers.push({ n, pr, i: writers.length });
    }
  }
  writers.sort((a, b) => a.pr - b.pr || a.i - b.i);
  let nJudge = 0;
  for (const { n } of writers) {
    if (nJudge >= JUDGE_GROUPS) break;
    const j = ctx.judgeByName.get(normName(n));
    const list = (j && (ctx.judgeIndex[j.key] || ctx.judgeIndex[normName(n)])) || ctx.judgeIndex[String(n).replace(/\s+/g, "")] || [];
    const cands = [];
    for (const x of list) {
      const c = ctx.byId.get(String(x.id));
      if (c) cands.push({ c, type: x.type, r: rank(c, ctx) });
    }
    cands.sort((a, b) => a.r - b.r || (b.c.sd || 0) - (a.c.sd || 0));
    const picked = newestFirst(take(cands, JUDGE_ITEMS, (x) => x.c), (x) => x.c);
    if (!picked.length) continue;
    nJudge++;
    const label = (j && j.name) || String(n).replace(/\s+/g, "");
    groups.push({
      key: `judge-${label}`, icon: "user", title: `${label}裁判官のほかの個別意見`,
      more: j && j.id ? { href: `/judge/${encodeURIComponent(j.id)}`, label: `裁判官のページへ（個別意見 ${list.length}本）` } : null,
      items: picked.map((x) => caseItem(x.c, ctx, { type: x.type })),
    });
  }

  if (sameday) groups.push(sameday);
  return groups;
}
