#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_app_data.py（v2）
アプリ同梱用データを public/app-data/ に生成する。

入力（public/data/）:
  opinions_detail.json, opinions_summary.json, judges.json
出力（public/app-data/）:
  judges.json        … 判事一覧（あれば公式196名。コピー）
  judge_index.json   … { judgeId: [ {id, type}, ... ] }  個別意見の著者として
                        その判事が書いた判例ID＋意見種別。detailから自動生成。
  cases_index.json   … 起動時に読む軽い判例一覧（検索/一覧用・URLは持たない）
  cases/<shard>.json  … 判例を開いた時に読む本文（要約全文＋個別意見）。
                        shard = int(hanreiId) % SHARDS。
  meta.json          … 件数・SHARDS・URLベース・生成日時

URLはidから生成（同梱しない）:
  PDF=https://www.courts.go.jp/assets/hanrei/hanrei-pdf-<id>.pdf
  詳細=https://www.courts.go.jp/hanrei/<id>/detail2/index.html

v2変更点:
  - judge_index を detail から自動生成（利用者が作らなくてよい）。
  - 和暦 date を並べ替え用の数値 sd(yyyymmdd) と年 y に変換し cases_index に格納。
  - cases_index を sd 降順（新しい順）で出力。
環境変数: SHARDS（既定 50）
"""
import json, os, sys, re, datetime

SRC = "public/data"
OUT = "public/app-data"
SHARDS = int(os.environ.get("SHARDS", "50"))

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925, "大正": 1911, "明治": 1867}
_DATE_RE = re.compile(r"(令和|平成|昭和|大正|明治)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日")

def parse_date(s):
    """和暦 '平成18年3月3日' -> (yyyymmdd:int, year:int)。不明は(0,0)。"""
    if not s:
        return 0, 0
    m = _DATE_RE.search(s)
    if not m:
        return 0, 0
    era, yy, mm, dd = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
    yy = 1 if yy == "元" else int(yy)
    year = ERA[era] + yy
    return year * 10000 + mm * 100 + dd, year

def load(name):
    p = os.path.join(SRC, name)
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else None

def main():
    detail = load("opinions_detail.json") or []
    summary = load("opinions_summary.json") or []
    judges = load("judges.json") or []

    smap = {}
    for r in summary:
        smap[str(r.get("hanreiId"))] = r.get("aiSummary") or {}

    os.makedirs(os.path.join(OUT, "cases"), exist_ok=True)

    cases_index = []
    shard_data = {i: {} for i in range(SHARDS)}
    judge_index = {}
    sd_of = {}

    for r in detail:
        hid = str(r.get("hanreiId"))
        ops = r.get("individualOpinions") or []
        s = smap.get(hid, {})
        sd, yr = parse_date(r.get("date"))
        sd_of[hid] = sd

        cases_index.append({
            "id": hid,
            "name": r.get("caseName"),
            "no": r.get("caseNumber"),
            "date": r.get("date"),
            "sd": sd,
            "y": yr,
            "field": r.get("field"),
            "outcome": r.get("outcome"),
            "div": r.get("division"),
            "kind": r.get("judgeKind"),
            "opi": len(ops),
            "dis": any(o.get("opinionType") in ("反対意見", "追加反対意見") for o in ops),
            "tags": s.get("tags") or [],
        })

        for o in ops:
            nm = o.get("judge")  # パイプラインで正規化済みの氏名（appとの突合キー）
            if nm:
                judge_index.setdefault(nm, []).append({"id": hid, "type": o.get("opinionType")})

        shard = int(hid) % SHARDS
        shard_data[shard][hid] = {
            "caseName": r.get("caseName"),
            "caseNumber": r.get("caseNumber"),
            "date": r.get("date"),
            "court": r.get("court"),
            "division": r.get("division"),
            "outcome": r.get("outcome"),
            "field": r.get("field"),
            "judgeKind": r.get("judgeKind"),
            "genshinCourt": r.get("genshinCourt"),
            "genshinCaseNumber": r.get("genshinCaseNumber"),
            "unanimous": r.get("unanimous"),
            "hasActiveJudge": r.get("hasActiveJudge"),
            "needsReview": r.get("needsReview"),
            "individualOpinions": ops,
            "concurrences": r.get("concurrences") or [],
            "panel": r.get("panel") or [],
            "summary": s.get("summary") or "",
            "summaryEasy": s.get("summaryEasy") or "",
            "legalPoint": s.get("legalPoint") or "",
            "dissent": s.get("dissent") or "",
            "summaryTags": s.get("tags") or [],
            "noText": bool(s.get("noText")),
        }

    cases_index.sort(key=lambda c: c["sd"], reverse=True)
    for jid, lst in judge_index.items():
        lst.sort(key=lambda x: sd_of.get(x["id"], 0), reverse=True)

    json.dump(judges, open(os.path.join(OUT, "judges.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    json.dump(judge_index, open(os.path.join(OUT, "judge_index.json"), "w", encoding="utf-8"),
              ensure_ascii=False)
    json.dump(cases_index, open(os.path.join(OUT, "cases_index.json"), "w", encoding="utf-8"),
              ensure_ascii=False)
    for i, dat in shard_data.items():
        json.dump(dat, open(os.path.join(OUT, "cases", f"{i}.json"), "w", encoding="utf-8"),
                  ensure_ascii=False)
    meta = {
        "cases": len(detail),
        "judges": len(judges),
        "judgesWithOpinions": len(judge_index),
        "shards": SHARDS,
        "builtAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "pdfBase": "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-",
        "detailBase": "https://www.courts.go.jp/hanrei/",
    }
    json.dump(meta, open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)

    def mb(p):
        return os.path.getsize(p) / 1024 / 1024
    print(f"判例 {len(detail)} / 判事(個別意見) {len(judge_index)} / shard {SHARDS}", file=sys.stderr)
    print(f"cases_index.json : {mb(os.path.join(OUT,'cases_index.json')):.2f} MB", file=sys.stderr)
    print(f"judge_index.json : {mb(os.path.join(OUT,'judge_index.json')):.3f} MB", file=sys.stderr)
    ss = [mb(os.path.join(OUT, 'cases', f'{i}.json')) for i in range(SHARDS)]
    print(f"cases/*.json     : 平均 {sum(ss)/len(ss):.2f} MB / 最大 {max(ss):.2f} MB", file=sys.stderr)

if __name__ == "__main__":
    main()
