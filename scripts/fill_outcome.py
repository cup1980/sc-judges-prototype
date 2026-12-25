#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fill_outcome.py  (v1, 2026-12-02)

判例の「結果」（棄却・破棄差戻など）が空の判例について、判決文の主文から結果を補う。

背景:
  結果は裁判所の一覧ページの語（scraper_stage1 の RESULT_RE）から取っている。
  一部破棄・免訴・原判決変更などは一覧に結果の語がなく、約1,600件が空のままだった。
  サイトでは空の判例が「× —」（棄却の見た目）で表示されていた（外部レビュー 2026-12-02。97313 など）。

やること:
  主文を取り出し（訴訟費用の文は除く）、結果の種類を決める。
    一部破棄 … 「原判決中…部分を破棄」や、破棄と「その余の上告を棄却」が並ぶもの
    破棄差戻 / 破棄移送 / 破棄自判 … 全部を破棄したもの（自判には免訴・公訴棄却を含む）
    原判決変更 / 原決定取消 / 原判決取消 / 懲戒 / 手続終了 / 却下 / 棄却
  主文の各項は shubun として残し、判例ページの冒頭に出す（複数の請求で結論が違う事件のため）。

使い方:
  MODE=text python scripts/fill_outcome.py   … 本文インデックスにある判例だけ（ネット不要）
  MODE=pdf  python scripts/fill_outcome.py   … 残りをPDFから（Actions の fill-outcome で実行）
  DRY_RUN=1 で書き込まずに件数と例だけ表示。FORCE_IDS=97313,97225 で作り直し。LIMIT で1回の上限。

出力: data/outcome_fill.json  { 判例ID: {"outcome": 種類 or null, "shubun": [項, …], "src": "text"|"pdf", "override": true（任意）} }
      build_app_data.py が、結果が空の判例にだけ使う。

一覧の結果が主文と食い違う判例（2026-12-24〜）:
  裁判所の一覧ページの「結果」そのものが誤っていることがある（例: 56622 は一覧が「棄却」、主文は「原判決を破棄する」）。
  FORCE_IDS に、一覧に結果がある判例を指定すると override を付けて保存し、主文から決めた結果を優先する。
  一部破棄を一覧が「破棄自判」「破棄差戻」としているだけの違いは多数あるので、一括では使わない。
