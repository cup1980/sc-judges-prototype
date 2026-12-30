// limit-ads.mjs (v1)
// AdSense の広告コード（adsbygoogle.js）を、中身の濃いページだけに残す。ビルドの最後に実行する。
//
// なぜ必要か（AdSense「有用性の低いコンテンツ」対策）:
//   広告コードは index.html（全ページの雛形）に1行だけ書いてあるため、静的HTMLにはすべて入る。
//   検索対象外の判例（約2.8万件。返すHTMLは case-noindex.html の殻だけ）にも入っていた。
//   noindex は検索結果に出さない指定で、AdSense のクローラ（Mediapartners-Google）は検索とは別に
//   「広告コードのあるURL」を見に来る。つまり noindex だけでは審査の目から外れない。
//
// 外すページ:
//   - 判例ページ全部（dist/case/*。AI要約が中心。承認後に中身の濃いものから戻す）
//   - 判決・弁論の予定（dist/hearing/*。短い案内のページ）
//   - robots noindex の付いたページ（判例の殻・データの乏しい退任裁判官・解説の下書き）
//   - 静的HTMLの無いURL（/search や存在しないURL）。vercel.json の rewrite で返す app-shell.html をここで作る
//     （中身は dist/index.html から広告コードを除いたもの）
// 残すページ: トップ・解説・裁判官・テーマ・注目の個別意見・一覧など
//
// 判例ページに戻すとき: 下の keepAds に条件を足す（例：/^case\/(81846|86482)\//）。画面側は App.jsx の adsAllowed も直す。

import fs from "node:fs";
import path from "node:path";

const DIST = "dist";
const AD_RE = /[ \t]*<script\b[^>]*pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js[^>]*><\/script>[ \t]*\r?\n?/gi;
const hasAds = (html) => html.includes("adsbygoogle.js");
const strip = (html) => html.replace(AD_RE, "");

function keepAds(rel, html) {
  if (rel.startsWith("case/")) return false;
  if (rel.startsWith("hearing/")) return false; // 判決・弁論の予定（短い案内のページ。v1.0.66）
  if (/<meta name="robots"[^>]*noindex/i.test(html)) return false;
  return true;
}

function* htmlFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name.endsWith(".html")) yield p;
  }
}

const home = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
if (!hasAds(home)) {
  console.error("[limit-ads] トップに広告コードがありません（index.html を確認してください。審査にはトップの広告コードが必要です）");
  process.exit(1);
}
fs.writeFileSync(path.join(DIST, "app-shell.html"), strip(home));

let kept = 0, removed = 0;
const left = [];
for (const f of htmlFiles(DIST)) {
  const rel = path.relative(DIST, f).split(path.sep).join("/");
  const html = fs.readFileSync(f, "utf8");
  if (rel !== "app-shell.html" && keepAds(rel, html)) { if (hasAds(html)) kept++; continue; }
  const out = strip(html);
  if (hasAds(out)) left.push(rel);
  if (out !== html) fs.writeFileSync(f, out);
  removed++;
}
if (left.length) {
  console.error(`[limit-ads] 広告コードを外せないページがあります: ${left.slice(0, 5).join(", ")} ほか計${left.length}件（index.html の書き方が変わっていないか確認）`);
  process.exit(1);
}
console.log(`[limit-ads] 広告コードあり ${kept}ページ / 外した ${removed}ページ（判例・noindex・殻）`);
