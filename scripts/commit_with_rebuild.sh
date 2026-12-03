#!/usr/bin/env bash
# 使い方: bash scripts/commit_with_rebuild.sh <data/○○.json> "<コミットメッセージ>"
#
# data の JSON を足したあと、サイト用データ（public/app-data）を作り直してコミットする。
# app-data は他のワークフローも書き換えるため、git pull --rebase では衝突しやすい
# （2026-12-03 opinion-pages が fill-outcome と衝突して失敗）。
# そこで最新の main に戻し、JSON を合わせ直してから作り直す。衝突しない。
set -euo pipefail
F="$1"; MSG="$2"
TMP="$(mktemp)"
cp "$F" "$TMP"
git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"
for i in 1 2 3 4; do
  git fetch -q origin main
  git reset -q --hard origin/main
  # main 側にある分は残し、今回の結果で上書きする
  python - "$F" "$TMP" <<'PY'
import json, os, sys
f, new = sys.argv[1], sys.argv[2]
cur = json.load(open(f, encoding="utf-8")) if os.path.exists(f) else {}
cur.update(json.load(open(new, encoding="utf-8")))
json.dump(dict(sorted(cur.items(), key=lambda kv: int(kv[0]))), open(f, "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
PY
  python scripts/build_app_data.py
  python scripts/merge_opinion_summaries.py
  MODE=merge python scripts/case_questions.py
  git add "$F" public/app-data
  if git diff --staged --quiet; then
    echo "変更なし。コミットしません。"
    exit 0
  fi
  git commit -q -m "$MSG"
  if git push -q origin HEAD:main; then
    echo "push 完了（${i}回目）"
    exit 0
  fi
  echo "push 失敗。最新の main から作り直します（${i}回目）"
  sleep 15
done
exit 1
