#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
reset_stage3.py

第3段（scraper_stage3_full.py）で抽出に失敗したレコードを opinions_detail.json から
取り除き、未処理状態に戻す。

第3段は失敗時も extractError 付きのレコードを保存して「済」扱いにするため、
PDFの配置ミスなど外的要因で失敗した場合、原因を直しても再実行で対象にならない。
本スクリプトで該当レコードを削除してから第3段を再実行する。

使い方:
  # 失敗レコード（extractError 付き）を全部戻す
  python scripts/reset_stage3.py

  # ID を指定して戻す
  python scripts/reset_stage3.py 96060 96174 96463

  # 消さずに件数だけ確認する
  DRY_RUN=1 python scripts/reset_stage3.py
"""
import json
import os
import shutil
import sys

TARGET = os.environ.get("DETAIL_JSON", "public/data/opinions_detail.json")
DRY_RUN = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")


def main():
    ids = set(sys.argv[1:])

    if not os.path.exists(TARGET):
        sys.exit(f"{TARGET} が見つかりません。")

    with open(TARGET, encoding="utf-8") as f:
        data = json.load(f)

    if ids:
        drop = [r for r in data if r.get("hanreiId") in ids]
        mode = f"指定ID {len(ids)} 件"
    else:
        drop = [r for r in data if r.get("extractError")]
        mode = "extractError 付きレコード"

    print(f"対象: {mode}")
    print(f"現在: {len(data)} 件 / 削除: {len(drop)} 件 → 残 {len(data) - len(drop)} 件")

    if not drop:
        print("削除対象がありません。終了します。")
        return

    for r in drop:
        print(f"  {r.get('hanreiId')}  {r.get('date')}  "
              f"{r.get('caseName', '')[:30]}  err={r.get('extractError')}")

    if DRY_RUN:
        print("DRY_RUN のため書き込みませんでした。")
        return

    # 取り消しできるようバックアップを残す
    shutil.copy(TARGET, TARGET + ".bak")

    drop_ids = {r.get("hanreiId") for r in drop}
    kept = [r for r in data if r.get("hanreiId") not in drop_ids]

    with open(TARGET, "w", encoding="utf-8") as f:
        json.dump(kept, f, ensure_ascii=False, indent=2)

    print(f"{len(kept)} 件を {TARGET} に保存しました（バックアップ: {TARGET}.bak）")
    print("続けて scraper_stage3_full.py を再実行してください。")


if __name__ == "__main__":
    main()
