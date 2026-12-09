// case-alias.mjs
// 判例の通称（src/case_aliases.json）を静的HTMLの各スクリプトで使うための小さな共通部品。
// 一覧の見出しで「事件名（通称）」の形にする（App.jsx の nameWithAlias と同じ）。例：著作権法違反幇助被告事件（Winny事件）
import fs from "node:fs";

const ALIASES = (() => {
  try { return JSON.parse(fs.readFileSync("src/case_aliases.json", "utf8")).cases || {}; } catch { return {}; }
})();

export const caseAlias = (id) => ALIASES[String(id)] || null;

export const nameWithAlias = (name, id) => {
  const a = caseAlias(id);
  if (!a) return name || "";
  return name ? `${name}（${a.name}）` : a.name;
};
