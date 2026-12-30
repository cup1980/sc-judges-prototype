#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
x_post.py（v3）

最高裁ウォッチの内容を X に投稿する（1日1件が既定）。
  通常      : X API で投稿（DRY_RUN=0）、または下書きだけ作る（DRY_RUN=1）
  PLAN_DAYS : 何日分かの予約用下書きを x_out/plan.json に作る（x.com の予約投稿に手作業／ブラウザで登録する用）
  RECORD_PLAN=x_out/plan.json : 予約を登録し終えた計画を data/x_posts.json に記録する

投稿の種類（点数の高いものから選ぶ）:
  new      新着の判決。判決日から NEW_DAYS 日以内で、問いと答えがあるもの。大法廷・反対意見ありを優先
  preview  判決・弁論の予告。開廷期日の 1〜PREVIEW_DAYS 日前。問いがあるもの
  split    割れた判決。反対意見がある過去の判例。現職裁判官が関わったものを優先。ネタがない日の定番

文面の末尾に判例ページへのリンクとハッシュタグ（#最高裁＋事件ごとのタグ）を付ける。画像（1200x675）を1枚付ける。
X API で投稿する場合は URL 付きが1件 $0.20（無しは $0.015）になるため、LINK=0 で外せる。

入力: public/app-data/cases/*.json   判例（問い・答え・個別意見・裁判体）
      public/app-data/hearings.json  開廷期日（予告と、判決が出たものの問い・答え）
      public/app-data/judges.json    現職かどうかの判定
記録: data/x_posts.json             投稿済みのネタ。同じ判例・同じ問いは二度出さない
出力: x_out/                        下書き（画像と文面）。ワークフローの成果物から確認できる

環境変数:
  DRY_RUN       1（既定）なら投稿せず x_out/ に下書きを作るだけ。0 で投稿する
  MAX_POSTS     1回で投稿する件数（既定1、上限3）
  DRAFTS        DRY_RUN のとき下書きを何件作るか（既定5）
  PICK          ネタを指定（例 case:97313）。空なら自動で選ぶ
  KINDS         使う種類（既定 new,preview,split）
  NEW_DAYS      新着とみなす日数（既定7）
  PREVIEW_DAYS  何日前から予告するか（既定3）
  TODAY         今日の日付の上書き（yyyy-mm-dd。試験用）
  HASHTAGS      末尾に足すハッシュタグ（既定なし）
  BASE_TAG      全投稿に付ける基本タグ（既定 "#最高裁"。空で無し）
  LINK          1（既定）で判例ページ（予告はトップ）へのリンクを付ける。API 投稿では URL 付きが $0.20
  （事件ごとのタグ）data/x_tags.json に {"case:94179": ["#持続化給付金"]} の形で書く
  PLAN_DAYS     予約用下書きを作る日数（例 7）。TODAY から1日1件
  POST_TIME     予約する時刻（既定 21:00）
  RECORD_PLAN   予約し終えた plan.json のパス。記録だけして終わる
  X_API_KEY / X_API_SECRET / X_ACCESS_TOKEN / X_ACCESS_TOKEN_SECRET
                投稿に使う鍵（DRY_RUN=0 のとき必須。未設定なら何もせず終了）

実行前: pip install pillow requests requests-oauthlib ／ 日本語フォント（fonts-noto-cjk）
"""
import datetime as dt
import glob
import json
import os
import random
import re
import sys
import unicodedata

CASES_GLOB = "public/app-data/cases/*.json"
HEARINGS = "public/app-data/hearings.json"
JUDGES = "public/app-data/judges.json"
LOG = "data/x_posts.json"
OUT_DIR = "x_out"

SITE_NAME = "最高裁ウォッチ"
SITE_HOST = "sc-judges.net"
JST = dt.timezone(dt.timedelta(hours=9))
API = os.environ.get("X_API_BASE") or "https://api.x.com/2"  # 上書きは試験用


def env(name, default=""):
    return (os.environ.get(name) or default).strip()


DRY_RUN = env("DRY_RUN", "1") != "0"
MAX_POSTS = max(1, min(3, int(env("MAX_POSTS", "1"))))
DRAFTS = max(1, int(env("DRAFTS", "5")))
PICK = env("PICK")
KINDS = {k.strip() for k in env("KINDS", "new,preview,split").split(",") if k.strip()}
NEW_DAYS = int(env("NEW_DAYS", "7"))
PREVIEW_DAYS = int(env("PREVIEW_DAYS", "3"))
HASHTAGS = env("HASHTAGS")
BASE_TAG = env("BASE_TAG", "#最高裁")
LINK = env("LINK", "1") != "0"  # API 投稿では URL 付きが $0.20 になる点に注意
TAGS = "data/x_tags.json"
TODAY = dt.date.fromisoformat(env("TODAY")) if env("TODAY") else dt.datetime.now(JST).date()
PLAN_DAYS = int(env("PLAN_DAYS", "0"))
POST_TIME = env("POST_TIME", "21:00")

LABEL = {"new": "最高裁 判決", "preview": "判決予告", "preview_oral": "弁論予告", "split": "割れた判決"}
WEEK = "月火水木金土日"


# ---------------------------------------------------------------- 日付・名前

ERA = {"令和": 2018, "平成": 1988, "昭和": 1925}


def wareki_to_date(s):
    m = re.search(r"(令和|平成|昭和)\s*(元|\d+)年\s*(\d+)月\s*(\d+)日", s or "")
    if not m:
        return None
    y = ERA[m[1]] + (1 if m[2] == "元" else int(m[2]))
    try:
        return dt.date(y, int(m[3]), int(m[4]))
    except ValueError:
        return None


def ymd_to_date(n):
    s = str(n)
    try:
        return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
    except ValueError:
        return None


def md(d):
    return f"{d.month}月{d.day}日"


def md_w(d):
    return f"{d.month}月{d.day}日({WEEK[d.weekday()]})"


def norm(s):
    return re.sub(r"[\s　]", "", str(s or ""))


def names_of(op):
    if isinstance(op.get("judges"), list) and op["judges"]:
        return [j.get("name") for j in op["judges"]]
    return [op.get("judge")]


# ---------------------------------------------------------------- X の文字数

LIMIT = 280  # 半角換算。日本語は1字=2


URL_RE = re.compile(r"https?://\S+")


def weighted_len(text):
    """X の文字数（twitter-text v3 の重み）。日本語・全角は2、半角英数字・改行は1。URLは長さによらず23。"""
    n = 0
    text = unicodedata.normalize("NFC", text)
    n += 23 * len(URL_RE.findall(text))
    text = URL_RE.sub("", text)
    for ch in text:
        cp = ord(ch)
        if cp <= 4351 or 8192 <= cp <= 8205 or 8208 <= cp <= 8223 or 8242 <= cp <= 8247:
            n += 1
        else:
            n += 2
    return n


def clip(s, room):
    """s を重み room 以内に収める（はみ出す分は … にする）。"""
    if weighted_len(s) <= room:
        return s
    out = ""
    for ch in s:
        if weighted_len(out + ch + "…") > room:
            break
        out += ch
    return out + "…"


# ---------------------------------------------------------------- データ

def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def load_cases():
    cases = {}
    for f in sorted(glob.glob(CASES_GLOB)):
        for cid, c in load_json(f, {}).items():
            cases[cid] = c
    return cases


def current_judges():
    ids, names = set(), set()
    for j in load_json(JUDGES, []):
        if j.get("status") == "現職":
            ids.add(j.get("judgeId"))
            names.add(norm(j.get("nameNormalized") or j.get("name")))
    return ids, names


def question_split(c):
    """「問いごとの答えと人数」（issues。判決原文で確かめたもの）を持つ判例の、投稿する問いへの人数。
    無ければ None。答えが複数の争点にまたがる判例（main の付いた問いが無い）は {"iv": ""}（人数を書かない）。
    結論への賛否（反対意見の人数）は、賠償や差し戻しなど別の点での反対を含むので、問いへの人数の代わりには使わない。"""
    issues = c.get("issues") or []
    if not issues:
        return None
    m = next((x for x in issues if x.get("main")), None)
    if not m:
        return {"iv": "", "names": []}
    split = m.get("split") or []
    if len(split) == 1:
        return {"iv": "全員一致", "names": []}
    # 2つに分かれた問いは少数の側の名前を出す。3つ以上のときは答えと同じ側の人数だけを書く
    minor = split[1] if len(split) == 2 else {}
    n = [x.get("n") or 0 for x in split]
    iv = f"{n[0]}対{n[1]}" if len(n) == 2 else f"{sum(n)}人中{n[0]}人"
    return {"iv": iv, "names": [norm(x) for x in minor.get("names") or []]}


def facts(cid, c, cur):
    """判例から投稿・画像に使う項目をまとめる。"""
    ops = c.get("individualOpinions") or []
    dissenters, seen = [], set()
    for op in ops:
        if "反対" in (op.get("opinionType") or ""):
            for n in names_of(op):
                if n and norm(n) not in seen:
                    seen.add(norm(n))
                    dissenters.append(norm(n))
    lead = next((op for op in ops if "反対" in (op.get("opinionType") or "") and op.get("headline")), None)
    lead = lead or next((op for op in ops if op.get("substantive") and op.get("headline")), None)
    cur_ids, cur_names = cur
    qs = question_split(c)
    red = set(qs["names"]) if qs else seen  # 画像の丸で色を変える人（問いへの人数が分かれば、その問いで少数だった人）
    panel = [{"name": norm(p.get("name")), "dissent": norm(p.get("name")) in red} for p in (c.get("panel") or [])]
    return {
        "id": cid,
        "q": c.get("question") or "",
        "a": c.get("answer") or "",
        "t": c.get("caseName") or "",
        "date": wareki_to_date(c.get("date")),
        "date_disp": c.get("date") or "",
        "div": c.get("division") or "",
        "opi": len(ops),
        "dissenters": dissenters,
        "dissent_current": [n for n in dissenters if n in cur_names],
        "current": cur_names,
        "panel": panel,
        "qs": qs,
        "hl": (lead or {}).get("headline") or "",
        "hl_is_dissent": bool(lead and "反対" in (lead.get("opinionType") or "")),
        "active": bool(c.get("hasActiveJudge")),
        "review": bool(c.get("needsReview")),
    }


def split_line(f):
    """人数の1行（投稿文の「裁判官15人中…」と画像の下段で使う）。(文, 名前の一覧) を返す。
    問いへの人数が分かる判例はそれを、分からない判例は「結論に反対」の人数を書く。"""
    pn, dn, qs = len(f["panel"]), len(f["dissenters"]), f.get("qs")
    if qs:
        if qs["iv"] == "全員一致":
            return (f"{pn}人全員が同じ答え" if pn else "全員が同じ答え"), []
        if qs["names"]:
            return (f"{pn}人の" if pn else "の") + f"答えは{qs['iv']}", qs["names"]
        return (f"{qs['iv']}が同じ答え" if qs["iv"] else ""), []
    if dn:
        return (f"{pn}人中{dn}人が結論に反対" if pn else f"反対{dn}人"), f["dissenters"]
    return "", []


def vote_phrase(f):
    pn, dn = len(f["panel"]), len(f["dissenters"])
    if f.get("qs"):
        return split_line(f)[0]
    if dn:
        return split_line(f)[0]
    if f["opi"]:
        return f"反対意見なし・個別意見{f['opi']}件"
    return ""


# ---------------------------------------------------------------- 候補

def build_candidates(cases, hearings, log, today=None):
    today = today or TODAY
    posted_keys = {k for p in log["posts"] for k in [p["key"], *p.get("siblings", [])]}
    posted_q = {norm(p.get("q")) for p in log["posts"] if p.get("q")}
    cur = current_judges()
    rnd = random.Random(today.isoformat())  # 同じ日なら同じ順（再実行しても変わらない）
    cands = []

    def add(c):
        if c["key"] in posted_keys or norm(c["f"]["q"]) in posted_q:
            return
        if not c["f"]["q"] or not c["f"]["a"]:
            return
        cands.append(c)

    # 判決が出た開廷期日（判例側に問いが無くても、こちらの問い・答えで出せる）
    hearing_result = {}
    for h in hearings:
        if h.get("kind") == "判決" and h.get("caseId") and h.get("rq") and h.get("ra"):
            hearing_result[str(h["caseId"])] = h

    # new / split
    for cid, c in cases.items():
        if not (c.get("question") and c.get("answer")) and cid not in hearing_result:
            continue
        f = facts(cid, c, cur)
        if not f["q"] and cid in hearing_result:
            f["q"], f["a"] = hearing_result[cid]["rq"], hearing_result[cid]["ra"]
        if f["review"] or not f["date"]:
            continue
        age = (today - f["date"]).days
        if "new" in KINDS and 0 <= age <= NEW_DAYS:
            score = 100 + 20 * (f["div"] == "大法廷") + 10 * bool(f["dissenters"]) - age
            add({"key": f"case:{cid}", "kind": "new", "score": score, "f": f})
        elif "split" in KINDS and age > NEW_DAYS and f["dissenters"] and f["hl_is_dissent"] \
                and not (f["qs"] and not f["qs"]["names"]):  # 反対意見はあっても、出す問いでは割れていない判例は「割れた判決」にしない
            score = 10 + 5 * bool(f["dissent_current"]) + 3 * f["active"] + rnd.random()
            add({"key": f"case:{cid}", "kind": "split", "score": score, "f": f})

    # preview
    if "preview" in KINDS:
        for h in hearings:
            d = ymd_to_date(h.get("d"))
            if not d or h.get("kind") not in ("判決", "弁論") or not h.get("q"):
                continue
            ahead = (d - today).days
            if not (1 <= ahead <= PREVIEW_DAYS):
                continue
            lower = re.sub(r"^(二審|原審|控訴審)(では|は|が)?[、，]?", "", h.get("lower") or "")
            f = {
                "id": "", "slug": h.get("slug") or "", "q": h["q"], "a": lower, "t": (h.get("name") or "") + "事件",
                "date": d, "time": h.get("t") or "", "div": h.get("div") or "", "hkind": h["kind"],
                "panel": [], "dissenters": [], "dissent_current": [], "opi": 0, "hl": "",
            }
            score = (90 if h["kind"] == "判決" else 80) + 20 * (f["div"] == "大法廷") - 5 * (ahead - 1)
            add({"key": f"hearing:{h['d']}:{h['kind']}:{h.get('no')}", "kind": "preview", "score": score, "f": f})

    # 同じ日・同じ法廷・同じ事件名（一票の格差の複数事件など）と、同じ問いは、点数の高い1件にまとめる。
    # まとめた残りは siblings に持たせ、投稿時に一緒に記録する（後日に別の日のネタとして出さない）。
    cands.sort(key=lambda c: -c["score"])
    out, by_group, seen_q = [], {}, {}
    for c in cands:
        f = c["f"]
        group = (f["date"], f["div"], norm(f["t"])) if c["kind"] != "preview" else None
        q = norm(f["q"])
        lead = by_group.get(group) if group else None
        lead = lead or seen_q.get(q)
        if lead:
            lead["siblings"].append(c["key"])
            continue
        c["siblings"] = []
        if group:
            by_group[group] = c
        seen_q[q] = c
        out.append(c)
    return out


# ---------------------------------------------------------------- 文面

def link_for(f):
    """投稿に付けるリンク。判例はその判例のページ、予告は事案ごとの固定ページ（/hearing/…。判決が出たあとは同じURLに結果が載る）。"""
    if f.get("id"):
        return f"https://{SITE_HOST}/case/{f['id']}"
    return f"https://{SITE_HOST}/hearing/{f['slug']}" if f.get("slug") else f"https://{SITE_HOST}/"


def tags_for(key):
    """ハッシュタグ。基本タグ（BASE_TAG）＋ data/x_tags.json にある事件ごとのタグ（象徴的な事件名など）＋ HASHTAGS。"""
    tags = [BASE_TAG] if BASE_TAG else []
    tags += load_json(TAGS, {}).get(key or "", [])
    # 判例の通称（src/case_aliases.json）もタグにする。括弧の補足は外し、「・」「」」などを含む通称はタグが途切れるので使わない
    if (key or "").startswith("case:"):
        al = (load_json("src/case_aliases.json", {}).get("cases") or {}).get(key[5:])
        if al:
            name = re.sub(r"（[^）]*）", "", al.get("name") or "")
            if name and re.fullmatch(r"[0-9A-Za-zぁ-んァ-ヶー一-龥々]+", name):
                tags.append("#" + name)
    tags += HASHTAGS.split()
    out = []
    for t in tags:
        t = t if t.startswith("#") else "#" + t
        if t not in out:
            out.append(t)
    return " ".join(out)


def compose(kind, f, key=None):
    """文面を作る。長いときは、削ってよい行から順に落とし、最後は問いを詰める。
    末尾にリンク（LINK=1 のとき）とハッシュタグを付ける。"""
    tail = ""
    if LINK:
        tail += "\n\n" + link_for(f)
    tags = tags_for(key)
    if tags:
        tail += ("\n" if LINK else "\n\n") + tags

    if kind == "new":
        head = f"【{LABEL['new']}】{md(f['date'])} {f['div']}"
        vote = ("裁判官" if f["panel"] and split_line(f)[0] else "") + vote_phrase(f)
        who = dissent = ""
        if f["dissenters"]:
            who = dissenters_line(f)
            if f["hl_is_dissent"]:
                dissent = f"反対意見の要旨：{f['hl']}"
        variants = [
            [head, f["t"], "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote, who, dissent],
            [head, "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote, who, dissent],
            [head, "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote, who],
            [head, "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote],
        ]
    elif kind == "preview":
        label = LABEL["preview"] if f["hkind"] == "判決" else LABEL["preview_oral"]
        head = f"【{label}】{md_w(f['date'])}{f['time']} {f['div']}"
        lower = f"二審：{f['a']}" if f["a"] else ""
        variants = [
            [head, f["t"], "", f"問い：{f['q']}", lower],
            [head, "", f"問い：{f['q']}", lower],
            [head, "", f"問い：{f['q']}"],
        ]
    else:  # split
        head = f"【{LABEL['split']}】{f['date_disp']} {f['div']}"
        who = dissenters_line(f)
        vote = "裁判官" + vote_phrase(f) if f["panel"] else vote_phrase(f)
        variants = [
            [head, "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote, who, f"反対意見の要旨：{f['hl']}"],
            [head, "", f"問い：{f['q']}", f"答え：{f['a']}", "", vote, who],
        ]

    for lines in variants:
        text = _join(lines) + tail
        if weighted_len(text) <= LIMIT:
            return text
    # それでも長いときは問いを詰める
    lines = variants[-1]
    i = next(i for i, s in enumerate(lines) if s.startswith("問い："))
    over = weighted_len(_join(lines) + tail) - LIMIT
    lines[i] = clip(lines[i], weighted_len(lines[i]) - over)
    return _join(lines) + tail


def dissenters_line(f):
    # 問いへの人数が分かる判例で全員が同じ答えなら、反対意見は別の点への反対なので「反対意見：」と書く
    who, head = f["dissenters"], "反対："
    if f.get("qs"):
        if f["qs"]["names"]:
            who, head = f["qs"]["names"], "少数："
        else:
            head = "反対意見："
    names = [n + "裁判官" + ("（現職）" if n in f["current"] else "") for n in who[:2]]
    rest = len(who) - 2
    return head + "、".join(names) + (f"ほか{rest}人" if rest > 0 else "")


def _join(lines):
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def alt_text(kind, f):
    parts = [SITE_NAME, LABEL["preview" if kind == "preview" else kind], f"問い：{f['q']}"]
    if f["a"]:
        parts.append(("二審：" if kind == "preview" else "最高裁の答え：") + f["a"])
    v = vote_phrase(f) if kind != "preview" else ""
    if v:
        parts.append(v)
    return "。".join(parts)[:1000]


# ---------------------------------------------------------------- 画像

W, H = 1200, 675
M = 64
COLORS = {
    "bg": "#FBFAF7", "ink": "#1C1C1C", "sub": "#5F5F5F", "rule": "#D9D6CF",
    "new": "#1F3A5F", "preview": "#7A5C12", "split": "#8E2A2A",
    "maj": "#8A97A6", "dis": "#C0392B",
}
NO_START = set("、。，．・：；？！）」』】〕ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々…")
NO_END = set("（「『【〔")
_FONT_CACHE = {}
FONT_DIRS = ["/usr/share/fonts/opentype/noto", "/usr/share/fonts/noto-cjk", "/usr/share/fonts/truetype/noto"]


def font(size, bold=False):
    from PIL import ImageFont
    key = (size, bold)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    name = "NotoSansCJK-Bold.ttc" if bold else "NotoSansCJK-Regular.ttc"
    path = next((os.path.join(d, name) for d in FONT_DIRS if os.path.exists(os.path.join(d, name))), None)
    if not path:
        sys.exit(f"日本語フォント {name} が見つからない（apt install fonts-noto-cjk）")
    for idx in range(10):  # TTC の中から日本語（JP）の書体を探す
        try:
            ft = ImageFont.truetype(path, size, index=idx)
        except OSError:
            break
        if "JP" in ft.getname()[0]:
            _FONT_CACHE[key] = ft
            return ft
    _FONT_CACHE[key] = ImageFont.truetype(path, size, index=0)
    return _FONT_CACHE[key]


_PARSER = []


def phrases(text):
    """文節に区切る（BudouX）。入っていなければ1字ずつ。"""
    if not _PARSER:
        try:
            import budoux
            _PARSER.append(budoux.load_default_japanese_parser())
        except ImportError:
            _PARSER.append(None)
    return _PARSER[0].parse(text) if _PARSER[0] else list(text)


def wrap(text, ft, width):
    """文節の切れ目で折り返す。1文節が1行に収まらないときだけ字単位で切る。"""
    lines, cur = [], ""
    for ph in phrases(text):
        if ft.getlength(cur + ph) <= width:
            cur += ph
            continue
        if cur:
            lines.append(cur)
            cur = ""
        if ft.getlength(ph) <= width:
            cur = ph
            continue
        for ch in ph:  # 長すぎる文節
            if ft.getlength(cur + ch) <= width or not cur or ch in NO_START:
                cur += ch
            elif cur[-1] in NO_END:
                lines.append(cur[:-1])
                cur = cur[-1] + ch
            else:
                lines.append(cur)
                cur = ch
    if cur:
        lines.append(cur)
    return lines


def fit(text, width, sizes, max_lines, bold=True):
    """収まる最大の文字サイズで折り返す。最小サイズでも収まらなければ末尾を … にする。"""
    for s in sizes:
        ft = font(s, bold)
        lines = wrap(text, ft, width)
        if len(lines) <= max_lines:
            return ft, lines
    lines = lines[:max_lines]
    last = lines[-1]
    while last and ft.getlength(last + "…") > width:
        last = last[:-1]
    lines[-1] = last + "…"
    return ft, lines


def render(kind, f, path):
    from PIL import Image, ImageDraw
    accent = COLORS[kind]
    img = Image.new("RGB", (W, H), COLORS["bg"])
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 12, H], fill=accent)  # 左端の色帯

    # 見出し（種類のラベル＋日付・法廷）
    if kind == "preview":
        label = LABEL["preview"] if f["hkind"] == "判決" else LABEL["preview_oral"]
        meta = f"{f['date'].year}年{md_w(f['date'])} {f['time']}　{f['div']}"
    elif kind == "new":
        label, meta = LABEL["new"], f"{f['date'].year}年{md(f['date'])}　{f['div']}"
    else:
        label, meta = LABEL["split"], f"{f['date_disp']}　{f['div']}"
    ft_l = font(26, True)
    lw = ft_l.getlength(label)
    d.rounded_rectangle([M, 52, M + lw + 36, 52 + 46], radius=8, fill=accent)
    d.text((M + 18, 52 + 23), label, font=ft_l, fill="#FFFFFF", anchor="lm")
    d.text((M + lw + 56, 52 + 23), meta, font=font(26), fill=COLORS["sub"], anchor="lm")

    # 問いと答えの文字サイズを決める（下段の賛否の行に重ならない大きさまで縮める）
    row_y = 548
    q_sizes, a_sizes = [56, 52, 48, 44, 40], [40, 36, 32]
    for i in range(len(q_sizes)):
        ft_q, q_lines = fit(f["q"], W - 2 * M, q_sizes[i:], 3)
        ft_a, a_lines = fit(f["a"], W - 2 * M, a_sizes[min(i, 2):], 2) if f["a"] else (None, [])
        bottom = 132 + 40 + len(q_lines) * int(ft_q.size * 1.32)
        if a_lines:
            bottom += 18 + 40 + len(a_lines) * int(ft_a.size * 1.3)
        if bottom <= row_y - 28:
            break

    # 問い
    y = 132
    d.text((M, y), "問い", font=font(24, True), fill=accent)
    y += 40
    for ln in q_lines:
        d.text((M, y), ln, font=ft_q, fill=COLORS["ink"])
        y += int(ft_q.size * 1.32)

    # 答え（予告は二審の判断）
    if a_lines:
        y += 18
        d.text((M, y), "二審の判断" if kind == "preview" else "最高裁の答え", font=font(24, True), fill=accent)
        y += 40
        for ln in a_lines:
            d.text((M, y), ln, font=ft_a, fill=accent if kind != "preview" else COLORS["ink"])
            y += int(ft_a.size * 1.3)

    # 下段：裁判体の賛否（判決）／判決日（予告）
    if kind == "preview":
        if f["hkind"] == "判決":
            when = f"最高裁の答えは {md_w(f['date'])} {f['time']} の判決で"
        else:
            when = f"最高裁で弁論 {md_w(f['date'])} {f['time']}"
        d.text((M, row_y), when, font=font(30, True), fill=accent, anchor="lm")
    elif f["panel"]:
        r, gap, x = 11, 30, M + 11
        for p in sorted(f["panel"], key=lambda p: p["dissent"]):
            d.ellipse([x - r, row_y - r, x + r, row_y + r], fill=COLORS["dis"] if p["dissent"] else COLORS["maj"])
            x += gap
        txt, who = image_vote(f)
        dn = len(who)
        x += 8
        ft_v = font(26, True)
        room = W - M - x
        while ft_v.getlength(txt) > room and len(txt) > 4:
            txt = txt.rstrip("…")[:-1] + "…"
        d.text((x, row_y), txt, font=ft_v, fill=COLORS["dis"] if dn else COLORS["sub"], anchor="lm")
    elif f["dissenters"]:
        dn = len(f["dissenters"])
        d.text((M, row_y), f"反対{dn}人：" + "、".join(f["dissenters"][:3]) + (f"ほか{dn - 3}人" if dn > 3 else ""),
               font=font(26, True), fill=COLORS["dis"], anchor="lm")

    # フッター
    d.line([M, 600, W - M, 600], fill=COLORS["rule"], width=2)
    d.text((M, 632), SITE_NAME, font=font(28, True), fill=COLORS["ink"], anchor="lm")
    d.text((W - M, 632), SITE_HOST, font=font(26), fill=COLORS["sub"], anchor="rm")
    img.save(path, "PNG", optimize=True)


def image_vote(f):
    """画像の下段の文と、少数だった人の名前（裁判体のデータがある判例）"""
    line, who = split_line(f)
    n = len(who)
    if not line:
        return ("" if f.get("qs") else f"裁判官{len(f['panel'])}人中 反対0人"), []
    names = "、".join(who[:3]) + (f"ほか{n - 3}人" if n > 3 else "")
    return "裁判官" + line + ((f"（少数：{names}）" if f.get("qs") else f"：{names}") if n else ""), who


def card_spec(kind, f):
    """画像の中身（ブラウザ側で同じ見た目の画像を描くための材料）。render() と同じ内容。"""
    accent = COLORS[kind]
    if kind == "preview":
        label = LABEL["preview"] if f["hkind"] == "判決" else LABEL["preview_oral"]
        meta = f"{f['date'].year}年{md_w(f['date'])} {f['time']}　{f['div']}"
    elif kind == "new":
        label, meta = LABEL["new"], f"{f['date'].year}年{md(f['date'])}　{f['div']}"
    else:
        label, meta = LABEL["split"], f"{f['date_disp']}　{f['div']}"
    spec = {
        "label": label, "meta": meta, "accent": accent,
        "q": phrases(f["q"]), "a": phrases(f["a"]) if f["a"] else [],
        "aLabel": "二審の判断" if kind == "preview" else "最高裁の答え",
        "aColor": COLORS["ink"] if kind == "preview" else accent,
        "when": "", "panel": [], "vote": "", "voteColor": COLORS["sub"],
    }
    dn = len(f["dissenters"])
    if kind == "preview":
        spec["when"] = (f"最高裁の答えは {md_w(f['date'])} {f['time']} の判決で" if f["hkind"] == "判決"
                        else f"最高裁で弁論 {md_w(f['date'])} {f['time']}")
    elif f["panel"]:
        spec["panel"] = [p["dissent"] for p in sorted(f["panel"], key=lambda p: p["dissent"])]
        spec["vote"], who = image_vote(f)
        spec["voteColor"] = COLORS["dis"] if who else COLORS["sub"]
    elif dn:
        spec["vote"] = f"反対{dn}人：" + "、".join(f["dissenters"][:3]) + (f"ほか{dn - 3}人" if dn > 3 else "")
    return spec


# ---------------------------------------------------------------- X API

def x_session():
    keys = [env(k) for k in ("X_API_KEY", "X_API_SECRET", "X_ACCESS_TOKEN", "X_ACCESS_TOKEN_SECRET")]
    if not all(keys):
        return None
    from requests_oauthlib import OAuth1Session
    return OAuth1Session(keys[0], client_secret=keys[1], resource_owner_key=keys[2], resource_owner_secret=keys[3])


def _check(r, what):
    if r.status_code >= 300:
        sys.exit(f"[x_post] {what} に失敗: HTTP {r.status_code} {r.text[:500]}")
    return r.json()


def post(s, text, image_path, alt):
    with open(image_path, "rb") as fp:
        r = s.post(f"{API}/media/upload", files={"media": (os.path.basename(image_path), fp, "image/png")},
                   data={"media_category": "tweet_image"}, timeout=60)
    media_id = _check(r, "画像のアップロード")["data"]["id"]
    try:  # 代替テキスト（失敗しても投稿は続ける）
        r = s.post(f"{API}/media/metadata", json={"id": media_id, "metadata": {"alt_text": {"text": alt}}}, timeout=30)
        if r.status_code >= 300:
            print(f"[x_post] 代替テキストの設定に失敗（続行）: HTTP {r.status_code} {r.text[:200]}")
    except Exception as e:  # noqa: BLE001
        print(f"[x_post] 代替テキストの設定に失敗（続行）: {e}")
    r = s.post(f"{API}/tweets", json={"text": text, "media": {"media_ids": [media_id]}}, timeout=30)
    return _check(r, "投稿")["data"]["id"]


# ---------------------------------------------------------------- 本体

def summary(md_text):
    p = os.environ.get("GITHUB_STEP_SUMMARY")
    if p:
        with open(p, "a", encoding="utf-8") as fp:
            fp.write(md_text + "\n")


def plan():
    """PLAN_DAYS 日分の予約用の下書きを作る（1日1件）。x_out/plan.json と画像を出力する。
    日ごとに「その日を今日とみなして」ネタを選ぶので、予告は開廷の1〜3日前に入る。"""
    log = load_json(LOG, {"posts": []})
    cases = load_cases()
    hearings = load_json(HEARINGS, {}).get("items", [])
    sim = {"posts": list(log["posts"])}  # 計画の中でも同じネタを二度出さない
    os.makedirs(OUT_DIR, exist_ok=True)
    items = []
    for i in range(PLAN_DAYS):
        day = TODAY + dt.timedelta(days=i)
        cands = build_candidates(cases, hearings, sim, day)
        if not cands:
            continue
        c = cands[0]
        kind, f = c["kind"], c["f"]
        text = compose(kind, f, c["key"])
        img = os.path.join(OUT_DIR, f"{day.isoformat()}_{kind}.png")
        render(kind, f, img)
        items.append({
            "date": day.isoformat(), "time": POST_TIME, "key": c["key"], "kind": kind,
            "text": text, "image": img, "alt": alt_text(kind, f), "q": f["q"], "siblings": c["siblings"],
            "card": card_spec(kind, f),
        })
        sim["posts"].append({"key": c["key"], "q": f["q"], "siblings": c["siblings"]})
        print(f"\n===== {day} {POST_TIME} {c['key']} ({kind}, {weighted_len(text)}/{LIMIT}) =====\n{text}")
    with open(os.path.join(OUT_DIR, "plan.json"), "w", encoding="utf-8") as fp:
        json.dump(items, fp, ensure_ascii=False, indent=1)
    print(f"\n[x_post] {len(items)}日分の予約用下書きを {OUT_DIR}/plan.json に出力")


def record(plan_path):
    """予約を登録し終えた計画を data/x_posts.json に記録する（以後のネタ選びで除外される）。"""
    log = load_json(LOG, {"posts": []})
    done = {p["key"] for p in log["posts"]}
    n = 0
    for it in load_json(plan_path, []):
        if it["key"] in done:
            continue
        log["posts"].append({
            "key": it["key"], "kind": it["kind"], "date": it["date"],
            "scheduledFor": f"{it['date']}T{it['time']}:00+09:00", "via": "x.com予約",
            "q": it["q"], "siblings": it.get("siblings", []),
        })
        n += 1
    with open(LOG, "w", encoding="utf-8") as fp:
        json.dump(log, fp, ensure_ascii=False, indent=1)
    print(f"[x_post] {n}件を {LOG} に記録")


def main():
    if env("RECORD_PLAN"):
        return record(env("RECORD_PLAN"))
    if PLAN_DAYS:
        return plan()
    log = load_json(LOG, {"posts": []})
    cases = load_cases()
    hearings = load_json(HEARINGS, {}).get("items", [])
    cands = build_candidates(cases, hearings, log)
    print(f"[x_post] today={TODAY} dry_run={DRY_RUN} cases={len(cases)} candidates={len(cands)} "
          f"(new={sum(c['kind'] == 'new' for c in cands)} preview={sum(c['kind'] == 'preview' for c in cands)} "
          f"split={sum(c['kind'] == 'split' for c in cands)})")

    if PICK:
        cands = [c for c in cands if c["key"] == PICK]
        if not cands:
            sys.exit(f"[x_post] PICK={PICK} が候補にない（投稿済み・対象外・キー違いのいずれか）")
    if not cands:
        print("[x_post] 投稿するネタがない。終了。")
        return

    n = DRAFTS if DRY_RUN else MAX_POSTS
    chosen = cands[:n]
    os.makedirs(OUT_DIR, exist_ok=True)
    summary(f"## X 投稿 {'（下書きのみ）' if DRY_RUN else ''} {TODAY}\n")

    s = None
    if not DRY_RUN:
        s = x_session()
        if s is None:
            print("[x_post] X の鍵（Secrets）が未設定のため投稿しない。")
            summary("鍵が未設定のため投稿していない。")
            return

    for i, c in enumerate(chosen, 1):
        kind, f = c["kind"], c["f"]
        text = compose(kind, f, c["key"])
        img = os.path.join(OUT_DIR, f"{i:02d}_{kind}.png")
        render(kind, f, img)
        alt = alt_text(kind, f)
        with open(os.path.join(OUT_DIR, f"{i:02d}_{kind}.txt"), "w", encoding="utf-8") as fp:
            fp.write(f"{text}\n\n---\nkey: {c['key']}\nscore: {c['score']:.1f}\n"
                     f"length: {weighted_len(text)}/{LIMIT}\nalt: {alt}\n")
        print(f"\n===== {i}. {c['key']} ({kind}, {weighted_len(text)}/{LIMIT}) =====\n{text}")
        summary(f"### {i}. `{c['key']}`（{kind}・{weighted_len(text)}/{LIMIT}）\n```\n{text}\n```\n")

        if DRY_RUN:
            continue
        tweet_id = post(s, text, img, alt)
        log["posts"].append({
            "key": c["key"], "kind": kind, "date": TODAY.isoformat(),
            "postedAt": dt.datetime.now(JST).isoformat(timespec="seconds"),
            "tweetId": tweet_id, "q": f["q"], "siblings": c["siblings"],
        })
        with open(LOG, "w", encoding="utf-8") as fp:  # 1件ごとに保存（途中で落ちても二重投稿しない）
            json.dump(log, fp, ensure_ascii=False, indent=1)
        print(f"[x_post] 投稿した: https://x.com/i/status/{tweet_id}")
        summary(f"投稿した: https://x.com/i/status/{tweet_id}\n")


if __name__ == "__main__":
    main()
