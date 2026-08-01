#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
最高裁判例DB scraper 第1段（一覧クロール）v3

v2からの変更点:
- 【マージ保存】既存 JSON を読み込み、hanreiId をキーに取得分を統合してから保存する。
  期間を絞って実行しても既存データが消えない。差分更新運用ができる。
- 【新規ID出力】今回はじめて現れた hanreiId を new_ids.txt に書き出す。
  Xserver での PDF ダウンロードにそのまま使える。
- 【casenum 連携】事件番号の分解と分野判定を casenum.py に委譲（v2の修正を復旧）。
  「昭和24新(れ)519」等の旧表記・改行混入に対応。

環境変数:
  GENGO_FROM / YEAR_FROM / MONTH_FROM / DAY_FROM   期間の開始（既定 昭和1/1/1）
  GENGO_TO   / YEAR_TO   / MONTH_TO   / DAY_TO     期間の終了（既定 令和8/5/31）
  OUT_JSON    出力先（既定 opinions_list_stage1.json）
  MERGE       "false" を指定すると従来どおり全置換（既定 true＝マージ）
  SLEEP       リクエスト間隔秒（既定 1.5）
"""

import requests, time, json, re, sys, os
from bs4 import BeautifulSoup
from urllib.parse import urlencode

from casenum import split_case_number_name, field_from_case_number

BASE = "https://www.courts.go.jp/hanrei/search2/index.html"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (SupremeCourtWatch research bot; contact: example@example.com)"
}

COURT_DIV_RE = re.compile(r"(大法廷|第一小法廷|第二小法廷|第三小法廷)")
JUDGE_KIND_RE = re.compile(r"(判決|決定)")
RESULT_RE = re.compile(
    r"(破棄差戻|破棄自判|破棄移送|上告棄却|上告却下|棄却|却下|認容|変更|"
    r"原判決破棄|差戻|移送|取消)"
)
GENSHIN_RE = re.compile(
    r"((?:[^\s]+?(?:高等裁判所|地方裁判所|家庭裁判所|簡易裁判所))[^\s]*)\s*"
    r"((?:明治|大正|平成|令和|昭和)(?:\d+|元)\([^)]+\)\d+(?:等)?)"
)

# 和暦→西暦の起点（元号1年 = その西暦年）
GENGO_BASE = {"明治": 1867, "大正": 1911, "昭和": 1925, "平成": 1988, "令和": 2018}
DATE_RE = re.compile(r"(明治|大正|昭和|平成|令和)(\d+|元)年(\d+)月(\d+)日")


def sort_key(rec):
    """『令和8年5月29日』→ 20260529。日付不明は 0（末尾に回す）。"""
    m = DATE_RE.search(rec.get("date") or "")
    if not m:
        return 0
    g, y, mo, d = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
    year = GENGO_BASE[g] + (1 if y == "元" else int(y))
    return year * 10000 + mo * 100 + d


def build_url(g_from, y_from, m_from, d_from, g_to, y_to, m_to, d_to, offset=0):
    params = {
        "courtCaseType": "1",
        "filter[judgeDateMode]": "2",
        "filter[judgeGengoFrom]": g_from, "filter[judgeYearFrom]": y_from,
        "filter[judgeMonthFrom]": m_from, "filter[judgeDayFrom]": d_from,
        "filter[judgeGengoTo]": g_to, "filter[judgeYearTo]": y_to,
        "filter[judgeMonthTo]": m_to, "filter[judgeDayTo]": d_to,
        "sort": "1",
        "offset": offset,
    }
    return BASE + "?" + urlencode(params) + "#searched"


def parse_total(soup):
    m = re.search(r"([\d,]+)\s*件中", soup.get_text())
    return int(m.group(1).replace(",", "")) if m else 0


def parse_date_court_line(line2):
    out = {"date": None, "court": None, "division": None,
           "judgeKind": None, "outcome": None,
           "genshinCourt": None, "genshinCaseNumber": None}
    md = re.search(r"((?:明治|大正|昭和|平成|令和)(?:\d+|元)年\d+月\d+日)", line2)
    if md:
        out["date"] = md.group(1)
    if "最高裁判所" in line2:
        out["court"] = "最高裁判所"
    dv = COURT_DIV_RE.search(line2)
    if dv:
        out["division"] = dv.group(1)
    jk = JUDGE_KIND_RE.search(line2)
    if jk:
        out["judgeKind"] = jk.group(1)
    rs = RESULT_RE.search(line2)
    if rs:
        out["outcome"] = rs.group(1)
    gen = GENSHIN_RE.search(line2)
    if gen:
        out["genshinCourt"] = gen.group(1)
        out["genshinCaseNumber"] = gen.group(2)
    return out


def parse_rows(soup):
    rows = []
    for tr in soup.select("table.search-result-table tbody tr"):
        a = tr.select_one("th a")
        if not a:
            continue
        href = a.get("href", "")
        m = re.search(r"/(\d+)/detail(\d+)/", href)
        if not m:
            continue
        hanrei_id, detail_type = m.group(1), m.group(2)
        ps = tr.select("td p")
        line1 = ps[0].get_text(" ", strip=True) if len(ps) > 0 else ""
        line2 = ps[1].get_text(" ", strip=True) if len(ps) > 1 else ""
        case_number, case_name = split_case_number_name(line1)
        dc = parse_date_court_line(line2)
        pdf_a = tr.select_one("td.file-col a")
        pdf_url = None
        if pdf_a and pdf_a.get("href"):
            pdf_url = "https://www.courts.go.jp/" + pdf_a["href"].lstrip("./")
        rows.append({
            "hanreiId": hanrei_id,
            "detailType": detail_type,
            "caseNumber": case_number,
            "caseName": case_name,
            "date": dc["date"],
            "court": dc["court"],
            "division": dc["division"],
            "judgeKind": dc["judgeKind"],
            "outcome": dc["outcome"],
            "genshinCourt": dc["genshinCourt"],
            "genshinCaseNumber": dc["genshinCaseNumber"],
            "field": field_from_case_number(case_number),
            "fullTextPdf": pdf_url,
            "detailUrl": "https://www.courts.go.jp/hanrei/" + href.lstrip("./"),
            "needsReview": False,
        })
    return rows


def crawl(g_from, y_from, m_from, d_from, g_to, y_to, m_to, d_to, sleep=1.5):
    results = []
    first = requests.get(
        build_url(g_from, y_from, m_from, d_from, g_to, y_to, m_to, d_to, 0),
        headers=HEADERS, timeout=30)
    first.raise_for_status()
    soup = BeautifulSoup(first.text, "html.parser")
    total = parse_total(soup)
    print(f"総件数: {total}", file=sys.stderr)
    results.extend([r for r in parse_rows(soup) if r["detailType"] == "2"])
    offset = 30
    while offset < total:
        url = build_url(g_from, y_from, m_from, d_from, g_to, y_to, m_to, d_to, offset)
        r = requests.get(url, headers=HEADERS, timeout=30)
        r.raise_for_status()
        s = BeautifulSoup(r.text, "html.parser")
        page = [x for x in parse_rows(s) if x["detailType"] == "2"]
        results.extend(page)
        print(f"offset={offset}: +{len(page)} (計{len(results)})", file=sys.stderr)
        offset += 30
        time.sleep(sleep)
    return results


def load_existing(path):
    if not os.path.exists(path):
        return []
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception as e:
        print(f"既存ファイルの読み込みに失敗: {e}", file=sys.stderr)
        return []


if __name__ == "__main__":
    g_from = os.environ.get("GENGO_FROM", "昭和")
    y_from = int(os.environ.get("YEAR_FROM", "1"))
    m_from = int(os.environ.get("MONTH_FROM", "1"))
    d_from = int(os.environ.get("DAY_FROM", "1"))
    g_to = os.environ.get("GENGO_TO", "令和")
    y_to = int(os.environ.get("YEAR_TO", "8"))
    m_to = int(os.environ.get("MONTH_TO", "5"))
    d_to = int(os.environ.get("DAY_TO", "31"))
    out = os.environ.get("OUT_JSON", "opinions_list_stage1.json")
    merge = (os.environ.get("MERGE", "true").lower() != "false")
    sleep = float(os.environ.get("SLEEP", "1.5"))

    print(f"期間: {g_from}{y_from}/{m_from}/{d_from} 〜 {g_to}{y_to}/{m_to}/{d_to}", file=sys.stderr)
    print(f"モード: {'マージ（既存を保持）' if merge else '全置換'}", file=sys.stderr)

    fetched = crawl(g_from, y_from, m_from, d_from, g_to, y_to, m_to, d_to, sleep)

    if merge:
        existing = load_existing(out)
        known = {r.get("hanreiId") for r in existing}
        merged = {r.get("hanreiId"): r for r in existing}

        new_ids, updated = [], 0
        for r in fetched:
            hid = r.get("hanreiId")
            if hid in known:
                updated += 1
            else:
                new_ids.append(hid)
            merged[hid] = r

        data = sorted(merged.values(), key=sort_key, reverse=True)

        print("-" * 40, file=sys.stderr)
        print(f"既存: {len(existing)} 件", file=sys.stderr)
        print(f"取得: {len(fetched)} 件（うち既存の更新 {updated} 件）", file=sys.stderr)
        print(f"新規: {len(new_ids)} 件", file=sys.stderr)
        print(f"合計: {len(data)} 件", file=sys.stderr)

        # 新規IDを別ファイルに出力（Xserver での wget にそのまま使う）
        ids_path = os.path.join(os.path.dirname(out) or ".", "new_ids.txt")
        with open(ids_path, "w", encoding="utf-8") as f:
            f.write("\n".join(new_ids) + ("\n" if new_ids else ""))
        print(f"新規IDを {ids_path} に出力しました", file=sys.stderr)

        if new_ids:
            print("--- 新規ID一覧 ---", file=sys.stderr)
            for hid in new_ids:
                rec = merged[hid]
                print(f"  {hid}  {rec.get('date')}  {rec.get('caseNumber')} {rec.get('caseName')}",
                      file=sys.stderr)
    else:
        data = fetched

    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"{len(data)} 件を {out} に保存しました")
