#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
resummarize.py

判決の要約（第4段）を、材料を増やして作り直す。

背景:
  第4段は判決文から「主文・事案の一文・結論」を抜き出した最大1,800字だけをAIに渡していた。
  「本件は…事案である。」の一文が見つからない判例では、AIが「本件規定」などの言葉から
  事案を推測して書いてしまうことがあった（警備業法の欠格条項の事件を「退職手当の規定」と要約）。
  ここでは、その条件に当てはまる判例を、多数意見の冒頭と結論部分を渡して要約し直す。

MODE=preview : 対象件数とプロンプト例を表示（AI不要・無料）
MODE=submit  : バッチ投入。batch_id を保存。
MODE=collect : 結果を取得し、data/opinions_summary.json の要約を置き換える。
MODE=auto    : 未回収のバッチがあれば collect、なければ submit（定期実行用。resummarize-auto）
               置き換える前の要約は data/summary_backup.json に残す。
  ※ collect のあと、サイトに反映するには build_app_data.py → merge_opinion_summaries.py →
     case_questions.py (MODE=merge) を実行する（resummarize ワークフローは自動で行う）。

対象（SCOPE）:
  weak（既定）… 本文インデックスにあり、従来の材料に事案の説明が入らなかった判例
  all         … 本文インデックスにある判例すべて
  どちらも、手で直した要約（summaryEdited）と、すでに作り直した要約（resummarized）は除く。
  本文インデックスに無い判例（主に2000年より前で、大法廷でも個別意見つきでもないもの）は
  本文を保持していないため対象外。
  model       … 全判例のうち、要約したモデルが今の振り分け（model_for）と違うもの。
                本文インデックスに無い判例はPDFを取得して使う。作り直すと model が変わるので
                何度実行しても同じ判例を二重に作り直さない（全件の作り直し用。2026-11-20〜）。
  PDFが取れなかった・結果が読めなかった判例は data/resummary_skip.json に記録し、2回失敗したら以後の対象から外す。

入力: data/text_index.jsonl.gz, data/opinions_detail.json, data/opinions_summary.json
出力: data/opinions_summary.json, data/summary_backup.json, data/resummary_batch_state.json

環境変数:
  MODE        preview / submit / collect（必須）
  SCOPE       weak / all（既定 weak）
  TEST_LIMIT  submitで投入する最大件数（0=全部。試すときは 20）。新しい判例から順
  PDF_BASE    PDFの取得先（SCOPE=model で本文インデックスに無い判例に使う）
  MODEL       空（既定）なら第4段と同じ振り分け。指定すると全件そのモデル
