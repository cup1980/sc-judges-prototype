"""guide_numbers.py (v1)
解説「データで見る」のうち、数字を数え直す必要がある2本の数字を出す（ネットワーク・追加パッケージ不要）。
  shohotei-kobetsu-iken … 小法廷ごとの個別意見の数
  hantai-iken-sonogo    … 反対意見の数、1人だけの反対、後に多数になった12例の年数、奥野健一裁判官の件数

使い方: python scripts/guide_numbers.py
出た数字が src/guides.json の文章と違っていたら、文章のほうを直す（自動では書き換えない）。
"""
import collections
import datetime as dt
import glob
import json
import re

ERA = {"昭和": 1925, "平成": 1988, "令和": 2018}
ITAIJI = str.maketrans("邉邊惠眞槇德奧郞顯﨑濱澤齋齊廣髙淺", "辺辺恵真槙徳奥郎顕崎浜沢斎斉広高浅")
BENCHES = ["第一小法廷", "第二小法廷", "第三小法廷"]
# 後に多数意見になった反対意見：[前の判例, 後の判例, 反対した裁判官（後の多数意見と同じ向きの人だけ）]。どれも両方の判決の本文で向きを確かめた
PAIRS = [
    ["55738", "56954", "入江俊郎 小谷勝重 島保 河村又介 池田克 河村大助 奥野健一"],
    ["52995", "53000", "横田喜三郎 池田克 奥野健一 五鬼上堅磐 山田作之助"],
    ["54696", "51236", "真野毅 小谷勝重 藤田八郎 河村又介 谷村唯一郎 小林俊三"],
    ["57151", "53506", "真野毅 小谷勝重 島保 岩松三郎 藤田八郎 入江俊郎 池田克"],
    ["53079", "54960", "横田正俊 草鹿浅之介 石田和外"],
    ["50812", "51799", "奥野健一 草鹿浅之介 石田和外 下村三郎 松本正雄"],
    ["50746", "51802", "奥野健一 草鹿浅之介 石田和外 五鬼上堅磐"],
    ["53825", "54160", "奥野健一"],
    ["54275", "54777", "木下忠良"],
    ["54413", "51807", "真野毅 穂積重遠"],
    ["53786", "36787", "奥野健一 草鹿浅之介 石田和外 入江俊郎 柏原語六"],
    ["50924", "87256", "入江俊郎 長部謹吾"],
]


def name(s):
    return re.sub(r"[\s　]", "", s or "").translate(ITAIJI)


def date(s):
    m = re.match(r"(昭和|平成|令和)(元|\d+)年(\d+)月(\d+)日", s or "")
    return dt.date(ERA[m[1]] + (1 if m[2] == "元" else int(m[2])), int(m[3]), int(m[4])) if m else None


def load():
    out = {}
    for f in glob.glob("public/app-data/cases/*.json"):
        out.update(json.load(open(f, encoding="utf-8")))
    for c in out.values():
        c["d"] = date(c["date"])
    return out


def writers(o):
    """1つの個別意見を書いた人（連名なら全員）"""
    return {name(j.get("name")) for j in (o.get("judges") or [{"name": o.get("judge")}])}


def dissenters(c):
    """反対意見を書いた人と、それに同調した人"""
    s = set()
    for o in c.get("individualOpinions") or []:
        if "反対" in (o.get("opinionType") or ""):
            s |= writers(o)
    return s | {name(o.get("judge")) for o in c.get("concurrences") or [] if "反対" in (o.get("opinionType") or "")}


def pct(a, b):
    return f"{a}/{b}（{a / b * 100:.1f}%）"


def benches(cases):
    def count(lo, hi, code="", without=()):
        row = []
        for b in BENCHES:
            q = [c for c in cases.values() if c["d"] and lo <= c["d"].year <= hi and c["division"] == b and (not code or f"({code})" in c["caseNumber"])]
            row.append(pct(sum(1 for c in q if any(writers(o) - set(without) for o in c["individualOpinions"])), len(q)))
        return row

    last = max(c["d"] for c in cases.values() if c["d"])
    print(f"■ 小法廷ごとに個別意見が付いた割合（{last} まで。第一・第二・第三の順）")
    for lo, hi in ((2021, last.year), (2001, 2020), (2001, 2005), (2006, 2010), (2011, 2015), (2016, 2020)):
        print(f"  {lo}〜{hi}", *count(lo, hi))
    for code in ("受", "行ヒ", "あ"):
        print(f"  2021〜 （{code}）", *count(2021, last.year, code))
    for b in BENCHES:
        q = [c for c in cases.values() if c["d"] and c["d"].year >= 2021 and c["division"] == b]
        who = collections.Counter(n for c in q for n in set().union(*(writers(o) for o in c["individualOpinions"])))
        top = [n for n, _ in who.most_common(2)]
        rest = [sum(1 for c in q if any(writers(o) - set(x) for o in c["individualOpinions"])) for x in (top[:1], top)]
        print(f"  {b} 反対意見あり {sum(1 for c in q if dissenters(c))}件／多く書いた人 {who.most_common(4)}／{top[0]}を除く {pct(rest[0], len(q))}／{top[0]}・{top[1]}を除く {pct(rest[1], len(q))}")


def later(cases):
    all_ = {i: dissenters(c) for i, c in cases.items()}
    has = [i for i, s in all_.items() if s]
    one = [i for i in has if len(all_[i]) == 1]
    small = [i for i in has if cases[i]["division"] != "大法廷"]
    print(f"■ 反対意見のある判例 {len(has)}件、反対が1人だけ {pct(len(one), len(has))}、小法廷では {pct(len([i for i in one if i in small]), len(small))}")
    who = collections.Counter()
    for old, new, names in PAIRS:
        a, b = cases[old]["d"], cases[new]["d"]
        months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day)
        missing = [n for n in names.split() if name(n) not in all_[old]]
        who.update(names.split())
        print(f"  {a} → {b} {months // 12}年{months % 12}か月 {len(names.split())}人 {cases[old]['caseName'][:18]}{' ※名前が合わない ' + '・'.join(missing) if missing else ''}")
    print("  回数", who.most_common(8))


if __name__ == "__main__":
    data = load()
    benches(data)
    later(data)
