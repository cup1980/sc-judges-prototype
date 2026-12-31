#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
テーマ別の判例について、下級審判決（控訴審・第一審）が裁判所サイトに
収録されているかを調べる（確認用。サイト用データには触れない）。

手順:
  1. app-data/topics.json のテーマ別判例を集める（重複は1件にまとめる）
  2. opinions_list_stage1.json の原審（genshinCourt / genshinCaseNumber）を使い、
     統合検索（search1）を事件番号で検索して控訴審を探す
  3. 控訴審が見つかったら、その詳細ページの「原審事件番号」で第一審を探す

出力: data/lower_courts_check.json（1判例1要素）と、標準出力に件数のまとめ

環境変数:
  SLEEP     リクエスト間隔秒（既定 1.0）
  LIMIT     先頭から何件だけ調べるか（既定 全件。試し実行用）
  ONLY_NEW  1 なら、前に調べた判例は前回の結果を使い、テーマに新しく入った判例だけを調べる
"""
import json, os, re, sys, time
from urllib.parse import urlencode

import requests
from bs4 import BeautifulSoup

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOPICS = os.path.join(ROOT, "public", "app-data", "topics.json")
STAGE1 = os.path.join(ROOT, "data", "opinions_list_stage1.json")
OUT = os.path.join(ROOT, "data", "lower_courts_check.json")

BASE = "https://www.courts.go.jp"
SEARCH = BASE + "/hanrei/search1/index.html"
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch research bot)"}
SLEEP = float(os.environ.get("SLEEP") or "1.0")
LIMIT = int(os.environ.get("LIMIT") or "0")
ONLY_NEW = os.environ.get("ONLY_NEW") == "1"

# 検索フォームの「符号」の選択肢（2026-11-20 に search1 のフォームから取得）
JIKEN_CODE = {
    "あ": 1, "う": 2, "お": 3, "き": 4, "く": 5, "け": 6, "さ": 7, "し": 8, "す": 9,
    "せ": 10, "そ": 11, "た": 12, "つ": 13, "て": 14, "ね": 15, "の": 16, "は": 17,
    "ひ": 18, "へ": 19, "ま": 20, "み": 21, "む": 22, "め": 23, "も": 24, "や": 25,
    "ゆ": 26, "る": 27, "れ": 28, "ろ": 29, "わ": 30, "を": 31, "ア": 33, "ウ": 34,
    "オ": 35, "カ": 36, "ク": 37, "サ": 38, "ソ": 39, "タ": 40, "ツ": 41, "テ": 43,
    "ナ": 44, "ニ": 45, "ネ": 46, "ネオ": 47, "ネ受": 48, "ハ": 49, "ヒ": 50, "ヘ": 51,
    "ホ": 52, "マ": 53, "ミ": 54, "ム": 55, "モ": 56, "ヤ": 58, "ヨ": 59, "ラ": 60,
    "ラク": 61, "ラ許": 62, "レ": 63, "ワ": 64, "ヲ": 65, "許": 71, "行ウ": 76,
    "行オ": 77, "行ク": 78, "行ケ": 79, "行コ": 80, "行サ": 81, "行ス": 82, "行セ": 83,
    "行ソ": 84, "行タ": 85, "行ツ": 86, "行テ": 87, "行ト": 88, "行ナ": 89, "行ニ": 90,
    "行ヒ": 91, "行フ": 92, "受": 94, "刑わ": 111, "合わ": 112, "特わ": 118,
}
CASE_RE = re.compile(r"^(昭和|平成|令和)(\d+|元)\((.+?)\)(\d+)")
LINE2_GENSHIN = re.compile(
    r"(\S+?(?:地方裁判所|家庭裁判所|簡易裁判所))\s*\S*?\s*"
    r"((?:昭和|平成|令和)(?:\d+|元)\([^)]+\)\d+)")


def norm(s):
    s = re.sub(r"\s+", "", s or "")
    s = re.sub(r"[第号]", "", s)
    return re.sub(r"等$", "", s)


def get(url):
    r = requests.get(url, headers=HEADERS, timeout=30)
    r.raise_for_status()
    time.sleep(SLEEP)
    return BeautifulSoup(r.text, "html.parser")


def search_by_number(case_no):
    """事件番号で統合検索し、一覧の行を返す。符号が選択肢にない等は (None, 理由)。"""
    m = CASE_RE.match(norm(case_no))
    if not m:
        return None, "parse"
    gengo, year, code, num = m.groups()
    if code not in JIKEN_CODE:
        return None, f"code:{code}"
    params = {
        "filter[jikenGengo]": gengo,
        "filter[jikenYear]": 1 if year == "元" else int(year),
        "filter[jikenCode]": JIKEN_CODE[code],
        "filter[jikenNumber]": num,
    }
    soup = get(SEARCH + "?" + urlencode(params))
    rows = []
    for tr in soup.select("table.search-result-table tbody tr"):
        a = tr.select_one("th a")
        mm = re.search(r"/(\d+)/detail(\d+)/", (a.get("href", "") if a else ""))
        if not mm:
            continue
        ps = [re.sub(r"\s+", " ", p.get_text(" ", strip=True)) for p in tr.select("td p")]
        rows.append({"id": mm.group(1), "detailType": mm.group(2),
                     "line1": ps[0] if ps else "", "line2": ps[1] if len(ps) > 1 else ""})
    return rows, None


def pick(rows, case_no, court):
    """事件番号が完全一致し、裁判所名を含む行だけ残す（番号の前方一致を除外）。"""
    n = norm(case_no)
    court_key = (court or "").split(" ")[0]
    out = []
    for r in rows or []:
        l1 = norm(r["line1"])
        if l1.startswith(n) and not re.match(r"\d", l1[len(n):]) and court_key in r["line2"]:
            out.append(r)
    return out


def detail_genshin(hanrei_id, detail_type):
    """下級審の詳細ページから原審の裁判所名・事件番号を取る。"""
    soup = get(f"{BASE}/hanrei/{hanrei_id}/detail{detail_type}/index.html")

    def field(label):
        for el in soup.find_all(string=re.compile(r"^\s*" + label + r"\s*$")):
            node = el.parent
            nxt = node.find_next_sibling() or (node.parent.find_next_sibling() if node.parent else None)
            if nxt:
                return re.sub(r"\s+", " ", nxt.get_text(" ", strip=True))
        return ""

    return {"court": field("原審裁判所名"), "caseNumber": field("原審事件番号")}


def main():
    topics = json.load(open(TOPICS, encoding="utf-8"))["topics"]
    stage1 = {r["hanreiId"]: r for r in json.load(open(STAGE1, encoding="utf-8"))}

    cases = {}
    for t in topics:
        for c in t["cases"]:
            cases.setdefault(c["id"], {"id": c["id"], "name": c.get("name"),
                                       "date": c.get("date"), "topics": []})
            cases[c["id"]]["topics"].append(t["slug"])
    items = list(cases.values())
    if LIMIT:
        items = items[:LIMIT]

    old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else []
    known = {r["id"]: r for r in old} if ONLY_NEW else {}
    if ONLY_NEW:
        print(f"前に調べた判例を除き、{sum(1 for c in items if c['id'] not in known)}件を調べる", file=sys.stderr)

    results = []
    for i, c in enumerate(items, 1):
        if c["id"] in known:
            results.append(dict(known[c["id"]], topics=c["topics"]))
            continue
        s1 = stage1.get(c["id"], {})
        rec = dict(c, genshinCourt=s1.get("genshinCourt"),
                   genshinCaseNumber=s1.get("genshinCaseNumber"),
                   appeal=None, first=None, note=None)
        try:
            if not rec["genshinCaseNumber"]:
                rec["note"] = "原審情報なし"
            else:
                rows, err = search_by_number(rec["genshinCaseNumber"])
                hits = pick(rows, rec["genshinCaseNumber"], rec["genshinCourt"])
                if err:
                    rec["note"] = err
                elif hits:
                    h = hits[0]
                    rec["appeal"] = {"id": h["id"], "detailType": h["detailType"],
                                     "line1": h["line1"], "line2": h["line2"]}
                    g = detail_genshin(h["id"], h["detailType"])
                    if not g["caseNumber"]:
                        # 詳細ページに原審欄がない判例集もあるため、一覧の2行目から拾う
                        mg = LINE2_GENSHIN.search(h["line2"])
                        if mg:
                            g = {"court": mg.group(1), "caseNumber": mg.group(2)}
                    rec["appeal"]["genshin"] = g
                    if g["caseNumber"]:
                        rows2, err2 = search_by_number(g["caseNumber"])
                        hits2 = pick(rows2, g["caseNumber"], g["court"])
                        if hits2:
                            f = hits2[0]
                            rec["first"] = {"id": f["id"], "detailType": f["detailType"],
                                            "line1": f["line1"], "line2": f["line2"]}
                        elif err2:
                            rec["note"] = "第一審 " + err2
        except Exception as e:
            rec["note"] = f"error: {e}"
        results.append(rec)
        print(f"[{i}/{len(items)}] {c['id']} 控訴審={'○' if rec['appeal'] else '×'} "
              f"第一審={'○' if rec['first'] else '×'} {rec['note'] or ''}", file=sys.stderr)

    # テーマから外れた判例も、前に見つけた判決は残す（判例ページの「下級審の判決」が消えないように。例：95548）
    have = {r["id"] for r in results}
    keep = [dict(r, topics=[]) for r in old if r["id"] not in have and (r.get("appeal") or r.get("first"))]

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(results + keep, f, ensure_ascii=False, indent=1)

    total = len(results)
    with_g = sum(1 for r in results if r["genshinCaseNumber"])
    appeal = sum(1 for r in results if r["appeal"])
    first = sum(1 for r in results if r["first"])
    print(f"テーマ別の判例 {total}件 ／ 原審情報あり {with_g}件 ／ "
          f"控訴審あり {appeal}件 ／ 第一審あり {first}件（ほかにテーマから外れた判例 {len(keep)}件を残した）")
    for t in topics:
        ids = {c["id"] for c in t["cases"]}
        rs = [r for r in results if r["id"] in ids]
        print(f"  {t['label']}: {len(rs)}件中 控訴審{sum(1 for r in rs if r['appeal'])} "
              f"第一審{sum(1 for r in rs if r['first'])}")


if __name__ == "__main__":
    main()
