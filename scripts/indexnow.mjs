// IndexNow 送信：更新したページのURLを Bing などの検索エンジンに知らせる。
//   Google は IndexNow 非対応（Google には従来どおりサイトマップで知らせる）。
//
// 使い方:
//   node scripts/indexnow.mjs            … 公開中のサイトマップから、lastmod が昨日以降（日本時間）のURLを送る
//   node scripts/indexnow.mjs --days 7   … lastmod が7日前以降のURLを送る
//   node scripts/indexnow.mjs --all      … サイトマップの全URLを送る（初回や大きな更新のあと）
//   node scripts/indexnow.mjs --dry-run  … 送らずに対象URLだけ表示
//
// 鍵: public/<KEY>.txt（中身も KEY）。公開してよい値（サイトの持ち主であることの確認に使うだけ）。
// サイト: 環境変数 SITE_URL（既定 https://sc-judges.net）。読むのは「公開中の」サイトマップなので、
//         Vercel のデプロイが終わってから実行する（GitHub Actions の indexnow.yml が担当）。

const KEY = "ffd414da88959a4112e391cfcb0defbb";
const SITE = (process.env.SITE_URL || "https://sc-judges.net").replace(/\/+$/, "");
const HOST = new URL(SITE).host;
const ENDPOINT = "https://api.indexnow.org/indexnow";
const BATCH = 10000; // 1回の送信の上限

const args = process.argv.slice(2);
const ALL = args.includes("--all");
const DRY = args.includes("--dry-run");
const daysIdx = args.indexOf("--days");
const DAYS = daysIdx >= 0 ? Number(args[daysIdx + 1]) : 1;

// 日本時間の「今日 - DAYS 日」（YYYY-MM-DD）
const jstToday = new Date(Date.now() + 9 * 3600 * 1000);
const since = new Date(jstToday.getTime() - DAYS * 86400 * 1000).toISOString().slice(0, 10);

async function getText(url) {
  const r = await fetch(url, { headers: { "user-agent": "sc-judges-indexnow" } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

// <url> / <sitemap> の中の loc と lastmod を取り出す
function entries(xml, tag) {
  const out = [];
  for (const m of xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))) {
    const loc = (m[1].match(/<loc>([^<]+)<\/loc>/) || [])[1];
    const lastmod = (m[1].match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1] || null;
    if (loc) out.push({ loc: loc.trim().replace(/&amp;/g, "&"), lastmod: lastmod && lastmod.slice(0, 10) });
  }
  return out;
}

// 公開中の鍵ファイルが正しいか先に確かめる（違うと全件はじかれる）
const keyText = (await getText(`${SITE}/${KEY}.txt`)).trim();
if (keyText !== KEY) throw new Error(`鍵ファイルの中身が違います: ${SITE}/${KEY}.txt`);

const index = await getText(`${SITE}/sitemap.xml`);
const children = entries(index, "sitemap").map(e => e.loc);
const sitemaps = children.length ? children : [`${SITE}/sitemap.xml`];

const urls = [];
for (const sm of sitemaps) {
  const xml = sm === `${SITE}/sitemap.xml` ? index : await getText(sm);
  for (const e of entries(xml, "url")) {
    if (!e.loc.startsWith(SITE)) continue;
    if (ALL || (e.lastmod && e.lastmod >= since)) urls.push(e.loc);
  }
}
const list = [...new Set(urls)];
console.log(`[indexnow] 対象 ${list.length} 件（${ALL ? "全件" : `lastmod ${since} 以降`}）`);
for (const u of list.slice(0, 20)) console.log("  " + u);
if (list.length > 20) console.log(`  …ほか ${list.length - 20} 件`);

if (!list.length || DRY) process.exit(0);

for (let i = 0; i < list.length; i += BATCH) {
  const body = { host: HOST, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: list.slice(i, i + BATCH) };
  const r = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  // 200=受理 / 202=受理（鍵の確認待ち）。それ以外は失敗
  console.log(`[indexnow] 送信 ${body.urlList.length} 件 → HTTP ${r.status}`);
  if (r.status !== 200 && r.status !== 202) {
    console.error(await r.text());
    process.exit(1);
  }
}
