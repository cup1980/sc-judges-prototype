#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
x_counts.py

X API の件数カウント（GET /2/tweets/counts/all）で、判決日の前後に
X上でどれだけ投稿されたか（反応量の推移）を取る。試作。
投稿本文・ユーザー情報は一切取らない（件数だけ）。

入力: data/x_watch.json   （対象の判例と検索条件。手で書く）
出力: data/x_counts.json  （日別件数など）
      public/app-data/x_reaction.json（サイト用。判例ページの推移グラフ）

数え方:
  all  = 条件に合う投稿すべて（リポストを含む）
  orig = リポストを除いた投稿（-is:retweet）
  1時間単位で取り、日本時間の日付ごとに足し上げる（APIの日単位はUTC区切りのため）。

費用（2026年11月時点）: counts/all は1リクエスト $0.01。
  1件あたり 2種類 × 2ページ（31日ごとに区切られる）＝ 約4リクエスト ≒ $0.04。

環境変数:
  X_BEARER_TOKEN  必須。未設定なら何もせず終了（ワークフローは失敗にしない）
  IDS             対象を絞る（hanreiId をカンマ区切り）。空なら全件
  BEFORE_DAYS     判決日の何日前から（既定 7）
  AFTER_DAYS      判決日の何日後まで（既定 30）
  MAX_REQUESTS    1回の実行で送るリクエストの上限（既定 40。費用の安全弁）
  FORCE           1 なら取得済みも取り直す（既定は、期間が終わっていて取得済みのものは飛ばす）
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

WATCH = "data/x_watch.json"
OUT = "data/x_counts.json"
PUBLIC = "public/app-data/x_reaction.json"  # サイト用（判例ページの推移グラフ）
API = "https://api.x.com/2/tweets/counts/all"
JST = dt.timezone(dt.timedelta(hours=9))
UTC = dt.timezone.utc

BEFORE_DAYS = int(os.environ.get("BEFORE_DAYS") or "7")
AFTER_DAYS = int(os.environ.get("AFTER_DAYS") or "30")
MAX_REQUESTS = int(os.environ.get("MAX_REQUESTS") or "40")
FORCE = (os.environ.get("FORCE") or "").lower() in ("1", "true", "yes")
IDS = {s.strip() for s in (os.environ.get("IDS") or "").split(",") if s.strip()}

VARIANTS = {"all": "", "orig": " -is:retweet"}


class Budget(Exception):
    pass


class Client:
    def __init__(self, token, max_requests):
        self.token = token
        self.left = max_requests
        self.used = 0

    def get(self, params):
        if self.left <= 0:
            raise Budget()
        url = API + "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {self.token}"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    self.left -= 1
                    self.used += 1
                    time.sleep(1.1)
                    return json.load(r)
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", "replace")[:500]
                if e.code == 429 and attempt < 2:
                    reset = int(e.headers.get("x-rate-limit-reset") or 0)
                    wait = max(5, min(900, reset - int(time.time()) + 2)) if reset else 60
                    print(f"  429（レート制限）。{wait}秒待って再試行")
                    time.sleep(wait)
                    continue
                if e.code >= 500 and attempt < 2:
                    time.sleep(10)
                    continue
                raise RuntimeError(f"HTTP {e.code}: {body}")
        raise RuntimeError("再試行の上限に達しました")


