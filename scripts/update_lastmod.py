#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_lastmod.py

サイトマップの <lastmod>（ページの最終更新日）を「実際に中身が変わった日」にするための台帳を更新する。

なぜ必要か:
  以前は全ページの lastmod をビルド日（毎日＝今日）にしていた。これだと Google は lastmod を
  信用しなくなり、本当に更新したページ（要約を作り直した判例など）を優先して読み直してくれない。

しくみ:
  ページの元データ（判例レコード・下級審・裁判官・テーマ・開廷期日）のハッシュを取り、
  前回と変わっていたページだけ日付を今日にする。台帳は data/lastmod.json。
    {"case/97313": ["ハッシュ8桁", "2026-11-23"], "judge/miura": [...], "topic/chosakuken": [...]}
  gen-sitemap.mjs がこの台帳を読む（台帳に無いページはビルド日）。

実行:
  python scripts/update_lastmod.py           # 日次更新（daily-update）の最後に実行
  INIT_DATE=2026-11-21 python scripts/update_lastmod.py
      # 台帳に無いページの日付を INIT_DATE にする（台帳を初めて作るとき用）。既定は今日
"""
import datetime
import glob
import hashlib
import json
import os

APP = "public/app-data"
OUT = "data/lastmod.json"
JST = datetime.timezone(datetime.timedelta(hours=9))
TODAY = datetime.datetime.now(JST).date().isoformat()
INIT_DATE = os.environ.get("INIT_DATE") or TODAY


def h(obj):
    s = json.dumps(obj, ensure_ascii=False, sort_keys=True)
    return hashlib.sha1(s.encode("utf-8")).hexdigest()[:8]


def load(path, fb):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return fb


def main():
    old = load(OUT, {})
    pages = {}

    # 判例: 判例レコード＋下級審
    lower = load(f"{APP}/lower_courts.json", {})
    for p in glob.glob(f"{APP}/cases/*.json"):
        shard = load(p, {})
        for cid, rec in shard.items():
            pages[f"case/{cid}"] = h([rec, lower.get(cid)])

    # 裁判官: 裁判官データ＋個別意見の一覧
    jidx = load(f"{APP}/judge_index.json", {})
    for j in load(f"{APP}/judges.json", []):
        jid = j.get("judgeId") or j.get("id")
        if not jid:
            continue
        pages[f"judge/{jid}"] = h([j, jidx.get(j.get("nameNormalized"))])

    # テーマ
    for t in (load(f"{APP}/topics.json", {}).get("topics") or []):
        if t.get("slug"):
            pages[f"topic/{t['slug']}"] = h(t)

    # 判決・弁論の予定（事案ごとの固定ページ）
    for p in (load(f"{APP}/hearing_pages.json", {}).get("pages") or []):
        if p.get("slug"):
            pages[f"hearing/{p['slug']}"] = h(p)

    new, changed, added = {}, 0, 0
    for key, hv in pages.items():
        prev = old.get(key)
        if prev and prev[0] == hv:
            new[key] = prev
        elif prev:
            new[key] = [hv, TODAY]
            changed += 1
        else:
            new[key] = [hv, INIT_DATE]
            added += 1

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(new, f, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    print(f"[lastmod] ページ {len(new)} 件（更新 {changed} ／ 新規 {added}）→ {OUT}")


if __name__ == "__main__":
    main()
