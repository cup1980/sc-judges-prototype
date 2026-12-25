#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
opinion_summaries.py（第5段）

個別意見（反対意見・補足意見・意見）を1件ずつ要約する。

背景:
  第3段は各裁判官の意見の bodyLength を測っているが本文は保存していない。
  第4段の要約は判決全体を1件にまとめるため、「裁判官Aの反対意見がある」で
  終わってしまい、誰が何を言ったのかが読者に届いていなかった。
  同じ「補足意見」でも多数意見を強く批判するものと引用のみのものがあり、
  種別バッジだけでは中身が伝わらない。ここを埋める。

MODE=extract : text_index.jsonl.gz から各裁判官の意見本文を切り出す。
               → data/opinion_bodies.json
               （AI不要。何件正しく切り出せるか確認してから submit する）
MODE=submit  : 未要約の意見をバッチ投入。batch_id を保存。
               要約は一般向け(headline/summary)とやさしい版(headlineEasy/summaryEasy)を
               1回の呼び出しで両方生成する（同じ本文を2回投げるとコストが倍になるため）。
MODE=collect : 結果を取得して data/opinion_summaries.json にマージ。
MODE=direct  : 未要約の意見を、その場で1件ずつ要約して保存する（毎日の自動更新用）。
               バッチは半額だが結果が出るまで待つ必要があり、新着の数件を当日中に
               反映できない。件数が少ない日次更新ではこちらを使う。

入力: data/opinions_detail.json  （誰がどの種別の意見を書いたか）
      data/text_index.jsonl.gz   （判決本文。build_text_index.py の出力）
      data/opinion_manual.json   （見出しが特殊で、手で切り分けを指定した判例。opinion_manual.py）
出力: data/opinion_bodies.json    （意見ごとの本文）
      data/opinion_summaries.json （意見ごとの要約）
      data/opinion_batch_state.json（batch_id。第4段とは別ファイル）

環境変数:
  MODE        extract / submit / collect（必須）
  TEST_LIMIT  submitで投入する最大件数（0=未処理全部。試すときは 20 など）
  MODEL       既定 claude-sonnet-5-6（2026-12-25 変更。旧 claude-sonnet-5-5）
  REGEN_MODEL submit用。指定したモデルで作った要約だけを作り直す（例 claude-sonnet-4-6）。
              手で直した要約（edited）は対象外。新しい要約ができるまで元の要約は残す
  MIN_BODY    これ未満の意見は要約せず「引用のみ」と記録（既定 200字）
