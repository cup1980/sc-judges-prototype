#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
daily_update.py

毎日の自動更新（.github/workflows/daily-update.yml）の補助。
各段のスクリプトはもともと「未処理のものだけ処理する」作りなので、
ここでは (1) 取得期間の計算 と (2) 未処理が残っているかの判定 だけを行う。

使い方:
  python scripts/daily_update.py range     取得期間を KEY=VALUE で出力（$GITHUB_ENV に追記して使う）
  python scripts/daily_update.py pending   未処理の件数を表示し、PENDING=件数 を出力
  python scripts/daily_update.py pdfcheck  裁判所サイトのPDFを取得できるか確認（失敗なら終了コード1）

環境変数:
  DAYS_BACK  何日前までさかのぼって一覧を取り直すか（既定 180）。
             判例は裁判の日からかなり遅れて掲載されることがあるため、広めに取る。
             一覧は30件ごとに1リクエストなので、180日でも数リクエストで済む。
  PDF_BASE   pdfcheck で使うPDFの取得元（既定は裁判所サイト）
"""
import datetime
import glob
import json
import os
import sys

DATA = "public/data"
OFFICIAL_PDF_BASE = "https://www.courts.go.jp/assets/hanrei/"


def jst_today():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)).date()


def load(name, default):
    p = os.path.join(DATA, name)
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return default


def cmd_range():
    days = int(os.environ.get("DAYS_BACK", "180") or 180)
    to = jst_today()
    frm = to - datetime.timedelta(days=days)
    # 第1段（scraper_stage1.py）は和暦で期間を受け取る。令和（2019年5月〜）だけを扱う
    if frm < datetime.date(2019, 5, 1):
        frm = datetime.date(2019, 5, 1)
    for prefix, d in (("FROM", frm), ("TO", to)):
        print(f"GENGO_{prefix}=令和")
        print(f"YEAR_{prefix}={d.year - 2018}")
        print(f"MONTH_{prefix}={d.month}")
        print(f"DAY_{prefix}={d.day}")
    print(f"取得期間: {frm} 〜 {to}", file=sys.stderr)


def pending_counts():
    """各段の未処理件数。どこかで失敗して残ったものも、翌日ここで拾われる。"""
    lst = {str(r.get("hanreiId")) for r in load("opinions_list_stage1.json", [])}
    det = {str(r.get("hanreiId")) for r in load("opinions_detail.json", [])}
    summ = {str(r.get("hanreiId")) for r in load("opinions_summary.json", [])}

    # 第5段：本文は切り出せたのに要約がまだ無い意見
    min_body = int(os.environ.get("MIN_BODY", "200"))
    bodies = load("opinion_bodies.json", {})
    osum = load("opinion_summaries.json", {})
    op = sum(1 for k, v in bodies.items() if k not in osum and v.get("bodyLength", 0) >= min_body)

    # 第6段：個別意見の要約はあるのに、問いがまだ無い判例
    qdone = load("case_questions.json", {})
    q = 0
    for path in glob.glob("public/app-data/cases/*.json"):
        for hid, rec in json.load(open(path, encoding="utf-8")).items():
            ops = rec.get("individualOpinions") or []
            if any(o.get("summary") and o.get("substantive") for o in ops):
                if hid not in qdone or qdone[hid].get("error"):
                    q += 1
    return {
        "一覧にあるが個別意見を未抽出（第3段）": len(lst - det),
        "抽出済みだが判決を未要約（第4段）": len(det - summ),
        "個別意見を未要約（第5段）": op,
        "問いを未生成（第6段）": q,
    }


def cmd_pending():
    counts = pending_counts()
    for k, v in counts.items():
        print(f"{k}: {v}", file=sys.stderr)
    print(f"PENDING={sum(counts.values())}")


def cmd_pdfcheck():
    import requests
    base = os.environ.get("PDF_BASE", OFFICIAL_PDF_BASE)
    lst = load("opinions_list_stage1.json", [])
    det = {str(r.get("hanreiId")) for r in load("opinions_detail.json", [])}
    todo = [str(r.get("hanreiId")) for r in lst if str(r.get("hanreiId")) not in det]
    hid = todo[0] if todo else (str(lst[0].get("hanreiId")) if lst else None)
    if not hid:
        sys.exit("判例一覧が空です。")
    url = f"{base}hanrei-pdf-{hid}.pdf"
    r = requests.get(url, headers={"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}, timeout=60)
    is_pdf = r.content[:4] == b"%PDF"
    print(f"{url} -> HTTP {r.status_code} / {len(r.content)} bytes / PDF={'はい' if is_pdf else 'いいえ'}")
    if r.status_code != 200 or not is_pdf:
        sys.exit("裁判所サイトからPDFを取得できませんでした。")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "range":
        cmd_range()
    elif cmd == "pending":
        cmd_pending()
    elif cmd == "pdfcheck":
        cmd_pdfcheck()
    else:
        sys.exit("使い方: daily_update.py range | pending | pdfcheck")
