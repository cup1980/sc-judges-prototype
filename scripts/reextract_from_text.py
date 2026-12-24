#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
reextract_from_text.py

保存済みの判決本文（data/text_index.jsonl.gz）から、個別意見をいまの第3段の抽出処理で取り直す。
PDFを取りに行かないのでXserverへの負荷も、AIの利用料もかからない。

対象（既定）:
  本文に「裁判官○○の補足意見（反対意見・意見）は、次のとおりである」があるのに
  individualOpinions が空の判例。古い版の第3段で処理されたまま残っていたもの。
  （2026-12-05 時点で355件。経産省トイレ判決 92191・参院選 89841/89842 など）

書き換えるもの（data/opinions_detail.json の該当レコードだけ）:
  individualOpinions / concurrences / unanimous / needsReview / reviewReason
  それ以外（panel・要約・事件名など）は触らない。
  data/opinion_manual.json に指定のある判例（見出しの書き方が特殊なもの）は、自動の抽出ではなくその指定を使い、
  opinionsEdited に理由を残す（2026-12-24）。

環境変数:
  IDS      判例IDをカンマ区切りで指定すると、その判例だけを取り直す（空なら上の既定の対象）
  DRY_RUN  1 なら書き換えずに件数と例を表示するだけ
  KEEP_OLD 1 なら、取り直しで出てこなかった既存の個別意見（裁判官＋種別）を残す。
           結語で予告されたが本文が見つからない意見（bodyLength 0）を古い版が持っていることがあるため。
           2026-12-12 見出し「次の通りである」等への対応（第3段 v10）で58件を取り直したときに使用。
その後:
  python scripts/fix_judge_names.py で欠字（渡恵理子→渡辺恵理子 など）を直し、
  build_app_data.py → merge_opinion_summaries.py → MODE=merge case_questions.py で app-data を作り直す。
  個別意見の要約は opinion-summaries ワークフロー（extract → submit → collect）。
"""
import gzip
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import opinion_manual as om  # noqa: E402
import scraper_stage3_full as s3  # noqa: E402

DETAIL = "data/opinions_detail.json"
TEXT = "data/text_index.jsonl.gz"
HEAD_RE = re.compile(r"裁判官\S{2,24}?の(補足意見|反対意見|意見)は[、，]?(?:次|つぎ|左)の(?:とおり|通り|ごとく|如く)")


def main():
    ids = {x.strip() for x in (os.environ.get("IDS") or "").split(",") if x.strip()}
    dry = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")
    keep_old = os.environ.get("KEEP_OLD", "").lower() in ("1", "true", "yes")
    detail = json.load(open(DETAIL, encoding="utf-8"))
    by_id = {r["hanreiId"]: r for r in detail}
    jmap, _ = s3.load_judges()
    manual = om.load()
    changed, empty, ops = [], [], 0
    for line in gzip.open(TEXT, "rt", encoding="utf-8"):
        row = json.loads(line)
        hid = row["hanreiId"]
        rec = by_id.get(hid)
        text = row.get("text") or ""
        if rec is None or not text:
            continue
        if ids:
            if hid not in ids:
                continue
        elif rec.get("individualOpinions") or not HEAD_RE.search(text):
            continue
        res = s3.extract_opinions(text)
        if hid in manual:   # 判決文を読んで手で指定した判例
            res["individualOpinions"] = om.opinions(manual[hid], s3.normalize(text))
            res["concurrences"] = [dict(c) for c in manual[hid].get("concurrences") or []]
            res["needsReview"] = False
            res.pop("reviewReason", None)
            rec["opinionsEdited"] = manual[hid]["reason"]
        if not res["individualOpinions"] and not res["concurrences"]:
            empty.append(hid)
            continue
        s3.link_ids(res["individualOpinions"], jmap)
        s3.link_ids(res["concurrences"], jmap)
        ops += len(res["individualOpinions"])
        changed.append(hid)
        if keep_old and hid not in manual:
            have = {(s3.norm_name(o.get("judge")), o.get("opinionType")) for o in res["individualOpinions"]}
            kept = [o for o in (rec.get("individualOpinions") or [])
                    if (s3.norm_name(o.get("judge")), o.get("opinionType")) not in have]
            res["individualOpinions"] = res["individualOpinions"] + kept
        if not dry:
            rec["individualOpinions"] = res["individualOpinions"]
            rec["concurrences"] = res["concurrences"]
            rec["unanimous"] = res["unanimous"]
            rec["needsReview"] = res["needsReview"]
            if res.get("reviewReason"):
                rec["reviewReason"] = res["reviewReason"]
            else:
                rec.pop("reviewReason", None)
    print(f"取り直し {len(changed)}件（個別意見 {ops}本）／本文から取れなかった {len(empty)}件 {empty[:10]}", file=sys.stderr)
    if changed[:5]:
        print("例: " + "、".join(changed[:5]), file=sys.stderr)
    if dry or not changed:
        return
    json.dump(detail, open(DETAIL, "w", encoding="utf-8"), ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
