#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
要約モデル比較テスト v3：既存の要約と、同じプロンプトで新モデルに作らせた要約を並べて出力する。

- 対象（SCOPE）
    mixed（既定）… Haiku 4.5製 7件〔うち反対意見あり2件〕＋ Sonnet 4.6製 3件
    active       … 現職の裁判官が担当に含まれる判例（hasActiveJudge=true）から N件〔うち反対意見あり3件〕
- 新モデル（NEW_MODELS）はカンマ区切りで複数指定でき、全モデルに同じ判例・同じプロンプトを渡す
- 材料: rich_gist（第4段 v5 と同じ）。SYSTEM / PROMPT も第4段から import
- 同期API（Batchではない）。summary.json は一切書き換えない
v2変更: max_tokens 1500→4000、stop_reason記録
v3変更: 複数モデル比較（NEW_MODELS）、SCOPE=active、出力先を OUT_NAME で指定

環境変数:
  ANTHROPIC_API_KEY（必須）
  NEW_MODELS  既定 claude-haiku-5-5（例: claude-sonnet-5-5,claude-haiku-5-5）
  SCOPE       mixed / active（既定 mixed）
  N           SCOPE=active の件数（既定 10）
  HANREI_IDS  カンマ区切りで指定するとその判例だけを比較（抽出より優先）
  OUT_NAME    出力ファイル名の元（既定 compare_haiku55 → data/compare_haiku55.md / .json）
  MAX_TOKENS  既定 4000 / SEED 既定 42
