#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_topics.py

count_topics.py の結果（topic_hits.json）を、フロントエンドが読む公開用データに変換する。

調査用の topic_hits.json は score や matched など内部情報を含み容量も大きいので、
表示に必要な項目だけに絞り、判例IDで固定した形にする。
判例IDで持つため、以後データ更新があってもトピックの中身は揺れない。

v2: 判例カードに出す一行要約（gist）をシャードから取り込む。
    「棄却」だけでは誰が何を求めた事件か伝わらないため、争点と結論を1文で添える。
    優先順は legalPoint（争点と判断の核心）→ summary。どちらも無ければ空。

入力: data/topic_hits.json
      data/topics_essays.json（人が書いた解説文。任意）
      public/app-data/cases_index.json
      public/app-data/cases/*.json（要約の取得元）
      public/app-data/meta.json（シャード数）
出力: public/app-data/topics.json
        {
          "generated": "2026-08-14",
          "topics": [
            {"slug","label","lead","count","span",
             "cases":[{"id","name","date","sd","div","field","outcome","opi","opn","opp","gist"}]}
          ]
        }

並び順: 判例は新しい順（sd降順）、トピックは件数の多い順。
"""

import json
import os
import re
import sys
from datetime import date

HITS = "data/topic_hits.json"
ESSAYS = "data/topics_essays.json"
INDEX = "public/app-data/cases_index.json"
META = "public/app-data/meta.json"
SHARD_DIR = "public/app-data/cases"
OUT = "public/app-data/topics.json"

MIN_CASES = int(os.environ.get("MIN_CASES", "3"))   # これ未満のトピックは出力しない
GIST_MAX = int(os.environ.get("GIST_MAX", "100"))   # 一行要約の最大文字数


class ShardReader:
    """判例本文シャードを必要な分だけ読む（50ファイルを一度に開かない）。"""

    def __init__(self, shard_dir, shards):
        self.dir = shard_dir
        self.shards = shards or 50
        self.cache = {}

    def get(self, cid):
        try:
            n = int(cid) % self.shards
        except (TypeError, ValueError):
            return None
        if n not in self.cache:
            path = os.path.join(self.dir, f"{n}.json")
            try:
                self.cache[n] = json.load(open(path, encoding="utf-8"))
            except Exception:
                self.cache[n] = {}
        return self.cache[n].get(str(cid))


def make_gist(rec):
    """一覧カード用の一行要約。争点と結論が分かる legalPoint を優先する。"""
    if not rec:
        return ""
    text = (rec.get("legalPoint") or rec.get("summary") or "").strip()
    if not text:
        return ""
    text = re.sub(r"\s+", " ", text)
    if len(text) <= GIST_MAX:
        return text
    # 文の途中で切らない。最初の句点までで収まるならそこまで。
    head = text[:GIST_MAX]
    cut = head.rfind("。")
    return (head[:cut + 1] if cut >= 20 else head.rstrip() + "…")


def main():
    for p in (HITS, INDEX):
        if not os.path.exists(p):
            sys.exit(f"{p} がありません。")

    hits = json.load(open(HITS, encoding="utf-8"))

    # 人が書いた解説文。判例の要約ではなく、事件どうしのつながりと変化を書いた記事。
    # テーマページの中身をリンク集で終わらせないための中核。
    essays = {}
    if os.path.exists(ESSAYS):
        essays = json.load(open(ESSAYS, encoding="utf-8")).get("essays", {})
        print(f"解説文: {len(essays)}本")
    else:
        print(f"{ESSAYS} がありません（解説文なしで生成します）")
    idx = {r["id"]: r for r in json.load(open(INDEX, encoding="utf-8"))}

    shards = 50
    try:
        shards = json.load(open(META, encoding="utf-8")).get("shards", 50)
    except Exception:
        print(f"{META} を読めませんでした。シャード数は既定の50を使います。")
    reader = ShardReader(SHARD_DIR, shards)

    topics, skipped, missing, no_gist = [], [], 0, 0
    # 検索の案内に使う別名は辞書の主要語（topic_hits.json には入っていない）
    try:
        aliases = {x["slug"]: x.get("primary", [])
                   for x in json.load(open("data/topics_keywords.json", encoding="utf-8"))["topics"]}
    except Exception:
        aliases = {}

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
                **({"opn": meta["opn"]} if meta.get("opn") else {}),   # 個別意見の本数・書いた人数（表示をほかの画面とそろえる）
                **({"opp": meta["opp"]} if meta.get("opp") else {}),
                "gist": make_gist(reader.get(h["hanreiId"])),
            })
            if not cases[-1]["gist"]:
                no_gist += 1

        if len(cases) < MIN_CASES:
            skipped.append((t["label"], len(cases)))
            continue

        cases.sort(key=lambda c: -(c["sd"] or 0))   # 新しい順
        item = {
            "slug": slug,
            "label": t["label"],
            "lead": t.get("lead", ""),
            # 判例検索でこの語が入力されたらテーマへ案内する（App.jsx の topicHits）
            "aliases": aliases.get(slug, []),
            "count": len(cases),
            "span": f"{cases[-1]['date']}〜{cases[0]['date']}" if cases else "",
            "cases": cases,
        }
        es = essays.get(slug)
        if es:
            item["essayTitle"] = es.get("title", "")
            item["essay"] = es.get("essay", [])
        topics.append(item)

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
        mark = "解説あり" if t.get("essay") else "解説なし"
        print(f"  {t['count']:>3}件  {mark}  {t['label']}  ({t['span']})")
    no_essay = [t["label"] for t in topics if not t.get("essay")]
    if no_essay:
        print(f"\n解説文が未作成のテーマ: {', '.join(no_essay)}")
    if skipped:
        print(f"\n除外（{MIN_CASES}件未満）:")
        for label, n in skipped:
            print(f"  {n}件  {label}")
    if missing:
        print(f"\n※ cases_index に無い判例を {missing}件スキップしました。")
    if no_gist:
        print(f"※ 要約が取得できなかった判例が {no_gist}件あります（カードは事件名のみ表示）。")
    print(f"\n{OUT}: {size:.1f} KB")


if __name__ == "__main__":
    main()
