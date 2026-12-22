import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { guideVotes } from "./scripts/votes.mjs";

export default defineConfig({
  plugins: [react()],
  // 解説の一覧（/guide）に出す人数の丸。数件だけなので、読み込みで一覧が下にずれないようアプリ本体に埋め込む
  define: { __GUIDE_VOTES__: JSON.stringify(guideVotes()) },
});
