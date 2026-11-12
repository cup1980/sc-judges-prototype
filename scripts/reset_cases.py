#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
reset_cases.py

指定した判例を「個別意見を未抽出」の状態に戻す（第3段からやり直させる）。

どの段も処理済みの判例は飛ばすため、抽出の条件（見出しの書き方への対応など）を直しても、
すでに処理した判例には反映されない。直したい判例をここで opinions_detail.json から外すと、
次の daily-update が第3段から処理し直す。

  - 判決の要約（第4段）と問い（第6段）はそのまま残す。
  - 個別意見の要約（第5段）は、新しく見つかった意見と、本文の範囲が変わった意見だけ作り直される。

使い方:
  IDS="97268,97269" python scripts/reset_cases.py
  （daily-update ワークフローの入力 reextract_ids からも実行できる）
"""
import json
import os
import re
import sys

DETAIL_JSON = "public/data/opinions_detail.json"
MAX_IDS = 50   # 入力ミスで大量にやり直さないための上限


def main():
    ids = {x for x in re.split(r"[\s,、]+", os.environ.get("IDS", "")) if x}
    if not ids:
        print("IDS が空です。何もしません。")
        return
    bad = [x for x in ids if not x.isdigit()]
    if bad:
        sys.exit(f"判例IDは数字で指定してください: {bad}")
    if len(ids) > MAX_IDS:
        sys.exit(f"一度に指定できるのは{MAX_IDS}件までです（指定 {len(ids)}件）。")

    detail = json.load(open(DETAIL_JSON, encoding="utf-8"))
    keep = [r for r in detail if str(r.get("hanreiId")) not in ids]
    found = {str(r.get("hanreiId")) for r in detail} & ids
    missing = ids - found
    if missing:
        print(f"見つからない判例ID（無視します）: {sorted(missing)}")
    if not found:
        print("対象の判例がありません。何もしません。")
        return
    json.dump(keep, open(DETAIL_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"未抽出に戻しました: {sorted(found)}（{len(detail)} → {len(keep)}件）")


if __name__ == "__main__":
    main()
