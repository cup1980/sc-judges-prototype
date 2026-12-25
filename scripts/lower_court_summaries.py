#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
lower_court_summaries.py

判例ページの「この事件の下級審の判決」に出す、下級審判決の要約を作る。
1件ごとに「何を訴えたか（claim）」と「どう判断したか（ruling）」を短くまとめる。

入力: public/app-data/lower_courts.json（build_lower_courts.py の出力。下級審判決の一覧）
      裁判所サイトの全文PDF（https://www.courts.go.jp/assets/hanrei/hanrei-pdf-<id>.pdf）
出力: data/lower_court_summaries.json
      {下級審の判決ID: {claim, ruling, outcome, role, court, date, model}}
      本文を抽出できないPDF（画像のみ）は {noText: true}。
      サイトへの反映は build_lower_courts.py が行う。

MODE=preview : 対象件数と、プロンプトの実例1件を表示する（AI不要・無料）
MODE=direct  : 未作成のものを、その場で1件ずつ作って保存する

環境変数:
  MODE        preview / direct（既定 preview）
  MODEL       既定 claude-sonnet-5-6（2026-12-25 変更。旧 claude-sonnet-4-6）
  LIMIT       今回作る最大件数（既定 0＝全部）
  REGENERATE  1 なら作成済みも作り直す
  SLEEP       1件ごとの待ち秒（既定 1.0）
実行前: pip install anthropic requests pdfminer.six
"""
import io
import json
import os
import re
import sys
import time

import requests

SRC = "public/app-data/lower_courts.json"
OUT = "data/lower_court_summaries.json"
PDF_URL = "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-{id}.pdf"
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch research bot)"}

MODE = os.environ.get("MODE", "preview")
MODEL = os.environ.get("MODEL", "claude-sonnet-5-6")
LIMIT = int(os.environ.get("LIMIT") or "0")
REGENERATE = os.environ.get("REGENERATE") == "1"
SLEEP = float(os.environ.get("SLEEP") or "1.0")

HEAD, TAIL = 4000, 2000   # 本文の冒頭（主文・請求・事案の概要）と末尾（結論）を渡す字数
CLAIM_MAX, RULING_MAX = 160, 260   # サイトに出す上限。超えたものは出さない（途中で切ると意味が変わるため）

SYSTEM = (
    "あなたは裁判の判決を一般読者向けに紹介する編集者です。"
    "与えられた判決文にない事実や結論を補ってはいけません。"
    "当事者の実名は使わず、「原告」「被告」「国」「会社」「検察官」「被告人」などの立場で書いてください。"
    "どちらかの立場に肩入れする言い回しは避けてください。"
    "年は元号で書いてください（西暦に直したり、併記したりしない）。"
    "「抜粋には含まれていない」のように、渡された材料には触れないでください。理由が読み取れないときは、結論だけを書きます。"
)

PROMPT = """次は、ある事件の{role}の判決（{court} {date}）です。最高裁で争われる前の段階で、この裁判所に何が求められ、どう判断したのかを、一般の読者向けにまとめてください。

【事件番号】{caseNumber}
【事件名】{caseName}
【判決文】
{text}

