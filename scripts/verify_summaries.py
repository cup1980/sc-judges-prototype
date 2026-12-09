"""
verify_summaries.py — サイトに出している要約・問い・個別意見の要約を、判決の原文と照らし合わせて点検する。

なぜ必要か（2026-12-09）:
  Winny事件（81846）のやさしい要約に「一審・二審の結論は正しい」という誤りがあった（一審は有罪）。
  AIの要約は最高裁の判決文の中の短い記述から下級審の結論などを推測して書くことがあり、
  事件の取り違えや、誰の意見かの取り違えも起こりうる。よく読まれる判例から順に、原文との食い違いを洗い出す。

何を点検するか:
  判例ページに出している文（summary / summaryEasy / legalPoint / 問いと答え / 個別意見の見出し・要約・立場）を、
  data/text_index.jsonl.gz の判決本文と照合し、原文と矛盾する記述・原文で裏付けられない断定だけを挙げてもらう。
  言い回しの好みや省略は対象外。結果は data/verify_summaries.json（判例ID → 結果）。サイトの表示は変えない。
  直すかどうかは人が結果を見て決める（手で直したら summaryEdited などを付けて作り直しの対象外にする）。

対象（SCOPE）:
  priority … 通称のある判例（src/case_aliases.json）＋ランキング＋運営者の原稿・解説・注目記事が扱う判例（既定）
  only     … ONLY に判例IDをカンマ区切りで
  点検済みの判例は飛ばす（REDO=1 で点検し直す）。

環境変数:
  MODE      preview（対象の件数だけ。AI不要）/ direct（その場で点検）
  SCOPE     priority / only
  ONLY      判例IDのカンマ区切り（SCOPE=only のとき）
  LIMIT     最大件数（0=すべて）
  WORKERS   同時に投げる数（既定 4）
  MODEL     既定 claude-sonnet-5-5
  REDO      1 なら点検済みも点検し直す
"""
import gzip
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone

MODE = os.environ.get("MODE", "preview")
SCOPE = os.environ.get("SCOPE", "priority")
ONLY = [x.strip() for x in os.environ.get("ONLY", "").split(",") if x.strip()]
LIMIT = int(os.environ.get("LIMIT", "0") or 0)
WORKERS = int(os.environ.get("WORKERS", "4") or 4)
MODEL = os.environ.get("MODEL", "claude-sonnet-5-5")
REDO = os.environ.get("REDO", "") == "1"

APP = "public/app-data"
OUT = "data/verify_summaries.json"
TEXT_INDEX = "data/text_index.jsonl.gz"
TEXT_MAX = 60000  # これを超える判決は、冒頭と末尾を残して中ほどを省く

JST = timezone(timedelta(hours=9))


def log(*a):
    print(*a, flush=True)


def load_json(p, default):
    try:
        return json.load(open(p, encoding="utf-8"))
    except Exception:
        return default


def priority_ids():
    ids = []
    ids += list((load_json("src/case_aliases.json", {}).get("cases") or {}).keys())
    rk = load_json(f"{APP}/ranking.json", {})
    ids += [str(c.get("id")) for c in (rk.get("cases") or rk.get("month") or []) if c.get("id")]
    ed = load_json("src/editorial.json", {})
    ids += list((ed.get("cases") or {}).keys())
    s = json.dumps(load_json("src/guides.json", []), ensure_ascii=False)
    ids += re.findall(r"/case/(\d+)", s) + re.findall(r"hanrei-pdf-(\d+)", s)
    for blk in re.findall(r'"ids":\s*\[([^\]]*)\]', s):
        ids += re.findall(r"\d+", blk)
    s = json.dumps(load_json("src/notable_opinions.json", []), ensure_ascii=False)
    ids += re.findall(r"hanrei/(\d+)/", s)
    out, seen = [], set()
    for i in ids:
        if i not in seen:
            seen.add(i)
            out.append(i)
    return out


def load_cases(ids):
    meta = load_json(f"{APP}/meta.json", {})
    shards = meta.get("shards") or 50
    need = {}
    for i in ids:
        need.setdefault(int(i) % shards, set()).add(i)
    recs = {}
    for n, s in need.items():
        d = load_json(f"{APP}/cases/{n}.json", {})
        for i in s:
            if i in d:
                recs[i] = d[i]
    return recs


def load_texts(ids):
    want, out = set(ids), {}
    with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
        for line in f:
            m = re.search(r'"hanreiId":\s*"(\d+)"', line[:80])
            if not m or m.group(1) not in want:
                continue
            try:
                out[m.group(1)] = json.loads(line).get("text") or ""
            except Exception:
                pass
    return out


def clip_text(t):
    if len(t) <= TEXT_MAX:
        return t
    head, tail = int(TEXT_MAX * 0.7), int(TEXT_MAX * 0.3)
    return t[:head] + "\n（中略）\n" + t[-tail:]


SYSTEM = """あなたは判決文の校閲者です。最高裁判所の判例を紹介するウェブサイトに載せている文章を、判決の原文と照らし合わせ、事実の誤りだけを見つけます。

指摘するもの:
- 原文と矛盾する記述（結論の向き、下級審の結論、人数・票数、日付、金額、当事者の立場、どの裁判官の意見か、意見の種類、適用された条文など）
- 原文から裏付けられない断定（原文に書かれていない経緯や結論を事実のように書いているもの）
- 別の事件や別の争点の内容が混じっているもの

指摘しないもの:
- 言い回し・分かりやすさ・文体の好み、要約で省いた点
- やさしい版（Easy）が専門用語をかみ砕いたために生じる程度の不正確さ（意味が逆になる・事実が変わる場合は指摘する）
- 原文の省略部分（「中略」）にあるかもしれない事項を、見えないことだけを理由に誤りとすること
- 「参考（公式の記載・点検対象外）」の欄（事件名・日付・法廷・結果）

出力は次のJSONだけ（前後に文章を付けない）:
{"verdict": "ok" または "problems",
 "issues": [{"field": "対象の項目名", "quote": "掲載文の問題の箇所（掲載文からそのまま抜き出す・60字以内）",
             "problem": "何が原文と違うか（1〜2文）", "evidence": "根拠になる原文の箇所（原文からそのまま抜き出す・80字以内）",
             "fix": "その文をどう直せばよいか（直した文だけ）", "severity": "error（事実の誤り）または warn（裏付けが弱い・紛らわしい）"}]}
誤りがなければ {"verdict": "ok", "issues": []} とします。"""


