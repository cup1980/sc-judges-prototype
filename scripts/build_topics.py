#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_topics.py

count_topics.py の結果（topic_hits.json）を、フロントエンドが読む公開用データに変換する。

調査用の topic_hits.json は score や matched など内部情報を含み容量も大きいので、
表示に必要な項目だけに絞り、判例IDで固定した形にする。
判例IDで持つため、以後データ更新があってもトピックの中身は揺れない。

v4: 選挙事件に「どの議席の選挙か」（seat。小選挙区／比例代表／選挙区など）を付ける。読み取れないものは付けない。
    「まず読む判例」（picks）と、手で補う選挙名（labels）を topics_essays.json から取り込む。
v3: 選挙事件に「何年のどの選挙か」（elec）を付ける（判決全文から機械的に読み取る）。
v2: 判例カードに出す一行要約（gist）をシャードから取り込む。
    「棄却」だけでは誰が何を求めた事件か伝わらないため、争点と結論を1文で添える。
    優先順は legalPoint（争点と判断の核心）→ summary。どちらも無ければ空。

入力: data/topic_hits.json
      data/topics_essays.json（人が書いた解説文。任意）
      public/app-data/cases_index.json
      public/app-data/cases/*.json（要約の取得元）
      public/app-data/meta.json（シャード数）
出力: public/app-data/topics.json
        {
          "generated": "2026-08-14",
          "topics": [
            {"slug","label","lead","count","span",
             "cases":[{"id","name","date","sd","div","field","outcome","opi","opn","opp","gist"}]}
          ]
        }

並び順: 判例は新しい順（sd降順）、トピックは件数の多い順。
"""

import gzip
import json
import os
import re
import sys
from datetime import date

HITS = "data/topic_hits.json"
ESSAYS = "data/topics_essays.json"
INDEX = "public/app-data/cases_index.json"
META = "public/app-data/meta.json"
SHARD_DIR = "public/app-data/cases"
OUT = "public/app-data/topics.json"

TEXT_INDEX = "data/text_index.jsonl.gz"   # 判決全文（選挙の年と種類を読み取る）

MIN_CASES = int(os.environ.get("MIN_CASES", "3"))   # これ未満のトピックは出力しない
GIST_MAX = int(os.environ.get("GIST_MAX", "100"))   # 一行要約の最大文字数


# ---- 選挙事件の「何年のどの選挙か」（v3・2026-12-05 外部レビュー10）----
# 一票の格差のように同じ正式事件名（選挙無効請求事件）が並ぶテーマで、どれを読むか選べるようにする。
# 判決全文の「〇年〇月〇日施行の…選挙（以下「本件選挙」という」等から機械的に読み取る。読み取れないものは付けない。
_KD = {"〇": 0, "○": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_ERA = {"昭和": 1925, "平成": 1988, "令和": 2018}
_N = "[元0-9０-９〇○一二三四五六七八九十]+"
_DATE = re.compile(f"(昭和|平成|令和)({_N})年({_N})月({_N})日")
_BODY = re.compile(r"(衆議院|参議院|東京都議会|[一-龥]{1,3}[道府県]議会|[一-龥]{1,4}市議会)")


def _num(s):
    s = s.translate(str.maketrans("０１２３４５６７８９", "0123456789"))
    if s == "元":
        return 1
    if s.isdigit():
        return int(s)
    if "十" in s:
        a, b = s.split("十", 1)
        return (_KD.get(a, 1) if a else 1) * 10 + (_KD.get(b, 0) if b else 0)
    v = 0
    for ch in s:
        if ch not in _KD:
            return None
        v = v * 10 + _KD[ch]
    return v


def election_label(text):
    """例：『2022年参院選』『2023年千葉県議選』。読み取れなければ None。"""
    if not text:
        return None
    cands = []
    i = text.find("（以下「本件選挙」")
    if i > 0:
        cands.append(text[max(0, i - 120):i])
    for pat in (f"(?:昭和|平成|令和){_N}年{_N}月{_N}日(?:に)?(?:施行|行われ)(?:の|された|た)[^。]{{0,20}}?(?:衆議院|参議院)",
                f"(?:昭和|平成|令和){_N}年{_N}月{_N}日の本件(?:衆議院|参議院)"):
        m = re.search(pat, text)
        if m:
            cands.append(m.group(0))
    for sn in cands:
        ds = list(_DATE.finditer(sn))
        bs = list(_BODY.finditer(sn))
        if not ds or not bs:
            continue
        d = ds[-1]
        y = _num(d.group(2))
        if y is None:
            continue
        after = [b for b in bs if b.start() > d.start()] or bs
        body = after[0].group(1)
        kind = {"衆議院": "衆院選", "参議院": "参院選", "東京都議会": "都議選"}.get(body, body.replace("議会", "議選"))
        return f"{_ERA[d.group(1)] + y}年{kind}"
    return None


def seat_label(text, elec):
    """どの議席の選挙が争われたか。小選挙区／比例代表／中選挙区／選挙区／地方区。読み取れなければ None（推測しない）。"""
    t = re.sub(r"\s+", "", text or "")
    if not t or not elec:
        return None
    if elec.endswith("衆院選"):
        if "における比例代表選挙は無効" in t:
            return "比例代表"
        if re.search(r"小選挙区選挙」という。[）)]の選挙区割り|における小選挙区選挙は無効", t):
            return "小選挙区"
        # 小選挙区比例代表並立制になる前の衆院選（1993年まで）は中選挙区制
        return "中選挙区" if int(elec[:4]) <= 1993 else None
    if elec.endswith("参院選"):
        if re.search(r"選挙区選出[）)]?議員", t):
            return "選挙区"
        return "地方区" if "地方選出議員" in t else None   # 1980年までの呼び方
    return None


def short_court(name):
    for a, b in (("高等裁判所", "高裁"), ("地方裁判所", "地裁"), ("家庭裁判所", "家裁"), ("簡易裁判所", "簡裁")):
        name = name.replace(a, b)
    return name


def load_election_labels(ids, fixed=None):
    """選挙事件のIDだけ全文を読み、{id: (選挙名, 議席の種類)} を返す。全文が無ければ空。
    fixed … 自動で読み取れない判例に手で付けた選挙名（topics_essays.json の labels）"""
    out = {}
    if not ids or not os.path.exists(TEXT_INDEX):
        return out
    with gzip.open(TEXT_INDEX, "rt", encoding="utf-8") as f:
        for line in f:
            try:
                r = json.loads(line)
            except Exception:
                continue
            if r.get("hanreiId") in ids:
                text = r.get("text", "")
                lab = election_label(text) or ((fixed or {}).get(r["hanreiId"]) or {}).get("elec")
                if lab:
                    out[r["hanreiId"]] = (lab, seat_label(text, lab))
    return out


class ShardReader:
    """判例本文シャードを必要な分だけ読む（50ファイルを一度に開かない）。"""

    def __init__(self, shard_dir, shards):
        self.dir = shard_dir
        self.shards = shards or 50
        self.cache = {}

    def get(self, cid):
        try:
            n = int(cid) % self.shards
        except (TypeError, ValueError):
            return None
        if n not in self.cache:
            path = os.path.join(self.dir, f"{n}.json")
            try:
                self.cache[n] = json.load(open(path, encoding="utf-8"))
            except Exception:
                self.cache[n] = {}
        return self.cache[n].get(str(cid))


def make_gist(rec):
    """一覧カード用の一行要約。争点と結論が分かる legalPoint を優先する。"""
    if not rec:
        return ""
    text = (rec.get("legalPoint") or rec.get("summary") or "").strip()
    if not text:
        return ""
    text = re.sub(r"\s+", " ", text)
    if len(text) <= GIST_MAX:
        return text
    # 文の途中で切らない。最初の句点までで収まるならそこまで。
    head = text[:GIST_MAX]
    cut = head.rfind("。")
    return (head[:cut + 1] if cut >= 20 else head.rstrip() + "…")


def main():
    for p in (HITS, INDEX):
        if not os.path.exists(p):
            sys.exit(f"{p} がありません。")

    hits = json.load(open(HITS, encoding="utf-8"))

    # 人が書いた解説文。判例の要約ではなく、事件どうしのつながりと変化を書いた記事。
    # テーマページの中身をリンク集で終わらせないための中核。
    essays, labels = {}, {}
    if os.path.exists(ESSAYS):
        raw = json.load(open(ESSAYS, encoding="utf-8"))
        essays, labels = raw.get("essays", {}), raw.get("labels", {})
        print(f"解説文: {len(essays)}本")
    else:
        print(f"{ESSAYS} がありません（解説文なしで生成します）")
    idx = {r["id"]: r for r in json.load(open(INDEX, encoding="utf-8"))}

    shards = 50
    try:
        shards = json.load(open(META, encoding="utf-8")).get("shards", 50)
    except Exception:
        print(f"{META} を読めませんでした。シャード数は既定の50を使います。")
    reader = ShardReader(SHARD_DIR, shards)

    topics, skipped, missing, no_gist = [], [], 0, 0
    # 検索の案内に使う別名は辞書の主要語（topic_hits.json には入っていない）
    try:
        aliases = {x["slug"]: x.get("primary", [])
                   for x in json.load(open("data/topics_keywords.json", encoding="utf-8"))["topics"]}
    except Exception:
        aliases = {}

    elec_ids = {h["hanreiId"] for t in hits.values() for h in t["hits"]
                 if "選挙" in (idx.get(h["hanreiId"], {}).get("name") or "")}
    elec = load_election_labels(elec_ids, labels)
    print(f"選挙の年・種類: {len(elec)}/{len(elec_ids)}件で読み取り（議席の種類まで {sum(1 for v in elec.values() if v[1])}件）")

    for slug, t in hits.items():
        cases = []
        for h in t["hits"]:
            meta = idx.get(h["hanreiId"])
            if not meta:
                missing += 1
                continue
            cases.append({
                "id": meta["id"],
                "name": meta["name"],
                "date": meta["date"],
                "sd": meta["sd"],
                "div": meta["div"],
                "field": meta["field"],
                "outcome": meta["outcome"],
                "opi": meta.get("opi", 0),
                **({"opn": meta["opn"]} if meta.get("opn") else {}),   # 個別意見の本数・書いた人数（表示をほかの画面とそろえる）
                **({"opp": meta["opp"]} if meta.get("opp") else {}),
                "gist": make_gist(reader.get(h["hanreiId"])),
                **({"elec": elec[meta["id"]][0]} if meta["id"] in elec else {}),
                **({"seat": elec[meta["id"]][1]} if meta["id"] in elec and elec[meta["id"]][1] else {}),
                # 原審の裁判所（同じ日に出た判決を見分けるため。例：札幌高裁）
                **({"gc": short_court(gc)} if (gc := (reader.get(h["hanreiId"]) or {}).get("genshinCourt")) else {}),
            })
            if not cases[-1]["gist"]:
                no_gist += 1

        if len(cases) < MIN_CASES:
            skipped.append((t["label"], len(cases)))
            continue

        cases.sort(key=lambda c: -(c["sd"] or 0))   # 新しい順
        item = {
            "slug": slug,
            "label": t["label"],
            "lead": t.get("lead", ""),
            # 判例検索でこの語が入力されたらテーマへ案内する（App.jsx の topicHits）
            "aliases": aliases.get(slug, []),
            "count": len(cases),
            "span": f"{cases[-1]['date']}〜{cases[0]['date']}" if cases else "",
            "cases": cases,
        }
        es = essays.get(slug)
        if es:
            item["essayTitle"] = es.get("title", "")
            item["essay"] = es.get("essay", [])
            # まず読む判例（人が選んだもの）。テーマから外れた判例は出さず、知らせる
            have = {c["id"] for c in cases}
            picks = [x for x in es.get("picks", []) if x.get("id") in have and x.get("why")]
            if len(picks) != len(es.get("picks", [])):
                print(f"※ {slug}: まず読む判例のうち、テーマに無い判例があります: {[x.get('id') for x in es['picks'] if x.get('id') not in have]}")
            if picks:
                item["picks"] = picks
        topics.append(item)

    topics.sort(key=lambda x: -x["count"])

    out = {
        "generated": date.today().isoformat(),
        "topicCount": len(topics),
        "caseCount": sum(t["count"] for t in topics),
        "topics": topics,
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    size = os.path.getsize(OUT) / 1024
    print(f"トピック {len(topics)}件 / 判例 延べ{out['caseCount']}件")
    for t in topics:
        mark = "解説あり" if t.get("essay") else "解説なし"
        print(f"  {t['count']:>3}件  {mark}  {t['label']}  ({t['span']})")
    no_essay = [t["label"] for t in topics if not t.get("essay")]
    if no_essay:
        print(f"\n解説文が未作成のテーマ: {', '.join(no_essay)}")
    if skipped:
        print(f"\n除外（{MIN_CASES}件未満）:")
        for label, n in skipped:
            print(f"  {n}件  {label}")
    if missing:
        print(f"\n※ cases_index に無い判例を {missing}件スキップしました。")
    if no_gist:
        print(f"※ 要約が取得できなかった判例が {no_gist}件あります（カードは事件名のみ表示）。")
    print(f"\n{OUT}: {size:.1f} KB")


if __name__ == "__main__":
    main()
