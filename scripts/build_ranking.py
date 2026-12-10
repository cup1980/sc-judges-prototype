#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_ranking.py

GA4 の閲覧数から「よく見られている判例」と「よく見られている裁判官」を作る。
直近30日の表示回数で並べる（7日では差がつかないため）。

出力: public/app-data/ranking.json
  {"generated": "2026-11-22", "days": 30,
   "cases":  [{"id": "95904", "q": "…", "name": "…", "date": "…", "div": "…", "outcome": "…",
               "a": "最高裁の答え", "s": "要約の最初の1文", "dn": 反対意見の人数, "pn": 裁判体の人数}, …],
  （a・s・dn・pn は判例レコードにあるときだけ。python build_ranking.py enrich で今のファイルに付け直せる）
   "judges": [{"id": "miura", "name": "…", "bg": "…", "role": "…", "active": true, "appointed": "…"}, …]}
  閲覧数そのものは出力しない（画面にも出さない）。並び順が順位。

環境変数:
  GA4_PROPERTY_ID  GA4 のプロパティID（数字だけ）
  GA4_SA_KEY       サービスアカウントの鍵（JSONの中身そのもの）
  TOP              各ランキングの最大件数（既定 20）
  MIN_VIEWS        載せる最低閲覧数（既定 2。1回だけの閲覧は順位の意味が薄いため除く）
どちらかが未設定なら、何もせず終了する（ワークフローは失敗にしない）。

