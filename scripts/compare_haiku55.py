#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Haiku 5.5 比較テスト v2：既存の要約（Haiku 4.5 / Sonnet 4.6）と、
同じプロンプトで Haiku 5.5 に作らせた要約を並べて data/compare_haiku55.md に出力する。

- 対象: 既定は10件（Haiku 4.5製 7件〔うち反対意見あり2件〕＋ Sonnet 4.6製 3件）を乱数固定で抽出
- 材料: rich_gist（第4段 v5 と同じ）。プロンプト・SYSTEM も第4段と同じものを import
- 同期API（Batchではない）。10件なら数分・数円程度
- summary.json は一切書き換えない（比較結果のファイルを出すだけ）
v2変更: max_tokens を 1500→4000（v1は出力が途中で切れてJSON化に失敗）。
        stop_reason・出力文字数を記録し、失敗時は生の応答も保存

環境変数:
  ANTHROPIC_API_KEY（必須）
  NEW_MODEL   既定 claude-haiku-5-5
  N_HAIKU     既定 7   / N_SONNET 既定 3
  HANREI_IDS  カンマ区切りで指定するとその判例だけを比較（抽出より優先）
  SEED        既定 42
実行前: pip install anthropic requests pdfminer.six
"""
import os, sys, io, json, random, time
import requests as http
import anthropic
from pdfminer.high_level import extract_text

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scraper_stage4_full import PROMPT, SYSTEM, TAGS, rich_gist, opinions_info, PDF_BASE, OUT_JSON
from scraper_stage4_batch import parse_summary

NEW_MODEL = os.environ.get("NEW_MODEL", "claude-haiku-5-5")
MAX_TOK   = int(os.environ.get("MAX_TOKENS", "4000"))
N_HAIKU   = int(os.environ.get("N_HAIKU", "7"))
N_SONNET  = int(os.environ.get("N_SONNET", "3"))
SEED      = int(os.environ.get("SEED", "42"))
IDS       = [x.strip() for x in os.environ.get("HANREI_IDS", "").split(",") if x.strip()]
HEADERS   = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}
OUT_MD    = "data/compare_haiku55.md"
OUT_RAW   = "data/compare_haiku55.json"

# 100万トークンあたり（入力, 出力）。Batch はこの半額
PRICE = {
    "claude-haiku-5-5":          (0.10, 0.50),   # 10万トークン以下のプロンプト
    "claude-haiku-4-5-20251001": (1.00, 5.00),
    "claude-sonnet-4-6":         (3.00, 15.00),
}
FIELDS = [("summary", "一般向け要約"), ("summaryEasy", "やさしい解説"),
          ("legalPoint", "法的ポイント"), ("dissent", "反対意見"), ("tags", "タグ")]


def pick(recs):
    ok = [r for r in recs if r.get("aiSummary") and r.get("pdfTextLength")]
    if IDS:
        return [r for r in ok if str(r["hanreiId"]) in IDS]
    rnd = random.Random(SEED)
    hk = [r for r in ok if r.get("model") == "claude-haiku-4-5-20251001"]
    sn = [r for r in ok if r.get("model") == "claude-sonnet-4-6"]
    hk_d = [r for r in hk if r["aiSummary"].get("dissent")]
    hk_n = [r for r in hk if not r["aiSummary"].get("dissent")]
    n_d = min(2, N_HAIKU)
    return (rnd.sample(hk_d, n_d) + rnd.sample(hk_n, N_HAIKU - n_d)
            + rnd.sample(sn, min(N_SONNET, len(sn))))


def make_prompt(rec):
    hid = rec["hanreiId"]
    r = http.get(f"{PDF_BASE}hanrei-pdf-{hid}.pdf", headers=HEADERS, timeout=60)
    r.raise_for_status()
    gist = rich_gist(extract_text(io.BytesIO(r.content)))
    return PROMPT.format(
        caseName=rec.get("caseName", ""), court=rec.get("court", ""),
        division=rec.get("division", "") or "", judgeKind=rec.get("judgeKind", ""),
        outcome=rec.get("outcome", "") or "（記載なし）", field=rec.get("field", "") or "（不明）",
        opinionsInfo=opinions_info(rec), gist=gist, tags="/".join(TAGS),
    )


def call(client, prompt):
    for i in range(4):
        try:
            return client.messages.create(
                model=NEW_MODEL, max_tokens=MAX_TOK, system=SYSTEM,
                messages=[{"role": "user", "content": prompt}])
        except (anthropic.RateLimitError, anthropic.APIStatusError) as e:
            if i == 3:
                raise
            print(f"  retry {i+1}: {e}"); time.sleep(30 * (i + 1))


def cost(model, tin, tout):
    pi, po = PRICE.get(model, (0, 0))
    return (tin * pi + tout * po) / 1_000_000


def fmt(v):
    if isinstance(v, list):
        return "、".join(v) if v else "（なし）"
    return v if v else "（空）"


def main():
    client = anthropic.Anthropic()
    recs = json.load(open(OUT_JSON, encoding="utf-8"))
    targets = pick(recs)
    print(f"比較対象 {len(targets)}件 / 新モデル {NEW_MODEL}")

    rows, tot_in, tot_out = [], 0, 0
    for n, rec in enumerate(targets, 1):
        hid = rec["hanreiId"]
        print(f"[{n}/{len(targets)}] {hid} {rec.get('caseName','')[:30]}")
        row = {"hanreiId": hid, "caseName": rec.get("caseName", ""), "date": rec.get("date", ""),
               "oldModel": rec.get("model"), "old": rec["aiSummary"]}
        try:
            msg = call(client, make_prompt(rec))
            text = "".join(b.text for b in msg.content if b.type == "text")
            row["in"], row["out"] = msg.usage.input_tokens, msg.usage.output_tokens
            row["stop"] = msg.stop_reason
            tot_in += row["in"]; tot_out += row["out"]
            row["raw"] = text
            row["new"] = parse_summary(text)
            del row["raw"]
        except Exception as e:
            row["error"] = str(e)[:300]
            print(f"  ERROR {row['error']}")
        rows.append(row)

    json.dump(rows, open(OUT_RAW, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    L = [f"# Haiku 5.5 比較テスト（{len(rows)}件）", "",
         f"- 新モデル: `{NEW_MODEL}`（材料は rich_gist、プロンプトは第4段と同じ）",
         f"- 合計トークン: 入力 {tot_in:,} / 出力 {tot_out:,}", "",
         "| 同じトークン量での費用 | 通常 | Batch |", "|---|---|---|"]
    for m in PRICE:
        c = cost(m, tot_in, tot_out)
        L.append(f"| {m} | ${c:.4f} | ${c/2:.4f} |")
    if rows and tot_in:
        ok = [r for r in rows if "out" in r]
        L += ["", f"成功 {sum('new' in r for r in rows)}/{len(rows)}件 / 1件平均: 入力 {tot_in//max(len(ok),1):,} / 出力 {tot_out//max(len(ok),1):,} トークン"]
    L.append("")

    for n, r in enumerate(rows, 1):
        L += [f"## {n}. {r['caseName'] or '（事件名なし）'}",
              f"- hanreiId: {r['hanreiId']} / {r['date']} / 旧モデル: `{r['oldModel']}`"
              f" / 新の出力 {r.get('out','-')}トークン（stop: {r.get('stop','-')}）", ""]
        if "error" in r:
            L += [f"**エラー**: {r['error']}", ""]; continue
        for key, label in FIELDS:
            L += [f"**{label}**", "",
                  f"- 旧: {fmt(r['old'].get(key))}",
                  f"- 新: {fmt(r['new'].get(key))}", ""]
    open(OUT_MD, "w", encoding="utf-8").write("\n".join(L))
    print(f"出力: {OUT_MD} / {OUT_RAW}")


if __name__ == "__main__":
    main()
