#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
hearings.py

最高裁の開廷期日（これから出る判決・開かれる弁論）を取り込み、サイトに載せる。

  裁判所サイトの「最高裁判所開廷期日情報」は、過ぎた期日を消していく。
  ここでは毎日取り込んで蓄積し、判決が出たあとは判例データと突き合わせて
  「予告 → 結果（最高裁の答え・割れ方）」をつなげる。

使い方:
  python scripts/hearings.py fetch     一覧を取得して data/hearings.json に蓄積。
                                       説明が未生成の件数を HEARINGS_TODO=件数 で出力（$GITHUB_ENV 用）
  python scripts/hearings.py describe  「事案の概要」PDFを読み、問いと説明をAIで生成（その場で1件ずつ）
  python scripts/hearings.py publish   判例データと突き合わせ、サイト用の public/app-data/hearings.json を出力

入力: 裁判所サイト（一覧ページ、事案の概要PDF）
      public/app-data/cases_index.json （判決が出たあとの突き合わせ用）
出力: data/hearings.json        期日の行（裁判所の表の1行＝1件。蓄積）
      data/hearing_briefs.json  事案の概要PDFごとの問いと説明（AI）
      public/app-data/hearings.json    サイト用（同じ日・同じ事案の行は1件にまとめる）

環境変数:
  DRY_RUN=1  fetch で書き込まず、読み取った行と表のHTML冒頭をログに出す（確認用）
  MODEL      既定 claude-sonnet-5-6（2026-12-25 変更。旧 claude-sonnet-5-5）
  KEEP_DAYS  サイト用に残す過去の日数（既定 60）
