#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
count_topics.py（v2）

text_index.jsonl.gz にトピック辞書を当て、該当判例を確定する。

v1からの変更点（誤爆対策）:
  - キーワードを primary（主要語）と support（補助語）に分離。
    補助語は単独では拾わない。「利息制限法」だけで昭和の農地事件を拾う類の
    誤爆を防ぐ。
  - primary の出現回数に閾値（min_count）を設定。判決文が刑罰の一般論として
    「死刑」に1回触れただけ、といった言及を主題と区別する。
  - 事件名に primary が含まれる場合は回数に関係なく採用（最も確実な根拠）。
  - score を付与し、確度の高い順に並べる。

入力:
  public/data/text_index.jsonl.gz
  public/data/topics_keywords.json
出力:
  public/data/topic_hits.json   トピックごとの該当判例
  標準出力に集計表

使い方:
  python scripts/count_topics.py             全トピック集計
  python scripts/count_topics.py aum         特定トピックの明細
"""

import gzip
import json
import os
import re
import sys

INDEX = "public/data/text_index.jsonl.gz"
TOPICS = "public/data/topics_keywords.json"
OUT = "public/data/topic_hits.json"

SAMPLE = int(os.environ.get("SAMPLE", "8"))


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
                o["_body"] = strip_ws(o.get("text"))
                o["_name"] = strip_ws(o.get("caseName"))
                recs.append(o)
    return recs


def judge(rec, topic):
    """1件がトピックに該当するか判定。該当しなければ None。"""
    body, name = rec["_body"], rec["_name"]

    for e in topic.get("_exc", []):
        if e in body:
            return None

    min_count = topic.get("min_count", 1)
    matched, total, in_name = [], 0, False

    for kw, raw in topic["_pri"]:
        c = body.count(kw)
        if c:
            matched.append(raw)
            total += c
        if kw in name:
            in_name = True

    if not matched:
        return None
    # 事件名に主要語があれば回数を問わない。無ければ閾値で判定。
    if not in_name and total < min_count:
        return None

    sup = [raw for kw, raw in topic.get("_sup", []) if kw in body]

    # 確度: 事件名一致を最重視し、出現回数と補助語で補正
    score = (100 if in_name else 0) + min(total, 30) * 2 + len(sup) * 3

    return {
        "hanreiId": rec["hanreiId"],
        "date": rec.get("date"),
        "sd": rec.get("sd", 0),
        "caseNumber": rec.get("caseNumber"),
        "caseName": rec.get("caseName"),
        "division": rec.get("division"),
        "matched": matched,
        "support": sup,
        "count": total,
        "inName": in_name,
        "score": score,
    }


def main():
    for p in (INDEX, TOPICS):
        if not os.path.exists(p):
            sys.exit(f"{p} がありません。")

    recs = load_index(INDEX)
    topics = json.load(open(TOPICS, encoding="utf-8"))["topics"]

    for t in topics:
        t["_pri"] = [(strip_ws(k), k) for k in t.get("primary", [])]
        t["_sup"] = [(strip_ws(k), k) for k in t.get("support", [])]
        t["_exc"] = [strip_ws(k) for k in t.get("exclude", [])]

    print(f"インデックス: {len(recs)}件 / トピック: {len(topics)}件\n")

    results = {}
    for t in topics:
        hits = [h for h in (judge(r, t) for r in recs) if h]
        hits.sort(key=lambda x: (-x["score"], -x["sd"]))
        results[t["slug"]] = {
            "label": t["label"],
            "lead": t.get("lead", ""),
            "count": len(hits),
            "inName": sum(1 for h in hits if h["inName"]),
            "hits": hits,
        }

    only = sys.argv[1] if len(sys.argv) > 1 else None
    if only:
        r = results.get(only)
        if not r:
            sys.exit(f"トピック '{only}' が見つかりません。")
        print(f"=== {r['label']} ({only}) : {r['count']}件 ===")
        print(f"{r['lead']}\n")
        for h in r["hits"]:
            flag = "★" if h["inName"] else "  "
            print(f"{flag} {h['date']}  {h['hanreiId']}  {h['caseName'][:34]}  "
                  f"×{h['count']}  [{','.join(h['matched'])}]")
        print("\n★ = 事件名に主要語を含む（最も確実）")
        return

    print(f"{'件数':>5} {'名一致':>5}  トピック")
    print("-" * 56)
    for slug, r in sorted(results.items(), key=lambda x: -x[1]["count"]):
        print(f"{r['count']:>5} {r['inName']:>5}  {r['label']}  ({slug})")

    print("\n--- 各トピックの上位判例 ---")
    for slug, r in sorted(results.items(), key=lambda x: -x[1]["count"]):
        print(f"\n■ {r['label']} ({r['count']}件)")
        for h in r["hits"][:SAMPLE]:
            flag = "★" if h["inName"] else "  "
            print(f"  {flag} {h['date']}  {h['caseName'][:36]}  ×{h['count']}")

    json.dump(results, open(OUT, "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    print(f"\n明細を {OUT} に保存しました。")


if __name__ == "__main__":
    main()
