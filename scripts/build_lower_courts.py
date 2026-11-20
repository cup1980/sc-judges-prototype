#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
data/lower_courts_check.json（check_lower_courts.py の結果）から、
サイト用の public/app-data/lower_courts.json を作る。

出力（最高裁の判例IDごとに、見つかった下級審判決を古い順に並べる）:
  { "95904": [
      {"role": "第一審", "court": "東京地方裁判所", "date": "令和5年9月28日",
       "caseNumber": "令和3(ワ)31529", "caseName": "…", "id": "92439", "dt": "7"},
      {"role": "控訴審", "court": "知的財産高等裁判所", ...}
  ] }
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "lower_courts_check.json")
OUT = os.path.join(ROOT, "public", "app-data", "lower_courts.json")

DATE_RE = re.compile(r"(?:明治|大正|昭和|平成|令和)(?:\d+|元)年\d+月\d+日")
COURT_RE = re.compile(r"(\S+?裁判所)(?:\s+(\S+支部))?")
CASE_RE = re.compile(r"^((?:明治|大正|昭和|平成|令和)(?:\d+|元)\([^)]+\)\d+)\s*(.*)$")


def appeal_role(case_no):
    """高裁側の事件番号の符号から、その判決の位置づけを決める。"""
    m = re.search(r"\(([^)]+)\)", case_no or "")
    code = m.group(1) if m else ""
    if code == "行ケ":
        return "第一審"  # 選挙無効・審決取消などは高裁が第一審
    if code.startswith("ラ"):
        return "抗告審"
    return "控訴審"


def entry(hit, role):
    line1 = re.sub(r"\s+", " ", hit.get("line1") or "").strip()
    line2 = re.sub(r"\s+", " ", hit.get("line2") or "").strip()
    m = CASE_RE.match(line1)
    case_no, case_name = (m.group(1), m.group(2)) if m else (line1, "")
    case_name = re.sub(r"\s*[（(](?:原審|ただし).*$", "", case_name)
    d = DATE_RE.search(line2)
    rest = line2[d.end():] if d else line2
    c = COURT_RE.search(rest)
    court = (c.group(1) + (" " + c.group(2) if c.group(2) else "")) if c else ""
    return {"role": role, "court": court, "date": d.group(0) if d else "",
            "caseNumber": case_no, "caseName": case_name,
            "id": hit["id"], "dt": hit["detailType"]}


def main():
    rows = json.load(open(SRC, encoding="utf-8"))
    out = {}
    for r in rows:
        items = []
        if r.get("first"):
            items.append(entry(r["first"], "第一審"))
        if r.get("appeal"):
            items.append(entry(r["appeal"], appeal_role(r.get("genshinCaseNumber"))))
        if items:
            out[r["id"]] = items
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"下級審判決あり {len(out)}件 → {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    main()