実行前: pip install requests beautifulsoup4（describe は pdfminer.six anthropic も）
"""
import datetime
import io
import json
import os
import re
import sys
import time
from urllib.parse import urljoin

LIST_URL = "https://www.courts.go.jp/saikosai/kengaku/saikousai_kijitsu/index.html"
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}

ROWS_JSON = "data/hearings.json"
BRIEFS_JSON = "data/hearing_briefs.json"
CASES_INDEX = "public/app-data/cases_index.json"
OUT_JSON = "public/app-data/hearings.json"

MODEL = os.environ.get("MODEL", "claude-sonnet-5-6")


def response_text(msg):
    """応答の text ブロックだけを連結する（先頭が text 以外のブロックでも落ちないように）。"""
    return "".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text")
KEEP_DAYS = int(os.environ.get("KEEP_DAYS", "60"))
MAX_TEXT = 8000     # AIに渡す「事案の概要」の上限文字数
Q_MAX, S_MAX = 45, 260

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925}
ZEN = str.maketrans("０１２３４５６７８９（）", "0123456789()")
DATE_RE = re.compile(r"(令和|平成)\s*(元|\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日")
TIME_RE = re.compile(r"(午前|午後)\s*(\d+)\s*時\s*(?:(\d+)\s*分)?")
CASENO_RE = re.compile(r"(令和|平成|昭和)\s*(元|\d+)\s*年?\s*\(([^)]+)\)\s*第?\s*(\d+)\s*号?")
DIV_RE = re.compile(r"(大法廷|第[一二三]小法廷)")
PDF_NOTE_RE = re.compile(r"[（(]\s*PDF[^）)]*[）)]")


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def jst_today():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)).date()


def load(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return default


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def clean(s):
    return re.sub(r"\s+", " ", PDF_NOTE_RE.sub("", (s or "").translate(ZEN))).strip()


def case_keys(text):
    """「令和6年(行ツ)第193号・令和6年(行ヒ)第230号」→ ['令和6(行ツ)193', '令和6(行ヒ)230']
    判例データの事件番号（cases_index の no）と同じ形にそろえる。"""
    out = []
    for m in CASENO_RE.finditer((text or "").translate(ZEN)):
        k = f"{m.group(1)}{m.group(2)}({m.group(3).strip()}){m.group(4)}"
        if k not in out:
            out.append(k)
    return out


# ── fetch ────────────────────────────────────────────────────────────

def expand_table(table):
    """表を「行×列」の格子にする。rowspan / colspan でまとめられたセルは同じセルを入れる。"""
    grid, carry = [], {}
    for tr in table.find_all("tr"):
        row, col = [], 0
        cells = tr.find_all(["th", "td"], recursive=False)
        ci = 0
        while ci < len(cells) or col in carry:
            if col in carry:
                cell, left = carry[col]
                row.append(cell)
                if left > 1:
                    carry[col] = (cell, left - 1)
                else:
                    del carry[col]
                col += 1
                continue
            cell = cells[ci]
            ci += 1
            rs = int(cell.get("rowspan") or 1)
            cs = int(cell.get("colspan") or 1)
            for _ in range(cs):
                row.append(cell)
                if rs > 1:
                    carry[col] = (cell, rs - 1)
                col += 1
        grid.append((tr, row))
    return grid


def column_map(header_cells):
    """見出しの文字から列の位置を決める（列の順番が変わっても動くように）。"""
    cols = {}
    for i, c in enumerate(header_cells):
        t = re.sub(r"\s+", "", c.get_text())
        if "期日" in t and "date" not in cols:
            cols["date"] = i
        elif "事件番号" in t:
            cols["no"] = i
        elif "事件名" in t:
            cols["name"] = i
        elif "審" in t:
            cols["lower"] = i
        elif "弁論" in t or "判決" in t:
            cols["kind"] = i
        elif "開廷" in t or "裁判長" in t:
            cols["place"] = i
        elif "備考" in t:
            cols["note"] = i
    return cols


def parse_list(html):
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    table = next((t for t in soup.find_all("table") if "事件番号" in t.get_text()), None)
    if table is None:
        return [], ""
    grid = expand_table(table)
    cols = {}
    rows, last_date, last_time, last_text = [], None, None, ""
    for tr, cells in grid:
        if not cols:
            if "事件番号" in tr.get_text():
                cols = column_map(cells)
            continue
        if not cells or "no" not in cols or cols["no"] >= len(cells):
            continue

        def cell(key):
            i = cols.get(key)
            return cells[i] if i is not None and i < len(cells) else None

        def text(key):
            c = cell(key)
            return clean(c.get_text(" ")) if c is not None else ""

        # 期日：空欄は「直前の行と同じ」
        dt = text("date")
        dm = DATE_RE.search(dt)
        if dm:
            y = ERA[dm.group(1)] + (1 if dm.group(2) == "元" else int(dm.group(2)))
            last_date = f"{y:04d}-{int(dm.group(3)):02d}-{int(dm.group(4)):02d}"
            tm = TIME_RE.search(dt)
            if tm:
                h = int(tm.group(2)) % 12 + (12 if tm.group(1) == "午後" else 0)
                last_time = f"{h:02d}:{int(tm.group(3) or 0):02d}"
            else:
                last_time = None
            last_text = dt
        # 事件番号はセルの中で改行されている（「令和6年(受)⏎第2433号」）。表示用に詰め、
        # 複数あるときは「・」でつなぐ
        no_text = re.sub(r"号\s+(?=(?:令和|平成|昭和))", "号・", re.sub(r"\)\s+第", ")第", text("no")))
        keys = case_keys(no_text)
        if not last_date or not keys:
            continue

        # 事案の概要PDF：行の中のリンクから探す（どの列にあっても拾う）
        gaiyo = None
        for a in tr.find_all("a", href=True):
            if "事案の概要" in a.get_text() or "jiangaiyou" in a["href"]:
                gaiyo = urljoin(LIST_URL, a["href"])
                break

        # 事件名：セルの文字からリンク（事案の概要）の文字を除く
        name = ""
        nc = cell("name")
        if nc is not None:
            name = clean(nc.get_text(" "))
            for a in nc.find_all("a"):
                name = name.replace(clean(a.get_text(" ")), "")
            name = clean(name.replace("事案の概要", ""))

        place = text("place")
        dv = DIV_RE.search(place)
        presiding = clean(re.sub(r"[・，、,:：]|裁判長", " ", DIV_RE.sub("", place)))
        kind_t = text("kind")
        kind = "判決" if "判決" in kind_t else ("弁論" if "弁論" in kind_t else kind_t)
        note_t = text("note")
        note = "抽選" if "抽選" in note_t else ("先着順" if "先着" in note_t else "")

        rows.append({
            "id": f"{last_date}|{keys[0]}",
            "date": last_date, "time": last_time, "dateText": last_text,
            "caseNumberText": no_text, "caseKeys": keys, "caseName": name,
            "lowerCourts": text("lower"), "kind": kind,
            "division": dv.group(1) if dv else "", "presiding": presiding,
            "note": note, "gaiyoUrl": gaiyo,
        })
    return rows, str(table)


def todo_briefs(rows, briefs, today):
    """説明をまだ作っていない事案の概要PDF（1週間以上前の期日は対象外）。"""
    since = (today - datetime.timedelta(days=7)).isoformat()
    out = []
    for r in rows.values():
        u = r.get("gaiyoUrl")
        if u and r["date"] >= since and u not in briefs and u not in out:
            out.append(u)
    return out


def cmd_fetch():
    import requests
    dry = os.environ.get("DRY_RUN", "").lower() in ("1", "true", "yes")
    r = requests.get(LIST_URL, headers=HEADERS, timeout=30)
    r.raise_for_status()
    r.encoding = r.apparent_encoding
    found, table_html = parse_list(r.text)
    log(f"開廷期日: {len(found)}行を読み取りました")
    for x in found:
        log(f"  {x['date']} {x['time'] or '--:--'} {x['kind']} {x['division']} {x['presiding']} "
            f"| {x['caseNumberText']} | {x['caseName']} | 傍聴:{x['note'] or '-'} "
            f"| 概要PDF:{'あり' if x['gaiyoUrl'] else 'なし'}")
    if dry or not found:
        # 表の組み方が想定と違うときに原因を調べられるよう、HTMLの冒頭を出す
        log("--- 表のHTML（冒頭3000字）---")
        log(table_html[:3000] if table_html else "（事件番号を含む表が見つかりません）")

    today = jst_today()
    rows = load(ROWS_JSON, {})
    new = 0
    for x in found:
        old = rows.get(x["id"])
        if old:
            x["firstSeen"] = old.get("firstSeen", today.isoformat())
        else:
            x["firstSeen"] = today.isoformat()
            new += 1
        x["lastSeen"] = today.isoformat()
        rows[x["id"]] = x
    log(f"新しい行: {new} / 蓄積: {len(rows)}")
    if not dry and found:
        save(ROWS_JSON, dict(sorted(rows.items())))
    todo = todo_briefs(rows, load(BRIEFS_JSON, {}), today)
    log(f"説明が未生成の事案: {len(todo)}")
    print(f"HEARINGS_TODO={len(todo)}")


# ── describe ─────────────────────────────────────────────────────────

SYSTEM = (
    "あなたは最高裁判所の裁判を一般読者向けに紹介する編集者です。"
    "これから判決が言い渡される、または弁論が開かれる事件について、"
    "裁判所が公表した「事案の概要」だけをもとに、何が争われているのかを伝えます。"
    "資料にない事実を補ってはいけません。最高裁の結論はまだ出ていないので、予想は書きません。"
    "特定の立場に誘導する言い回しは避け、中立に書いてください。"
)

PROMPT = """次は、最高裁判所が公表した「事案の概要」です。この事件で最高裁が判断することになる中心的な争点を、読者が一目で内容をつかめる「問い」にし、あわせて短く説明してください。

