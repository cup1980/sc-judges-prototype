#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
モデル切替の動作確認。個別意見の要約（第5段）・判例の問い（第6段）・下級審判決の要約を、
既存データから数件ずつ選んで今の設定で作り、旧と並べて出す。保存データは一切変更しない。

環境変数:
  ANTHROPIC_API_KEY（必須）
  MODELS    比べるモデル（カンマ区切り。既定 claude-sonnet-5-5,claude-sonnet-5-6）
  OLD       旧として選ぶ既存データのモデル（既定 claude-sonnet-4-6）
  N         各何件（既定 4）/ SEED（既定 7）
  OUT_NAME  出力ファイル名（既定 smoke_models → data/smoke_models.md）
"""
import json
import os
import random
import sys

import anthropic

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import case_questions as cq  # noqa: E402
import lower_court_summaries as lc  # noqa: E402
import opinion_summaries as op  # noqa: E402

MODELS = [m.strip() for m in os.environ.get("MODELS", "claude-sonnet-5-5,claude-sonnet-5-6").split(",") if m.strip()]
OLD = os.environ.get("OLD", "claude-sonnet-4-6")
N = int(os.environ.get("N", "4"))
OUT = f"data/{os.environ.get('OUT_NAME', 'smoke_models')}.md"
rnd = random.Random(int(os.environ.get("SEED", "7")))
client = anthropic.Anthropic()
L = ["# モデル切替の動作確認", "", f"- 比べるモデル: {'、'.join(MODELS)} / 旧: {OLD}", ""]
usage = {}


def ask(model, max_tokens, system, prompt):
    msg = client.messages.create(model=model, max_tokens=max_tokens, system=system,
                                 messages=[{"role": "user", "content": prompt}])
    u = usage.setdefault(model, [0, 0, 0])
    u[0] += 1
    u[1] += msg.usage.input_tokens
    u[2] += msg.usage.output_tokens
    if msg.stop_reason != "end_turn":
        L.append(f"- 注意: {model} stop={msg.stop_reason}")
    return op.response_text(msg)


def block(title, old, fields, max_tokens, system, prompt, read):
    new = {}
    L.extend([f"### {title}", ""])
    for m in MODELS:
        try:
            new[m] = read(ask(m, max_tokens, system, prompt))
        except Exception as e:
            new[m] = {}
            L.append(f"- エラー {m}: {type(e).__name__} {str(e)[:200]}")
    for f in fields:
        L.extend([f"**{f}**", f"- 旧: {old.get(f, '')}"] + [f"- {m}: {new[m].get(f, '')}" for m in MODELS] + [""])


# ── 個別意見の要約 ──
bodies = json.load(open(op.BODIES_JSON, encoding="utf-8"))
done = op.load_done()
keys = [k for k, v in bodies.items() if k in done and done[k].get("model") == OLD and not done[k].get("edited")
        and v["bodyLength"] >= op.MIN_BODY]
L += ["## 個別意見の要約", ""]
for k in rnd.sample(keys, min(N, len(keys))):
    v = bodies[k]
    prompt = op.PROMPT.format(caseName=v.get("caseName") or "", date=v.get("date") or "",
                              outcome=v.get("outcome") or "（記載なし）", judge=v.get("judge") or "",
                              opinionType=v.get("opinionType") or "", body=v["body"])
    block(f"{k}（{v.get('caseName', '')[:30]}・{v.get('opinionType')}・{v['bodyLength']}字）", done[k],
          ("headline", "summary", "headlineEasy", "summaryEasy", "stance", "substantive"),
          op.MAX_TOKENS, op.SYSTEM, prompt, op.parse)

# ── 判例の問い ──
targets = cq.collect_targets(cq.load_shards())
qdone = cq.load_done()
ids = [h for h in targets if (qdone.get(h) or {}).get("model") == OLD and not qdone[h].get("fixed")]
pick = rnd.sample(ids, min(N, len(ids)))
heads = cq.load_text_parts(set(pick))
L += ["## 判例の問い", ""]
for h in pick:
    block(h, qdone[h], ("question", "answer", "questionEasy", "answerEasy", "confident"),
          cq.MAX_TOKENS, cq.SYSTEM, cq.build_prompt(targets[h], heads.get(h)), cq.to_record)

# ── 下級審判決の要約 ──
ldone = lc.load_done()
items = [it for it in lc.targets() if (ldone.get(it["id"]) or {}).get("claim")]
L += ["## 下級審判決の要約", ""]
for it in rnd.sample(items, min(N, len(items))):
    try:
        text = lc.fetch_text(it["id"])
    except Exception as e:
        L += [f"### {it['id']}", f"- PDF取得失敗: {type(e).__name__}", ""]
        continue
    block(f"{it['id']}（{it.get('court', '')}）", ldone[it["id"]], ("claim", "ruling", "outcome", "confident"),
          4000, lc.SYSTEM, lc.build_prompt(it, text), lc.parse_json)

L[3:3] = [f"- {m}: {n}回 / 平均入力 {i // max(n, 1):,} / 平均出力 {o // max(n, 1):,}トークン" for m, (n, i, o) in usage.items()]
open(OUT, "w", encoding="utf-8").write("\n".join(L))
print(f"出力: {OUT}")