def iso(t):
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch_hourly(client, query, start, end):
    """[start, end) の1時間ごとの件数を {UTCの時刻(datetime): 件数} で返す。"""
    out = {}
    params = {"query": query, "granularity": "hour",
              "start_time": iso(start), "end_time": iso(end)}
    while True:
        res = client.get(params)
        if "errors" in res and not res.get("data"):
            raise RuntimeError(json.dumps(res["errors"], ensure_ascii=False)[:500])
        for b in res.get("data") or []:
            t = dt.datetime.strptime(b["start"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=UTC)
            out[t] = b.get("tweet_count", 0)
        nt = (res.get("meta") or {}).get("next_token")
        if not nt:
            return out
        params["next_token"] = nt


def summarize(case, hourly, start, end, decided):
    """1時間ごとの件数から、日本時間の日別件数と目安の数字を作る。"""
    days = []
    d = start.astimezone(JST).date()
    last = (end - dt.timedelta(seconds=1)).astimezone(JST).date()
    while d <= last:
        days.append(d)
        d += dt.timedelta(days=1)
    daily = {x: {"all": 0, "orig": 0} for x in days}
    for v in VARIANTS:
        for t, n in hourly[v].items():
            k = t.astimezone(JST).date()
            if k in daily:
                daily[k][v] += n

    before = [daily[x]["all"] for x in days if x < decided]
    base = sum(before) / len(before) if before else 0
    peak_day = max(days, key=lambda x: daily[x]["all"])
    peak = daily[peak_day]["all"]

    # 判決日の前日〜翌日は1時間ごとも残す（いつ跳ねたかを見るため）
    h0 = dt.datetime.combine(decided - dt.timedelta(days=1), dt.time(), JST)
    h1 = h0 + dt.timedelta(days=3)
    hours = sorted(t for t in hourly["all"] if h0 <= t < h1)

    return {
        "label": case["label"],
        "query": case["query"],
        "decided": case["decided"],
        "from": str(days[0]),
        "to": str(days[-1]),
        "total_all": sum(daily[x]["all"] for x in days),
        "total_orig": sum(daily[x]["orig"] for x in days),
        "before_avg": round(base, 1),
        "peak_day": str(peak_day),
        "peak": peak,
        "peak_ratio": round(peak / base, 1) if base else None,
        "daily": [{"d": str(x), "all": daily[x]["all"], "orig": daily[x]["orig"]} for x in days],
        "hourly": [{"t": t.astimezone(JST).strftime("%Y-%m-%dT%H:00"), "all": hourly["all"][t],
                    "orig": hourly["orig"].get(t, 0)} for t in hours],
    }


def write_public(result):
    """サイト用の軽いファイル。判例IDごとに日別件数の配列だけを持つ。"""
    pub = {}
    for cid, c in result["cases"].items():
        pub[cid] = {
            "q": c["query"], "decided": c["decided"], "from": c["from"],
            "all": [x["all"] for x in c["daily"]], "orig": [x["orig"] for x in c["daily"]],
            "beforeAvg": c["before_avg"], "complete": c["complete"],
            "fetched": c["fetched"][:10],
        }
    os.makedirs(os.path.dirname(PUBLIC), exist_ok=True)
    with open(PUBLIC, "w", encoding="utf-8") as f:
        json.dump(pub, f, ensure_ascii=False, separators=(",", ":"))


def spark(vals):
    bars = "▁▂▃▄▅▆▇█"
    m = max(vals) or 1
    return "".join(bars[min(7, int(v / m * 7.999))] for v in vals)


def write_summary(result, used):
    lines = [f"## X上の反応量（件数のみ）  リクエスト {used} 回 ≒ ${used * 0.01:.2f}", "",
             "| 判例 | 判決日 | 判決前の平均/日 | ピーク日 | ピーク件数 | 倍率 | 期間合計（うちリポスト除く） | 推移 |",
             "|---|---|---|---|---|---|---|---|"]
    for cid, c in result["cases"].items():
        ratio = f"{c['peak_ratio']}倍" if c["peak_ratio"] else "—"
        lines.append(f"| [{c['label']}](https://sc-judges.net/case/{cid}) | {c['decided']} | {c['before_avg']} | "
                     f"{c['peak_day']} | {c['peak']} | {ratio} | {c['total_all']}（{c['total_orig']}） | "
                     f"`{spark([x['all'] for x in c['daily']])}` |")
    text = "\n".join(lines)
    print(text)
    p = os.environ.get("GITHUB_STEP_SUMMARY")
    if p:
        with open(p, "a", encoding="utf-8") as f:
            f.write(text + "\n")


def main(client=None):
    token = os.environ.get("X_BEARER_TOKEN")
    if client is None:
        if not token:
            print("X_BEARER_TOKEN が未設定のため終了します。")
            return 0
        client = Client(token, MAX_REQUESTS)

    watch = json.load(open(WATCH, encoding="utf-8"))["cases"]
    result = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {"cases": {}}
    now = dt.datetime.now(UTC) - dt.timedelta(minutes=1)  # end_time は現在より少し前でないといけない

    stopped = False
    for case in watch:
        cid = case["id"]
        if IDS and cid not in IDS:
            continue
        decided = dt.date.fromisoformat(case["decided"])
        start = dt.datetime.combine(decided - dt.timedelta(days=BEFORE_DAYS), dt.time(), JST)
        end_full = dt.datetime.combine(decided + dt.timedelta(days=AFTER_DAYS + 1), dt.time(), JST)
        end = min(end_full, now.replace(minute=0, second=0, microsecond=0))
        complete = end >= end_full
        old = result["cases"].get(cid)
        if (old and old.get("complete") and old.get("query") == case["query"]
                and old.get("before_days") == BEFORE_DAYS and old.get("after_days") == AFTER_DAYS and not FORCE):
            print(f"{cid} {case['label']}: 取得済みのため飛ばします")
            continue
        print(f"{cid} {case['label']}: {iso(start)} 〜 {iso(end)}")
        try:
            hourly = {v: fetch_hourly(client, case["query"] + suffix, start, end)
                      for v, suffix in VARIANTS.items()}
        except Budget:
            print(f"MAX_REQUESTS（{MAX_REQUESTS}）に達したため、ここで止めます。残りは次回。")
            stopped = True
            break
        c = summarize(case, hourly, start, end, decided)
        c.update({"complete": complete, "before_days": BEFORE_DAYS, "after_days": AFTER_DAYS,
                  "fetched": dt.datetime.now(JST).strftime("%Y-%m-%d %H:%M")})
        result["cases"][cid] = c

    # x_watch.json の並び順にそろえる
    order = [c["id"] for c in watch]
    result["cases"] = {k: result["cases"][k] for k in order if k in result["cases"]}
    result["generated"] = dt.datetime.now(JST).strftime("%Y-%m-%d %H:%M")
    result["_note"] = "X API counts/all の件数のみ。all=リポスト含む、orig=リポスト除く。日付は日本時間。"
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    write_public(result)
    write_summary(result, client.used)
    if stopped:
        print("※ 途中で止めました。もう一度実行すると続きから取ります。")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f"エラー: {e}")
        print("401/403 ならトークン、402 や credits の文言ならクレジット残高を確認してください。")
        sys.exit(1)
