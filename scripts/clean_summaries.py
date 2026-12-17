#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
clean_summaries.py  (v2, 2026-12-17)

AIの判決要約（第4段 aiSummary）から、要約を作ったときの作業メモのような文を取り除く。

背景:
  第4段の材料は判決文の一部だけのことがあり、AIが「提供された本文には個別意見の内容が
  含まれていない」「判決文には争点が書かれていません」のように、材料について述べる文を
  書いてしまうことがあった（外部レビュー 2026-12-02 の指摘。97035 など）。
  読者には意味がなく、個別意見があるのに「中身はない」と読めるなど誤解のもとになる。

やること:
  summary / summaryEasy / legalPoint / dissent の各文を見て、材料に言及する文を消す。
  「裁判官Xの反対意見があるが、提供された本文には…」のように前半に中身がある文は、
  「…が、」の手前で切って残す（「裁判官Xの反対意見がある。」）。
  消した文は data/clean_summaries_log.json に残す（元に戻せるように）。

使い方:
  python scripts/clean_summaries.py            # 下見（件数と例を表示。書き込まない）
  APPLY=1 python scripts/clean_summaries.py    # data/opinions_summary.json を書き換える

  他のスクリプトからは clean_text() / find_meta() を使う（第4段・作り直しの取り込み時の検査）。
"""
import json
import os
import re
import sys

SUMMARY_JSON = "data/opinions_summary.json"
LOG_JSON = "data/clean_summaries_log.json"
FIELDS = ("summary", "summaryEasy", "legalPoint", "dissent")

# 材料（AIに渡した本文）について述べる言い回し
_SRC = r"(?:判決文|決定文|判決本文|本文|資料|原文|テキスト)"  # 判決書は下級審の判決書を指す本来の文に出るので入れない
META_RE = re.compile(
    r"(?:提供|提示|抜粋|入力|添付|与え)された(?:判決)?(?:本文|資料|テキスト|情報|判決文|文書|範囲|部分|内容)"
    r"|本資料|本要約|ここでは(?:内容を)?(?:記載|要約)し(?:ない|ていない)"
    r"|(?:その(?:内容|論旨)|論旨|内容)は[^。]{0,15}?(?:要約|記載)(?:でき(?:ない|ません)|し(?:ない|ていない|ません))"
    r"|抽出(?:部分|範囲|情報|された)|要点の本文|判決要点には|判例情報欄|本文の記載と食い違"
    r"|(?:判決|決定)?(?:原文|全文)(?:で|の)確認(?:する)?(?:が|の)?必要"
    r"|(?:判決文|本文)に明記されている"
    # 2026-12-17 追加：内部のデータ（判例情報・メタ情報）との照合や、原文確認の呼びかけを書いた文
    r"|判例情報|判決情報|事件情報|メタ情報|メタデータ|個別意見(?:の)?欄|個別意見[はが：:]\s*[「『]?なし"
    r"|(?:原文|原本|原典|原資料|判決原文)(?:で|の)確認|確認が必要である"
    r"|本文(?:抽出|抜粋)|要約(?:は|を)?(?:付さない|できない|しない)|ここでは(?:内容を)?(?:示さない|特定できない|要約できない)"
    r"|" + _SRC + r"(?:には|では|から(?:は)?|中に(?:は)?|上(?:は)?|に)[^。]{0,40}?"
    r"(?:書かれて(?:い)?(?:ない|いない|いません|おらず)|記載(?:が|は)?(?:ない|なく|ありません)|記載されて(?:いない|いません|おらず)"
    r"|含まれて(?:いない|おらず|いません)|読み取れ(?:ない|ません)|確認でき(?:ない|ません)|明らかで(?:ない|はない)"
    r"|(?:分|わ)か(?:らない|りません))"
    r"|" + _SRC + r"(?:に|には)[^。]{0,30}?旨(?:の|が)記載"
)
# 前半を残せる区切り（「…があるが、提供された本文には…」）
_CUT_RE = re.compile(r"(?:が|ものの|けれども|けれど)、")


def find_meta(text):
    """材料に言及する文があれば、その文のリストを返す"""
    if not isinstance(text, str):
        return []
    return [s for s in re.split(r"(?<=。)", text) if s and META_RE.search(s)]


def _fix_sentence(sent):
    """1文を直す。残せる前半（または後半）があればそれを返し、なければ空文字"""
    m = META_RE.search(sent)
    # 「判決文には…記載がなく、裁判官Aは…」のように、後半に中身がある文は後半を残す
    rest = re.match(r"[^。]{0,20}?(?:ず|なく|ないが|ないものの)、(.+)$", sent[m.end():])
    if rest and len(rest.group(1)) >= 15 and not META_RE.search(rest.group(1)):
        return rest.group(1).strip()
    pre = sent[: m.start()]
    cuts = list(_CUT_RE.finditer(pre))
    if cuts:
        head = pre[: cuts[-1].start()].strip()
        head = re.sub(r"^(?:ただし|なお|もっとも)、", "", head)
        if len(head) >= 8 and not META_RE.search(head + "。"):
            return head + "。"
    return ""


def clean_text(text):
    """(直した文, 消した文のリスト) を返す"""
    if not isinstance(text, str) or not text:
        return text, []
    out, removed = [], []
    for s in re.split(r"(?<=。)", text):
        if not s:
            continue
        if META_RE.search(s):
            fixed = _fix_sentence(s)
            removed.append(s)
            if fixed:
                out.append(fixed)
        else:
            out.append(s)
    return "".join(out).strip(), removed


def clean_ai_summary(d):
    """AIの要約（dict）の各欄から材料に言及する文を取り除いて返す（第4段・作り直しの取り込み時に使う）"""
    if isinstance(d, dict):
        for f in FIELDS:
            if isinstance(d.get(f), str):
                d[f], _ = clean_text(d[f])
    return d


def main():
    apply = os.environ.get("APPLY") == "1"
    recs = json.load(open(SUMMARY_JSON, encoding="utf-8"))
    log = json.load(open(LOG_JSON, encoding="utf-8")) if os.path.exists(LOG_JSON) else {}
    n_case, n_sent, examples = 0, 0, []
    for r in recs:
        a = r.get("aiSummary")
        if not isinstance(a, dict):
            continue
        hit = False
        for f in FIELDS:
            new, removed = clean_text(a.get(f))
            if not removed:
                continue
            hit = True
            n_sent += len(removed)
            if len(examples) < 12:
                examples.append((r["hanreiId"], f, removed[0], new[-60:] if new else "（空）"))
            if apply:
                log.setdefault(str(r["hanreiId"]), {}).setdefault(f, []).append({"removed": removed, "before": a.get(f)})
                a[f] = new
        if hit:
            n_case += 1
            if apply:
                a["cleaned"] = "2026-12-02"
    print(f"対象 {n_case}件・{n_sent}文", file=sys.stderr)
    for ex in examples:
        print("  ", ex, file=sys.stderr)
    if apply:
        json.dump(recs, open(SUMMARY_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        json.dump(log, open(LOG_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"{SUMMARY_JSON} を書き換え、消した文を {LOG_JSON} に記録しました", file=sys.stderr)


if __name__ == "__main__":
    main()