def build_prompt(rec, text):
    parts = []
    def add(label, v):
        if v:
            parts.append(f"[{label}]\n{v}")
    # 事件名と日付などは裁判所の公式の記載なので点検しない（併合事件では本文と事件名が食い違って見えることがある）
    add("参考（公式の記載・点検対象外）", f"{rec.get('caseName', '')}　{rec.get('date', '')}　{rec.get('division', '')}"
        f"　{rec.get('judgeKind', '')}　結果:{rec.get('outcome', '')}")
    add("question（問い）", rec.get("question"))
    add("answer（最高裁の答え）", rec.get("answer"))
    add("questionEasy", rec.get("questionEasy"))
    add("answerEasy", rec.get("answerEasy"))
    add("also（あわせて）", rec.get("also"))
    add("summary（ひとことで言うと）", rec.get("summary"))
    add("summaryEasy（やさしい解説）", rec.get("summaryEasy"))
    add("legalPoint（判決のポイント）", rec.get("legalPoint"))
    for k, o in enumerate(rec.get("individualOpinions") or []):
        names = "・".join([j.get("name", "") for j in (o.get("judges") or [])]) or o.get("judge", "")
        body = "\n".join(x for x in [
            f"見出し: {o.get('headline')}" if o.get("headline") else "",
            f"立場: {o.get('stance')}" if o.get("stance") else "",
            f"要約: {o.get('summary')}" if o.get("summary") else "",
            f"やさしい要約: {o.get('summaryEasy')}" if o.get("summaryEasy") else "",
        ] if x)
        add(f"opinion{k + 1}（{names}・{o.get('opinionType', '')}）", body)
    site = "\n\n".join(parts)
    return f"""# サイトに載せている文章
{site}

# 判決の原文
{clip_text(text)}"""


def parse(msg):
    t = "".join(getattr(b, "text", "") for b in msg.content).strip()
    m = re.search(r"\{.*\}", t, re.S)
    d = json.loads(m.group(0) if m else t)
    issues = [i for i in (d.get("issues") or []) if isinstance(i, dict)]
    return {"verdict": "problems" if issues else "ok", "issues": issues}


def check_one(client, hid, rec, text):
    import anthropic
    retryable = tuple(getattr(anthropic, n) for n in ("RateLimitError", "APIConnectionError", "InternalServerError")
                      if hasattr(anthropic, n))
    kw = dict(model=MODEL, max_tokens=2500, system=SYSTEM,
              messages=[{"role": "user", "content": build_prompt(rec, text)}])
    for i in range(4):
        try:
            msg = client.messages.create(**kw)
            r = parse(msg)
            r.update({"model": MODEL, "checkedAt": datetime.now(JST).strftime("%Y-%m-%d"),
                      "truncated": len(text) > TEXT_MAX})
            return hid, r
        except retryable:
            time.sleep(20 * (i + 1))
        except json.JSONDecodeError as e:
            if i < 3:  # 出力のJSONが崩れることがまれにあるので、もう一度だけ頼む
                continue
            return hid, {"error": f"parse: {str(e)[:80]}"}
        except Exception as e:
            return hid, {"error": f"{type(e).__name__}: {str(e)[:100]}"}
    return hid, {"error": "retry exhausted"}


def main():
    ids = ONLY if SCOPE == "only" else priority_ids()
    done = load_json(OUT, {})
    if not REDO:
        ids = [i for i in ids if not (done.get(i) and not done[i].get("error"))]
    recs = load_cases(ids)
    texts = load_texts(ids)
    ids = [i for i in ids if i in recs and texts.get(i)]
    if LIMIT:
        ids = ids[:LIMIT]
    log(f"点検する判例: {len(ids)}件（本文あり・未点検）")
    total_chars = sum(min(len(texts[i]), TEXT_MAX) for i in ids)
    log(f"本文の合計: 約{total_chars // 10000}万字")
    if MODE != "direct" or not ids:
        log("preview のため点検はしません。" if MODE != "direct" else "対象がありません。")
        return
    import anthropic
    client = anthropic.Anthropic()
    ok = bad = err = 0
    started = time.time()
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = [ex.submit(check_one, client, i, recs[i], texts[i]) for i in ids]
        for n, fu in enumerate(as_completed(futs), 1):
            hid, r = fu.result()
            done[hid] = r
            if r.get("error"):
                err += 1
            elif r["verdict"] == "ok":
                ok += 1
            else:
                bad += 1
                for it in r["issues"]:
                    log(f"  {hid} [{it.get('severity', '')}] {it.get('field', '')}: {str(it.get('problem', ''))[:90]}")
            if n % 20 == 0:
                json.dump(done, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                log(f"  …{n}/{len(ids)}件（{int(time.time() - started)}秒）")
    json.dump(dict(sorted(done.items(), key=lambda kv: int(kv[0]))), open(OUT, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    log(f"点検完了: 問題なし{ok} / 指摘あり{bad} / 失敗{err}")


if __name__ == "__main__":
    sys.exit(main())
