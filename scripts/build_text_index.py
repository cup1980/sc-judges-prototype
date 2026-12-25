#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_text_index.py（v2）

XserverのPDFから判決本文を抽出し、トピック検索用のインデックスを作る。
一度作れば、以後のトピック定義（NHK受信料／統一教会などのキーワード集計）は
このファイルへの検索だけで完結する。

対象（既定）:
  2000年以降  or  大法廷  or  個別意見あり  → 約3,615件（全体の12.3%）
  昭和20〜40年代の判例（全体の7割）はトピック対象にならないため除外。
  大法廷条件で古い有名判例（砂川・猿払など）は拾える。

入力 : data/opinions_detail.json
出力 : data/text_index.jsonl.gz
        1行1判例 {"hanreiId","caseNumber","caseName","date","sd","division","text","chars"}

リジューム:
  既存の出力を読み込み、本文取得済みのIDはスキップして追記する。
  Xserverのタイムアウトで途中終了しても、再実行すれば続きから走る。

環境変数:
  PDF_BASE   PDFのベースURL（既定 https://cup1980.xsrv.jp/pdf/）
  YEAR_FROM  対象の西暦下限（既定 2000）
  WORKERS    並列数（既定 4。Xserver負荷配慮）
  SLEEP      各取得の間隔秒（既定 0.3）
  LIMIT      先頭N件だけ処理（試運転用。既定 0＝全件）
  EXTRA_IDS  追加で必ず含める hanreiId をカンマ区切りで指定
  OUT_PATH   出力先（既定 data/text_index.jsonl.gz）。別の名前にすると、既定のファイルにある判例は取らない
             （点検用の本文 data/text_archive.jsonl.gz を作るとき。要約や問いの対象は既定のファイルで決まるので混ぜない）
  MAX_TODO   今回の処理件数がこれを超えたら何もせず中止（既定 0＝無制限。日次更新で指定）
