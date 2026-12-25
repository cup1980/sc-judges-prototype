#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_app_data.py（v2）
アプリ同梱用データを public/app-data/ に生成する。

入力（data/）:
  opinions_detail.json, opinions_summary.json, judges.json
出力（public/app-data/）:
  judges.json        … 判事一覧（あれば公式196名。コピー）
  judge_index.json   … { judgeId: [ {id, type}, ... ] }  個別意見の著者として
                        その判事が書いた判例ID＋意見種別。detailから自動生成。
  cases_index.json   … 起動時に読む軽い判例一覧（検索/一覧用・URLは持たない）
  cases/<shard>.json  … 判例を開いた時に読む本文（要約全文＋個別意見）。
                        shard = int(hanreiId) % SHARDS。
  meta.json          … 件数・SHARDS・URLベース・生成日時

URLはidから生成（同梱しない）:
  PDF=https://www.courts.go.jp/assets/hanrei/hanrei-pdf-<id>.pdf
  詳細=https://www.courts.go.jp/hanrei/<id>/detail2/index.html

v2変更点:
  - judge_index を detail から自動生成（利用者が作らなくてよい）。
  - 和暦 date を並べ替え用の数値 sd(yyyymmdd) と年 y に変換し cases_index に格納。
  - cases_index を sd 降順（新しい順）で出力。
環境変数: SHARDS（既定 50）
          JUDGES_ONLY=1 … 判事一覧（judges.json）と meta.json の人数だけを更新する。
                          判例シャードには触れない（シャードを作り直すと、後から統合した
                          個別意見の要約が消えるため。build-judges ワークフローが使う）。
