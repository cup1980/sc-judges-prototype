#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fill_outcome.py  (v2, 2026-12-25)

判例の「結果」（棄却・破棄差戻など）が空の判例について、判決文の主文から結果を補う。

背景:
  結果は裁判所の一覧ページの語（scraper_stage1 の RESULT_RE）から取っている。
  一部破棄・免訴・原判決変更などは一覧に結果の語がなく、約1,600件が空のままだった。
  サイトでは空の判例が「× —」（棄却の見た目）で表示されていた（外部レビュー 2026-12-02。97313 など）。

やること:
  主文を取り出し（訴訟費用の文は除く）、結果の種類を決める。
    一部破棄 … 「原判決中…部分を破棄」や、破棄と上告の棄却が並ぶもの（被告人Aの分は破棄、Bの上告は棄却、など）
    破棄差戻 / 破棄移送 / 破棄自判 … 全部を破棄したもの（自判には免訴・公訴棄却を含む）
    原判決変更 / 原決定取消 / 原判決取消 / 懲戒 / 手続終了 / 却下 / 棄却
    null … 移送・公訴棄却・費用の補償など、どれにも当てはまらないもの（画面では「主文のとおり」と主文を出す）
  主文の各項は shubun として残し、判例ページの冒頭に出す（複数の請求で結論が違う事件のため）。

v2（2026-12-25）で直した読み違い（HANDOFF 37章）:
  旧字の「破毀」、「左のとおり変更」、200字で切ってから種類を決めていたこと、費用や未決勾留日数の文ごと捨てていた破棄、
  請求の中身の「取消」を結論と読んでいたこと、文末に「。」の無い主文、「主…理文由」と抽出される見出し。
  読み取りを直したら、本文の控えがある判例を FORCE_IDS で全件作り直し、変わったものを1件ずつ主文と照らす。

使い方:
  MODE=text python scripts/fill_outcome.py   … 本文の控え（text_index と text_archive）にある判例だけ（ネット不要）
  MODE=pdf  python scripts/fill_outcome.py   … 残りをPDFから（Actions の fill-outcome で実行）
  DRY_RUN=1 で書き込まずに件数と例だけ表示。FORCE_IDS=97313,97225 で作り直し。LIMIT で1回の上限。

出力: data/outcome_fill.json  { 判例ID: {"outcome": 種類 or null, "shubun": [項, …], "src": "text"|"pdf"|"manual", "override": true（任意）} }
      build_app_data.py が、結果が空の判例と、override の付いた判例にだけ使う。

一覧の結果が主文と食い違う判例（2026-12-24〜）:
  裁判所の一覧ページの「結果」そのものが誤っていることがある（例: 56622 は一覧が「棄却」、主文は「原判決を破棄する」）。
  FORCE_IDS に、一覧に結果がある判例を指定すると override を付けて保存し、主文から決めた結果を優先する。
  一覧に「棄却」などとあっても、公訴棄却・保釈保証金の没取・判決の更正のように種類が無いものは、
  outcome を null のまま override を付ける（画面では「主文のとおり」と主文を出す。2026-12-25〜。50711 など）。
  主文の見出しが無い決定は手で書き、src を "manual" にする（77561）。manual は FORCE_IDS でも作り直さない。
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
TEXT_ARCHIVE = "data/text_archive.jsonl.gz"   # 点検用の本文（1999年までの小法廷）
OUT_JSON = "data/outcome_fill.json"
PDF_BASE = os.environ.get("PDF_BASE", "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-")
MODE = os.environ.get("MODE", "text")
DRY_RUN = os.environ.get("DRY_RUN") == "1"
LIMIT = int(os.environ.get("LIMIT", "2000"))
SLEEP = float(os.environ.get("SLEEP", "1.0"))
FORCE = {x.strip() for x in os.environ.get("FORCE_IDS", "").split(",") if x.strip()}
MAX_LINES, MAX_LINE = 6, 200   # 画面に出す主文の項数と、1文の長さ