"""
import gzip
import io
import json
import os
import re
import sys
import time
import unicodedata

DETAIL_JSON = "data/opinions_detail.json"
TEXT_INDEX = "data/text_index.jsonl.gz"
OUT_JSON = "data/outcome_fill.json"
PDF_BASE = os.environ.get("PDF_BASE", "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-")
MODE = os.environ.get("MODE", "text")
DRY_RUN = os.environ.get("DRY_RUN") == "1"
LIMIT = int(os.environ.get("LIMIT", "2000"))
SLEEP = float(os.environ.get("SLEEP", "1.0"))
FORCE = {x.strip() for x in os.environ.get("FORCE_IDS", "").split(",") if x.strip()}


def norm(t):
    t = unicodedata.normalize("NFKC", t or "")
    t = re.sub(r"-\s*\d+\s*-", "", t)      # ページ番号「- 1 -」
    return re.sub(r"\s+", "", t)


def extract_shubun(text):
    """主文の各文（訴訟費用の文を除く）を返す。見つからなければ []"""
    t = norm(text)
    # 主文の終わり＝「。」の直後に「理由」などの見出しが来るところ（主文中の「…を理由とする」では切らない）
    m = re.search(r"主文(.{4,1500}?。)(?=理由|事実及び理由|事実|\(裁判長|$)", t)
    if not m:
        return []
    body = m.group(1).replace(",", "、")
    # 文に分ける（かっこの中の「。」では切らない）
    sents, buf, depth = [], "", 0
    for ch in body:
        buf += ch
        if ch in "(（「":
            depth += 1
        elif ch in ")）」" and depth:
            depth -= 1
        elif ch == "。" and depth == 0:
            sents.append(buf)
            buf = ""
    if buf.strip():
        sents.append(buf)
    out = []
    for s in sents:
        if re.search(r"(?:訴訟|上告|控訴|抗告|申立て?|再審)?(?:の)?(?:総)?費用", s) and "負担" in s:
            continue
        if re.search(r"未決勾留日数|本刑に算入|当審における訴訟費用", s):
            continue
        s = re.sub(r"^(\d{1,2})(?=[^\d年月日号条項])", r"\1 ", s)   # 「1原判決」→「1 原判決」
        out.append(s[:200])
    return out[:6]


def classify(lines):
    s = "".join(lines)
    if not s:
        return None
    if "破棄" in s:
        partial = re.search(r"(?:中|のうち)[^。]{0,120}?(?:部分|項)を破棄", s) or ("その余" in s and re.search(r"(?:上告|抗告)を棄却", s))
        if partial:
            return "一部破棄"
        if "差し戻" in s or "差戻" in s:
            return "破棄差戻"
        if re.search(r"移送(?!することなく)", s):   # 「移送することなく…した手続を破棄」は移送ではない（51761）
            return "破棄移送"
        return "破棄自判"
    if re.search(r"次のとおり変更", s):
        return "原判決変更"
    if "取り消" in s or "取消" in s:
        return "原決定取消" if "原決定" in s or "原々決定" in s else "原判決取消"
    if re.search(r"戒告|過料", s):
        return "懲戒"
    if "免訴" in s:
        return "免訴"
    if re.search(r"により終了", s):
        return "手続終了"
    if "却下" in s and "棄却" not in s:
        return "却下"
    if "棄却" in s:
        return "棄却"
    return None


def main():
    detail = json.load(open(DETAIL_JSON, encoding="utf-8"))
    out = json.load(open(OUT_JSON, encoding="utf-8")) if os.path.exists(OUT_JSON) else {}
    targets = [str(r["hanreiId"]) for r in detail
               if (not r.get("outcome") and str(r["hanreiId"]) not in out) or str(r["hanreiId"]) in FORCE]
    listed = {str(r["hanreiId"]): r.get("outcome") for r in detail}   # 裁判所の一覧の結果
    print(f"結果が空で未処理: {len(targets)}件（MODE={MODE}）", file=sys.stderr)

    texts = {}
    if MODE == "text":
        want = set(targets)
        with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
            for line in f:
                r = json.loads(line)
                if r["hanreiId"] in want:
                    texts[r["hanreiId"]] = r["text"]
        todo = [t for t in targets if t in texts]
    else:
        import requests
        from pdfminer.high_level import extract_text
        todo = targets[:LIMIT]

    done, none_ = 0, []
    for hid in todo:
        try:
            if MODE == "text":
                text, src = texts[hid], "text"
            else:
                r = requests.get(f"{PDF_BASE}{hid}.pdf", timeout=60,
                                 headers={"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"})
                r.raise_for_status()
                text, src = extract_text(io.BytesIO(r.content), maxpages=3), "pdf"
                time.sleep(SLEEP)
            lines = extract_shubun(text)
            kind = classify(lines)
            out[hid] = {"outcome": kind, "shubun": lines, "src": src}
            if kind and listed.get(hid) and listed[hid] != kind:   # 一覧の結果が主文と食い違う（FORCE_IDS で指定したときだけ来る）
                out[hid]["override"] = True
            done += 1
            if not kind:
                none_.append(hid)
        except Exception as e:
            print(f"  失敗 {hid}: {type(e).__name__} {str(e)[:80]}", file=sys.stderr)
    from collections import Counter
    print(f"処理 {done}件 / 種類を決められなかった {len(none_)}件", file=sys.stderr)
    print("  内訳:", Counter(out[h]["outcome"] for h in todo if h in out).most_common(), file=sys.stderr)
    if DRY_RUN:
        for h in todo[:8]:
            if h in out:
                print("  例", h, out[h]["outcome"], out[h]["shubun"][:2], file=sys.stderr)
        return
    json.dump(dict(sorted(out.items(), key=lambda kv: int(kv[0]))), open(OUT_JSON, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(f"{OUT_JSON} に保存（累計 {len(out)}件）", file=sys.stderr)


if __name__ == "__main__":
    main()