実行前: pip install anthropic
"""
import gzip
import json
import os
import re
import sys
import time

import anthropic

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import opinion_manual as om  # noqa: E402

DETAIL_JSON = "data/opinions_detail.json"
TEXT_INDEX = "data/text_index.jsonl.gz"
BODIES_JSON = "data/opinion_bodies.json"
OUT_JSON = "data/opinion_summaries.json"
STATE_JSON = "data/opinion_batch_state.json"
DEBUG_JSON = "data/opinion_extract_debug.json"

MODEL = os.environ.get("MODEL", "claude-sonnet-5-6")
REGEN_MODEL = os.environ.get("REGEN_MODEL", "").strip()
MAX_TOKENS = 6000         # 5.6 は考える過程（thinking）も出力の上限に含まれるため余裕を持たせる


def response_text(msg):
    """応答の text ブロックだけを連結する（先頭が text 以外のブロックでも落ちないように）。"""
    return "".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text")
# 2026-12-12: 200字未満を一律「過去の自分の意見の引用」としていたが、他の裁判官の意見への同調や
# 短いが本件固有の論述もあり誤りが出たため、60字未満だけに絞り、その場合も本文をそのまま載せる。
MIN_BODY = int(os.environ.get("MIN_BODY", "60"))
MAX_BODY = 20000          # 極端に長い意見はこの文字数で切る（コスト保険）

# ── 意見見出しの検出 ─────────────────────────────────────────────
# 判決文の見出し表現には次のような幅がある。
#   「裁判官○○の反対意見は、次のとおりである。」            （現代の標準形）
#   「裁判官○○，同××の反対意見は，次のとおりである。」      （連名。昭和期に多い）
#   「裁判官○○の少数意見は次のとおりである。」               （古い表記）
#   「…意見は、次の通りである。」「左のとおりである」「次のごとくである」（昭和期。2026-12-12 追加）
# 連名は第3段側も「○○及び同××」の形で1レコードにまとめているため、
# 本文側では各氏名に展開して両方から引けるようにする。
# 「各」は7名連名などの見出しに付く（「…同天野武一の各補足意見」）
# 氏名の途中にページ番号（「- 24 -」）が挟まることがある（例: 97313「同阿多博 - 24 - 文の共同意見」）。
# 1か所までは氏名の一部として許し、split_names で取り除く。
PAGE = r"\s*-\s*\d+\s*-\s*"
NAME = r"(?:[^、。，．\s]{2,8}|[^、。，．\s-]{1,7}" + PAGE + r"[^、。，．\s-]{1,7})"
# 連名の最後は「及び同」でつながることがある（「A、同B及び同Cの共同意見」）
NAMES = NAME + r"(?:\s*(?:[，、]|及び)\s*同\s*" + NAME + r")*"
# 「共同意見」「共同補足意見」「共同反対意見」も見出しとして拾う（種別は第3段の値を使う）
OTYPE = r"(?:共同)?(?:追加)?(?:反対|補足|少数)?意見"
# 「…の反対意見（裁判官Aについては、後記のような追加反対意見がある。）は、次のとおり」の
# ように、種別と「は」の間に括弧書きが入ることがある。
HEAD_RE = re.compile(
    r"裁判官\s*(" + NAMES + r")\s*の\s*各?\s*(" + OTYPE + r")"
    r"\s*(?:[（(][^）)]{0,120}[）)])?\s*は[，、]?\s*(?:次|つぎ|左)\s*の\s*(?:とおり|通り|ごとく|如く)\s*(?:で|て|[。．])"
)
# 判決末尾の予告文。「なお、裁判官○○の補足意見がある。」等。
# 本文見出しではないため、ここを拾うと本物の見出しを取り逃がす。
NOTICE_RE = re.compile(
    r"裁判官\s*" + NAMES + r"\s*の\s*各?\s*" + OTYPE +
    r"(?:\s*(?:が|は)?\s*(?:ある|あるほか|による))"
)
# 見出しの文が無く、予告「裁判官○○の補足意見がある。」の直後に「私は、…」と本文が始まるもの
# （82708 千葉勝美・90502 戸倉三郎）。予告の文を見出しとして扱う。第3段の HEADLESS_RE と同じ。
HEADLESS_RE = re.compile(
    r"裁判官\s*(" + NAME + r")\s*の\s*(" + OTYPE + r")\s*がある\s*[。．]\s*(?=私は[，、])")
# 連名の氏名を個々に分解する
NAME_SPLIT_RE = re.compile(r"[，、]\s*同\s*|及び\s*同\s*|及び")
# 末尾の裁判体表示。ここより後ろは意見本文ではない
PANEL_RE = re.compile(r"[（(]\s*裁判長裁判官")

SYSTEM = (
    "あなたは最高裁判所の判例を一般読者向けに解説する編集者です。"
    "同じ内容を、一般向けとやさしい版の2つの難易度で書き分けます。"
    "裁判官が書いた個別意見を読み、その裁判官が何を主張したのかを正確に伝えます。"
    "判決文にない事実を補ってはいけません。断定できない部分は書かないでください。"
    "特定の政治的立場に寄らず、その裁判官の論旨を中立に要約してください。"
    "年は元号で書いてください（西暦に直したり、併記したりしない）。"
    "「この文面からは分からない」のように、渡された材料や書かれていないことには触れないでください。"
)

PROMPT = """次は最高裁判決に付された個別意見の全文です。この裁判官が何を主張したかを要約してください。

【事件名】{caseName}
【裁判年月日】{date}
【判決の結果】{outcome}
【この意見を書いた裁判官】{judge}
【意見の種別】{opinionType}

【意見の全文】
{body}

以下のJSONだけを出力してください。前置き・後書き・コードブロックは不要です。

{{
  "headline": "この意見の核心を20字以内で。体言止め。例「機械的な処分の加重は裁量を超える」",
  "summary": "150〜250字。だ・である調。体言止めにせず、主語のある文で書く。何を問題とし、どう論じ、どういう結論に至ったかを具体的に。抽象論で終わらせない。",
  "headlineEasy": "同じ核心を、法律用語を使わず20字以内で。例「同じ違反でも罰が重くなりすぎるのはおかしい」",
  "summaryEasy": "150〜250字。です・ます調。中学生にも分かる言葉で。法律用語は避けるか、使うなら一言添える（例「上告（＝最高裁に不服を申し立てること）」）。何が問題で、この裁判官がどう考えたかを、身近な言葉で説明する。事実は変えない。",
  "stance": "多数意見との関係。次のいずれか1つ: 結論に反対 / 結論は同じだが理由が異なる / 多数意見を補強 / 運用や立法への注文 / 過去意見の引用のみ",
  "substantive": true または false（本件固有の論述があれば true、他の意見や過去の判決の引用・同調だけなら false）
}}

