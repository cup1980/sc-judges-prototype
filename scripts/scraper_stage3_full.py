#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
第3段（v11）：PDFから個別意見＋裁判官名簿を抽出する。
v11: P14 見出しが無く、「なお、裁判官Aの補足意見がある。」の直後に「私は、…」と本文が始まる書き方に対応
     （82708 千葉勝美・90502 戸倉三郎）。
v10: P13 見出しの「次の通りである」「左のとおりである」「次のごとくである」等に対応。
v9: 「共同意見／共同補足意見／共同反対意見」の見出しと結語に対応。
    結語の列挙で「…意見並びに裁判官C…」「…意見及び裁判官C…」と続く形も拾う。
v4からの変更点（残150件の3パターン対応）:
  - P5 連名の見出し：本文見出し「裁判官A、同B〔、同C〕の…意見は、次のとおりである」
      を連名対応にし、列挙された全員ぶんを本文集合に展開。
  - P5 連名の同調：「裁判官A、同Bは、裁判官Cの…意見に同調する」を全員ぶん記録。
  - P7 読点なしの見出し：古い判決の「は次のとおりである」（は直後の読点なし）に対応
      （読点を任意化）。
  - P6 ゴミ拾いの排除：結語の探索を「最初の個別意見見出しより前」だけに限定し、
      本文中の「○○裁判官にも，同旨の補足意見がある」等を結語と誤認しない。
      あわせて名前妥当性チェック（ひらがな/カタカナのみ・1文字を除外）を追加。
  - 連名見出しの個別意見は各裁判官ぶんのエントリを作り、jointWith に共著者を付す。
v6: PDF取得を自動リトライ化（ConnectTimeout等で落ちないよう指数バックオフ）。
v7: 古い判決の見出し癖に対応。
    P10 見出し内の改行/空白：「次⏎⏎のとおりである」「とおりで⏎ある」等を許容
        （TAIL を1文字ごとに空白許容で連結）。
    P9  ひらがな「つぎのとおりである」に対応。
    P8  意見と「は」の間の括弧注記「…意見（…）は、次のとおりである」を許容。
v8: P11 旧字/新字の混在を吸収（結語と本文で同一人物名の字体が違う件。
        例 奧野健一↔奥野健一）。ITAIJI に旧字体→新字体を追加。
    P12 「次のとおりである」の後ろの括弧注記
        「…意見は、次のとおりである（…追加意見がある。）。」を許容。
（v4までの確定事項）
  - needsReview = 結語が予告した集合 − 本文見出し集合 − 同調集合 が空でないとき true。
  - NAME_FIX で字形ずれ補正（泉治→泉徳治）。ITAIJI 変換。concurrences 出力。