実行前: pip install anthropic requests pdfminer.six
"""
import os, sys, io, json, random, time
import requests as http
import anthropic
from pdfminer.high_level import extract_text

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scraper_stage4_full import PROMPT, SYSTEM, TAGS, rich_gist, opinions_info, PDF_BASE, OUT_JSON
from scraper_stage4_batch import parse_summary

MODELS   = [m.strip() for m in os.environ.get("NEW_MODELS", os.environ.get("NEW_MODEL", "claude-haiku-5-5")).split(",") if m.strip()]
SCOPE    = os.environ.get("SCOPE", "mixed")
N        = int(os.environ.get("N", "10"))
MAX_TOK  = int(os.environ.get("MAX_TOKENS", "4000"))
SEED     = int(os.environ.get("SEED", "42"))
IDS      = [x.strip() for x in os.environ.get("HANREI_IDS", "").split(",") if x.strip()]
OUT_NAME = os.environ.get("OUT_NAME", "compare_haiku55")
OUT_MD   = f"data/{OUT_NAME}.md"
OUT_RAW  = f"data/{OUT_NAME}.json"
HEADERS  = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}

# 100万トークンあたり（入力, 出力）。Batch はこの半額
PRICE = {
    "claude-haiku-5-5":          (0.10, 0.50),   # 10万トークン以下のプロンプト
    "claude-haiku-4-5-20251001": (1.00, 5.00),
    "claude-sonnet-5-6":         (2.00, 10.00),
    "claude-sonnet-5-5":         (2.00, 10.00),
    "claude-sonnet-4-6":         (3.00, 15.00),
    "claude-opus-5-5":           (4.00, 20.00),
}
FIELDS = [("summary", "一般向け要約"), ("summaryEasy", "やさしい解説"),
          ("legalPoint", "法的ポイント"), ("dissent", "反対意見"), ("tags", "タグ")]


def pick(recs):
    ok = [r for r in recs if r.get("aiSummary") and r.get("pdfTextLength")]
    if IDS:
        return [r for r in ok if str(r["hanreiId"]) in IDS]
    rnd = random.Random(SEED)
    if SCOPE == "active":
        pool = [r for r in ok if r.get("hasActiveJudge")]
        d = [r for r in pool if r["aiSummary"].get("dissent")]
        nd = [r for r in pool if not r["aiSummary"].get("dissent")]
        k = min(3, len(d), N)
        return rnd.sample(d, k) + rnd.sample(nd, min(N - k, len(nd)))
    hk = [r for r in ok if r.get("model") == "claude-haiku-4-5-20251001"]
    sn = [r for r in ok if r.get("model") == "claude-sonnet-4-6"]
    hk_d = [r for r in hk if r["aiSummary"].get("dissent")]
    hk_n = [r for r in hk if not r["aiSummary"].get("dissent")]
    return rnd.sample(hk_d, 2) + rnd.sample(hk_n, 5) + rnd.sample(sn, min(3, len(sn)))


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


def call(client, model, prompt):
    for i in range(4):
        try:
            return client.messages.create(
                model=model, max_tokens=MAX_TOK, system=SYSTEM,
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


def short(m):
    return m.replace("claude-", "").replace("-20251001", "")


def main():
    client = anthropic.Anthropic()
    recs = json.load(open(OUT_JSON, encoding="utf-8"))
    targets = pick(recs)
    print(f"比較対象 {len(targets)}件 / SCOPE={SCOPE} / 新モデル {', '.join(MODELS)}")

    tot = {m: [0, 0, 0] for m in MODELS}   # 入力, 出力, 成功件数
    rows = []
    for n, rec in enumerate(targets, 1):
        hid = rec["hanreiId"]
        print(f"[{n}/{len(targets)}] {hid} {rec.get('caseName','')[:30]}")
        row = {"hanreiId": hid, "caseName": rec.get("caseName", ""), "date": rec.get("date", ""),
               "oldModel": rec.get("model"), "old": rec["aiSummary"], "new": {}}
        try:
            prompt = make_prompt(rec)
        except Exception as e:
            row["error"] = f"PDF取得失敗: {str(e)[:200]}"; rows.append(row); continue
        for m in MODELS:
            res = {}
            try:
                msg = call(client, m, prompt)
                text = "".join(b.text for b in msg.content if b.type == "text")
                res["in"], res["out"], res["stop"] = msg.usage.input_tokens, msg.usage.output_tokens, msg.stop_reason
                tot[m][0] += res["in"]; tot[m][1] += res["out"]
                res["raw"] = text
                res["data"] = parse_summary(text)
                del res["raw"]
                tot[m][2] += 1
            except Exception as e:
                res["error"] = str(e)[:300]
                print(f"  ERROR {m}: {res['error']}")
            row["new"][m] = res
        rows.append(row)

    json.dump(rows, open(OUT_RAW, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    L = [f"# 要約モデル比較テスト（{len(rows)}件 / SCOPE={SCOPE}）", "",
         f"- 新モデル: {', '.join('`'+m+'`' for m in MODELS)}（材料は rich_gist、プロンプトは第4段と同じ）", "",
         "| モデル | 成功 | 平均入力 | 平均出力 | 実費（通常） | 1件あたり（Batch） |", "|---|---|---|---|---|---|"]
    for m in MODELS:
        tin, tout, ok = tot[m]
        c = cost(m, tin, tout)
        L.append(f"| {m} | {ok}/{len(rows)} | {tin//max(ok,1):,} | {tout//max(ok,1):,} | ${c:.4f} | ${c/2/max(ok,1):.5f} |")
    L.append("")

    for n, r in enumerate(rows, 1):
        L += [f"## {n}. {r['caseName'] or '（事件名なし）'}",
              f"- hanreiId: {r['hanreiId']} / {r['date']} / 旧モデル: `{r['oldModel']}`"]
        for m in MODELS:
            x = r["new"].get(m, {})
            L.append(f"- {short(m)}: 出力 {x.get('out','-')}トークン（stop: {x.get('stop','-')}）")
        L.append("")
        if "error" in r:
            L += [f"**エラー**: {r['error']}", ""]; continue
        for key, label in FIELDS:
            L += [f"**{label}**", "", f"- 旧（{short(r['oldModel'] or '')}）: {fmt(r['old'].get(key))}"]
            for m in MODELS:
                x = r["new"].get(m, {})
                v = fmt(x["data"].get(key)) if "data" in x else f"エラー: {x.get('error','')}"
                L.append(f"- {short(m)}: {v}")
            L.append("")
    open(OUT_MD, "w", encoding="utf-8").write("\n".join(L))
    print(f"出力: {OUT_MD} / {OUT_RAW}")


if __name__ == "__main__":
    main()