注意: 意見が他の裁判官の意見への同調や引用、過去の判決での意見の引用だけで成り立っている場合は、誰の（どの判決の）どの意見を引用・同調しているのかを書いてください。自分の過去の意見なのか他の裁判官の意見なのかを取り違えないこと。その場合の stance は、引用・同調した意見と多数意見との関係で選びます（例：反対意見に同調しているなら「結論に反対」）。自分の過去の意見の引用だけのときは「過去意見の引用のみ」。"""


def short_record(v):
    """本文がごく短い意見（MIN_BODY 未満）。AIに投げず、見出しを除いた本文をそのまま載せる。"""
    body = re.sub(r"\s*-\s*\d+\s*-\s*", "", v.get("body") or "")
    body = re.sub(r"\s+", "", body)
    body = re.sub(r"^裁判官.{0,80}?意見は[、，]?(?:次|つぎ|左)の(?:とおり|通り|ごとく|如く)(?:である|てある)?[。．]", "", body)
    quote = f"意見の全文は「{body}」です。" if body else "本件固有の論述はほとんどありません。"
    return dict(
        {k: v[k] for k in ("hanreiId", "judge", "judgeId", "opinionType")},
        headline="短い意見",
        summary=quote,
        headlineEasy="短い意見",
        summaryEasy=quote,
        stance="",
        substantive=False,
        bodyLength=v["bodyLength"],
    )


def base_of(v):
    """要約レコードに引き継ぐ項目（本文の側から写す）。matchBodyLength は同じ裁判官の2本目以降だけにある。"""
    return {k: v[k] for k in ("hanreiId", "judge", "judgeId", "opinionType", "bodyLength", "matchBodyLength") if k in v}


def record_of(base, d, model):
    """AIの出力を保存用のレコードにする。"""
    return dict(base,
                headline=(d.get("headline") or "")[:40],
                summary=d.get("summary") or "",
                headlineEasy=(d.get("headlineEasy") or "")[:40],
                summaryEasy=d.get("summaryEasy") or "",
                stance=d.get("stance") or "",
                substantive=bool(d.get("substantive", True)),
                model=model)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ── extract ──────────────────────────────────────────────────────────

def load_text_index():
    idx = {}
    if not os.path.exists(TEXT_INDEX):
        sys.exit(f"{TEXT_INDEX} がありません。build_text_index.py を先に実行してください。")
    with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            o = json.loads(line)
            if o.get("chars", 0) > 0:
                idx[o["hanreiId"]] = o["text"]
    return idx


def split_names(s):
    """「入江俊郎，同奥野健一」「入江俊郎及び同奥野健一」→ ['入江俊郎','奥野健一']"""
    s = re.sub(PAGE, "", s or "")
    parts = [p.strip() for p in NAME_SPLIT_RE.split(s) if p.strip()]
    return parts or [s.strip()]


def split_opinions(text):
    """判決本文を意見ごとに切り分ける。[(judge, opinionType, body), ...]
    連名の見出しは各氏名に展開し、同じ本文を割り当てる。
    """
    # 予告文（「なお、裁判官○○の補足意見がある。」）の位置を控えて除外する
    notices = {m.start() for m in NOTICE_RE.finditer(text)}
    heads = [(m.start(), m.group(1), m.group(2)) for m in HEAD_RE.finditer(text)
             if m.start() not in notices]
    named = {n for _, raw, _ in heads for n in split_names(raw)}
    heads += [(m.start(), m.group(1), m.group(2)) for m in HEADLESS_RE.finditer(text)
              if m.group(1) not in named]
    heads.sort(key=lambda h: h[0])
    if not heads:
        return []
    pm = PANEL_RE.search(text)
    pend = pm.start() if pm and pm.start() > heads[0][0] else len(text)
    out = []
    for i, (pos, raw, otype) in enumerate(heads):
        end = heads[i + 1][0] if i + 1 < len(heads) else pend
        body = text[pos:end].strip()[:MAX_BODY]
        names = split_names(raw)
        for nm in names:
            out.append((nm, otype, body))
        if len(names) > 1:      # 連名そのものの表記でも引けるようにする
            out.append(("".join(names), otype, body))
    return out


# 異体字の吸収。第3段の出力と判決本文で字体が違うことがある
# （例: 泉徳治 / 泉德治、渡辺恵理子 / 渡邉惠理子、沖野真已 / 沖野眞已）。
# App.jsx の normJ と同じ対応表。
ITAIJI = {
    "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳",
    "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢",
    "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国",
    "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県",
    "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄",
    "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔",
    "臺": "台", "禮": "礼",
    # 2026-12-05 追加：名簿と判決文で字体が違い、本文を切り出せなかったもの（團藤重光／団藤重光など）
    "團": "団", "淺": "浅", "讓": "譲", "滿": "満", "壽": "寿",
}
ITAIJI_RE = re.compile("[" + "".join(ITAIJI) + "]")


def norm(s):
    """空白除去＋異体字の正規化。氏名の突き合わせは必ずこれを通す。"""
    s = re.sub(r"\s+", "", s or "")
    return ITAIJI_RE.sub(lambda m: ITAIJI[m.group(0)], s)


def is_additional(otype):
    """「追加意見」「追加反対意見」「追加補足意見」か。"""
    return "追加" in (otype or "")


def body_key(hid, name_key, otype):
    """意見のキー。通常は「判例ID:氏名」。追加意見は同じ裁判官の本来の意見と
    衝突しないよう「判例ID:氏名:追加」にする（以前は上書きされて片方が消えていた）。"""
    k = f"{hid}:{name_key}"
    return k + ":追加" if is_additional(otype) else k


def context_of(text, judge, width=70):
    """診断用。その裁判官名が本文のどう書かれているかを抜き出す。"""
    i = text.find(norm(judge)[:4]) if judge else -1
    if i < 0:
        for m in re.finditer(r"意見は[，、]?\s*次のとおり", text):
            return text[max(0, m.start() - width):m.start() + 20]
        return ""
    return text[max(0, i - 20):i + width]


def add_manual(bodies, rec, spec, text):
    """opinion_manual.json の指定で本文を切り分けて bodies に足す。足した件数を返す。
    同じ裁判官の2本目以降は「…@本文の長さ」のキーにし、matchBodyLength で第3段の長さと突き合わせる。"""
    hid, n = rec["hanreiId"], 0
    ops = list(rec["individualOpinions"])
    parts = [(nm, o, body) for o, body in om.cut(spec, text) for nm in o["judges"]]
    if len(parts) != len(ops) or any(norm(nm) != norm(op["judge"]) or o["type"] != op["opinionType"]
                                     for (nm, o, _), op in zip(parts, ops)):
        sys.exit(f"{hid}: opinion_manual.json と opinions_detail.json が合いません"
                 f"（先に IDS={hid} python scripts/reextract_from_text.py）")
    for (nm, o, body), op in zip(parts, ops):
        key = body_key(hid, norm(nm), o["type"])
        v = {"hanreiId": hid, "judge": op.get("judge"), "judgeId": op.get("judgeId"),
             "opinionType": op.get("opinionType"), "caseName": rec.get("caseName"),
             "date": rec.get("date"), "outcome": rec.get("outcome"),
             "bodyLength": len(body[:MAX_BODY]), "body": body[:MAX_BODY]}
        if key in bodies:
            key += f"@{op['bodyLength']}"
            v["matchBodyLength"] = op["bodyLength"]
        bodies[key] = v
        n += 1
    return n


def extract():
    detail = json.load(open(DETAIL_JSON, encoding="utf-8"))
    idx = load_text_index()
    log(f"本文インデックス {len(idx)}件")

    targets = [r for r in detail if r.get("individualOpinions")]
    log(f"個別意見を持つ判例 {len(targets)}件")

    bodies, unmatched = {}, []
    stats = {"matched": 0, "unmatched": 0, "no_text": 0, "no_head": 0}
    manual = om.load()

    for rec in targets:
        hid = rec["hanreiId"]
        text = idx.get(hid)
        if not text:
            stats["no_text"] += 1
            continue
        if hid in manual:   # 手で切り分けを指定した判例（自動の見出しは使わない）
            stats["matched"] += add_manual(bodies, rec, manual[hid], text)
            continue
        found = split_opinions(text)
        if not found:
            stats["no_head"] += 1
            for op in rec["individualOpinions"]:
                stats["unmatched"] += 1
                unmatched.append({"hanreiId": hid, "date": rec.get("date"),
                                  "judge": op.get("judge"), "reason": "見出しなし",
                                  "context": context_of(text, op.get("judge"))})
            continue
        # 第3段が把握している意見と、本文から切り出した意見を氏名で突き合わせる
        by_name = {}
        for name, otype, body in found:
            by_name.setdefault(norm(name), []).append((otype, body))

        for op in rec["individualOpinions"]:
            key = norm(op.get("judge"))
            cand = by_name.get(key)
            if not cand:
                # 第3段側が連名（「A及び同B」）の場合は個々の氏名でも引いてみる
                for nm in split_names(op.get("judge")):
                    cand = by_name.get(norm(nm))
                    if cand:
                        key = norm(nm)
                        break
            if not cand:
                # 本文側が連名でまとめられている場合、その中に含まれるかで引く
                for k, v in by_name.items():
                    if key and key in k:
                        cand, key = v, k
                        break
            if not cand and key:
                # 本文側でPDFの外字が1文字落ちている場合（渡辺恵理子 → 渡惠理子 など）。
                # 本文の名前が名簿の名前から1文字だけ欠けた形で、候補が1つに決まるときだけ拾う
                hits = [(k, v) for k, v in by_name.items()
                        if len(k) == len(key) - 1 and any(key[:i] + key[i + 1:] == k for i in range(len(key)))]
                if len(hits) == 1:
                    cand = hits[0][1]   # キーは名簿側の名前のまま（シャードの氏名と合わせる）
            if not cand:
                stats["unmatched"] += 1
                unmatched.append({"hanreiId": hid, "date": rec.get("date"),
                                  "judge": op.get("judge"), "reason": "氏名不一致",
                                  "context": context_of(text, op.get("judge"))})
                continue
            # 同じ裁判官が「共同意見」と「追加意見」のように2本書いていることがある。
            # 種別（追加か否か）が合う本文を優先して取る（97313 で取り違えていた）。
            add = is_additional(op.get("opinionType"))
            # 合うものが無ければ取らない（追加意見の本文を本来の意見の要約に使わない）。
            i = next((k for k, (ot, _) in enumerate(cand) if is_additional(ot) == add), None)
            if i is None:
                stats["unmatched"] += 1
                unmatched.append({"hanreiId": hid, "date": rec.get("date"),
                                  "judge": op.get("judge"), "reason": "種別不一致",
                                  "context": context_of(text, op.get("judge"))})
                continue
            otype, body = cand.pop(i)
            bodies[body_key(hid, key, op.get("opinionType"))] = {
                "hanreiId": hid,
                "judge": op.get("judge"),
                "judgeId": op.get("judgeId"),
                "opinionType": op.get("opinionType") or otype,
                "caseName": rec.get("caseName"),
                "date": rec.get("date"),
                "outcome": rec.get("outcome"),
                "bodyLength": len(body),
                "body": body,
            }
            stats["matched"] += 1

    os.makedirs(os.path.dirname(BODIES_JSON), exist_ok=True)
    json.dump(bodies, open(BODIES_JSON, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    # 診断ファイル。どの表記で取りこぼしたかを見て正規表現を直すために使う
    if unmatched:
        json.dump(unmatched[:300], open(DEBUG_JSON, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)

    short = sum(1 for v in bodies.values() if v["bodyLength"] < MIN_BODY)
    total = sum(len(r["individualOpinions"]) for r in targets)
    log("-" * 46)
    log(f"意見の総数        : {total}")
    log(f"本文を切り出せた  : {stats['matched']}  ({stats['matched']/max(total,1)*100:.1f}%)")
    log(f"  うち{MIN_BODY}字未満 : {short}（引用のみとして扱い、要約しない）")
    log(f"氏名が一致しない  : {stats['unmatched']}")
    log(f"本文インデックスなし: {stats['no_text']}件の判例")
    log(f"見出しが見つからない: {stats['no_head']}件の判例")
    log(f"→ {BODIES_JSON} に保存（要約対象 {stats['matched'] - short}件）")
    if unmatched:
        log(f"→ {DEBUG_JSON} に取りこぼしの実例を保存")
        log("--- 取りこぼしの例（先頭8件）---")
        for u in unmatched[:8]:
            log(f"  {u['date']} {u['judge']} [{u['reason']}]")
            log(f"    …{u['context'][:80]}…")


# ── submit ───────────────────────────────────────────────────────────

def load_done():
    if os.path.exists(OUT_JSON):
        return json.load(open(OUT_JSON, encoding="utf-8"))
    return {}


def submit(client):
    if not os.path.exists(BODIES_JSON):
        sys.exit(f"{BODIES_JSON} がありません。先に MODE=extract を実行してください。")
    # 未回収のバッチが残っているのに次を投入すると、前の結果を取り損ねる
    if os.path.exists(STATE_JSON):
        st = json.load(open(STATE_JSON, encoding="utf-8"))
        if st.get("collected") is False:
            sys.exit(f"未回収のバッチ {st.get('batch_id')} があります。先に MODE=collect を実行してください。")
    bodies = json.load(open(BODIES_JSON, encoding="utf-8"))
    done = load_done()
    if REGEN_MODEL:
        submit_regen(client, bodies, done)
        return

    # やさしい版が無いレコードは作り直す（v1で生成した分が該当）。
    # RESUMMARIZE=1 を指定すると、要約済みでも全部やり直す。
    force = os.environ.get("RESUMMARIZE", "").lower() in ("1", "true", "yes")
    if force:
        stale = [k for k, v in done.items() if not v.get("edited")]  # 手で直した要約（edited）は残す
    else:
        stale = [k for k, v in done.items()
                 if not v.get("error") and not v.get("summaryEasy")]
    if stale:
        log(f"やさしい版が無いレコード {len(stale)}件を作り直します")
        for k in stale:
            done.pop(k, None)
    # 本文の切り出しが変わった意見（見出しの取りこぼしを直したあとなど）も作り直す。手で直した要約（edited）は残す。
    changed = [k for k, v in bodies.items()
               if k in done and not done[k].get("error") and not done[k].get("edited")
               and done[k].get("bodyLength") != v["bodyLength"]]
    if changed:
        log(f"本文の長さが変わったレコード {len(changed)}件を作り直します")
        for k in changed:
            done.pop(k, None)

    todo = []
    for key, v in bodies.items():
        if key in done:
            continue
        if v["bodyLength"] < MIN_BODY:
            # 短すぎるものはAIに投げず、その旨を記録して終わり
            done[key] = short_record(v)
            continue
        todo.append((key, v))

    # 連名の意見は同じ本文が人数分ある。代表の1件だけ投げ、collect で共著者にも同じ要約を入れる
    # （direct と同じ考え方。2026-12-24）。AIには連名の全員の氏名を渡す。
    first, coauthors = {}, {}
    for key, v in todo:
        sig = (v["hanreiId"], v["body"])
        if sig not in first:
            first[sig] = key
        coauthors.setdefault(first[sig], []).append(v.get("judge") or "")
    if len(first) < len(todo):
        log(f"連名をまとめて投入: {len(todo)}件 → {len(first)}件")
    todo = [(key, v) for key, v in todo if key in coauthors]

    limit = int(os.environ.get("TEST_LIMIT", "0"))
    if limit:
        todo = todo[:limit]
        log(f"TEST_LIMIT={limit} 試運転モード")

    json.dump(done, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    if not todo:
        print("投入対象がありません。")
        return

    send_batch(client, todo, coauthors)


def regen_targets(bodies, done):
    """REGEN_MODEL で作った要約のうち作り直すもの。[(代表のキー, 本文)] と {代表のキー: [同じ本文のキー]} を返す。
    連名で一部だけ別のモデルの要約になっているものは、カードの中でそろうようにまとめて作り直す。"""
    groups = {}
    for key, v in bodies.items():
        if key in done and v["bodyLength"] >= MIN_BODY:
            groups.setdefault((v["hanreiId"], v["body"]), []).append(key)
    todo, members = [], {}
    for keys in groups.values():
        keys = [k for k in keys if not done[k].get("edited")]
        if any(done[k].get("model") == REGEN_MODEL for k in keys):
            todo.append((keys[0], bodies[keys[0]]))
            members[keys[0]] = keys
    return todo, members


def submit_regen(client, bodies, done):
    todo, members = regen_targets(bodies, done)
    limit = int(os.environ.get("TEST_LIMIT", "0") or 0)
    if limit:
        todo = todo[:limit]
        log(f"TEST_LIMIT={limit} 試運転モード")
    log(f"{REGEN_MODEL} の要約を作り直す: {sum(len(members[k]) for k, _ in todo)}件（投入は{len(todo)}件）")
    if not todo:
        print("投入対象がありません。")
        return
    names = {k: [bodies[m].get("judge") or "" for m in members[k]] for k, _ in todo}
    send_batch(client, todo, names, regen={k: members[k] for k, _ in todo})


def send_batch(client, todo, coauthors, regen=None):
    # custom_id は英数字・ハイフン・アンダースコアのみ（^[a-zA-Z0-9_-]{1,64}$）。
    # キーは「判例ID:判事名」で日本語を含むため、連番を振って対応表をstateに持つ。
    reqs, keymap = [], {}
    for i, (key, v) in enumerate(todo):
        cid = f"o{i}"
        keymap[cid] = key
        names = coauthors[key]
        prompt = PROMPT.format(
            caseName=v.get("caseName") or "",
            date=v.get("date") or "",
            outcome=v.get("outcome") or "（記載なし）",
            judge="、".join(names) + ("（連名の意見）" if len(names) > 1 else ""),
            opinionType=v.get("opinionType") or "",
            body=v["body"],
        )
        reqs.append({
            "custom_id": cid,
            "params": {
                "model": MODEL,
                "max_tokens": MAX_TOKENS,
                "system": SYSTEM,
                "messages": [{"role": "user", "content": prompt}],
            },
        })

    batch = client.messages.batches.create(requests=reqs)
    state = {"batch_id": batch.id, "submitted": len(reqs), "model": MODEL, "collected": False, "keymap": keymap}
    if regen:
        state["regen"] = regen   # 作り直し。{代表のキー: [同じ要約を入れるキー]}
    json.dump(state,
              open(STATE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"投入完了: batch_id={batch.id} / {len(reqs)}件")
    print("→ 時間を置いてから MODE=collect を実行してください。")


# ── collect ──────────────────────────────────────────────────────────

def parse(text):
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip()).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise ValueError(f"JSON抽出失敗: {text[:100]}")
        return json.loads(m.group(0))


def collect(client):
    if not os.path.exists(STATE_JSON):
        sys.exit(f"{STATE_JSON} がありません。先に submit してください。")
    state = json.load(open(STATE_JSON, encoding="utf-8"))
    batch_id = state["batch_id"]
    keymap = state.get("keymap", {})
    model = state.get("model") or MODEL   # 投入したときのモデル
    regen = state.get("regen") or {}
    b = client.messages.batches.retrieve(batch_id)
    log(f"batch {batch_id} / status={b.processing_status} / {b.request_counts}")
    if b.processing_status != "ended":
        print("まだ処理中です。しばらく置いてから再実行してください。")
        return

    bodies = json.load(open(BODIES_JSON, encoding="utf-8"))
    done = load_done()
    ok = err = kept = 0

    for entry in client.messages.batches.results(batch_id):
        key = keymap.get(entry.custom_id)
        src = bodies.get(key) if key else None
        if not src:
            continue
        base = base_of(src)
        if key in regen:   # 作り直し：うまく読めなかったものは元の要約を残す
            try:
                d = parse(response_text(entry.result.message))
                if not all(d.get(f) for f in ("headline", "summary", "headlineEasy", "summaryEasy")):
                    raise ValueError("空の項目がある")
            except Exception as e:
                log(f"  元の要約を残す: {key}（{entry.result.type} {str(e)[:60]}）")
                kept += 1
                continue
            for k in regen[key]:
                if k not in bodies or bodies[k]["body"] != src["body"] or (done.get(k) or {}).get("edited"):
                    continue   # 投入後に本文が変わった・手で直した
                done[k] = record_of(base_of(bodies[k]), d, model)
            ok += 1
            continue
        if entry.result.type == "succeeded":
            try:
                d = parse(response_text(entry.result.message))
                done[key] = record_of(base, d, model)
                ok += 1
            except Exception as e:
                done[key] = dict(base, error=f"parse: {str(e)[:80]}")
                err += 1
        else:
            done[key] = dict(base, error=str(entry.result.type))
            err += 1

    # 連名の意見：代表の1件の要約を、同じ本文の共著者にも入れる（submit で投げなかった分）
    made = {(bodies[k]["hanreiId"], bodies[k]["body"]): done[k] for k in keymap.values()
            if k in bodies and k in done and not done[k].get("error")}
    copied = 0
    for k, v in bodies.items():
        same = made.get((v["hanreiId"], v["body"]))
        if k in done or not same:
            continue
        done[k] = base_of(v)
        done[k].update({x: same[x] for x in ("headline", "summary", "headlineEasy", "summaryEasy",
                                             "stance", "substantive", "model")})
        copied += 1
    if copied:
        log(f"連名の共著者に同じ要約を入れた意見: {copied}件")

    json.dump(done, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    remaining = sum(1 for k, v in bodies.items()
                    if k not in done and v["bodyLength"] >= MIN_BODY)
    state["collected"] = True
    json.dump(state, open(STATE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"取得完了: 成功{ok} / 失敗{err} / 元の要約を残した{kept} / 累計{len(done)} / 残り{remaining}")


# ── direct ───────────────────────────────────────────────────────────

def create_with_retry(client, **kw):
    """混雑・一時的な通信エラーのときだけ、間を置いて3回まで試す。"""
    retryable = tuple(getattr(anthropic, n) for n in
                      ("RateLimitError", "APIConnectionError", "InternalServerError")
                      if hasattr(anthropic, n))
    for i in range(3):
        try:
            return client.messages.create(**kw)
        except retryable as e:
            if i == 2:
                raise
            wait = 30 * (i + 1)
            log(f"  一時的なエラー（{type(e).__name__}）。{wait}秒待って再試行します")
            time.sleep(wait)


def direct(client):
    if not os.path.exists(BODIES_JSON):
        sys.exit(f"{BODIES_JSON} がありません。先に MODE=extract を実行してください。")
    bodies = json.load(open(BODIES_JSON, encoding="utf-8"))
    done = load_done()

    # 本文の切り出しが変わった意見は要約し直す。
    # 見出しの取りこぼしを直すと、直前の意見の本文（これまで次の意見まで含んでいた）が
    # 短くなる。古い要約は別の意見の内容が混ざっているので作り直す。
    stale = [k for k, v in bodies.items()
             if k in done and not done[k].get("error") and not done[k].get("edited")
             and done[k].get("bodyLength") != v["bodyLength"]]
    if len(stale) > 50:
        log(f"本文が変わった意見が{len(stale)}件あります。多すぎるため自動では作り直しません"
            "（切り出しの条件を変えた場合は、内容を確認してから RESUMMARIZE を使ってください）。")
    else:
        for k in stale:
            log(f"  本文が変わったため要約し直します: {k}")
            done.pop(k)

    todo = []
    for key, v in bodies.items():
        if key in done:
            continue
        if v["bodyLength"] < MIN_BODY:
            # 短すぎるものはAIに投げず、その旨を記録して終わり（submit と同じ扱い）
            done[key] = short_record(v)
            continue
        todo.append((key, v))

    limit = int(os.environ.get("TEST_LIMIT", "0") or 0)
    if limit:
        todo = todo[:limit]
    log(f"その場で要約する意見: {len(todo)}件")

    ok = err = 0
    made = {}   # (判例ID, 本文) → 要約。連名の共同意見は同じ本文が人数分あるので使い回す
    for key, v in todo:
        base = base_of(v)
        same = made.get((v["hanreiId"], v["body"]))
        if same:
            done[key] = dict(base, **same)
            ok += 1
            continue
        prompt = PROMPT.format(
            caseName=v.get("caseName") or "",
            date=v.get("date") or "",
            outcome=v.get("outcome") or "（記載なし）",
            judge=v.get("judge") or "",
            opinionType=v.get("opinionType") or "",
            body=v["body"],
        )
        try:
            msg = create_with_retry(client, model=MODEL, max_tokens=MAX_TOKENS, system=SYSTEM,
                                    messages=[{"role": "user", "content": prompt}])
        except Exception as e:
            # 通信・APIの失敗は記録しない（記録すると「済」扱いになり、翌日やり直されない）
            log(f"  失敗 {key}: {type(e).__name__} {str(e)[:100]}")
            err += 1
            continue
        try:
            d = parse(response_text(msg))
            done[key] = record_of(base, d, MODEL)
            made[(v["hanreiId"], v["body"])] = {
                k: done[key][k] for k in ("headline", "summary", "headlineEasy",
                                          "summaryEasy", "stance", "substantive", "model")}
            ok += 1
        except Exception as e:
            done[key] = dict(base, error=f"parse: {str(e)[:80]}")
            err += 1

    json.dump(done, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"要約完了: 成功{ok} / 失敗{err} / 累計{len(done)}")


def main():
    mode = os.environ.get("MODE", "").lower()
    if mode == "extract":
        extract()
        return
    client = anthropic.Anthropic()
    if mode == "submit":
        submit(client)
    elif mode == "collect":
        collect(client)
    elif mode == "direct":
        direct(client)
    else:
        sys.exit("MODE に extract / submit / collect / direct のいずれかを指定してください。")


if __name__ == "__main__":
    main()