def norm(t):
    t = unicodedata.normalize("NFKC", t or "")
    t = re.sub(r"-\s*\d+\s*-", "", t)      # ページ番号「- 1 -」
    t = re.sub(r"\(cid:\d+\)", "", t)      # PDFの抽出で文字にならなかったもの
    return re.sub(r"\s+", "", t)


# 日付と裁判所名（主文のあとに理由を書かず、すぐ日付と署名へ続く決定の終わりの目印）
SIGN = r"(?:昭和|平成|令和)[一二三四五六七八九〇十元\d]{1,4}年[^。]{2,10}日最高裁判所"


def extract_shubun(text):
    """主文の各文（訴訟費用の文を除く）を、切らずにすべて返す。見つからなければ []"""
    t = norm(text)
    # 主文の終わり＝「。」の直後に「理由」などの見出しが来るところ（主文中の「…を理由とする」では切らない）
    # 「主文のとおり決定する」「主文において」など、見出しでない「主文」からは始めない
    m = re.search(rf"主文(?!の(?:とおり|通り)|にお|によ|掲記|記載|中|第)(.{{4,1500}}?。)(?=○?理由|事実及び理由|事実|\(裁判長|{SIGN}|$)", t)
    if not m:   # 見出しが「主…理文由」と抽出される判決（平成18〜22年。37774 など）
        m = re.match(r"[^主]{0,10}主(.{4,3000}?。)理文由", t)
    if not m:   # 最後の文に「。」が無いもの（50917・60808 など）
        head = t[t.index("主文"):] if "主文" in t[:600] else ""
        m = re.match(rf"主文(?!の)(.{{4,5000}}?)(?=理由(?!と|に|が|を|の|は|、|中|及び|および|並びに|で)|{SIGN})", head)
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
        if not re.search(r"[ぁ-んァ-ヶ一-龠]", s):   # 「○」などの記号だけ
            continue
        # 費用の負担と、判決前の勾留日数を刑に算入する文は除く。ただし、その部分を破棄した文は結論なので残す（50580・63288）
        if not re.search(r"破\d*[棄毀]|取り?消", s):
            if re.search(r"(?:訴訟|上告|控訴|抗告|申立て?|再審)?(?:の)?(?:総)?費用", s) and "負担" in s:
                continue
            if re.search(r"未決勾留日数|本刑に算入|当審における訴訟費用", s):
                continue
        s = re.sub(r"^(\d{1,2})(?=[^\d年月日号条項])", r"\1 ", s)   # 「1原判決」→「1 原判決」
        out.append(s)
    return out


def for_page(lines):
    """画面に出す主文。長い文は中ほどを省き、結論の書かれている文の終わり（…部分を破棄する、など）を残す"""
    return [s if len(s) <= MAX_LINE else f"{s[:120]}…（中略）…{s[-70:]}" for s in lines[:MAX_LINES]]


def _flat(lines):
    """種類を決めるための主文。旧字の「破毀」、PDFの抽出で「破棄」の間に入った数字、かっこ書きと引用を取り除く"""
    s = re.sub(r"破\d*[棄毀]", "破棄", "".join(lines))
    prev = None
    while prev != s:   # 入れ子のかっこを内側から外す
        prev, s = s, re.sub(r"\([^()]*\)|「[^「」]*」", "", s)
    return s


# 上告・抗告そのものの棄却・却下（「被上告人の控訴を棄却」「上告人の請求を棄却」「附帯上告を棄却」は含めない）
APPEAL_LOST = re.compile(r"(?<!附帯)(?:上告(?!人|会社|審)|抗告(?!人))(?:の申立て?)?(?:は|を|について)?[^。]{0,45}?(?:棄却|却下)(?:する|し)")
# 「…を取り消す」という結論（「処分の取消請求に関する部分」「取消しを求める」のような請求の中身は含めない）
CANCEL = re.compile(r"を(?:いずれも)?取り?消(?:す|し(?=[、。]|本件|右|同|被|上告|相手))")


