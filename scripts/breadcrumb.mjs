// パンくずリスト（BreadcrumbList）の構造化データを作る共通関数。
// 各 prerender-*.mjs から使い、ページ本体の JSON-LD と並べて配列で出力する。
//   crumbs: [[表示名, URL], ...]  先頭はホーム、末尾は今いるページ
// 検索結果のURL部分が「最高裁ウォッチ › 裁判官一覧 › 氏名」のような階層表示になる可能性がある。
export function breadcrumb(crumbs) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, url], i) => ({
      "@type": "ListItem",
      position: i + 1,
      name,
      item: url,
    })),
  };
}

// ページ本体の JSON-LD にパンくずを添えて配列にする
export const withCrumbs = (jsonld, crumbs) => [jsonld, breadcrumb(crumbs)];
