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

import glob

JUDGES = "public/data/judges.json"
SHARD_DIR = "public/app-data/cases"


def targets():
    """パイプラインの中間データと、フロントが読む判例シャードの両方を直す。
    シャードを外すと、要約との突き合わせや裁判官ページへのリンクが外れる。
    """
    t = [
        "public/data/opinions_detail.json",
        "public/data/opinion_bodies.json",
        "public/data/opinion_summaries.json",
    ]
    return t + sorted(glob.glob(os.path.join(SHARD_DIR, "*.json")))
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


# 連名や文の断片が氏名に入り込んだものを分解する（第3段 split_names と同じ考え方）
NAME_SPLIT_RE = re.compile(r"[、，]\s*同\s*|及び\s*同\s*|及び\s*|\s*同\s*")
NAME_TAIL_RE = re.compile(r"(?:は|も|の)[、，].*$")
NAME_TRIM_RE = re.compile(r"^[\s、，]+|[\s、，。]+$")


def norm(s):
    return re.sub(r"\s+", "", s or "").translate(ITAIJI)


def split_names(name_block):
    """「斎藤悠輔同沢田竹治郎」→ ['斎藤悠輔','沢田竹治郎']"""
    b = (name_block or "").replace("裁判判官", "裁判官").replace("裁判官", "、同")
    b = NAME_TAIL_RE.sub("", b)
    out = []
    for p in NAME_SPLIT_RE.split(b):
        n = NAME_TRIM_RE.sub("", p).strip()
        if n and len(n) >= 2 and len(n) <= 6:
            out.append(n)
    return out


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
        # 名簿にない古い判事でも、末尾の読点などの記号は落とす
        trimmed = NAME_TRIM_RE.sub("", n).strip()
        if trimmed != n and 2 <= len(trimmed) <= 6:
            fixmap[n] = trimmed
            continue
        # まず連名・文混入を分解してみる。全員が名簿にあれば先頭の氏名を採る
        parts = split_names(n)
        if len(parts) >= 2 and all(norm(x) in roster for x in parts):
            fixmap[n] = norm(parts[0])
            continue
        if len(parts) == 1 and norm(parts[0]) in roster and norm(parts[0]) != nn:
            fixmap[n] = norm(parts[0])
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


def is_case_record(v):
    """判例レコードか（意見要約レコードと区別する）。"""
    return isinstance(v, dict) and (
        "individualOpinions" in v or "panel" in v or "caseName" in v)


def iter_records(data):
    """ファイル形式の違いを吸収して判例レコードを返す。
    list  … opinions_detail.json
    dict  … 判例シャード（判例IDがキー）または 意見要約（判例ID:氏名がキー）
    """
    if isinstance(data, list):
        for r in data:
            yield "case", r
    else:
        for v in data.values():
            yield ("case" if is_case_record(v) else "opinion"), v


def collect_names(path):
    if not os.path.exists(path):
        return set()
    data = json.load(open(path, encoding="utf-8"))
    out = set()
    for kind, r in iter_records(data):
        if kind == "opinion":
            out.add(r.get("judge") or "")
            continue
        for o in r.get("individualOpinions", []) or []:
            out.add(o.get("judge") or "")
        for c in r.get("concurrences", []) or []:
            out.add(c.get("judge") or "")
            out.add(c.get("withJudge") or "")
        for pj in r.get("panel", []) or []:     # 裁判体も同じ表記ゆれを持つ
            out.add(pj.get("name") or "")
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

    for kind, r in iter_records(data):
        if kind == "opinion":
            fix(r, "judge")
            continue
        for o in r.get("individualOpinions", []) or []:
            fix(o, "judge")
        for c in r.get("concurrences", []) or []:
            fix(c, "judge")
            fix(c, "withJudge")
        for pj in r.get("panel", []) or []:
            fix(pj, "name")

    if n and not DRY_RUN:
        # シャードは容量を抑えるため圧縮形式で書き戻す（生成元と同じ）
        is_shard = path.startswith(SHARD_DIR)
        if not is_shard:
            shutil.copy(path, path + ".bak")
        with open(path, "w", encoding="utf-8") as f:
            if is_shard:
                json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            else:
                json.dump(data, f, ensure_ascii=False, indent=1)
    return n


def main():
    if not os.path.exists(JUDGES):
        sys.exit(f"{JUDGES} がありません。")
    roster = {norm(j.get("nameNormalized") or j.get("name"))
              for j in json.load(open(JUDGES, encoding="utf-8"))}
    roster.discard("")
    print(f"名簿: {len(roster)}名")

    tgts = targets()
    names = set()
    for p in tgts:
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
    total, shard_files, shard_hits = 0, 0, 0
    for p in tgts:
        c = apply_fix(p, fixmap)
        total += c
        if not c:
            continue
        if p.startswith(SHARD_DIR):
            shard_files += 1
            shard_hits += c
        else:
            print(f"{p}: {c}箇所を修正")
    if shard_files:
        print(f"{SHARD_DIR}/*.json: {shard_hits}箇所を修正（{shard_files}ファイル）")
    if DRY_RUN:
        print(f"\nDRY_RUN のため書き込みませんでした（対象 {total}箇所）")
    else:
        print(f"\n合計 {total}箇所を修正しました（各ファイルに .bak を残しています）")


if __name__ == "__main__":
    main()