次のJSONだけを出力してください（前後に説明を付けない）。
{{
  "claim": "この裁判で何が求められたか。誰が誰に何を求めたか（控訴審なら、どちらが控訴し、原判決のどこに不服を述べたか。刑事事件なら起訴された内容と争点）。100字以内",
  "ruling": "裁判所の結論と、その主な理由。150字以内",
  "outcome": "結論を短く（例：請求棄却、一部認容、控訴棄却、原判決取消し、有罪、無罪、選挙は違法だが有効）。15字以内",
  "confident": true または false（判決文の抜粋だけでは判断しきれない場合は false）
}}"""


def normalize(text):
    text = text.replace("　", " ")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{2,}", "\n", text).strip()


def material(text):
    body = re.sub(r"\s+", " ", normalize(text))
    if len(body) <= HEAD + TAIL:
        return "【全文】" + body
    return "【冒頭】" + body[:HEAD] + "\n【末尾（結論部分）】" + body[-TAIL:]


def fetch_text(hid):
    from pdfminer.high_level import extract_text
    r = requests.get(PDF_URL.format(id=hid), headers=HEADERS, timeout=60)
    r.raise_for_status()
    return extract_text(io.BytesIO(r.content))


def targets():
    """lower_courts.json から下級審判決を重複なしで集める。"""
    data = json.load(open(SRC, encoding="utf-8"))
    seen = {}
    for items in data.values():
        for it in items:
            seen.setdefault(it["id"], it)
    return list(seen.values())


def build_prompt(it, text):
    return PROMPT.format(role=it.get("role") or "下級審", court=it.get("court", ""),
                         date=it.get("date", ""), caseNumber=it.get("caseNumber", ""),
                         caseName=it.get("caseName", "") or "（記載なし）", text=material(text))


def parse_json(text):
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip()).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise ValueError(f"JSON抽出失敗: {text[:120]}")
        return json.loads(m.group(0))


def call(client, prompt):
    import anthropic
    for attempt in range(3):
        try:
            msg = client.messages.create(model=MODEL, max_tokens=4000, system=SYSTEM,
                                         messages=[{"role": "user", "content": prompt}])
            # 先頭が text 以外のブロック（thinking）のことがあるので、text だけを連結する
            return parse_json("".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text"))
        except anthropic.RateLimitError:
            wait = 60 * (attempt + 1)
            print(f"  RateLimit、{wait}s待機 ({attempt + 1}/3)", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError("RateLimit: 3回リトライ後も失敗")


def load_done():
    if os.path.exists(OUT):
        return json.load(open(OUT, encoding="utf-8"))
    return {}


def save(done):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(dict(sorted(done.items(), key=lambda kv: int(kv[0]))), f,
                  ensure_ascii=False, indent=1)


def main():
    items = targets()
    done = load_done()
    todo = [it for it in items if REGENERATE or it["id"] not in done]
    if LIMIT:
        todo = todo[:LIMIT]
    print(f"下級審判決 {len(items)}件 / 作成済み {len(done)}件 / 今回 {len(todo)}件", file=sys.stderr)

    if MODE == "preview":
        if todo:
            it = todo[0]
            print(build_prompt(it, fetch_text(it["id"]))[:3000])
        return
    if MODE != "direct":
        sys.exit(f"MODE が不正: {MODE}")

    import anthropic
    client = anthropic.Anthropic()
    for i, it in enumerate(todo, 1):
        hid = it["id"]
        base = {"role": it.get("role"), "court": it.get("court"), "date": it.get("date")}
        try:
            text = fetch_text(hid)
            if len(re.sub(r"\s+", "", text)) < 200:
                done[hid] = dict(base, noText=True)
                print(f"[{i}/{len(todo)}] {hid} 本文なし（画像のみ）", file=sys.stderr)
            else:
                d = call(client, build_prompt(it, text))
                claim, ruling = (d.get("claim") or "").strip(), (d.get("ruling") or "").strip()
                rec = dict(base, outcome=(d.get("outcome") or "").strip(),
                           confident=bool(d.get("confident", True)), model=MODEL)
                if claim and len(claim) <= CLAIM_MAX:
                    rec["claim"] = claim
                if ruling and len(ruling) <= RULING_MAX:
                    rec["ruling"] = ruling
                done[hid] = rec
                print(f"[{i}/{len(todo)}] {hid} {rec.get('outcome', '')}", file=sys.stderr)
        except Exception as e:
            print(f"[{i}/{len(todo)}] {hid} 失敗: {type(e).__name__} {str(e)[:120]}", file=sys.stderr)
        if i % 20 == 0:
            save(done)
        time.sleep(SLEEP)
    save(done)
    ok = sum(1 for v in done.values() if v.get("claim") or v.get("ruling"))
    print(f"要約あり {ok}件 / 本文なし {sum(1 for v in done.values() if v.get('noText'))}件 → {OUT}")


if __name__ == "__main__":
    main()
