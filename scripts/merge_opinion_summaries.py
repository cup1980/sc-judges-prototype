#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
merge_opinion_summaries.py

意見ごとの要約（opinion_summaries.json）を、フロントが読む判例シャードに統合する。

背景:
  判例詳細の個別意見チップは、これまで裁判官名と種別しか持っていなかった。
  同じ「補足意見」でも多数意見を強く批判するものと過去意見の引用だけのものがあり、
  種別バッジだけでは中身が伝わらない。チップを開いたときに読めるよう、
  各意見に headline / summary / stance を持たせる。

入力: public/data/opinion_summaries.json
      public/app-data/cases/*.json
      public/app-data/meta.json
出力: public/app-data/cases/*.json（individualOpinions[] に要約を追記）

判例シャードの individualOpinions は [{judge, opinionType, judgeId}] の形。
ここに headline / summary / headlineEasy / summaryEasy / stance /
substantive / bodyLength を足す。氏名は異体字ゆれがあるため正規化して突き合わせる。

連名の共同意見（例: 夫婦別姓大法廷決定の深山・岡村・長嶺3判事の補足意見）は、
判決文に本文が1つしか無いため同じ要約が人数分並んでしまう。
bodyLength と種別が一致するものを1件にまとめ、judges[] に連名を保持する。

使い方:
  DRY_RUN=1 python scripts/merge_opinion_summaries.py   件数確認のみ
  python scripts/merge_opinion_summaries.py             書き込み
"""
import glob
import json
import os
import re
import sys

SUMMARIES = "public/data/opinion_summaries.json"
META = "public/app-data/meta.json"
SHARD_DIR = "public/app-data/cases"
DRY_RUN = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")

ITAIJI = str.maketrans({
    "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳",
    "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢",
    "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国",
    "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県",
    "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄",
    "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔",
    "臺": "台", "禮": "礼", "ッ": "ツ",
    # 判例シャードは fix_judge_names.py の対象外のため旧字体のまま残っている。
    # 要約側は名簿に合わせて修復済みなので、ここで両方向を新字体に寄せて突き合わせる。
    "團": "団", "壽": "寿", "讓": "譲", "巖": "巌", "滿": "満", "淺": "浅",
    "藝": "芸", "亞": "亜", "假": "仮", "區": "区", "澁": "渋", "曾": "曽",
    "都": "都",
})

FIELDS = ("headline", "summary", "headlineEasy", "summaryEasy",
          "stance", "substantive", "bodyLength")


def norm(s):
    return re.sub(r"\s+", "", s or "").translate(ITAIJI)


def main():
    if not os.path.exists(SUMMARIES):
        sys.exit(f"{SUMMARIES} がありません。")

    src = json.load(open(SUMMARIES, encoding="utf-8"))
    # {判例ID: {正規化氏名: 要約}} に組み替える
    by_case = {}
    for key, v in src.items():
        if v.get("error"):
            continue
        hid = v.get("hanreiId") or key.split(":")[0]
        by_case.setdefault(hid, {})[norm(v.get("judge"))] = v
    print(f"要約: {len(src)}件 / 判例 {len(by_case)}件")

    shards = sorted(glob.glob(os.path.join(SHARD_DIR, "*.json")))
    if not shards:
        sys.exit(f"{SHARD_DIR} にシャードがありません。")

    merged = missing = touched_files = 0
    no_match = []
    grouped_hits = [0]   # 連名としてまとめた件数

    for path in shards:
        data = json.load(open(path, encoding="utf-8"))
        changed = False
        for hid, rec in data.items():
            ops = rec.get("individualOpinions") or []
            if not ops:
                continue
            pool = by_case.get(hid)
            if not pool:
                missing += len(ops)
                continue
            for op in ops:
                s = pool.get(norm(op.get("judge")))
                if not s:
                    missing += 1
                    no_match.append((hid, op.get("judge")))
                    continue
                for f in FIELDS:
                    if s.get(f) is not None:
                        op[f] = s[f]
                merged += 1
                changed = True

            # 連名の意見をまとめる。
            # 共同意見は判決文に1つしか本文が無いため、参加judge全員に同じ本文が
            # 割り当てられ、同じ内容の要約が人数分並んでしまう。
            # bodyLength と種別が一致するものを1件に畳み、judges[] に連名を持たせる。
            newops, groups = [], {}
            for op in ops:
                bl = op.get("bodyLength")
                gk = (bl, op.get("opinionType")) if bl else None
                if gk and gk in groups:
                    g = groups[gk]
                    g.setdefault("judges", [{"name": g.get("judge"),
                                             "judgeId": g.get("judgeId")}])
                    g["judges"].append({"name": op.get("judge"),
                                        "judgeId": op.get("judgeId")})
                    grouped_hits[0] += 1
                    changed = True
                    continue
                if gk:
                    groups[gk] = op
                newops.append(op)
            if len(newops) != len(ops):
                rec["individualOpinions"] = newops
        if changed:
            touched_files += 1
            if not DRY_RUN:
                json.dump(data, open(path, "w", encoding="utf-8"),
                          ensure_ascii=False, separators=(",", ":"))

    print(f"要約を付与できた意見 : {merged}")
    print(f"連名としてまとめた件数: {grouped_hits[0]}")
    print(f"要約が見つからない意見: {missing}")
    if no_match:
        print("  （例）")
        for hid, j in no_match[:10]:
            print(f"    {hid} {j}")
    if DRY_RUN:
        print(f"\nDRY_RUN のため書き込みませんでした（対象 {touched_files}ファイル）")
    else:
        print(f"\n{touched_files}ファイルを更新しました。")


if __name__ == "__main__":
    main()