実行前: pip install requests pdfminer.six
"""

import gzip
import io
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from pdfminer.high_level import extract_text

PDF_BASE = os.environ.get("PDF_BASE", "https://cup1980.xsrv.jp/pdf/").rstrip("/")
YEAR_FROM = int(os.environ.get("YEAR_FROM", "2000"))
WORKERS = int(os.environ.get("WORKERS", "4"))
SLEEP = float(os.environ.get("SLEEP", "0.3"))
LIMIT = int(os.environ.get("LIMIT", "0"))
EXTRA_IDS = {s.strip() for s in (os.environ.get("EXTRA_IDS", "")).split(",") if s.strip()}

DETAIL_JSON = "data/opinions_detail.json"
MAIN_PATH = "data/text_index.jsonl.gz"
OUT_PATH = os.environ.get("OUT_PATH") or MAIN_PATH

HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch; +github-actions)"}
RETRIES = 4
TIMEOUT = 60
SAVE_EVERY = 200
MAX_CHARS = 300_000

GENGO_BASE = {"明治": 1867, "大正": 1911, "昭和": 1925, "平成": 1988, "令和": 2018}
DATE_RE = re.compile(r"(明治|大正|昭和|平成|令和)(\d+|元)年(\d+)月(\d+)日")


def to_sd(date_str):
    """『令和8年6月22日』→ 20260622。不明は 0。"""
    m = DATE_RE.search(date_str or "")
    if not m:
        return 0
    y = GENGO_BASE[m.group(1)] + (1 if m.group(2) == "元" else int(m.group(2)))
    return y * 10000 + int(m.group(3)) * 100 + int(m.group(4))


def is_target(rec):
    if rec.get("hanreiId") in EXTRA_IDS:
        return True
    if to_sd(rec.get("date")) >= YEAR_FROM * 10000 + 101:
        return True
    if rec.get("division") == "大法廷":
        return True
    if rec.get("individualOpinions"):
        return True
    return False


CJK = r"\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef\u3000-\u303f"


def normalize(t):
    """検索用に整形。
    判決PDFは語の途中で改行が入るため、改行は必ず潰す。さらに日本語文字どうしの
    間の空白も詰める。ここを省くと「世界平和統一 家庭連合」となり、
    「世界平和統一家庭連合」で検索したときに空振りする。
    英数字の間の空白は語の区切りなので残す（GPS 捜査 など）。
    """
    if not t:
        return ""
    t = t.replace("\u3000", " ")
    t = re.sub(r"[\r\n\t\f\v]+", " ", t)
    t = re.sub(r"[ ]{2,}", " ", t)
    # 日本語文字に挟まれた空白を除去（繰り返して連続分も詰める）
    for _ in range(3):
        t = re.sub(r"([" + CJK + r"]) +(?=[" + CJK + r"])", r"\1", t)
    return t.strip()[:MAX_CHARS]


def fetch_one(rec):
    hid = rec["hanreiId"]
    url = f"{PDF_BASE}/hanrei-pdf-{hid}.pdf"
    base = {
        "hanreiId": hid,
        "caseNumber": rec.get("caseNumber"),
        "caseName": rec.get("caseName"),
        "date": rec.get("date"),
        "sd": to_sd(rec.get("date")),
        "division": rec.get("division"),
    }
    last = ""
    for i in range(RETRIES):
        try:
            resp = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
            if resp.status_code == 404:
                return dict(base, text="", chars=0, err="404")
            resp.raise_for_status()
            text = normalize(extract_text(io.BytesIO(resp.content)))
            time.sleep(SLEEP)
            return dict(base, text=text, chars=len(text))
        except Exception as e:
            last = f"{type(e).__name__} {str(e)[:80]}"
            time.sleep(2 ** i)
    return dict(base, text="", chars=0, err=last)


def load_done(path):
    done = {}
    if not os.path.exists(path):
        return done
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                continue
            if o.get("chars", 0) > 0:      # 失敗行は「済」にせず再挑戦させる
                done[o["hanreiId"]] = o
    return done


def save(path, rows):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        for o in rows:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def main():
    if not os.path.exists(DETAIL_JSON):
        sys.exit(f"{DETAIL_JSON} が見つかりません。")

    src = json.load(open(DETAIL_JSON, encoding="utf-8"))
    targets = [r for r in src if is_target(r)]
    print(f"全{len(src)}件 / 対象{len(targets)}件 "
          f"({YEAR_FROM}年以降 or 大法廷 or 個別意見あり)", file=sys.stderr)

    done = load_done(OUT_PATH)
    if done:
        print(f"既存インデックス {len(done)}件 → スキップして続行", file=sys.stderr)

    skip = load_done(MAIN_PATH) if OUT_PATH != MAIN_PATH else {}
    todo = [r for r in targets if r["hanreiId"] not in done and r["hanreiId"] not in skip]
    if LIMIT:
        todo = todo[:LIMIT]
        print(f"LIMIT={LIMIT} 試運転モード", file=sys.stderr)
    print(f"今回処理 {len(todo)}件", file=sys.stderr)

    # 安全装置：日次更新では新着の数件しか処理しないはず。
    # 設定ミスで全件を取りに行くと、裁判所サイトに大量のアクセスをしてしまうため止める。
    max_todo = int(os.environ.get("MAX_TODO", "0") or 0)
    if max_todo and len(todo) > max_todo:
        sys.exit(f"処理対象が{len(todo)}件あり、上限（MAX_TODO={max_todo}）を超えています。"
                 "設定を確認してください。中止します。")

    if not todo:
        print("処理対象なし。終了します。", file=sys.stderr)
        return

    rows = list(done.values())
    save_every = max(SAVE_EVERY, len(todo) // 10)   # 件数が多いときは中間保存を減らす（保存のたびに全体を書き直すため）
    ok = ng = 0
    t0 = time.time()

    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = [ex.submit(fetch_one, r) for r in todo]
        for i, fu in enumerate(as_completed(futs), 1):
            o = fu.result()
            rows.append(o)
            if o["chars"] > 0:
                ok += 1
            else:
                ng += 1
                print(f"  失敗 {o['hanreiId']}: {o.get('err')}", file=sys.stderr)
            if i % save_every == 0:
                save(OUT_PATH, rows)
                print(f"  ...{i}/{len(todo)} ok={ok} ng={ng} "
                      f"{time.time()-t0:.0f}s (中間保存)", file=sys.stderr)

    rows.sort(key=lambda x: -(x.get("sd") or 0))
    save(OUT_PATH, rows)

    size = os.path.getsize(OUT_PATH) / 1024 / 1024
    chars = sum(r.get("chars", 0) for r in rows)
    print("-" * 50, file=sys.stderr)
    print(f"完了 成功{ok} / 失敗{ng} / 経過{time.time()-t0:.0f}s", file=sys.stderr)
    print(f"{OUT_PATH}: {size:.1f} MB / 収録{len(rows)}件 / 総文字数{chars:,}", file=sys.stderr)
    if ng:
        print("※ 再実行すれば失敗分だけ再挑戦します。", file=sys.stderr)


if __name__ == "__main__":
    main()
