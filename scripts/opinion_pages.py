#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
opinion_pages.py  (v1, 2026-12-03)

判決PDFで、各個別意見の書き出し（「裁判官○○の反対意見は，次のとおりである。」）がある頁を探す。
判例ページの個別意見から「原文で読む（PDF・○頁）」へ進めるようにするため（外部レビュー 2026-12-02 の改善10）。

対象: 個別意見のある判例（opinions_detail.json の individualOpinions があるもの）で、まだ調べていないもの。
出力: data/opinion_pages.json
  { 判例ID: {"total": 総頁数, "heads": [{"names": ["宮崎裕子", "宇賀克也"], "type": "反対意見", "page": 12}, …]} }
  build_app_data.py が individualOpinions の各項目に page を付ける（氏名と種類で突き合わせる）。

使い方（PDFを取りに行くので Actions の opinion-pages で実行。毎日の更新でも新着分を処理する）:
  python scripts/opinion_pages.py
  DRY_RUN=1 で書き込まずに例を表示。FORCE_IDS=90412,95548 で作り直し。LIMIT で1回の上限。SLEEP で間隔（秒）。
"""
import io
import json
import os
import re
import sys
import time
import unicodedata

DETAIL_JSON = "data/opinions_detail.json"
OUT_JSON = "data/opinion_pages.json"
PDF_BASE = os.environ.get("PDF_BASE", "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-")
DRY_RUN = os.environ.get("DRY_RUN") == "1"
LIMIT = int(os.environ.get("LIMIT", "1000"))
SLEEP = float(os.environ.get("SLEEP", "1.0"))
FORCE = {x.strip() for x in os.environ.get("FORCE_IDS", "").split(",") if x.strip()}

# 「裁判官宮崎裕子，同宇賀克也の反対意見は，次のとおりである」など（空白・改行は除いてから探す）
# 昭和の判決は書き方が揺れる（「つぎのとおり」「次の通り」「左のとおり」、
# 「裁判官○○の上告趣意第二点についての補足意見は」、「○○の反対意見は、前掲大法廷判決…と同一であるから」）
_TYPE = r"((?:追加|共同)?(?:補足意見|反対意見|少数意見|意見))"
_QUAL = r"(?:[^。]{0,40}?(?:について|に関する|に対する)の?)?"
_TAIL = r"は[,、]?(?:(?:次|つぎ|左)の(?:とおり|通り)|(?:最高裁|前記|前掲|本判決|当裁判所))"
HEAD_RE = re.compile(
    r"裁判官((?:[^。のは()]{2,12}?)(?:[,、・](?:同|裁判官)?[^。のは()]{2,12}?){0,14})の" + _QUAL + _TYPE + _TAIL
)
# 「千種裁判官の補足意見は、次のとおりである」（姓だけ）
SURNAME_RE = re.compile(r"。([^。、,のは裁判]{1,4})裁判官の" + _QUAL + _TYPE + _TAIL)


def norm(t):
    t = unicodedata.normalize("NFKC", t or "")
    t = re.sub(r"\s+", "", t)
    return re.sub(r"-\d{1,3}-", "", t)   # 頁番号「- 24 -」（氏名の途中に入ることがある）


def page_texts(pdf_bytes):
    from pdfminer.high_level import extract_pages
    from pdfminer.layout import LAParams, LTChar, LTContainer, LTTextContainer

    # 2024年ごろの判決PDFには、本文が図形（Form XObject）の中に入っているものがある。
    # 頁の直下だけを見ると0字になるため、図形の中も読む（all_texts と再帰）
    def text_of(el):
        if isinstance(el, (LTTextContainer, LTChar)):
            return el.get_text()
        if isinstance(el, LTContainer):
            return "".join(text_of(c) for c in el)
        return ""

    return [text_of(page) for page in extract_pages(io.BytesIO(pdf_bytes), laparams=LAParams(all_texts=True))]


def find_heads(pages):
    """各頁の文字をつなげて見出しを探し、見出しが始まる頁（1始まり）を返す"""
    full, starts = "", []
    for t in pages:
        starts.append(len(full))
        full += norm(t)
    heads = []
    page_of = lambda pos: max(i for i, s in enumerate(starts) if s <= pos) + 1
    for m in HEAD_RE.finditer(full):
        # 「平木正洋及び同中村愼」「斎藤悠輔同沢田竹治郎」も分ける
        names = [re.sub(r"^(?:同|裁判官)", "", x) for x in re.split(r"[,、・]|及び|(?<=.)同", m.group(1))]
        names = [x for x in names if x]
        heads.append({"names": names, "type": m.group(2), "page": page_of(m.start())})
    for m in SURNAME_RE.finditer(full):
        # 姓だけの見出し。build_app_data.py は姓の前方一致で突き合わせる
        heads.append({"names": [m.group(1)], "type": m.group(2), "page": page_of(m.start() + 1), "surname": True})
    heads.sort(key=lambda h: h["page"])
    return heads


def main():
    import requests
    detail = json.load(open(DETAIL_JSON, encoding="utf-8"))
    out = json.load(open(OUT_JSON, encoding="utf-8")) if os.path.exists(OUT_JSON) else {}
    targets = [str(r["hanreiId"]) for r in detail
               if r.get("individualOpinions") and (str(r["hanreiId"]) not in out or str(r["hanreiId"]) in FORCE)]
    targets.sort(key=int, reverse=True)   # 新しい判例から
    print(f"未処理 {len(targets)}件（今回の上限 {LIMIT}件）", file=sys.stderr)
    done, nohead = 0, []
    for hid in targets[:LIMIT]:
        try:
            r = requests.get(f"{PDF_BASE}{hid}.pdf", timeout=60,
                             headers={"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"})
            r.raise_for_status()
            pages = page_texts(r.content)
            heads = find_heads(pages)
            out[hid] = {"total": len(pages), "heads": heads}
            done += 1
            if not heads:
                nohead.append(hid)
            if DRY_RUN and done <= 8:
                print("  例", hid, len(pages), "頁", heads[:3], file=sys.stderr)
            if DRY_RUN and not heads:
                # 見出しが取れない原因を調べるため、文字数と「意見」の前後を出す
                full = norm("".join(pages))
                i = full.find("意見は")
                print(f"  見出しなし {hid}: {len(pages)}頁 {len(full)}字 / "
                      f"{full[max(0, i - 40):i + 20] if i >= 0 else full[:80]!r}", file=sys.stderr)
        except Exception as e:
            print(f"  失敗 {hid}: {type(e).__name__} {str(e)[:80]}", file=sys.stderr)
        time.sleep(SLEEP)
    print(f"処理 {done}件 / 見出しが見つからない {len(nohead)}件 {nohead[:10]}", file=sys.stderr)
    if DRY_RUN:
        return
    json.dump(dict(sorted(out.items(), key=lambda kv: int(kv[0]))), open(OUT_JSON, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(f"{OUT_JSON} に保存（累計 {len(out)}件）", file=sys.stderr)


if __name__ == "__main__":
    main()