実行前: pip install anthropic requests pdfminer.six
"""
import datetime
import gzip
import json
import os
import re
import sys

from clean_summaries import clean_ai_summary
from scraper_stage4_full import (PROMPT, SYSTEM, TAGS, extract_gist, opinions_info, rich_gist,
                                 MODEL_ACTIVE, MODEL_OTHER, MAX_TOKENS, response_text)

TEXT_INDEX = "data/text_index.jsonl.gz"
DETAIL_JSON = "data/opinions_detail.json"
SUMMARY_JSON = "data/opinions_summary.json"
BACKUP_JSON = "data/summary_backup.json"
STATE_JSON = "data/resummary_batch_state.json"
SKIP_JSON = "data/resummary_skip.json"
PDF_BASE = os.environ.get("PDF_BASE", "https://cup1980.xsrv.jp/pdf/")
# MODEL を指定すると全件そのモデル。空なら第4段と同じ振り分け（現職の裁判官が担当→Sonnet 5.5、他→Haiku 5.5）
MODEL = os.environ.get("MODEL", "")


def model_for(rec):
    return MODEL or (MODEL_ACTIVE if rec.get("hasActiveJudge") else MODEL_OTHER)
SCOPE = os.environ.get("SCOPE", "weak").lower()


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def load_texts():
    out = {}
    with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            o = json.loads(line)
            if o.get("chars", 0) > 0:
                out[str(o["hanreiId"])] = (o.get("text") or "", o.get("sd") or 0)
    return out


def is_weak(text):
    """従来の材料（extract_gist）に、事案の説明が入っていなかったか。"""
    g = extract_gist(text)
    return "【事案】" not in g and "【本文抜粋】" not in g


def load_skip():
    return json.load(open(SKIP_JSON, encoding="utf-8")) if os.path.exists(SKIP_JSON) else {}


def mark_fail(skip, hid, reason):
    """失敗を記録する。一時的な障害で外さないよう、2回目の失敗で対象外になる。"""
    n = (skip.get(hid) or {}).get("count", 0) + 1
    skip[hid] = {"reason": reason, "count": n}


def save_skip(skip):
    json.dump(skip, open(SKIP_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def targets(texts, summary):
    if SCOPE == "model":
        return model_targets(texts, summary)
    ids = []
    for hid, (text, sd) in texts.items():
        rec = summary.get(hid)
        if not rec or rec.get("summaryEdited") or rec.get("resummarized"):
            continue
        if SCOPE == "all" or is_weak(text):
            ids.append((sd, hid))
    ids.sort(reverse=True)   # 新しい判例から
    ids = [h for _, h in ids]
    limit = int(os.environ.get("TEST_LIMIT", "0") or 0)
    if limit:
        ids = ids[:limit]
        log(f"TEST_LIMIT={limit} 試運転モード")
    return ids


def build_prompt(rec, text):
    return PROMPT.format(
        caseName=rec.get("caseName", ""),
        court=rec.get("court", ""),
        division=rec.get("division", "") or "",
        judgeKind=rec.get("judgeKind", ""),
        outcome=rec.get("outcome", "") or "（記載なし）",
        field=rec.get("field", "") or "（不明）",
        opinionsInfo=opinions_info(rec),
        gist=rich_gist(text),
        tags="/".join(TAGS),
    )


def model_targets(texts, summary):
    """要約したモデルが今の振り分けと違う判例。本文インデックスにあるもの（新しい順）→無いもの（ID降順）。"""
    skip = load_skip()
    a, b = [], []
    for hid, rec in summary.items():
        if rec.get("summaryEdited") or (skip.get(hid) or {}).get("count", 0) >= 2:
            continue
        if rec.get("model") == model_for(rec):
            continue
        if hid in texts:
            a.append((texts[hid][1], hid))
        else:
            b.append((int(hid) if hid.isdigit() else 0, hid))
    ids = [h for _, h in sorted(a, reverse=True)] + [h for _, h in sorted(b, reverse=True)]
    limit = int(os.environ.get("TEST_LIMIT", "0") or 0)
    if limit:
        ids = ids[:limit]
    log(f"SCOPE=model 対象 {len(a) + len(b)}件（本文あり{len(a)} / PDF取得{len(b)}）/ 今回 {len(ids)}件")
    return ids


def pdf_text(hid):
    import io
    import requests
    from pdfminer.high_level import extract_text
    r = requests.get(f"{PDF_BASE}hanrei-pdf-{hid}.pdf", timeout=60,
                     headers={"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"})
    r.raise_for_status()
    return extract_text(io.BytesIO(r.content))


def load_all():
    texts = load_texts()
    detail = {str(r["hanreiId"]): r for r in json.load(open(DETAIL_JSON, encoding="utf-8"))}
    slist = json.load(open(SUMMARY_JSON, encoding="utf-8"))
    summary = {str(r["hanreiId"]): r for r in slist}
    return texts, detail, slist, summary


def preview():
    texts, detail, _, summary = load_all()
    ids = targets(texts, summary)
    in_idx = [h for h in ids if h in texts]
    chars = sum(len(build_prompt(detail.get(h) or summary[h], texts[h][0])) for h in in_idx)
    print(f"本文インデックス  : {len(texts)}")
    print(f"対象（SCOPE={SCOPE}）: {len(ids)}")
    print(f"プロンプト総文字数: {chars}（本文ありの{len(in_idx)}件。1件平均 {chars // max(len(in_idx), 1)}字）")
    if SCOPE == "model":
        from collections import Counter
        print("モデル別:", dict(Counter(model_for(detail.get(h) or summary[h]) for h in ids)))
    if in_idx:
        h = in_idx[0]
        print("-" * 46)
        print(f"今の要約（判例ID {h}）: {(summary[h].get('aiSummary') or {}).get('summary')}")
        print("-" * 46)
        print(build_prompt(detail.get(h) or summary[h], texts[h][0]))


def submit(client):
    if os.path.exists(STATE_JSON):
        st = json.load(open(STATE_JSON, encoding="utf-8"))
        if not st.get("collected"):
            sys.exit(f"未回収のバッチ {st.get('batch_id')} があります。先に MODE=collect を実行してください。")
    texts, detail, _, summary = load_all()
    ids = targets(texts, summary)
    if not ids:
        print("投入対象がありません。")
        return
    skip = load_skip() if SCOPE == "model" else {}
    reqs = []
    for i, h in enumerate(ids, 1):
        rec = detail.get(h) or summary[h]
        if h in texts:
            text = texts[h][0]
        else:
            try:
                text = pdf_text(h)
            except Exception as e:
                mark_fail(skip, h, f"PDF取得失敗: {type(e).__name__}")
                log(f"  PDF取得失敗 {h}: {type(e).__name__}")
                continue
            if not text.strip():
                mark_fail(skip, h, "PDF本文が空")
                continue
        reqs.append({
            "custom_id": f"s{h}",
            "params": {"model": model_for(rec), "max_tokens": MAX_TOKENS, "system": SYSTEM,
                       "messages": [{"role": "user", "content": build_prompt(rec, text)}]},
        })
        if i % 200 == 0:
            log(f"  ...{i}/{len(ids)} 準備済")
    if SCOPE == "model":
        save_skip(skip)
    if not reqs:
        print("今回は投入できる判例がありませんでした（PDF取得失敗など）。次回に再試行します。")
        return
    batch = client.messages.batches.create(requests=reqs)
    json.dump({"batch_id": batch.id, "submitted": len(reqs), "collected": False},
              open(STATE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"投入完了: batch_id={batch.id} / {len(reqs)}件 / scope={SCOPE}")
    print("→ 時間を置いてから MODE=collect を実行してください。")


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
    b = client.messages.batches.retrieve(state["batch_id"])
    log(f"batch {state['batch_id']} / status={b.processing_status} / {b.request_counts}")
    if b.processing_status != "ended":
        print("まだ処理中です。しばらく置いてから再実行してください。")
        return

    slist = json.load(open(SUMMARY_JSON, encoding="utf-8"))
    summary = {str(r["hanreiId"]): r for r in slist}
    backup = json.load(open(BACKUP_JSON, encoding="utf-8")) if os.path.exists(BACKUP_JSON) else {}
    today = datetime.date.today().isoformat()
    skip = load_skip()
    ok = err = 0
    for entry in client.messages.batches.results(state["batch_id"]):
        hid = entry.custom_id[1:]
        rec = summary.get(hid)
        if not rec or entry.result.type != "succeeded":
            if rec:
                mark_fail(skip, hid, f"バッチ失敗: {entry.result.type}")
            err += 1
            continue
        try:
            d = parse(response_text(entry.result.message))
            if not (d.get("summary") or "").strip():
                raise ValueError("summary が空")
        except Exception as e:
            log(f"  失敗 {hid}: {str(e)[:80]}")   # 失敗したものは元の要約のまま残す
            mark_fail(skip, hid, f"結果の読み取り失敗: {str(e)[:60]}")
            err += 1
            continue
        skip.pop(hid, None)
        if hid not in backup:
            backup[hid] = rec.get("aiSummary")
        rec["aiSummary"] = clean_ai_summary({   # 材料に言及する文を除く（clean_summaries）
            "summary": d.get("summary") or "",
            "summaryEasy": d.get("summaryEasy") or "",
            "legalPoint": d.get("legalPoint") or "",
            "dissent": d.get("dissent") or "",
            "tags": [t for t in (d.get("tags") or []) if t in TAGS][:3],
        })
        rec["model"] = entry.result.message.model or model_for(rec)
        rec["resummarized"] = today
        rec.pop("needsSummaryReview", None)
        rec.pop("summaryError", None)
        ok += 1

    json.dump(slist, open(SUMMARY_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    json.dump(backup, open(BACKUP_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    save_skip(skip)
    state["collected"] = True
    json.dump(state, open(STATE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"取得完了: 置き換え{ok} / 失敗{err}（元の要約のまま） / 退避 {len(backup)}件")


def main():
    mode = os.environ.get("MODE", "").lower()
    if mode == "preview":
        preview()
    elif mode in ("submit", "collect", "auto"):
        import anthropic
        client = anthropic.Anthropic()
        if mode == "auto":
            pending = os.path.exists(STATE_JSON) and not json.load(
                open(STATE_JSON, encoding="utf-8")).get("collected")
            mode = "collect" if pending else "submit"
            log(f"MODE=auto → {mode}")
        (submit if mode == "submit" else collect)(client)
    else:
        sys.exit("MODE に preview / submit / collect / auto のいずれかを指定してください。")


if __name__ == "__main__":
    main()
