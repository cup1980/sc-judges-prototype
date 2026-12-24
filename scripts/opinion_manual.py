#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
opinion_manual.py

見出しの書き方が決まった形でなく、第3段・第5段の正規表現では正しく切り分けられない個別意見を、
判決文を読んで手で指定するための共通部品（2026-12-24）。単体では何も書き換えない。

入力: data/opinion_manual.json
  { 判例ID: {
      "reason": "手で決めた日付と理由",
      "opinions": [ {"judges": ["氏名", …], "type": "反対意見", "start": "本文の書き出し", "end": "ここから先は含めない（任意）"}, … ],
      "concurrences": [ {"judge": "同調した人", "withJudge": "意見を書いた人", "opinionType": "反対意見"}, … ]（任意）
  } }
  - opinions は判決文に出てくる順。連名は judges に全員を書く（先頭が筆頭）。
  - 氏名は名簿（judges.json）の表記。ただし 斎藤悠輔・斎藤朔郎・沢田竹治郎 は既存データに合わせて新字体。
  - 種別は、結語と内容で決める。見出しか結語に「反対意見」「補足意見」とあればそれに従い、「少数意見」や「本件に対する意見」は、
    結論に反対するものを反対意見、結論が同じで理由が違うものを意見とする（決め方の詳細は HANDOFF 33章）。
  - ほかの判決の意見を引くだけで、本文の見出し（「…の意見は次のとおり」など）が無いものは入れない。
  - start・end は空白と頁番号「- 12 -」を除いた本文の文字列。
  - 指定した判例では、自動の抽出結果は使わない（reextract_from_text.py と opinion_summaries.py の extract がこれを読む）。

同じ裁判官が2本以上書いているときは、2本目以降の要約を「判例ID:氏名@本文の長さ」のキーで持ち、
matchBodyLength で本文の長さと突き合わせる（merge_opinion_summaries.py の pick と同じ約束）。
"""
import json
import os
import re

MANUAL_JSON = "data/opinion_manual.json"
_SKIP_RE = re.compile(r"\s*-\s*\d{1,3}\s*-\s*|\s+")   # 頁番号「- 12 -」と空白
_PANEL_RE = re.compile(r"[（(]\s*裁判長裁判官")


def load():
    if not os.path.exists(MANUAL_JSON):
        return {}
    return json.load(open(MANUAL_JSON, encoding="utf-8"))


def _clean(text):
    """空白と頁番号を除いた文字列と、その各文字が元の本文の何文字目かの対応表"""
    out, pos, last = [], [], 0
    for m in _SKIP_RE.finditer(text):
        out.append(text[last:m.start()])
        pos.extend(range(last, m.start()))
        last = m.end()
    out.append(text[last:])
    pos.extend(range(last, len(text)))
    return "".join(out), pos


def cut(spec, text):
    """[(opinions の1項目, 本文), …] を返す。書き出しが見つからないときは止める（黙って抜かない）"""
    clean, pos = _clean(text)
    pm = _PANEL_RE.search(clean)
    starts, at = [], 0
    for o in spec["opinions"]:
        i = clean.find(o["start"], at)
        if i < 0:
            raise ValueError(f"書き出しが見つからない: {o['start'][:40]}")
        starts.append(i)
        at = i + 1
    out = []
    for k, o in enumerate(spec["opinions"]):
        end = starts[k + 1] if k + 1 < len(starts) else (pm.start() if pm and pm.start() > starts[k] else len(clean))
        if o.get("end"):
            e = clean.find(o["end"], starts[k])
            if e < 0 or e > end:
                raise ValueError(f"終わりが見つからない: {o['end'][:40]}")
            end = e
        out.append((o, text[pos[starts[k]]:(pos[end] if end < len(clean) else len(text))].strip()))
    return out


def opinions(spec, text):
    """opinions_detail.json の individualOpinions の形にする（judgeId は呼び出し側で付ける）"""
    res = []
    for o, body in cut(spec, text):
        for nm in o["judges"]:
            rec = {"judge": nm, "opinionType": o["type"], "bodyLength": len(body)}
            if len(o["judges"]) > 1:
                rec["jointWith"] = [x for x in o["judges"] if x != nm]
            res.append(rec)
    return res
