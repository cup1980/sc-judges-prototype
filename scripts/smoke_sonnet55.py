#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Sonnet 5.5 切替の動作確認（2026-11-20）。
個別意見の要約（第5段）と判例の問い（case_questions）を、既存データから数件ずつ選んで
新しい設定で作り直し、旧と並べて data/smoke_sonnet55.md に出す。保存データは一切変更しない。

環境変数: ANTHROPIC_API_KEY（必須）、N（各何件。既定 3）、SEED（既定 7）
"""
import os, sys, json, random
import anthropic

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import opinion_summaries as op
import case_questions as cq

N = int(os.environ.get("N", "3"))
rnd = random.Random(int(os.environ.get("SEED", "7")))
client = anthropic.Anthropic()
L = ["# Sonnet 5.5 切替の動作確認", "", f"- モデル: `{op.MODEL}`（個別意見）／`{cq.MODEL}`（問い）", ""]

# ── 個別意見の要約 ──
bodies = json.load(open(op.BODIES_JSON, encoding="utf-8"))
done = op.load_done()
keys = [k for k, v in bodies.items()
        if k in done and not done[k].get("error") and done[k].get("substantive", True)
        and op.MIN_BODY <= v["bodyLength"] <= 8000]
L += ["## 個別意見の要約", ""]
for k in rnd.sample(keys, min(N, len(keys))):
    v, old = bodies[k], done[k]
    prompt = op.PROMPT.format(caseName=v.get("caseName") or "", date=v.get("date") or "",
                              outcome=v.get("outcome") or "（記載なし）", judge=v.get("judge") or "",
                              opinionType=v.get("opinionType") or "", body=v["body"])
    msg = client.messages.create(model=op.MODEL, max_tokens=3000, system=op.SYSTEM,
                                 messages=[{"role": "user", "content": prompt}])
    L += [f"### {v.get('caseName','')[:40]}（{v.get('judge')}・{v.get('opinionType')}）",
          f"- 出力 {msg.usage.output_tokens}トークン / stop: {msg.stop_reason}", ""]
    try:
        d = op.parse(op.response_text(msg))
        for f in ("headline", "summary", "stance"):
            L += [f"**{f}**", f"- 旧（{old.get('model','?')}）: {old.get(f,'')}", f"- 新: {d.get(f,'')}", ""]
    except Exception as e:
        L += [f"**エラー**: {e}", ""]

# ── 判例の問い ──
targets = cq.collect_targets(cq.load_shards())
qdone = cq.load_done()
ids = [h for h in targets if h in qdone and not qdone[h].get("error")]
pick = rnd.sample(ids, min(N, len(ids)))
heads = cq.load_text_parts(set(pick))
L += ["## 判例の問い", ""]
for h in pick:
    msg = client.messages.create(model=cq.MODEL, max_tokens=1500, system=cq.SYSTEM,
                                 messages=[{"role": "user", "content": cq.build_prompt(targets[h], heads.get(h))}])
    L += [f"### {h}", f"- 出力 {msg.usage.output_tokens}トークン / stop: {msg.stop_reason}", ""]
    try:
        d = cq.to_record(cq.response_text(msg))
        for f in ("question", "questionEasy", "answer"):
            if f in d or f in qdone[h]:
                L += [f"**{f}**", f"- 旧: {qdone[h].get(f,'')}", f"- 新: {d.get(f,'')}", ""]
    except Exception as e:
        L += [f"**エラー**: {e}", ""]

open("data/smoke_sonnet55.md", "w", encoding="utf-8").write("\n".join(L))
print("出力: data/smoke_sonnet55.md")