入力 : data/opinions_list_stage1.json, data/judges.json
出力 : data/opinions_detail.json
分割実行: 既処理スキップ、1回 BATCH 件。環境変数: PDF_BASE / BATCH / SLEEP
実行前: pip install requests pdfminer.six
"""
import re, os, sys, json, io, time
import requests
from pdfminer.high_level import extract_text

PDF_BASE = os.environ.get("PDF_BASE", "https://cup1980.xsrv.jp/pdf/")
BATCH = int(os.environ.get("BATCH", "2000"))
SLEEP = float(os.environ.get("SLEEP", "0.1"))
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}
RETRIES = int(os.environ.get("RETRIES", "4"))

LIST_JSON = "data/opinions_list_stage1.json"
JUDGES_JSON = "data/judges.json"
OUT_JSON = "data/opinions_detail.json"

# 意見タイプ語（内部に空白/改行が割り込んでも一致するよう \s* を許容）
# v9: 「共同意見」「共同補足意見」「共同反対意見」に対応（令和8年ごろからの書き方。
#     例「裁判官A、同B及び同Cの共同意見は、次のとおりである。」）。
#     種別は「共同」を外した形（意見／補足意見／反対意見）にそろえ、連名であることは
#     jointWith で表す（「反対意見あり」の判定などが種別の完全一致を見ているため）。
TYPE = r"(?:共\s*同\s*)?(?:追\s*加\s*)?(?:反\s*対|補\s*足)?\s*意\s*見"
# 名前：の/読点/句点を含まない（空白・改行は名前内に許容し、後で norm_name で除去）
NAME = r"[^、。，の]{1,20}?"
# 名前リスト「A、同B、同C」
NAMELIST = NAME + r"(?:\s*[、，]\s*同\s*" + NAME + r")*"
def _ws(t):  # 各文字の間に \s* を挟み、改行/空白で割れても一致させる
    return r"\s*".join(re.escape(c) for c in t)
# P13（v10）: 古い判決の「次の通りである」「左のとおりである」「次のごとくである」「次の如くである」
#   「次のとおり。」（である無し）「次のとおりてある」（誤植）も見出しとして拾う。
#   以前は取りこぼし、直前の意見の本文に後ろの意見がつながっていた（砂川事件の石坂修一裁判官など44件）。
TAIL = (r"(?:次|つ\s*ぎ|左)\s*の\s*(?:" + _ws("とおり") + r"|" + _ws("通り") + r"|" + _ws("ごとく") + r"|" + _ws("如く") + r")"
        r"\s*(?:" + _ws("である") + r"|" + _ws("てある") + r")?")

# 本文の見出し「裁判官〔A、同B…〕の△△意見は〔、〕次のとおりである。」
#   ※ 読点(は の直後)は任意（古い判決は読点なし）
HEADING_RE = re.compile(
    r"裁判官\s*(" + NAMELIST + r")\s*の\s*(" + TYPE + r")\s*"
    r"(?:[（(][^）)]*[）)]\s*)?"           # 意見と「は」の間の括弧注記（任意）
    r"は[、，]?\s*" + TAIL +
    r"\s*(?:[（(][^）)]*[）)]\s*)?"          # 「とおりである」後ろの括弧注記（任意・P12）
    r"[。．]")

# 結語の列挙形「裁判官〔A、同B…〕の〔各〕…意見」
#   …意見の直後が「があ(る/った)」/「、裁判官」/「。」のいずれか
CLAUSE_RE = re.compile(
    r"裁判官\s*(" + NAMELIST + r")\s*の\s*(?:各\s*)?(" + TYPE + r")"
    r"(?=\s*(?:があ|[、，]\s*裁判官|(?:並\s*び\s*に|及\s*び)\s*裁判官|[。．]))")

# P14（v11）: 見出しの文が無く、予告「裁判官Aの補足意見がある。」の直後に「私は、…」と本文が始まるもの。
#   予告の文をそのまま見出しとして扱う。
HEADLESS_RE = re.compile(
    r"裁判官\s*(" + NAME + r")\s*の\s*(" + TYPE + r")\s*が\s*あ\s*る\s*[。．]\s*(?=私\s*は\s*[、，])")

# 同調「裁判官〔A、同B…〕は、裁判官Cの〔右／上記／前記〕…意見〔中…〕に同調する」
#   「上記」「前記」は令和の判決で使われる（97313「裁判官宮川美津子は、裁判官三浦守の上記追加意見に同調する」）
CONCUR_RE = re.compile(
    r"裁判官\s*(" + NAMELIST + r")\s*は[、，]\s*裁判官\s*(" + NAME + r")\s*の\s*(?:(?:右|上\s*記|前\s*記)\s*)?"
    r"(" + TYPE + r")(?:[^。．]{0,20})?に\s*同\s*調\s*する")

UNANIMOUS_RE = re.compile(r"裁判官全員一致の意見")
PANEL_RE = re.compile(r"[（(]\s*裁\s*判\s*長\s*裁\s*判\s*官(.+?)[）)]", re.S)

ITAIJI = str.maketrans({
    "邉":"辺","邊":"辺","惠":"恵","眞":"真","槇":"槙","德":"徳",
    # P11: 旧字体→新字体（人名で混在しやすいもの）
    "奧":"奥","郞":"郎","顯":"顕","﨑":"崎","濱":"浜","澤":"沢","齋":"斎","齊":"斉",
    "廣":"広","髙":"高","圓":"円","國":"国","莊":"荘","黑":"黒","對":"対","萬":"万",
    "與":"与","縣":"県","來":"来","瀨":"瀬","瀧":"滝","龜":"亀","寶":"宝","鐵":"鉄",
    "學":"学","廳":"庁","樂":"楽","拔":"抜","盜":"盗","顏":"顔","臺":"台","禮":"礼",
})

# PDF抽出で字形（外字）が位置ずれし名前から脱落する既知ケースの補正。
# 値は judges.json の正規表記。新たに見つかれば1行追加するだけ。
NAME_FIX = {"泉治": "泉徳治", "垂永克己": "垂水克己"}  # 垂永：判決文側の誤植（53506）

def normalize(text):
    return re.sub(r"-\s*\d+\s*-", "", text)

def norm_name(name):
    n = re.sub(r"\s+", "", name or "").translate(ITAIJI)  # 空白除去＋異体字吸収
    return NAME_FIX.get(n, n)

def canon_type(s):
    t = re.sub(r"\s+", "", s or "")
    return t[2:] if t.startswith("共同") else t

def is_valid_name(n):
    # 名前として不自然なゴミ（ひらがな/カタカナのみ・1文字・全員一致片）を除外
    if not n or len(n) < 2:
        return False
    if "全員" in n:
        return False
    if re.fullmatch(r"[ぁ-ん]+", n):
        return False
    if re.fullmatch(r"[ァ-ンー]+", n):
        return False
    # 日本人の氏名は概ね6字以内。長いものは文や連名の切り損ねなので弾く
    if len(n) > 6:
        return False
    # 文の断片が混ざったものを弾く
    if re.search(r"[。、，はをにがでとへよりまで]$", n):
        return False
    if any(w in n for w in ("退職", "関与", "意見", "裁判")):
        return False
    return True

# 氏名ブロックの前処理と分割
# 判決文の表記ゆれで氏名にゴミが混ざる。実データで確認できた例:
#   「斎藤悠輔同沢田竹治郎」        … 読点なしの「同」で連結
#   「入江俊郎及び同奥野健一」      … 「及び同」で連結
#   「山田瑞夫、」「門田実、」      … 末尾に読点
#   「横尾和子裁判判官井嶋一友」    … 「裁判官」の誤植で分割されない
#   「沢田竹治郎は、退職につき合議に関与しない」… 文がまるごと氏名に入る
NAME_SPLIT_RE = re.compile(r"[、，]\s*同\s*|及び\s*同\s*|及び\s*|\s*同\s*")
NAME_TAIL_RE = re.compile(r"(?:は|も|の)[、，].*$")   # 「〜は、退職につき…」を落とす
NAME_TRIM_RE = re.compile(r"^[\s、，]+|[\s、，。]+$")


def split_names(name_block):
    """「A、同B、同C」→ [A, B, C]（正規化＋妥当性フィルタ）"""
    block = name_block or ""
    block = block.replace("裁判判官", "裁判官")   # 誤植を先に直す
    block = block.replace("裁判官", "、同")        # 氏名の間に紛れた肩書を区切りに変える
    block = NAME_TAIL_RE.sub("", block)
    out = []
    for p in NAME_SPLIT_RE.split(block):
        nm = norm_name(NAME_TRIM_RE.sub("", p))
        if is_valid_name(nm):
            out.append(nm)
    return out

def extract_opinions(text):
    text = normalize(text)
    unanimous = bool(UNANIMOUS_RE.search(text))

    # 本文の見出し（連名対応）：(開始位置, [裁判官...], タイプ)
    heads = []
    for m in HEADING_RE.finditer(text):
        names = split_names(m.group(1))
        otype = canon_type(m.group(2))
        if names:
            heads.append((m.start(), names, otype))
    # 見出しの無い個別意見（P14）。同じ裁判官・種別の見出しがほかにあれば使わない
    have = {(j, t) for _, names, t in heads for j in names}
    for m in HEADLESS_RE.finditer(text):
        names = split_names(m.group(1))
        otype = canon_type(m.group(2))
        if names and not any((j, otype) in have for j in names):
            heads.append((m.start(), names, otype))
    heads.sort(key=lambda h: h[0])
    body_set = {(j, t) for _, names, t in heads for j in names}

    # 結語は「最初の個別意見見出しより前」だけを探索（本文中の言及をゴミ拾いしない）
    region_end = heads[0][0] if heads else len(text)
    conclusion = text[:region_end]
    expected = set()
    for m in CLAUSE_RE.finditer(conclusion):
        otype = canon_type(m.group(2))
        for nm in split_names(m.group(1)):
            expected.add((nm, otype))

    # 同調（連名対応・自前の本文を持たない）
    concurrences = []
    for m in CONCUR_RE.finditer(text):
        with_j = norm_name(m.group(2))
        otype = canon_type(m.group(3))
        for nm in split_names(m.group(1)):
            concurrences.append({"judge": nm, "withJudge": with_j, "opinionType": otype})
    concur_set = {(c["judge"], c["opinionType"]) for c in concurrences}

    # 本文ブロックの組み立て（連名は共著者を jointWith に）
    panel_m = PANEL_RE.search(text)
    panel_pos = panel_m.start() if panel_m else len(text)
    opinions = []
    for i, (pos, names, otype) in enumerate(heads):
        end = heads[i + 1][0] if i + 1 < len(heads) else (panel_pos if panel_pos > pos else len(text))
        blen = len(text[pos:end].strip())
        for nm in names:
            o = {"judge": nm, "opinionType": otype, "bodyLength": blen}
            if len(names) > 1:
                o["jointWith"] = [x for x in names if x != nm]
            opinions.append(o)

    # needsReview: 結語が予告したのに本文も同調も無いものがある場合だけ true
    missing = expected - body_set - concur_set
    needs_review = bool(missing)
    result = {"unanimous": unanimous, "individualOpinions": opinions,
              "concurrences": concurrences, "needsReview": needs_review}
    if needs_review:
        result["reviewReason"] = [{"judge": j, "opinionType": t} for j, t in sorted(missing)]
    return result

def extract_panel(text):
    text = normalize(text)
    m = PANEL_RE.search(text)
    if not m:
        return []
    block = re.sub(r"\s+", "", m.group(1))
    parts = re.split(r"裁判官", block)
    panel = []
    for i, p in enumerate(parts):
        name = p.strip()
        if name:
            panel.append({"name": name, "presiding": (i == 0)})
    return panel

def load_judges():
    if not os.path.exists(JUDGES_JSON):
        return {}, set()
    judges = json.load(open(JUDGES_JSON, encoding="utf-8"))
    jmap = {norm_name(j["name"]): j["judgeId"] for j in judges}
    active = {j["judgeId"] for j in judges if j.get("status") == "現職"}
    return jmap, active

def link_ids(items, jmap):
    for o in items:
        o["judgeId"] = jmap.get(norm_name(o.get("judge") or o.get("name")))
        if "withJudge" in o:
            o["withJudgeId"] = jmap.get(norm_name(o.get("withJudge")))
    return items

def fetch_pdf(url):
    # Xserverの一時不調（ConnectTimeout等）に備え指数バックオフで再試行
    last = None
    for i in range(RETRIES):
        try:
            r = requests.get(url, headers=HEADERS, timeout=60)
            r.raise_for_status()
            return r.content
        except Exception as e:
            last = e
            if i + 1 < RETRIES:
                time.sleep(3 * (i + 1))
    raise last

def main():
    src = json.load(open(LIST_JSON, encoding="utf-8"))
    jmap, active_ids = load_judges()
    done = {}
    if os.path.exists(OUT_JSON):
        for rec in json.load(open(OUT_JSON, encoding="utf-8")):
            done[rec["hanreiId"]] = rec
    todo = [r for r in src if r["hanreiId"] not in done]
    print(f"全{len(src)}件 / 済{len(done)}件 / 残{len(todo)}件 / 今回最大{BATCH}件", file=sys.stderr)
    processed = 0
    for rec in todo:
        if processed >= BATCH:
            break
        hid = rec["hanreiId"]
        url = f"{PDF_BASE}hanrei-pdf-{hid}.pdf"
        try:
            content = fetch_pdf(url)
            text = extract_text(io.BytesIO(content))
            result = extract_opinions(text)
            link_ids(result["individualOpinions"], jmap)
            link_ids(result["concurrences"], jmap)
            panel = extract_panel(text)
            link_ids(panel, jmap)
            panel_ids = {p["judgeId"] for p in panel if p["judgeId"]}
            out = dict(rec)
            out.update(result)
            out["panel"] = panel
            out["hasActiveJudge"] = bool(panel_ids & active_ids)
            out["pdfTextLength"] = len(text)
            done[hid] = out
        except Exception as e:
            print(f"  失敗 {hid}: {type(e).__name__} {str(e)[:80]}", file=sys.stderr)
            done[hid] = dict(rec, individualOpinions=[], concurrences=[], panel=[],
                             hasActiveJudge=False, needsReview=True,
                             extractError=f"{type(e).__name__}")
        processed += 1
        if processed % 200 == 0:
            print(f"  ...{processed}件処理", file=sys.stderr)
        time.sleep(SLEEP)
    allrecs = sorted(done.values(), key=lambda x: int(x["hanreiId"]))
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    json.dump(allrecs, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    remaining = len([r for r in src if r["hanreiId"] not in done])
    print(f"今回{processed}件 / 累計{len(done)}件 / 残り{remaining}件 を {OUT_JSON} に保存", file=sys.stderr)

if __name__ == "__main__":
    main()
