#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
judge_lower_courts.py

裁判官出身の現職判事について、最高裁判事になる前に担当した下級審（高裁・地裁など）の判決を
裁判所サイトの全文検索で探し、裁判官ページの「経歴」に添えるデータを作る。

手順:
  1. 統合検索（search1）の全文検索（query1）に氏名を入れ、最高裁以外の判決を集める
  2. 判決日が最高裁判事に就任した後のものは除外（判決文で触れられているだけとみなす）
  3. 判決日と裁判所が経歴の時期・勤務先と合うものだけ残す（年単位。境目の年は前後どちらも可）
  4. 判決PDFの後半に「裁判長裁判官 氏名」「裁判官 氏名」があるか確かめ、役割を付ける
     （「検察官 氏名」や引用「裁判官○○の補足意見」は担当とみなさない）

対象: data/judges.json の現職のうち、経歴に「判事補」がある人（出身分野が裁判官）

出力:
  data/judge_lower_check.json        … 判事ごとの全ヒットと判定理由（確認用）
  public/app-data/judge_lower.json   … サイト用 { judgeId: { checked, items: [...], excluded } }
環境変数: SLEEP（既定 1.0）, MAX_PAGES（既定 20）, ONLY（judgeId をカンマ区切り。試し実行用）
"""
import io, json, os, re, sys, time, datetime
from urllib.parse import urlencode

import requests
from bs4 import BeautifulSoup

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JUDGES = os.path.join(ROOT, "data", "judges.json")
OUT_CHECK = os.path.join(ROOT, "data", "judge_lower_check.json")
OUT_APP = os.path.join(ROOT, "public", "app-data", "judge_lower.json")

BASE = "https://www.courts.go.jp"
SEARCH = BASE + "/hanrei/search1/index.html"
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch research bot)"}
SLEEP = float(os.environ.get("SLEEP") or "1.0")
MAX_PAGES = int(os.environ.get("MAX_PAGES") or "20")
ONLY = [x for x in (os.environ.get("ONLY") or "").split(",") if x]

ERA = {"明治": 1867, "大正": 1911, "昭和": 1925, "平成": 1988, "令和": 2018}
DATE_RE = re.compile(r"(明治|大正|昭和|平成|令和)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日")
YEAR_RE = re.compile(r"(明治|大正|昭和|平成|令和)\s*(元|\d+)年")
# 経歴に出る勤務先（「東京高裁」「札幌地家裁」「知財高裁」など）
COURT_RE = re.compile(r"([一-龥]{1,4}?)(地家裁|家地裁|高裁|地裁|家裁|簡裁)")


def get(url, binary=False):
    last = None
    for i in range(3):
        try:
            r = requests.get(url, headers=HEADERS, timeout=60)
            r.raise_for_status()
            time.sleep(SLEEP)
            return r.content if binary else r.text
        except Exception as e:
            last = e
            time.sleep(5 * (i + 1))
    raise last


def ymd(s):
    m = DATE_RE.search(s or "")
    if not m:
        return None
    y = ERA[m.group(1)] + (1 if m.group(2) == "元" else int(m.group(2)))
    return y * 10000 + int(m.group(3)) * 100 + int(m.group(4))


def year_of(s):
    m = YEAR_RE.search(s or "")
    if not m:
        return None
    return ERA[m.group(1)] + (1 if m.group(2) == "元" else int(m.group(2)))


def short_court(full):
    """『東京高等裁判所』→『東京高裁』、『広島地方裁判所』→『広島地裁』"""
    s = (full or "").split()[0] if full else ""
    s = s.replace("高等裁判所", "高裁").replace("地方裁判所", "地裁").replace("家庭裁判所", "家裁").replace("簡易裁判所", "簡裁")
    s = s.replace("知的財産高裁", "知財高裁")
    return s


def career_periods(career):
    """経歴を [(開始年, 終了年, {勤務先}, 経歴の番号)] にする。終了年は次の経歴の年（境目の年は両方に入る）。"""
    rows = []
    for i, c in enumerate(career):
        y = year_of(c.get("date"))
        if y is None:
            continue
        courts = set()
        for m in COURT_RE.finditer(c.get("event") or ""):
            place, kind = m.group(1), m.group(2)
            if kind in ("地家裁", "家地裁"):
                courts.update({place + "地裁", place + "家裁"})
            else:
                courts.add(place + kind)
        rows.append([y, None, courts, i])
    for k in range(len(rows)):
        rows[k][1] = rows[k + 1][0] if k + 1 < len(rows) else 9999
    return [tuple(r) for r in rows if r[2]]


def sc_from(career):
    for c in career:
        e = c.get("event") or ""
        if "最高裁判所判事" in e or "最高裁判所長官" in e:
            return ymd(c.get("date")) or ((year_of(c.get("date")) or 0) * 10000)
    return None


def search_rows(name):
    rows, off, total = [], 0, None
    for _ in range(MAX_PAGES):
        html = get(SEARCH + "?" + urlencode({"query1": name, "offset": off}))
        soup = BeautifulSoup(html, "html.parser")
        m = re.search(r"([\d,]+)\s*件中", soup.get_text())
        total = int(m.group(1).replace(",", "")) if m else 0
        got = []
        for tr in soup.select("table.search-result-table tbody tr"):
            a = tr.select_one("th a")
            mm = re.search(r"/(\d+)/detail(\d+)/", (a.get("href", "") if a else ""))
            if not mm:
                continue
            ps = [re.sub(r"\s+", " ", p.get_text(" ", strip=True)) for p in tr.select("td p")]
            pdf_a = tr.select_one("td.file-col a")
            got.append({
                "id": mm.group(1), "detail": mm.group(2),
                "line1": ps[0] if ps else "", "line2": ps[1] if len(ps) > 1 else "",
                "pdf": (BASE + "/" + pdf_a["href"].lstrip("./")) if pdf_a and pdf_a.get("href") else None,
            })
        if not got:
            break
        rows += got
        off += len(got)
        if off >= total:
            break
    return rows, total


def split_line1(l1):
    m = re.match(r"^((?:昭和|平成|令和)(?:\d+|元)\([^)]+\)\d+(?:等)?)\s*(.*)$", l1 or "")
    return (m.group(1), m.group(2)) if m else ("", l1 or "")


def court_of(line2):
    m = re.search(r"(\S+?(?:高等裁判所|地方裁判所|家庭裁判所|簡易裁判所))", line2 or "")
    return m.group(1) if m else ""


def pdf_role(url, name):
    """判決PDFの末尾で、氏名の前が「裁判長裁判官」「裁判官」かを見る。見つからなければ None。"""
    from pdfminer.high_level import extract_text
    text = extract_text(io.BytesIO(get(url, binary=True)))
    flat = re.sub(r"\s+", "", text)
    flat = re.sub(r"-\d+-", "", flat)
    if not flat:
        return None, "本文なし"
    start = int(len(flat) * 0.5)   # 署名は本文の末尾。別紙が後ろに続く判決もあるので後半を見る
    for m in re.finditer(re.escape(name), flat):
        if m.start() < start:
            continue
        before = flat[max(0, m.start() - 8):m.start()]
        after = flat[m.end():m.end() + 1]
        if after == "の":       # 「裁判官○○の補足意見」のような引用
            continue
        if before.endswith("裁判長裁判官"):
            return "裁判長", "末尾に裁判長裁判官として記名"
        if before.endswith("裁判官") and not before.endswith("検察官"):
            return "裁判官", "末尾に裁判官として記名"
    return None, "末尾に裁判官としての記名なし"


def main():
    judges = json.load(open(JUDGES, encoding="utf-8"))
    targets = [j for j in judges if j.get("status") == "現職" and j.get("career")
               and any("判事補" in (c.get("event") or "") for c in j["career"])]
    if ONLY:
        targets = [j for j in targets if j["judgeId"] in ONLY]
    check, app = {}, {}
    today = datetime.date.today().isoformat()
    for j in targets:
        name = j["nameNormalized"]
        periods = career_periods(j["career"])
        scf = sc_from(j["career"]) or 99999999
        rows, total = search_rows(name)
        recs, items, excluded = [], [], 0
        for r in rows:
            court = court_of(r["line2"])
            if not court:          # 最高裁の判決（line2 に下級審の裁判所名だけがあるものは原審の表示）
                continue
            if "最高裁判所" in r["line2"]:
                continue
            d = ymd(r["line2"])
            no, case_name = split_line1(r["line1"])
            case_name = re.sub(r"[（(]原審[・･].*$", "", case_name).strip()   # 行政事件の一覧は事件名に原審が付く
            rec = {"id": r["id"], "date": d, "court": court, "no": no, "name": case_name, "decision": None}
            if d and d >= scf:
                rec["decision"] = "最高裁判事に就任した後の日付（引用とみなして除外）"
                excluded += 1
                recs.append(rec)
                continue
            y = d // 10000 if d else None
            sc = short_court(court)
            hit = [p for p in periods if y and p[0] <= y <= p[1] and sc in p[2]]
            if not hit:
                rec["decision"] = f"経歴の時期・勤務先と合わない（{sc}・{y}年）"
                recs.append(rec)
                continue
            role, why = (None, "PDFなし")
            if r["pdf"]:
                try:
                    role, why = pdf_role(r["pdf"], name)
                except Exception as e:
                    role, why = None, f"PDF読み取り失敗: {e}"
            if not role:
                rec["decision"] = why
                recs.append(rec)
                continue
            ci = hit[-1][3]   # 境目の年は後の経歴に寄せる（その年に着任した勤務先）
            rec["decision"] = f"採用（{why}）"
            rec["careerIndex"] = ci
            rec["role"] = role
            recs.append(rec)
            items.append({"careerIndex": ci, "id": r["id"], "detail": r["detail"], "date": d,
                          "court": court, "no": no, "name": case_name, "role": role})
        items.sort(key=lambda x: x["date"] or 0)
        check[j["judgeId"]] = {"name": name, "searchTotal": total, "rows": len(rows), "records": recs}
        app[j["judgeId"]] = {"checked": today, "items": items, "excluded": excluded}
        print(f"{name}: 検索 {total}件 → 下級審 {len(recs)}件 → 採用 {len(items)}件（就任後で除外 {excluded}件）", file=sys.stderr)
        for rec in recs:
            print(f"   {rec['date']} {rec['court']} {rec['no']} … {rec['decision']}", file=sys.stderr)
    if ONLY and os.path.exists(OUT_APP):   # 一部だけ調べたときは既存分を残す
        old = json.load(open(OUT_APP, encoding="utf-8"))
        old.update(app)
        app = old
    json.dump(check, open(OUT_CHECK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(app, open(OUT_APP, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
