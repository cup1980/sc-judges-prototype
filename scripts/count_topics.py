#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
count_topics.py

text_index.jsonl.gz にトピック候補のキーワードを当て、実ヒット数を集計する。
「どのトピックがページとして成立するか」を数字で決めるための調査用スクリプト。

入力:
  public/data/text_index.jsonl.gz   本文インデックス
  public/data/topics_keywords.json  トピック候補のキーワード辞書
出力:
  標準出力に集計表
  public/data/topic_hits.json  トピックごとのヒット判例一覧（採否の目視用）

使い方:
  python scripts/count_topics.py                # 全トピック集計
  python scripts/count_topics.py nhk-jushinryo  # 特定トピックの明細を表示
"""

import gzip
import json
import os
import re
import sys

INDEX = "public/data/text_index.jsonl.gz"
TOPICS = "public/data/topics_keywords.json"
OUT = "public/data/topic_hits.json"

MIN_HITS = int(os.environ.get("MIN_HITS", "3"))   # これ未満はページ化を見送る目安
SAMPLE = int(os.environ.get("SAMPLE", "5"))       # 明細に出す件数


def strip_ws(s):
    """空白を全部落とす。本文側・検索語側の両方に適用して表記ゆれを吸収する。"""
    return re.sub(r"\s+", "", s or "")


def load_index(path):
    recs = []
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            o = json.loads(line)
            if o.get("chars", 0) > 0:
                o["_t"] = strip_ws(o["text"])
                recs.append(o)
    return recs


def main():
    if not os.path.exists(INDEX):
        sys.exit(f"{INDEX} がありません。build_text_index.py を先に実行してください。")
    if not os.path.exists(TOPICS):
        sys.exit(f"{TOPICS} がありません。")

    recs = load_index(INDEX)
    topics = json.load(open(TOPICS, encoding="utf-8"))["topics"]
    print(f"インデックス: {len(recs)}件\n")

    only = sys.argv[1] if len(sys.argv) > 1 else None
    results = {}

    for t in topics:
        kws = [strip_ws(k) for k in t["keywords"]]
        exc = [strip_ws(k) for k in t.get("exclude", [])]
        hits = []
        for r in recs:
            body = r["_t"]
            if exc and any(e in body for e in exc):
                continue
            matched = [k for k in kws if k in body]
            if matched:
                hits.append({
                    "hanreiId": r["hanreiId"],
                    "date": r["date"],
                    "sd": r.get("sd", 0),
                    "caseNumber": r["caseNumber"],
                    "caseName": r["caseName"],
                    "division": r.get("division"),
                    "matched": matched,
                })
        hits.sort(key=lambda x: -x["sd"])
        results[t["slug"]] = {"label": t["label"], "count": len(hits), "hits": hits}

    # 明細表示モード
    if only:
        r = results.get(only)
        if not r:
            sys.exit(f"トピック '{only}' が見つかりません。")
        print(f"=== {r['label']} ({only}) : {r['count']}件 ===")
        for h in r["hits"]:
            print(f"  {h['date']}  {h['hanreiId']}  {h['caseNumber']}  "
                  f"{h['caseName'][:36]}  [{','.join(h['matched'])}]")
        return

    # 集計表
    rows = sorted(results.items(), key=lambda x: -x[1]["count"])
    print(f"{'件数':>5}  {'判定':<6}  トピック")
    print("-" * 62)
    for slug, r in rows:
        mark = "採用" if r["count"] >= MIN_HITS else "見送り"
        print(f"{r['count']:>5}  {mark:<6}  {r['label']}  ({slug})")

    print("\n--- 上位トピックの直近判例 ---")
    for slug, r in rows[:8]:
        if r["count"] < MIN_HITS:
            continue
        print(f"\n■ {r['label']} ({r['count']}件)")
        for h in r["hits"][:SAMPLE]:
            print(f"    {h['date']}  {h['caseName'][:38]}")

    json.dump(results, open(OUT, "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    print(f"\n明細を {OUT} に保存しました。")
    print(f"個別に見るには: python scripts/count_topics.py <slug>")


if __name__ == "__main__":
    main()