【事件名】{caseName}
【期日の種類】{kind}（{division}）

【事案の概要（裁判所の公表資料）】
{text}

守ること:
1. 問いは1つの争点だけにする。争点が複数あるときは、最も重要な1つを選ぶ。
2. 問いは肯定形で素直に聞く。「はい／いいえ」で答えられる形にする。
3. 「本件」「上告人」「被上告人」「原審」のような、資料を読んでいないと分からない言葉を使わない。
4. 最高裁がどう判断するかの予想や見通しは書かない。
5. 評価を含む言葉を使わない。結論が争われている事柄は、資料の書き方に沿った中立な言葉で書く。
   例：「選挙権を剥奪する」「権利を奪う」ではなく「選挙権を認めない」。「差別する」ではなく「区別する」「異なる扱いをする」。
6. 字数を守る。

以下のJSONだけを出力してください。前置き・後書き・コードブロックは不要です。

{{
  "question": "30字以内の疑問文。事件の具体的な中身が分かること。例「受刑者に選挙権を認めない規定は憲法違反か？」",
  "questionEasy": "同じ問いを、法律用語をできるだけ使わず30字以内で。",
  "summary": "120〜200字。誰が何を求めている事件か、何が争点か、これまでの裁判所（一審・二審）がどう判断したかを、資料に書かれている範囲で。",
  "lower": "これまでの裁判所の結論を20字以内で。例「一審・二審とも請求を退けた」「二審は違憲と判断」。資料から分からなければ空文字。",
  "confident": true または false（資料から争点をはっきり読み取れたら true）
}}"""


def parse_json(text):
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip()).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise ValueError(f"JSON抽出失敗: {text[:100]}")
        return json.loads(m.group(0))


def fetch_pdf_text(url):
    import requests
    from pdfminer.high_level import extract_text
    r = requests.get(url, headers=HEADERS, timeout=60)
    r.raise_for_status()
    return re.sub(r"[ \t　]+", " ", extract_text(io.BytesIO(r.content)) or "").strip()


def cmd_describe():
    import anthropic
    client = anthropic.Anthropic()
    retryable = tuple(getattr(anthropic, n) for n in
                      ("RateLimitError", "APIConnectionError", "InternalServerError")
                      if hasattr(anthropic, n))
    rows = load(ROWS_JSON, {})
    briefs = load(BRIEFS_JSON, {})
    todo = todo_briefs(rows, briefs, jst_today())
    log(f"説明を生成する事案: {len(todo)}件")
    ok = err = 0
    for url in todo:
        rep = next(r for r in rows.values() if r.get("gaiyoUrl") == url)
        try:
            text = fetch_pdf_text(url)
        except Exception as e:
            code = getattr(getattr(e, "response", None), "status_code", None)
            if code in (403, 404, 410):
                # 裁判所サイトから消えたPDF。やり直しても変わらないので記録して終わり
                briefs[url] = {"error": f"gone: HTTP {code}"}
                log(f"  PDFが見つかりません（HTTP {code}）: {url}")
            else:
                # 一時的な取得の失敗は記録しない（翌日やり直す）
                log(f"  PDF取得に失敗 {url}: {type(e).__name__}")
            err += 1
            continue
        if len(text) < 100:
            # 画像だけのPDFなど。毎日やり直しても変わらないので記録して終わり
            briefs[url] = {"error": "notext", "chars": len(text)}
            err += 1
            continue
        kw = dict(model=MODEL, max_tokens=4000, system=SYSTEM, messages=[{"role": "user", "content": PROMPT.format(
            caseName=rep.get("caseName") or "", kind=rep.get("kind") or "",
            division=rep.get("division") or "", text=text[:MAX_TEXT])}])
        msg = None
        for i in range(3):
            try:
                msg = client.messages.create(**kw)
                break
            except retryable as e:
                if i == 2:
                    log(f"  失敗 {url}: {type(e).__name__}")
                else:
                    time.sleep(30 * (i + 1))
            except Exception as e:
                log(f"  失敗 {url}: {type(e).__name__} {str(e)[:100]}")
                break
        if msg is None:
            err += 1
            continue
        try:
            d = parse_json(response_text(msg))
            q = (d.get("question") or "").strip()
            if not q:
                raise ValueError("question が空")
            briefs[url] = {
                "question": q,
                "questionEasy": (d.get("questionEasy") or "").strip(),
                "summary": (d.get("summary") or "").strip(),
                "lower": (d.get("lower") or "").strip(),
                "confident": bool(d.get("confident", False)),
                "model": MODEL, "chars": len(text),
            }
            ok += 1
        except Exception as e:
            briefs[url] = {"error": f"parse: {str(e)[:80]}"}
            err += 1
        time.sleep(1)
    save(BRIEFS_JSON, dict(sorted(briefs.items())))
    print(f"生成完了: 成功{ok} / 失敗{err} / 累計{len(briefs)}")


# ── publish ──────────────────────────────────────────────────────────

def usable_brief(b):
    """サイトに出す説明。エラー、AIが確信なしとしたもの、長すぎるものは出さない。"""
    if not b or b.get("error") or not b.get("confident"):
        return None
    q, s = b.get("question") or "", b.get("summary") or ""
    if not q or len(q) > Q_MAX or len(s) > S_MAX:
        return None
    return b


def cmd_publish():
    rows = load(ROWS_JSON, {})
    briefs = load(BRIEFS_JSON, {})
    since = (jst_today() - datetime.timedelta(days=KEEP_DAYS)).isoformat()

    # 判例データ：日付ごとに {事件番号: 判例}。判決が出たあとの突き合わせに使う
    by_date = {}
    for c in load(CASES_INDEX, []):
        for k in case_keys(c.get("no") or ""):
            by_date.setdefault(c.get("sd"), {})[k] = c

    # 同じ日・同じ事案（同じ概要PDF。無ければ同じ事件名と法廷）の行を1件にまとめる
    groups = {}
    for r in sorted(rows.values(), key=lambda x: x["id"]):
        if r["date"] < since:
            continue
        gk = (r["date"], r.get("gaiyoUrl") or f"{r.get('caseName')}|{r.get('division')}|{r.get('kind')}")
        groups.setdefault(gk, []).append(r)

    items = []
    for (date, _), rs in groups.items():
        head = rs[0]
        d = int(date.replace("-", ""))
        it = {
            "d": d, "t": head.get("time") or "", "kind": head.get("kind") or "",
            "div": head.get("division") or "", "presiding": head.get("presiding") or "",
            "name": head.get("caseName") or "", "no": head.get("caseNumberText") or "",
            "n": len(rs), "note": next((r["note"] for r in rs if r.get("note")), ""),
        }
        if head.get("gaiyoUrl"):
            it["gaiyo"] = head["gaiyoUrl"]
        b = usable_brief(briefs.get(head.get("gaiyoUrl")))
        if b:
            it["q"] = b["question"]
            if b.get("questionEasy") and len(b["questionEasy"]) <= Q_MAX:
                it["qe"] = b["questionEasy"]
            it["sum"] = b["summary"]
            if b.get("lower"):
                it["lower"] = b["lower"][:30]
        # 結果：同じ日に、同じ事件番号の判例が載っていればつなぐ
        if it["kind"] == "判決":
            hit = {}
            for r in rs:
                for k in r.get("caseKeys") or []:
                    c = by_date.get(d, {}).get(k)
                    if c:
                        hit[c["id"]] = c
            if hit:
                cs = sorted(hit.values(), key=lambda c: (0 if c.get("q") else 1, int(c["id"])))
                it["caseId"] = cs[0]["id"]
                if cs[0].get("q") and cs[0].get("a"):
                    it["rq"], it["ra"] = cs[0]["q"], cs[0]["a"]
        items.append(it)

    items.sort(key=lambda x: (x["d"], x["t"], x["no"]))
    out = {"items": items}
    # 中身が変わったときだけ書く（毎日むだなコミットと再デプロイを起こさない）
    if load(OUT_JSON, None) == out:
        print(f"サイト用データ: 変更なし（{len(items)}件）")
        return
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    json.dump(out, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False)
    linked = sum(1 for i in items if i.get("caseId"))
    print(f"サイト用データを更新: {len(items)}件（説明あり {sum(1 for i in items if i.get('q'))} / 結果とつながった {linked}）")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "fetch":
        cmd_fetch()
    elif cmd == "describe":
        cmd_describe()
    elif cmd == "publish":
        cmd_publish()
    else:
        sys.exit("使い方: hearings.py fetch | describe | publish")
