#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_ranking.py

GA4 の閲覧数から「よく見られている判例」を作る。
判例ページ（/case/<判例ID>）の表示回数を、直近7日・直近30日で集計する。

出力: public/app-data/ranking.json
  {"generated": "2026-11-20",
   "week":  [{"id": "95904", "views": 123, "q": "…", "name": "…", "date": "…"}, …],
   "month": [...]}

環境変数:
  GA4_PROPERTY_ID  GA4 のプロパティID（数字だけ）
  GA4_SA_KEY       サービスアカウントの鍵（JSONの中身そのもの）
  TOP              各期間の件数（既定 20）
どちらかが未設定なら、何もせず終了する（ワークフローは失敗にしない）。

実行前: pip install google-analytics-data
"""
import datetime
import json
import os
import re
import sys

OUT = "public/app-data/ranking.json"
CASES_INDEX = "public/app-data/cases_index.json"
TOP = int(os.environ.get("TOP") or "20")
CASE_PATH_RE = re.compile(r"^/case/(\d+)/?$")


def fetch_views(client, prop, days):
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
                                              value="/case/"))),
        order_bys=[OrderBy(metric=OrderBy.MetricOrderBy(metric_name="screenPageViews"), desc=True)],
        limit=500,
    )
    views = {}
    for row in client.run_report(req).rows:
        m = CASE_PATH_RE.match(row.dimension_values[0].value.split("?")[0])
        if m:  # 末尾スラッシュ違いなどは同じ判例として合算する
            views[m.group(1)] = views.get(m.group(1), 0) + int(row.metric_values[0].value)
    return views


def ranked(views, index):
    out = []
    for cid, v in sorted(views.items(), key=lambda kv: -kv[1]):
        c = index.get(cid)
        if not c:
            continue  # 存在しない判例IDは除く
        out.append({"id": cid, "views": v, "q": c.get("q"), "name": c.get("name"),
                    "date": c.get("date"), "div": c.get("div"), "outcome": c.get("outcome")})
        if len(out) >= TOP:
            break
    return out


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

    index = {c["id"]: c for c in json.load(open(CASES_INDEX, encoding="utf-8"))}
    week = ranked(fetch_views(client, prop, 7), index)
    month = ranked(fetch_views(client, prop, 30), index)
    data = {"generated": datetime.date.today().isoformat(), "week": week, "month": month}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"直近7日 {len(week)}件 ／ 直近30日 {len(month)}件 → {OUT}")
    for i, r in enumerate(week[:5], 1):
        print(f"  {i}. {r['views']}回 {r['q'] or r['name']}")


if __name__ == "__main__":
    main()
