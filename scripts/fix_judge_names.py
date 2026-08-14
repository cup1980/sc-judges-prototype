#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fix_judge_names.py

opinions_detail.json / opinion_bodies.json / opinion_summaries.json に残る
判事名の欠字を、判事名簿（judges.json）と突き合わせて修復する。

背景:
  PDFからのテキスト抽出時に、字形によっては文字が1つ落ちることがある
  （例: 「泉德治」→「泉治」、「垂水克己」→「垂永克己」）。
  第3段は NAME_FIX で個別に補正しているが、その追加より前に生成された
  レコードは既処理としてスキップされるため直らないまま残る。
  ここでは名簿を正解として、機械的に照合・修復する。

照合の考え方:
  1. 名簿にそのまま存在すれば正しい名前とみなす（何もしない）
  2. 抽出された名前が名簿の名前の「部分列」なら、欠字とみなして補正
     （泉治 は 泉徳治 の部分列。1文字だけ落ちた場合を確実に拾う）
  3. 同じ長さで1文字だけ違うものも候補にする（垂永克己 → 垂水克己）
  候補が複数ある場合は補正せず、要確認として報告する。

使い方:
  DRY_RUN=1 python scripts/fix_judge_names.py   確認のみ
  python scripts/fix_judge_names.py             実際に書き換え（.bakを残す）
"""
import json
import os
import re
import shutil
import sys

JUDGES = "public/data/judges.json"
TARGETS = [
    "public/data/opinions_detail.json",
    "public/data/opinion_bodies.json",
    "public/data/opinion_summaries.json",
]
DRY_RUN = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")

ITAIJI = str.maketrans({
    "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳",
    "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢",
    "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国",
    "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県",
    "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄",
    "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔",
    "臺": "台", "禮": "礼",
})


def norm(s):
    return re.sub(r"\s+", "", s or "").translate(ITAIJI)


def is_subsequence(short, long_):
    """short の文字が long_ に同じ順序で現れるか（欠字の検出）。"""
    it = iter(long_)
    return all(c in it for c in short)


def diff_one(a, b):
    """同じ長さで1文字だけ違うか。"""
    if len(a) != len(b):
        return False
    return sum(1 for x, y in zip(a, b) if x != y) == 1


def build_fixmap(roster, names):
    """{壊れた名前: 正しい名前} を作る。曖昧なものは除外して報告する。"""
    fixmap, ambiguous, unknown = {}, [], []
    for n in sorted(names):
        nn = norm(n)
        if nn in roster:
            continue
        cands = [r for r in roster
                 if len(nn) < len(r) and is_subsequence(nn, r)]
        if not cands:
            cands = [r for r in roster if diff_one(nn, r)]
        if len(cands) == 1:
            fixmap[n] = cands[0]
        elif len(cands) > 1:
            ambiguous.append((n, cands))
        else:
            unknown.append(n)
    return fixmap, ambiguous, unknown


def collect_names(path):
    if not os.path.exists(path):
        return set()
    data = json.load(open(path, encoding="utf-8"))
    out = set()
    if isinstance(data, list):          # opinions_detail.json
        for r in data:
            for o in r.get("individualOpinions", []) or []:
                out.add(o.get("judge") or "")
            for c in r.get("concurrences", []) or []:
                out.add(c.get("judge") or "")
                out.add(c.get("withJudge") or "")
    else:                               # bodies / summaries（辞書）
        for v in data.values():
            out.add(v.get("judge") or "")
    out.discard("")
    return out


def apply_fix(path, fixmap):
    if not os.path.exists(path) or not fixmap:
        return 0
    data = json.load(open(path, encoding="utf-8"))
    n = 0

    def fix(d, key):
        nonlocal n
        v = d.get(key)
        if v in fixmap:
            d[key] = fixmap[v]
            n += 1

    if isinstance(data, list):
        for r in data:
            for o in r.get("individualOpinions", []) or []:
                fix(o, "judge")
            for c in r.get("concurrences", []) or []:
                fix(c, "judge")
                fix(c, "withJudge")
    else:
        for v in data.values():
            fix(v, "judge")

    if n and not DRY_RUN:
        shutil.copy(path, path + ".bak")
        json.dump(data, open(path, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    return n


def main():
    if not os.path.exists(JUDGES):
        sys.exit(f"{JUDGES} がありません。")
    roster = {norm(j.get("nameNormalized") or j.get("name"))
              for j in json.load(open(JUDGES, encoding="utf-8"))}
    roster.discard("")
    print(f"名簿: {len(roster)}名")

    names = set()
    for p in TARGETS:
        names |= collect_names(p)
    print(f"データ中の判事名: {len(names)}種類")

    fixmap, ambiguous, unknown = build_fixmap(roster, names)

    print(f"\n修復対象: {len(fixmap)}種類")
    for k, v in fixmap.items():
        print(f"  {k} → {v}")
    if ambiguous:
        print(f"\n候補が複数のため見送り: {len(ambiguous)}種類")
        for k, c in ambiguous:
            print(f"  {k} → {c}")
    if unknown:
        print(f"\n名簿にない氏名（古い判事など。正しい可能性が高い）: {len(unknown)}種類")
        for k in unknown[:20]:
            print(f"  {k}")

    if not fixmap:
        print("\n修復対象がありません。")
        return

    print()
    total = 0
    for p in TARGETS:
        c = apply_fix(p, fixmap)
        total += c
        if c:
            print(f"{p}: {c}箇所を修正")
    if DRY_RUN:
        print(f"\nDRY_RUN のため書き込みませんでした（対象 {total}箇所）")
    else:
        print(f"\n合計 {total}箇所を修正しました（各ファイルに .bak を残しています）")


if __name__ == "__main__":
    main()