"""
import json
import re, os, sys, re, datetime

SRC = "data"
OUT = "public/app-data"
SHARDS = int(os.environ.get("SHARDS", "50"))

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925, "大正": 1911, "明治": 1867}
_DATE_RE = re.compile(r"(令和|平成|昭和|大正|明治)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日")


def opinion_counts(ops):
    """個別意見の「本数」と「書いた人数」。opi は裁判官ごとの件数で、連名や追加意見があると
    本数とも人数とも合わない（夫婦別姓2021: 4本・7人なのに opi=7）。
    opn … 本数（連名は1本、追加意見は別の1本）, opp … 書いた裁判官の人数（重複なし）
    """
    groups, people = set(), set()
    for o in ops:
        nm = re.sub(r"\s", "", o.get("judge") or "")
        if not nm:
            continue
        people.add(nm)
        names = frozenset([nm] + [re.sub(r"\s", "", x) for x in (o.get("jointWith") or [])])
        groups.add((o.get("opinionType"), names))
    return {"opn": len(groups), "opp": len(people)} if groups else {}

def parse_date(s):
    """和暦 '平成18年3月3日' -> (yyyymmdd:int, year:int)。不明は(0,0)。"""
    if not s:
        return 0, 0
    m = _DATE_RE.search(s)
    if not m:
        return 0, 0
    era, yy, mm, dd = m.group(1), m.group(2), int(m.group(3)), int(m.group(4))
    yy = 1 if yy == "元" else int(yy)
    year = ERA[era] + yy
    return year * 10000 + mm * 100 + dd, year

def load(name):
    p = os.path.join(SRC, name)
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else None

# --- 判事の出身（複数ラベル）・就任日などを導出 ---
PRIMARY_OVERRIDE = {"岡村和美": "行政官", "山元裕史": "検察官"}  # 山元: 前次長検事（略歴の自動判定が効かないため指定）  # 弁護士登録→検事→消費者庁長官（枠は行政官）

def career_tags(career):
    tags = []
    def add(t):
        if t not in tags:
            tags.append(t)
    for c in career or []:
        e = c.get("event", "") or ""
        if "検事任官" in e or re.search(r"検事(に任|任官)", e):
            add("検察官")
        if "判事補任官" in e or "判事補" in e:
            add("裁判官")
        if ("弁護士" in e) and ("登録" in e or "名簿" in e):
            add("弁護士")
        if re.search(r"(助手|講師|助教授|教授)", e) and re.search(r"(大学|ロースクール|法学部|研究科|大学院)", e):
            add("学者")
        if "入省" in e or "外務省" in e or "通商産業省" in e or "通産省" in e:
            add("行政官")
        if re.search(r"(消費者庁長官|内閣法制局|事務次官|外務事務次官|大使|長官)", e) and "最高裁判所" not in e:
            add("行政官")
    return tags

def prevpost_tag(p):
    if not p:
        return None
    if "弁護士" in p:
        return "弁護士"
    if "検事" in p:
        return "検察官"
    if "教授" in p or "講師" in p:
        return "学者"
    if "外交官" in p or "大使" in p or "外務" in p:
        return "行政官"
    if "法制局" in p or "局長" in p or "次官" in p or "侍従" in p:
        return "行政官"
    if "裁判所" in p or "判事" in p or "大審院" in p or "控訴院" in p:  # 大審院・控訴院は戦前の裁判所（1947年任命の5名）
        return "裁判官"
    return None

def appointed_of(j):
    """就任日の表示文字列とソート用数値（最高裁判事として就任した日）。
    v1.0.38：略歴の「最高裁判所判事」「最高裁判所長官」のうち最初のもの。以前は最後のもの（長官就任）を使っており、
    今崎裁判官の就任日が長官就任の令和6年8月16日になっていた（判事就任は令和4年6月24日）。
    直接長官に任命された人は長官就任の日になる。"""
    if j.get("career"):
        for c in j["career"]:
            e = c.get("event", "") or ""
            if "最高裁判所判事" in e or "最高裁判所長官" in e:
                sd, _ = parse_date(c.get("date"))
                return c.get("date"), sd
        return None, 0
    ap = j.get("appointed")  # 退官者 "1947/08/04"
    if ap and "/" in ap:
        y, m, d = (ap.split("/") + ["1", "1"])[:3]
        return f"{int(y)}年{int(m)}月", int(y) * 10000 + int(m) * 100 + int(d)
    return ap, 0

def chief_of(j):
    """長官に就任した日（表示文字列・数値）。略歴で確認できる人だけ。無ければ (None, 0)。"""
    for c in j.get("career") or []:
        e = c.get("event", "") or ""
        if "最高裁判所長官" in e:
            sd, _ = parse_date(c.get("date"))
            if sd:
                return c.get("date"), sd
    return None, 0

def enrich_judge(j):
    if j.get("career"):
        tags = career_tags(j["career"])
        primary = PRIMARY_OVERRIDE.get(j.get("nameNormalized")) or (tags[0] if tags else "—")
        if primary != "—" and primary not in tags:
            tags.append(primary)
    else:
        t = prevpost_tag(j.get("previousPost"))
        tags = [t] if t else ["—"]
        primary = t or "—"
    disp, srt = appointed_of(j)
    # 在任期間（最高裁判事として）。長官に昇任した人も判事に就任した日から数える（出身分野の比較で使う）
    sc_from = srt
    for c in j.get("career") or []:
        e = c.get("event", "") or ""
        if "最高裁判所判事" in e or "最高裁判所長官" in e:
            sc_from = parse_date(c.get("date"))[0] or srt
            break
    j["scFrom"] = sc_from
    rt = j.get("retired")
    j["scTo"] = (int(rt[:4]) * 10000 + int(rt[5:7]) * 100 + int(rt[8:10])) if rt and re.match(r"\d{4}/\d{2}/\d{2}", rt) else None
    j["backgrounds"] = tags or ["—"]
    j["background"] = primary
    j["appointedDisp"] = disp
    j["appointedSort"] = srt
    cdisp, csrt = chief_of(j)
    if csrt:
        j["chiefDisp"] = cdisp   # 長官就任（判事から昇任した人は appointedDisp と別の日）
        j["chiefSort"] = csrt
    else:
        j.pop("chiefDisp", None); j.pop("chiefSort", None)
    j["birthYear"] = (j.get("birth") or {}).get("seireki") if j.get("birth") else None
    j["isActive"] = (j.get("status") == "現職")
    return j

def judges_only():
    """判事一覧だけを app-data に反映する。判例データには触れない。"""
    judges = [enrich_judge(j) for j in (load("judges.json") or [])]
    if not judges:
        sys.exit("data/judges.json が読めません。")
    json.dump(judges, open(os.path.join(OUT, "judges.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    meta_path = os.path.join(OUT, "meta.json")
    meta = json.load(open(meta_path, encoding="utf-8")) if os.path.exists(meta_path) else {}
    meta["judges"] = len(judges)
    json.dump(meta, open(meta_path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    active = sum(1 for j in judges if j["isActive"])
    print(f"判事 {len(judges)}名（現職{active} / 退官{len(judges) - active}）を更新", file=sys.stderr)

# 判決文の氏名は異体字のことがある（渡辺惠理子／渡辺恵理子など）。突き合わせのときだけそろえる
_VARIANT = str.maketrans({"惠": "恵", "髙": "高", "﨑": "崎", "德": "徳", "邊": "辺", "邉": "辺", "濵": "浜", "瀨": "瀬",
                          "眞": "真", "愼": "慎", "櫻": "桜", "廣": "広", "國": "国", "澤": "沢", "齋": "斎", "齊": "斉",
                          "團": "団", "萬": "万", "滿": "満", "榮": "栄", "實": "実", "彌": "弥", "濱": "浜",
                          "藏": "蔵", "壽": "寿", "與": "与", "淺": "浅", "靜": "静", "圓": "円", "總": "総",
                          "豐": "豊", "禮": "礼", "龜": "亀", "會": "会", "學": "学", "鐵": "鉄", "縣": "県",
                          "奧": "奥", "顯": "顕"})


def _nm(x):
    return re.sub(r"\s+", "", x or "").translate(_VARIANT)


# 連名の切れ目（「斎藤悠輔同沢田竹治郎」「入江俊郎及び同奥野健一」「A、同B」）
_JOINT_RE = re.compile(r"[、，]?\s*(?:及び)?\s*同\s*|及び\s*")


def canon_names(name, canon):
    """判決文から取った氏名を、名簿の表記（nameNormalized）にそろえて返す（連名なら複数）。
    字体の違い（斎藤／齋藤、浅／淺 など）で別人扱いにならないようにする。名簿に無い名前は空リスト。"""
    k = _nm(name)
    if not k:
        return []
    if k in canon:
        return [canon[k]]
    parts = [_nm(p) for p in _JOINT_RE.split(name or "") if _nm(p)]
    if len(parts) > 1 and all(p in canon for p in parts):
        return [canon[p] for p in parts]
    return []


def with_page(o, heads, nth=0):
    """個別意見 o に、判決PDFで書き出しがある頁（page）を付けたコピーを返す。見つからなければそのまま。
    nth: 同じ裁判官・同じ種類の意見が複数あるときの順番（0始まり。論点ごとに反対意見を書いた 54227 など）"""
    name, typ = _nm(o.get("judge")), (o.get("opinionType") or "")
    best, score, hits, same = None, 0, [], []
    for h in heads:
        names = [_nm(x) for x in h.get("names") or []]
        if h.get("surname"):   # 「千種裁判官の補足意見は」のように姓だけの見出し
            if not any(n and name.startswith(n) for n in names):
                continue
        elif name not in names and not any(n[:2] == name[:2] and len(n) >= 3 for n in names):
            continue
        hits.append(h)
        ht = h.get("type") or ""
        sc = 3 if ht == typ else 2 if ht == "共同" + typ else 1 if typ and typ in ht else 0
        if sc == 3:
            same.append(h)
        if sc > score:
            best, score = h, sc
    if nth and len(same) > nth:
        best = same[nth]
    if not best and len(hits) == 1:
        best = hits[0]   # 種類の呼び方が違う（少数意見／反対意見など）が、その裁判官の見出しは1つだけ
    if not best:
        return o
    o = dict(o)
    o["page"] = best["page"]
    return o

def main():
    if os.environ.get("JUDGES_ONLY", "").lower() in ("1", "true", "yes"):
        judges_only()
        return
    detail = load("opinions_detail.json") or []
    summary = load("opinions_summary.json") or []
    judges = load("judges.json") or []

    smap = {}
    for r in summary:
        smap[str(r.get("hanreiId"))] = r.get("aiSummary") or {}

    # 問い形式タイトル（case_questions.py の出力）。作り直しても消えないようここで載せる。
    # 出す・出さないの条件は case_questions.py の publishable() に一本化している。
    from case_questions import publishable
    questions = publishable(load("case_questions.json") or {})

    # 結果が空の判例は、主文から補った結果を使う（fill_outcome.py の出力。2026-12-02〜）
    # 裁判所の一覧の結果が主文と食い違う判例（override）は、主文から決めた結果を優先する（2026-12-24〜）
    fills = load("outcome_fill.json") or {}
    # 個別意見の書き出しがある判決PDFの頁（opinion_pages.py の出力。2026-12-03〜）
    op_pages = load("opinion_pages.json") or {}

    os.makedirs(os.path.join(OUT, "cases"), exist_ok=True)

    cases_index = []
    shard_data = {i: {} for i in range(SHARDS)}
    judge_index = {}
    sd_of = {}
    # judge_index のキーは名簿の表記にそろえる（画面は nameNormalized で引くため）
    canon = {_nm(j.get("nameNormalized") or j.get("name")): (j.get("nameNormalized") or _nm(j.get("name")))
             for j in judges}
    unmatched = []

    for r in detail:
        hid = str(r.get("hanreiId"))
        ops = r.get("individualOpinions") or []
        if hid in op_pages and ops:
            heads, seen, paged = op_pages[hid].get("heads") or [], {}, []
            for o in ops:
                k = (_nm(o.get("judge")), o.get("opinionType"))
                paged.append(with_page(o, heads, seen.get(k, 0)))
                seen[k] = seen.get(k, 0) + 1
            ops = paged
        s = smap.get(hid, {})
        fill = fills.get(hid) if not r.get("outcome") or (fills.get(hid) or {}).get("override") else None
        # override は outcome が null でも優先する（公訴棄却など。画面では「主文のとおり」になる）
        outcome = fill.get("outcome") if (fill or {}).get("override") else (fill or {}).get("outcome") or r.get("outcome")
        sd, yr = parse_date(r.get("date"))
        sd_of[hid] = sd

        cases_index.append({
            "id": hid,
            "name": r.get("caseName"),
            "no": r.get("caseNumber"),
            "date": r.get("date"),
            "sd": sd,
            "y": yr,
            "field": r.get("field"),
            "outcome": outcome,
            "div": r.get("division"),
            "kind": r.get("judgeKind"),
            "opi": len(ops),
            **opinion_counts(ops),
            "dis": any(o.get("opinionType") in ("反対意見", "追加反対意見") for o in ops),
            "tags": s.get("tags") or [],
        })
        q = questions.get(hid)
        if q:
            for short, f in (("q", "question"), ("qe", "questionEasy"),
                             ("a", "answer"), ("ae", "answerEasy"), ("al", "also")):
                if q.get(f):
                    cases_index[-1][short] = q[f]

        for o in ops:
            nm = o.get("judge")  # パイプラインで正規化済みの氏名（字体は判決文のまま）
            keys = canon_names(nm, canon)
            if nm and not keys:
                unmatched.append(f"{hid}:{nm}")
            for key in keys:
                judge_index.setdefault(key, []).append({"id": hid, "type": o.get("opinionType")})

        shard = int(hid) % SHARDS
        shard_data[shard][hid] = {
            "caseName": r.get("caseName"),
            "caseNumber": r.get("caseNumber"),
            "date": r.get("date"),
            "court": r.get("court"),
            "division": r.get("division"),
            "outcome": outcome,
            "field": r.get("field"),
            "judgeKind": r.get("judgeKind"),
            "genshinCourt": r.get("genshinCourt"),
            "genshinCaseNumber": r.get("genshinCaseNumber"),
            "unanimous": r.get("unanimous"),
            "hasActiveJudge": r.get("hasActiveJudge"),
            "needsReview": r.get("needsReview"),
            "individualOpinions": ops,
            "concurrences": r.get("concurrences") or [],
            "panel": r.get("panel") or [],
            "summary": s.get("summary") or "",
            "summaryEasy": s.get("summaryEasy") or "",
            "legalPoint": s.get("legalPoint") or "",
            "dissent": s.get("dissent") or "",
            "summaryTags": s.get("tags") or [],
            "noText": bool(s.get("noText")),
        }
        if fill and fill.get("shubun"):
            shard_data[shard][hid]["shubun"] = fill["shubun"]   # 主文の各項（判例ページの冒頭に出す）
        if q:
            for f in ("question", "questionEasy", "answer", "answerEasy", "also", "issues"):
                if q.get(f):
                    shard_data[shard][hid][f] = q[f]

    if unmatched:
        print(f"名簿と突き合わせられない個別意見の著者 {len(unmatched)}件（judge_index に入れない）: "
              + "、".join(unmatched[:20]), file=sys.stderr)
    cases_index.sort(key=lambda c: c["sd"], reverse=True)
    for jid, lst in judge_index.items():
        lst.sort(key=lambda x: sd_of.get(x["id"], 0), reverse=True)

    judges = [enrich_judge(j) for j in judges]
    json.dump(judges, open(os.path.join(OUT, "judges.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    json.dump(judge_index, open(os.path.join(OUT, "judge_index.json"), "w", encoding="utf-8"),
              ensure_ascii=False)
    json.dump(cases_index, open(os.path.join(OUT, "cases_index.json"), "w", encoding="utf-8"),
              ensure_ascii=False)
    for i, dat in shard_data.items():
        json.dump(dat, open(os.path.join(OUT, "cases", f"{i}.json"), "w", encoding="utf-8"),
                  ensure_ascii=False)
    meta = {
        "cases": len(detail),
        "judges": len(judges),
        "judgesWithOpinions": len(judge_index),
        "shards": SHARDS,
        "builtAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "pdfBase": "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-",
        "detailBase": "https://www.courts.go.jp/hanrei/",
    }
    json.dump(meta, open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)

    def mb(p):
        return os.path.getsize(p) / 1024 / 1024
    print(f"判例 {len(detail)} / 判事(個別意見) {len(judge_index)} / shard {SHARDS}", file=sys.stderr)
    print(f"cases_index.json : {mb(os.path.join(OUT,'cases_index.json')):.2f} MB", file=sys.stderr)
    print(f"judge_index.json : {mb(os.path.join(OUT,'judge_index.json')):.3f} MB", file=sys.stderr)
    ss = [mb(os.path.join(OUT, 'cases', f'{i}.json')) for i in range(SHARDS)]
    print(f"cases/*.json     : 平均 {sum(ss)/len(ss):.2f} MB / 最大 {max(ss):.2f} MB", file=sys.stderr)

if __name__ == "__main__":
    main()
