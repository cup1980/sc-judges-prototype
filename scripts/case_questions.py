#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
case_questions.py（第6段）

個別意見のある判例に「問い形式タイトル」を付ける。

背景:
  判例一覧の事件名は「損害賠償請求事件」のように中身が分からない。
  何が争われたのかを一文の問い（例「夫婦別姓を認めない規定は憲法違反か？」）と
  最高裁の答え（例「違反しない」）で示し、トップページや一覧の入口にする。

MODE=preview : 対象件数と、プロンプトの実例1件を表示する（AI不要・無料）
MODE=submit  : 未生成の判例をバッチ投入。batch_id を保存。
MODE=collect : 結果を取得して data/case_questions.json にマージ。
MODE=direct  : 未生成の判例を、その場で1件ずつ生成して保存する（毎日の自動更新用。
               バッチは結果待ちが要るため、新着の数件を当日中に反映したいときはこちら）。
MODE=merge   : case_questions.json を判例シャードと cases_index.json に反映する
               （AI不要・無料。サイトに反映される）。

対象: 個別意見の要約があり、本件固有の論述（substantive）を1件以上持つ判例。
      2026-12-03〜 2022年以降の個別意見のない判例も（NO_OPINION_SINCE。0 で無効）。

入力: public/app-data/cases/*.json      （判決要約＋個別意見の要約。統合済みのもの）
      data/text_index.jsonl.gz   （判決本文。冒頭と、多数意見の結論部分を渡す）
出力: data/case_questions.json      {判例ID: {question, questionEasy, answer, answerEasy, confident}}
      data/question_batch_state.json （batch_id。第4段・第5段とは別ファイル）
      public/app-data/cases/*.json         （merge。question / questionEasy / answer / answerEasy）
      public/app-data/cases_index.json     （merge。q / qe / a / ae）

環境変数:
  MODE        preview / submit / collect / direct / merge（必須）
  TEST_LIMIT  submitで投入する最大件数（0=未処理全部。試すときは 20）。新しい判例から順に投入する
  MODEL       既定 claude-sonnet-5-6（2026-12-25 変更。旧 claude-sonnet-5-5）（第5段と同じ）
  TEXT_HEAD   判決本文の冒頭を何字まで渡すか（既定 1500。0で渡さない）
  TEXT_TAIL   多数意見の結論部分（最初の個別意見の直前）を何字まで渡すか（既定 1200。0で渡さない）
  REGEN_MODEL submit用。指定したモデルで作った問いだけを作り直す（例 claude-sonnet-4-6）。
              手で直したもの（fixed）と、人数や補足を手で入れたもの（issues・also）は対象外
  REGENERATE  1 なら生成済みも含めて全部作り直す
  DRY_RUN     merge用。1 なら書き換えず件数確認のみ
実行前: pip install anthropic（submit / collect のみ必要）
"""
import glob
import gzip
import json
import os
import re
import sys

SHARD_DIR = "public/app-data/cases"
CASES_INDEX = "public/app-data/cases_index.json"
TEXT_INDEX = "data/text_index.jsonl.gz"
OUT_JSON = "data/case_questions.json"
STATE_JSON = "data/question_batch_state.json"

MODEL = os.environ.get("MODEL", "claude-sonnet-5-6")
REGEN_MODEL = os.environ.get("REGEN_MODEL", "").strip()
MAX_TOKENS = 4000         # 5.6 は考える過程（thinking）も出力の上限に含まれるため余裕を持たせる


def response_text(msg):
    """応答の text ブロックだけを連結する（先頭が text 以外のブロックでも落ちないように）。"""
    return "".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text")
TEXT_HEAD = int(os.environ.get("TEXT_HEAD", "1500"))
TEXT_TAIL = int(os.environ.get("TEXT_TAIL", "1200"))
MAX_OPINIONS = 6          # 1判例あたりプロンプトに載せる意見の上限
MAX_OP_SUMMARY = 300      # 意見要約1件あたりの上限文字数
Q_MAX, A_MAX = 45, 40     # サイトに出す上限（プロンプトの指示は 30字 / 20字）。
                          # 途中で切ると意味が変わるため切り詰めはせず、超えたものは出さない

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925, "大正": 1911, "明治": 1867}
DATE_RE = re.compile(r"(令和|平成|昭和|大正|明治)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日")
# 最初の個別意見の見出し（「裁判官○○の補足意見は、次のとおりである。」）。
# この直前が多数意見の結論部分（「よって…主文のとおり判決する。」）に当たる。
# 最高裁の答えを個別意見の主張と取り違えないよう、ここを切り出して渡す。
OPINION_HEAD_RE = re.compile(
    r"裁判官[^。]{2,60}?の\s*各?\s*(?:共同)?(?:追加)?(?:反対|補足|少数)?意見\s*は[，、]?\s*(?:次|つぎ|左)\s*の\s*(?:とおり|通り|ごとく|如く)\s*(?:で|て|[。．])"
    # 見出しが無く「裁判官○○の補足意見がある。」の直後に「私は、…」と始まるもの（82708・90502）
    r"|裁判官[^。、，]{2,10}?の\s*(?:反対|補足)?意見\s*がある\s*[。．]\s*(?=私は[，、])"
)
PANEL_RE = re.compile(r"[（(]\s*裁判長裁判官")

SYSTEM = (
    "あなたは最高裁判所の判例を一般読者向けに紹介する編集者です。"
    "判例ごとに、その事件で最高裁が判断した中心的な争点を、一文の問いとして示します。"
    "与えられた資料にない事実や結論を補ってはいけません。"
    "特定の立場に誘導する言い回しは避け、中立な問いにしてください。"
)

PROMPT = """次は最高裁の判例1件についての資料です。この事件で最高裁が判断した中心的な争点を、読者が一目で内容をつかめる「問い」と、それに対する最高裁（多数意見）の「答え」にしてください。

【事件名】{caseName}
【裁判年月日】{date}
【分野】{field}
【判決の結果】{outcome}
【判決の要約】{summary}
【判決のポイント】{legalPoint}

【個別意見（裁判官ごとの要約）】
{opinions}
{textblock}
守ること:
1. 問いは1つの争点だけにする。争点が複数あるときは、最も重要な1つを選ぶ。「AであってBか」のように2つをつなげない。
2. 問いは肯定形で素直に聞く。「〜は認められないか」のような否定の問いにしない。
3. 答えは、その問いへの直接の答えにする。「原審の判断は誤り」「破棄差戻し」のような手続の結果を答えにしない。
   差し戻しで結論が出ていないときは「〜とは限らない（審理やり直し）」のように、最高裁が示した範囲だけを書く。
4. 答えは【多数意見の結論部分】に書かれていることだけに基づく。個別意見（反対意見・意見）の主張を最高裁の答えにしない。
5. やさしい版は、意味を広げたり変えたりしない。人の立場や属性を表す言葉（例「被保佐人」）は別の言葉に置き換えず、必要なら短い説明を添える。
6. 「本件」「上告人」「被上告人」「原審」のような、判決文を読んでいないと分からない言葉を問いと答えに使わない。
7. 字数を守る。収まらないときは、説明を足すのではなく言葉を削る。

以下のJSONだけを出力してください。前置き・後書き・コードブロックは不要です。

{{
  "question": "30字以内の疑問文。「はい／いいえ」で答えられる形。事件の具体的な中身が分かること。例「夫婦別姓を認めない規定は憲法違反か？」。悪い例「上告は認められるか？」「原判決は正しいか？」（中身が分からない）",
  "questionEasy": "同じ問いを、法律用語をできるだけ使わず30字以内で。例「夫婦が別々の名字を選べないのは憲法違反？」",
  "answer": "最高裁（多数意見）の答えを20字以内で。例「違反しない（合憲）」「当たらない（課税できる）」",
  "answerEasy": "同じ答えを、法律用語をできるだけ使わず20字以内で。例「憲法違反ではない」",
  "confident": true または false（【多数意見の結論部分】から答えを直接確認できたときだけ true。結論部分が無い、または推測が混じるなら false）
}}"""


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def sort_date(s):
    m = DATE_RE.search(s or "")
    if not m:
        return 0
    yy = 1 if m.group(2) == "元" else int(m.group(2))
    return (ERA[m.group(1)] + yy) * 10000 + int(m.group(3)) * 100 + int(m.group(4))


# ── 対象の収集 ───────────────────────────────────────────────────────

def load_shards():
    paths = sorted(glob.glob(os.path.join(SHARD_DIR, "*.json")))
    if not paths:
        sys.exit(f"{SHARD_DIR} にシャードがありません。")
    return [(p, json.load(open(p, encoding="utf-8"))) for p in paths]


# 個別意見のない判例も、この年以降なら対象にする（2026-12-03〜。0 で無効）。
# 事件名だけでは中身が分からず、同じ日・同じ事件名の判例を見分けられないため（外部レビュー6。97225 と 97227 など）
NO_OPINION_SINCE = int(os.environ.get("NO_OPINION_SINCE", "2022"))
# 上告理由に当たらないとだけ述べる決定（いわゆる三行決定）は、問いにしても中身がないため除く
BOILERPLATE_RE = re.compile(r"(?:上告|抗告|上告受理申立て)の?理由に明らかに(?:当たらない|該当しない)")


def collect_targets(shards):
    """{判例ID: レコード}。本件固有の論述がある意見要約を1件以上持つ判例と、
    NO_OPINION_SINCE 年以降の個別意見のない判例（判決の要約があるもの）。"""
    out = {}
    for _, data in shards:
        for hid, rec in data.items():
            ops = rec.get("individualOpinions") or []
            if any(o.get("summary") and o.get("substantive") for o in ops):
                out[hid] = rec
            elif (NO_OPINION_SINCE and not ops and rec.get("summary")
                  and sort_date(rec.get("date")) >= NO_OPINION_SINCE * 10000
                  and not BOILERPLATE_RE.search(rec["summary"])):
                out[hid] = rec
    return out


def majority_conclusion(text):
    """多数意見の結論部分。最初の個別意見の見出しの直前 TEXT_TAIL 字。"""
    if TEXT_TAIL <= 0:
        return ""
    m = OPINION_HEAD_RE.search(text)
    if m:
        end = m.start()
    else:
        pm = PANEL_RE.search(text)
        end = pm.start() if pm else len(text)
    return text[max(0, end - TEXT_TAIL):end]


def load_text_parts(ids):
    """{判例ID: (本文冒頭, 多数意見の結論部分)}。無ければ載せない（必須ではない）。"""
    parts = {}
    if not os.path.exists(TEXT_INDEX):
        return parts
    with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            o = json.loads(line)
            hid = str(o.get("hanreiId"))
            if hid in ids and o.get("chars", 0) > 0:
                text = o.get("text") or ""
                head = text[:TEXT_HEAD] if TEXT_HEAD > 0 else ""
                tail = majority_conclusion(text)
                # 短い判決で冒頭と結論部分が重なる場合は、全体を1つにして渡す
                if head and tail and len(head) + len(tail) >= text.find(tail) + len(tail):
                    head, tail = "", text[:text.find(tail) + len(tail)]
                parts[hid] = (head, tail)
    return parts


def opinion_names(op):
    js = op.get("judges")
    if js:
        return "・".join(j.get("name") or "" for j in js)
    return op.get("judge") or ""


def build_prompt(rec, parts):
    head, tail = parts or ("", "")
    ops = [o for o in (rec.get("individualOpinions") or []) if o.get("summary")]
    # 本件固有の論述があるものを先に。引用のみの意見は後回し
    ops.sort(key=lambda o: 0 if o.get("substantive") else 1)
    lines = []
    for o in ops[:MAX_OPINIONS]:
        lines.append(
            f"・{opinion_names(o)}（{o.get('opinionType') or ''}／{o.get('stance') or ''}）"
            f"{o.get('headline') or ''}：{(o.get('summary') or '')[:MAX_OP_SUMMARY]}"
        )
    textblock = ""
    if head:
        textblock += f"\n【判決本文の冒頭（参考）】\n{head}\n"
    if tail:
        textblock += f"\n【多数意見の結論部分】\n{tail}\n"
    return PROMPT.format(
        caseName=rec.get("caseName") or "",
        date=rec.get("date") or "",
        field=rec.get("field") or "",
        outcome=rec.get("outcome") or "（記載なし）",
        summary=rec.get("summary") or "（なし）",
        legalPoint=rec.get("legalPoint") or "（なし）",
        opinions="\n".join(lines) or "（個別意見はありません。裁判官全員一致の判断です）",
        textblock=textblock,
    )


def load_done():
    if os.path.exists(OUT_JSON):
        return json.load(open(OUT_JSON, encoding="utf-8"))
    return {}


def todo_list(targets, done):
    force = os.environ.get("REGENERATE", "").lower() in ("1", "true", "yes")
    if REGEN_MODEL:
        ids = [h for h in targets if (done.get(h) or {}).get("model") == REGEN_MODEL
               and not any(done[h].get(f) for f in ("fixed", *MANUAL_FIELDS))]
    else:
        ids = [h for h in targets if force or h not in done or done[h].get("error") or not done[h].get("question")]
    # 新しい判例から。試運転（TEST_LIMIT）で最近の事件を確認できるようにする
    ids.sort(key=lambda h: sort_date(targets[h].get("date")), reverse=True)
    limit = int(os.environ.get("TEST_LIMIT", "0") or 0)
    if limit:
        ids = ids[:limit]
        log(f"TEST_LIMIT={limit} 試運転モード")
    return ids


# ── preview ──────────────────────────────────────────────────────────

def preview():
    targets = collect_targets(load_shards())
    done = load_done()
    ids = todo_list(targets, done)
    heads = load_text_parts(set(ids))
    chars = sum(len(build_prompt(targets[h], heads.get(h))) for h in ids)
    print(f"対象の判例        : {len(targets)}")
    print(f"生成済み          : {sum(1 for v in done.values() if not v.get('error'))}")
    print(f"今回の投入対象    : {len(ids)}")
    print(f"結論部分を渡せる  : {sum(1 for h in ids if heads.get(h) and heads[h][1])}")
    print(f"プロンプト総文字数: {chars}（1件平均 {chars // max(len(ids), 1)}字）")
    if ids:
        print("-" * 46)
        print(f"プロンプト例（判例ID {ids[0]}）:")
        print(build_prompt(targets[ids[0]], heads.get(ids[0])))


# ── submit ───────────────────────────────────────────────────────────

def submit(client):
    # 未回収のバッチが残っているのに次を投入すると、前の結果を取り損ねる
    if os.path.exists(STATE_JSON):
        st = json.load(open(STATE_JSON, encoding="utf-8"))
        if not st.get("collected"):
            sys.exit(f"未回収のバッチ {st.get('batch_id')} があります。先に MODE=collect を実行してください。")

    targets = collect_targets(load_shards())
    ids = todo_list(targets, load_done())
    if not ids:
        print("投入対象がありません。")
        return
    heads = load_text_parts(set(ids))

    # custom_id は英数字・ハイフン・アンダースコアのみ。判例IDは数字なのでそのまま使える
    reqs = [{
        "custom_id": f"q{hid}",
        "params": {
            "model": MODEL,
            "max_tokens": MAX_TOKENS,
            "system": SYSTEM,
            "messages": [{"role": "user",
                          "content": build_prompt(targets[hid], heads.get(hid))}],
        },
    } for hid in ids]

    batch = client.messages.batches.create(requests=reqs)
    json.dump({"batch_id": batch.id, "submitted": len(reqs), "model": MODEL,
               "regen": bool(REGEN_MODEL), "collected": False},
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


def to_record(text):
    """AIの出力（JSON文字列）を保存用のレコードにする。"""
    d = parse(text)
    q = (d.get("question") or "").strip()
    if not q:
        raise ValueError("question が空")
    return {
        "question": q,
        "questionEasy": (d.get("questionEasy") or "").strip(),
        "answer": (d.get("answer") or "").strip(),
        "answerEasy": (d.get("answerEasy") or "").strip(),
        "confident": bool(d.get("confident", False)),
        "model": MODEL,
    }


def direct(client):
    import time
    import anthropic
    retryable = tuple(getattr(anthropic, n) for n in
                      ("RateLimitError", "APIConnectionError", "InternalServerError")
                      if hasattr(anthropic, n))
    targets = collect_targets(load_shards())
    done = load_done()
    ids = todo_list(targets, done)
    log(f"その場で生成する問い: {len(ids)}件")
    if not ids:
        return
    heads = load_text_parts(set(ids))
    ok = err = 0
    for hid in ids:
        kw = dict(model=MODEL, max_tokens=MAX_TOKENS, system=SYSTEM,
                  messages=[{"role": "user", "content": build_prompt(targets[hid], heads.get(hid))}])
        msg = None
        for i in range(3):
            try:
                msg = client.messages.create(**kw)
                break
            except retryable as e:
                if i == 2:
                    log(f"  失敗 {hid}: {type(e).__name__}")
                else:
                    time.sleep(30 * (i + 1))
            except Exception as e:
                log(f"  失敗 {hid}: {type(e).__name__} {str(e)[:100]}")
                break
        if msg is None:
            # 通信・APIの失敗は記録しない（翌日の実行でやり直す）
            err += 1
            continue
        try:
            done[hid] = keep_manual(done.get(hid), to_record(response_text(msg)))
            ok += 1
        except Exception as e:
            done[hid] = keep_manual(done.get(hid), {"error": f"parse: {str(e)[:80]}"})
            err += 1
    json.dump(done, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"生成完了: 成功{ok} / 失敗{err} / 累計{len(done)}")


MANUAL_FIELDS = ("also", "issues", "issuesChecked")


def keep_manual(old, new):
    """手で入れた項目を新しい記録へ引き継ぐ（AIの再生成で消えないように）。"""
    for k in MANUAL_FIELDS:
        if old and old.get(k) and k not in new:
            new[k] = old[k]
    return new


def collect(client):
    if not os.path.exists(STATE_JSON):
        sys.exit(f"{STATE_JSON} がありません。先に submit してください。")
    state = json.load(open(STATE_JSON, encoding="utf-8"))
    batch_id = state["batch_id"]
    b = client.messages.batches.retrieve(batch_id)
    log(f"batch {batch_id} / status={b.processing_status} / {b.request_counts}")
    if b.processing_status != "ended":
        print("まだ処理中です。しばらく置いてから再実行してください。")
        return

    done = load_done()
    model = state.get("model") or MODEL   # 投入したときのモデル
    ok = err = unsure = kept = 0
    for entry in client.messages.batches.results(batch_id):
        hid = entry.custom_id[1:]
        if state.get("regen"):   # 作り直し：サイトに出せない結果なら元の問いを残す
            try:
                rec = dict(to_record(response_text(entry.result.message)), model=model)
                if not publishable({hid: rec}):
                    raise ValueError("確信なし、または長すぎる")
            except Exception as e:
                log(f"  元の問いを残す: {hid}（{entry.result.type} {str(e)[:60]}）")
                kept += 1
                continue
            if not (done.get(hid) or {}).get("fixed"):
                done[hid] = keep_manual(done.get(hid), rec)
                ok += 1
            continue
        if entry.result.type == "succeeded":
            try:
                d = parse(response_text(entry.result.message))
                q = (d.get("question") or "").strip()
                if not q:
                    raise ValueError("question が空")
                done[hid] = keep_manual(done.get(hid), {
                    "question": q,
                    "questionEasy": (d.get("questionEasy") or "").strip(),
                    "answer": (d.get("answer") or "").strip(),
                    "answerEasy": (d.get("answerEasy") or "").strip(),
                    "confident": bool(d.get("confident", False)),
                    "model": model,
                })
                ok += 1
                if not done[hid]["confident"]:
                    unsure += 1
            except Exception as e:
                done[hid] = keep_manual(done.get(hid), {"error": f"parse: {str(e)[:80]}"})
                err += 1
        else:
            done[hid] = keep_manual(done.get(hid), {"error": str(entry.result.type)})
            err += 1

    json.dump(done, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    state["collected"] = True
    json.dump(state, open(STATE_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"取得完了: 成功{ok}（うち確信なし{unsure}・サイトには出さない） / 失敗{err} / 元の問いを残した{kept} / 累計{len(done)}")
    print("→ 内容を確認してから MODE=merge を実行してください。")


# ── merge ────────────────────────────────────────────────────────────

# also … 答えとは別に示された重要な判断（任意・手で入れる）。例：95548「欠格規定そのものは違憲」。
#   票数（10対5など）が「答え」に対するものだと分かるよう、答えの横に添えて出す。
# issues … 争点ごとの答えと人数（任意・手で入れる。判決原文で人数を確かめたものだけ）。
#   [{q: 争点の問い, a: 答え, split: [{label: 立場, n: 人数, names?: [氏名]}]}]
#   判例ページの冒頭に「問い｜答え｜人数」で出す（2026-12-05 外部レビュー01）。
SHARD_FIELDS = ("question", "questionEasy", "answer", "answerEasy", "also", "issues")
INDEX_FIELDS = (("q", "question"), ("qe", "questionEasy"),
                ("a", "answer"), ("ae", "answerEasy"), ("al", "also"))


def publishable(done):
    """サイトに出す問い。{判例ID: {question, answer, questionEasy?, answerEasy?}}
    エラー、AIが確信なしとしたもの、長すぎるものは出さない。
    やさしい版だけが長すぎる場合は、やさしい版だけを外す（表示側は通常版で代用する）。
    build_app_data.py もこの関数を使う（条件を1か所にまとめるため）。
    """
    out = {}
    for hid, v in done.items():
        q, a = v.get("question") or "", v.get("answer") or ""
        if v.get("issues") and (v.get("error") or not v.get("confident") or not q or not a):
            out[hid] = {"issues": v["issues"]}   # 問いは未生成（または不採用）でも、原文で確かめた人数は出す
            continue
        if v.get("error") or not v.get("confident") or not q or not a:
            continue
        if len(q) > Q_MAX or len(a) > A_MAX:
            continue
        rec = {"question": q, "answer": a}
        qe, ae = v.get("questionEasy") or "", v.get("answerEasy") or ""
        if qe and ae and len(qe) <= Q_MAX and len(ae) <= A_MAX:
            rec["questionEasy"], rec["answerEasy"] = qe, ae
        if v.get("also"):
            rec["also"] = v["also"]
        if v.get("issues"):
            rec["issues"] = v["issues"]
        out[hid] = rec
    return out


def merge():
    dry = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")
    if not os.path.exists(OUT_JSON):
        sys.exit(f"{OUT_JSON} がありません。先に collect してください。")
    done = load_done()
    qs = publishable(done)
    print(f"反映する問い: {len(qs)}件（生成済み {len(done)}件のうち）")

    # 判例シャード。無くなった問いは取り除く（何度実行しても同じ結果になる）
    touched = hit = 0
    for path, data in load_shards():
        changed = False
        for hid, rec in data.items():
            v = qs.get(hid)
            for f in SHARD_FIELDS:
                new = v.get(f) if v else None
                if new:
                    if rec.get(f) != new:
                        rec[f] = new
                        changed = True
                elif f in rec:
                    del rec[f]
                    changed = True
            if v:
                hit += 1
        if changed:
            touched += 1
            if not dry:
                json.dump(data, open(path, "w", encoding="utf-8"),
                          ensure_ascii=False, separators=(",", ":"))

    # 一覧用インデックス
    index = json.load(open(CASES_INDEX, encoding="utf-8"))
    idx_changed = 0
    for c in index:
        v = qs.get(str(c.get("id")))
        for short, f in INDEX_FIELDS:
            new = v.get(f) if v else None
            if new:
                if c.get(short) != new:
                    c[short] = new
                    idx_changed += 1
            elif short in c:
                del c[short]
                idx_changed += 1
    if idx_changed and not dry:
        json.dump(index, open(CASES_INDEX, "w", encoding="utf-8"), ensure_ascii=False)

    print(f"シャードに反映    : {hit}件（{touched}ファイル更新）")
    print(f"cases_index の変更: {idx_changed}項目")
    if dry:
        print("DRY_RUN のため書き込みませんでした。")


def main():
    mode = os.environ.get("MODE", "").lower()
    if mode == "preview":
        preview()
    elif mode == "merge":
        merge()
    elif mode in ("submit", "collect", "direct"):
        import anthropic
        client = anthropic.Anthropic()
        {"submit": submit, "collect": collect, "direct": direct}[mode](client)
    else:
        sys.exit("MODE に preview / submit / collect / direct / merge のいずれかを指定してください。")


if __name__ == "__main__":
    main()