def classify(lines):
    """主文の全文（extract_shubun の戻り値）から結果の種類を決める。for_page で縮めたものを渡さない。
    文の結論（述語）だけを見る。決められないものは None（画面では「主文のとおり」と主文を出す）"""
    s = _flat(lines)
    if not s:
        return None
    if "破棄" in s:
        whole = re.search(r"(?:^|。)[一二三四五1-9 ]*原(?:判決|決定)を破棄", s)   # 高裁の判断を丸ごと破棄
        lost = APPEAL_LOST.search(s)
        if ((not whole and re.search(r"(?:中|のうち)[^。]{0,160}?(?:部分|項|もの)を(?:いずれも)?破棄", s))   # 原判決中…の部分を破棄
                or (lost and not whole)                                  # 被告人Aの分は破棄、Bの上告は棄却
                or (lost and re.search(r"その余|爾余", s))):              # 残りの上告は棄却
            return "一部破棄"
        if "差し戻" in s or "差戻" in s:
            return "破棄差戻"
        if re.search(r"に移送する(?!ことなく)", s):   # 「移送することなく…した手続を破棄」（51761）や「移送申立てを却下」（81339）は移送ではない
            return "破棄移送"
        return "破棄自判"
    if re.search(r"[次左]の(?:とおり|通り)変更する", s):
        return "原判決変更"
    if CANCEL.search(s):
        if re.search(r"原判決[^。]{0,40}?(?:中|のうち)[^。]{0,160}?(?:部分|項)を取り?消", s):   # 「破棄」と書いていない一部の取消し（57395・62703）
            return "一部破棄"
        if re.search(r"判決を取り?消", s):
            return "原判決取消"
        # 最高裁が自分の決定や勾留を取り消したもの（57932・60415）は、下級裁判所の決定の取消しではない
        return "原決定取消" if re.search(r"原|第[一1]|(?:高等|地方|家庭|簡易)裁判所", s) else None
    if re.search(r"戒告|過料", s):
        return "懲戒"
    if "免訴" in s:
        return "免訴"
    if re.search(r"により終了", s):
        return "手続終了"
    if re.search(r"適格を有する。|公訴を棄却", s):   # 原告適格だけを判断した大法廷判決（52414）、被告人の死亡などによる公訴棄却。上告の棄却ではない
        return None
    if "却下" in s and "棄却" not in s:
        return "却下"
    if "棄却" in s:
        return "棄却"
    return None


def main():
    detail = json.load(open(DETAIL_JSON, encoding="utf-8"))
    out = json.load(open(OUT_JSON, encoding="utf-8")) if os.path.exists(OUT_JSON) else {}
    targets = [str(r["hanreiId"]) for r in detail
               if ((not r.get("outcome") and str(r["hanreiId"]) not in out) or str(r["hanreiId"]) in FORCE)
               and (out.get(str(r["hanreiId"])) or {}).get("src") != "manual"]
    listed = {str(r["hanreiId"]): r.get("outcome") for r in detail}   # 裁判所の一覧の結果
    print(f"結果が空で未処理: {len(targets)}件（MODE={MODE}）", file=sys.stderr)

    texts = {}
    if MODE == "text":
        want = set(targets)
        for path in (TEXT_ARCHIVE, TEXT_INDEX):   # 両方にあれば TEXT_INDEX を使う
            if not os.path.exists(path):
                continue
            with gzip.open(path, "rt", encoding="utf-8") as f:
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
            out[hid] = {"outcome": kind, "shubun": for_page(lines), "src": src}
            if lines and listed.get(hid) and listed[hid] != kind:   # 一覧の結果が主文と食い違う（FORCE_IDS で指定したときだけ来る）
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
