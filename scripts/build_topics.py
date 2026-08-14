#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_topics.py

count_topics.py の結果（topic_hits.json）を、フロントエンドが読む公開用データに変換する。

調査用の topic_hits.json は score や matched など内部情報を含み容量も大きいので、
表示に必要な項目だけに絞り、判例IDで固定した形にする。
判例IDで持つため、以後データ更新があってもトピックの中身は揺れない。

入力: public/data/topic_hits.json
出力: public/app-data/topics.json
        {
          "generated": "2026-08-14",
          "topics": [
            {"slug","label","lead","count","cases":[{"id","name","date","sd","div","field","outcome"}]}
          ]
        }

並び順: 判例は新しい順（sd降順）、トピックは件数の多い順。
"""

import json
import os
import sys
from datetime import date

HITS = "public/data/topic_hits.json"
INDEX = "public/app-data/cases_index.json"
OUT = "public/app-data/topics.json"

MIN_CASES = int(os.environ.get("MIN_CASES", "3"))   # これ未満のトピックは出力しない


def main():
    for p in (HITS, INDEX):
        if not os.path.exists(p):
            sys.exit(f"{p} がありません。")

    hits = json.load(open(HITS, encoding="utf-8"))
    idx = {r["id"]: r for r in json.load(open(INDEX, encoding="utf-8"))}

    topics, skipped, missing = [], [], 0

    for slug, t in hits.items():
        cases = []
        for h in t["hits"]:
            meta = idx.get(h["hanreiId"])
            if not meta:
                missing += 1
                continue
            cases.append({
                "id": meta["id"],
                "name": meta["name"],
                "date": meta["date"],
                "sd": meta["sd"],
                "div": meta["div"],
                "field": meta["field"],
                "outcome": meta["outcome"],
                "opi": meta.get("opi", 0),
            })

        if len(cases) < MIN_CASES:
            skipped.append((t["label"], len(cases)))
            continue

        cases.sort(key=lambda c: -(c["sd"] or 0))   # 新しい順
        topics.append({
            "slug": slug,
            "label": t["label"],
            "lead": t.get("lead", ""),
            "count": len(cases),
            "span": f"{cases[-1]['date']}〜{cases[0]['date']}" if cases else "",
            "cases": cases,
        })

    topics.sort(key=lambda x: -x["count"])

    out = {
        "generated": date.today().isoformat(),
        "topicCount": len(topics),
        "caseCount": sum(t["count"] for t in topics),
        "topics": topics,
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    size = os.path.getsize(OUT) / 1024
    print(f"トピック {len(topics)}件 / 判例 延べ{out['caseCount']}件")
    for t in topics:
        print(f"  {t['count']:>3}件  {t['label']}  ({t['span']})")
    if skipped:
        print(f"\n除外（{MIN_CASES}件未満）:")
        for label, n in skipped:
            print(f"  {n}件  {label}")
    if missing:
        print(f"\n※ cases_index に無い判例を {missing}件スキップしました。")
    print(f"\n{OUT}: {size:.1f} KB")


if __name__ == "__main__":
    main()
