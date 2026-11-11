#!/usr/bin/env bash
# sync.sh — GitHubとの同期を1コマンドで行う（WSLで実行）。
#
# 使い方:
#   bash scripts/sync.sh                 … 取り込みだけ（Actionsの結果を手元に反映）
#   bash scripts/sync.sh "コミットの説明" … 取り込み → 手元の変更をコミット → push
#
# 手元の変更があるのに説明を付けなかった場合は、取り込みだけ行って終了する。
set -euo pipefail
cd "$(dirname "$0")/.."

msg="${1:-}"

echo "== GitHubから取り込み"
git pull --rebase --autostash origin main

if [ -z "$(git status --porcelain)" ]; then
  echo "== 手元の変更なし。取り込みのみ完了。"
  exit 0
fi

echo "== 手元の変更"
git status --short
if [ -z "$msg" ]; then
  echo "== 変更をpushするには、説明を付けて実行してください: bash scripts/sync.sh \"説明\""
  exit 0
fi

git add -A
git commit -m "$msg"
git push origin main
echo "== push完了"