実行前: pip install google-analytics-data
"""
import datetime
import json
import os
import re
import sys
import urllib.parse

OUT = "public/app-data/ranking.json"
CASES_INDEX = "public/app-data/cases_index.json"
JUDGES = "public/app-data/judges.json"
META = "public/app-data/meta.json"
CASES_DIR = "public/app-data/cases"
DAYS = 30
TOP = int(os.environ.get("TOP") or "20")
MIN_VIEWS = int(os.environ.get("MIN_VIEWS") or "2")
CASE_PATH_RE = re.compile(r"^/case/(\d+)/?$")
JUDGE_PATH_RE = re.compile(r"^/judge/([^/]+)/?$")


def fetch_views(client, prop, days, prefix, path_re):
    from google.analytics.data_v1beta.types import (
        DateRange, Dimension, Filter, FilterExpression, Metric, OrderBy, RunReportRequest)
    req = RunReportRequest(
        property=f"properties/{prop}",
        dimensions=[Dimension(name="pagePath")],
        metrics=[Metric(name="screenPageViews")],
        date_ranges=[DateRange(start_date=f"{days}daysAgo", end_date="yesterday")],
        dimension_filter=FilterExpression(filter=Filter(
            field_name="pagePath",
            string_filter=Filter.StringFilter(match_type=Filter.StringFilter.MatchType.BEGINS_WITH,
                                              value=prefix))),
        order_bys=[OrderBy(metric=OrderBy.MetricOrderBy(metric_name="screenPageViews"), desc=True)],
        limit=500,
    )
    views = {}
    for row in client.run_report(req).rows:
        m = path_re.match(row.dimension_values[0].value.split("?")[0])
        if m:  # 末尾スラッシュ違いなどは同じページとして合算する
            key = urllib.parse.unquote(m.group(1))
            views[key] = views.get(key, 0) + int(row.metric_values[0].value)
    return views


def ranked(views, index, row):
    out = []
    for key, v in sorted(views.items(), key=lambda kv: -kv[1]):
        if v < MIN_VIEWS:
            break
        item = index.get(key)
        if not item:
            continue  # 存在しないIDは除く
        out.append(row(key, item))
        if len(out) >= TOP:
            break
    return out


_shards = {}


def _case_record(cid):
    """判例レコード（public/app-data/cases/<id % shards>.json）。無ければ空"""
    try:
        n = json.load(open(META, encoding="utf-8")).get("shards", 50)
        k = int(cid) % n
        if k not in _shards:
            _shards[k] = json.load(open(f"{CASES_DIR}/{k}.json", encoding="utf-8"))
        return _shards[k].get(str(cid)) or {}
    except (OSError, ValueError):
        return {}


def _first_sentence(t, n=80):
    t = re.sub(r"\s+", " ", str(t or "")).strip()
    m = re.match(r"^(.+?。)", t)
    t = m.group(1) if m else t
    return t if len(t) <= n else t[: n - 1] + "…"


def case_extra(cid):
    """ランキングの1行に添える中身：最高裁の答え(a)・ひとこと要約(s)・反対意見の人数(dn)・裁判体の人数(pn)"""
    rec = _case_record(cid)
    dissenters = set()
    for op in rec.get("individualOpinions") or []:
        if "反対" in str(op.get("opinionType") or ""):
            names = [j.get("name") for j in (op.get("judges") or [])] or [op.get("judge")]
            dissenters.update(re.sub(r"\s", "", n) for n in names if n)
    out = {}
    if rec.get("answer"):
        out["a"] = rec["answer"]
    if rec.get("also"):
        out["al"] = rec["also"]
    if rec.get("summary"):
        out["s"] = _first_sentence(rec["summary"])
    if dissenters:
        out["dn"] = len(dissenters)
    if isinstance(rec.get("panel"), list) and rec["panel"]:
        out["pn"] = len(rec["panel"])
    return out


def case_row(cid, c):
    return {"id": cid, "q": c.get("q"), "name": c.get("name"),
            "date": c.get("date"), "div": c.get("div"), "outcome": c.get("outcome"), **case_extra(cid)}


def judge_row(jid, j):
    return {"id": jid, "name": j.get("name"), "bg": j.get("background"), "role": j.get("role"),
            "active": str(j.get("isActive")).lower() == "true", "appointed": j.get("appointedDisp")}


def enrich_existing():
    """GA4を読まずに、今の ranking.json の判例に問い・答え・要約・割れ方を付け直す（python build_ranking.py enrich）"""
    data = json.load(open(OUT, encoding="utf-8"))
    case_index = {c["id"]: c for c in json.load(open(CASES_INDEX, encoding="utf-8"))}
    for c in data.get("cases") or []:
        for k in ("a", "al", "s", "dn", "pn"):
            c.pop(k, None)
        if c["id"] in case_index:
            c["q"] = case_index[c["id"]].get("q")
        c.update(case_extra(c["id"]))
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"判例 {len(data.get('cases') or [])}件に答え・要約・割れ方を付けました → {OUT}")


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "enrich":
        return enrich_existing()
    prop, key = os.environ.get("GA4_PROPERTY_ID"), os.environ.get("GA4_SA_KEY")
    if not prop or not key:
        print("GA4_PROPERTY_ID / GA4_SA_KEY が未設定のため、ランキングは作りません。")
        return
    from google.analytics.data_v1beta import BetaAnalyticsDataClient
    from google.oauth2 import service_account
    creds = service_account.Credentials.from_service_account_info(
        json.loads(key), scopes=["https://www.googleapis.com/auth/analytics.readonly"])
    client = BetaAnalyticsDataClient(credentials=creds)

    case_index = {c["id"]: c for c in json.load(open(CASES_INDEX, encoding="utf-8"))}
    judge_index = {(j.get("judgeId") or j.get("id")): j for j in json.load(open(JUDGES, encoding="utf-8"))}
    cases = ranked(fetch_views(client, prop, DAYS, "/case/", CASE_PATH_RE), case_index, case_row)
    judges = ranked(fetch_views(client, prop, DAYS, "/judge/", JUDGE_PATH_RE), judge_index, judge_row)
    data = {"generated": datetime.date.today().isoformat(), "days": DAYS, "cases": cases, "judges": judges}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"直近{DAYS}日・{MIN_VIEWS}回以上：判例 {len(cases)}件 ／ 裁判官 {len(judges)}人 → {OUT}")


if __name__ == "__main__":
    main()
