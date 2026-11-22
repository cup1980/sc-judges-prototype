#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_ranking.py

GA4 の閲覧数から「よく見られている判例」と「よく見られている裁判官」を作る。
直近30日の表示回数で並べる（7日では差がつかないため）。

出力: public/app-data/ranking.json
  {"generated": "2026-11-22", "days": 30,
   "cases":  [{"id": "95904", "q": "…", "name": "…", "date": "…", "div": "…", "outcome": "…"}, …],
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


def case_row(cid, c):
    return {"id": cid, "q": c.get("q"), "name": c.get("name"),
            "date": c.get("date"), "div": c.get("div"), "outcome": c.get("outcome")}


def judge_row(jid, j):
    return {"id": jid, "name": j.get("name"), "bg": j.get("background"), "role": j.get("role"),
            "active": str(j.get("isActive")).lower() == "true", "appointed": j.get("appointedDisp")}


def main():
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
