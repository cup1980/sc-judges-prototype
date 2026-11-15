#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
judges.json 生成（統合版）
- 現職15名: 一覧ページ＋各個別ページから 氏名/読み/生年/略歴 を取得（経歴入り）
- 退官181名: 本ファイル埋め込みの一覧から 氏名/読み/任命日/退官日/前職 を取得（経歴は薄め）
- 計196名を data/judges.json （実行時は judges.json）に出力
実行前: pip install requests beautifulsoup4

退官の引き継ぎ（v2）:
  現職は裁判所サイトの一覧から取るため、退官するとその人の情報（生年月日・略歴）が
  一覧から消え、以前は judges.json からも丸ごと消えていた（サイト側は古いデータのまま
  「現職」と表示され続けていた）。次のようにして引き継ぐ。
  1. 前回の judges.json（PREV_JSON）で現職だった人が今回の一覧にいなければ、
     その人の情報を data/judges_archive.json に保管する。
  2. 退官者として出力するとき、保管した judgeId・生年月日・略歴を引き継ぐ
     （judgeId を変えないので /judge/<id> のURLと、判例データ側の judgeId がそのまま使える）。
  3. RETIRED_RAW に行が無い人は、任命日・退官日・前職を略歴から自動で補う
     （退官日は定年＝70歳の誕生日の前日。定年前の退官は検知した日を仮に入れ、note に明記）。
     正確な日付にしたいときは RETIRED_RAW に1行足せば、そちらが優先される。

環境変数:
  OUT_JSON      出力先（既定 judges.json）
  PREV_JSON     前回の出力（既定 data/judges.json）
  ARCHIVE_JSON  退官者の保管先（既定 data/judges_archive.json）
  MIN_CURRENT   現職がこれ未満なら取得失敗とみなして中止（既定 10）
"""
import re, json, time, sys, os, datetime
from urllib.parse import urljoin
# requests / bs4 は裁判所サイトを読むときだけ必要（crawl_current 内で読み込む）

LIST_URL = "https://www.courts.go.jp/saikosai/about/saibankan/index.html"
HEADERS = {"User-Agent": "Mozilla/5.0 (SupremeCourtWatch research bot; contact: example@example.com)"}
GENGO = {"昭和": 1925, "平成": 1988, "令和": 2018}
ITAIJI = str.maketrans({"邉":"辺","邊":"辺","惠":"恵","眞":"真","槇":"槙"})

def norm_name(name):
    return (name or "").replace(" ","").replace("\u3000","").translate(ITAIJI)

def to_seireki(gengo, year):
    base = GENGO.get(gengo)
    return base + int(year) if base else None

def parse_birth(text):
    m = re.search(r"(昭和|平成|令和)(\d+|元)年(\d+)月(\d+)日生", text)
    if not m: return None
    g = m.group(1); y = 1 if m.group(2)=="元" else int(m.group(2))
    return {"gengo":g,"year":y,"month":int(m.group(3)),"day":int(m.group(4)),
            "seireki":to_seireki(g,y),"raw":m.group(0).strip("()")}

def parse_judge_page(url):
    import requests
    from bs4 import BeautifulSoup
    r = requests.get(url, headers=HEADERS, timeout=30)
    r.raise_for_status(); r.encoding = r.apparent_encoding
    soup = BeautifulSoup(r.text, "html.parser")
    text = soup.get_text("\n", strip=True)
    reading = None
    mr = re.search(r"[一-龥々\s]+[(（]([ぁ-んー]+)[)）]", text)
    if mr: reading = mr.group(1)
    birth = parse_birth(text)
    career = []
    mcar = re.search(r"略歴\n(.+?)(?:信条|最高裁において関与|※)", text, re.S)
    if mcar:
        lines = [l.strip() for l in mcar.group(1).split("\n") if l.strip()]
        i = 0
        while i < len(lines):
            # 日付だけの行。「平成2年」「平成2年4月」「令和8年10月27日」、全角数字のどれでも拾う
            ym = re.match(r"(昭和|平成|令和)\s*([0-9０-９]+|元)\s*年\s*(?:[0-9０-９]+\s*月\s*(?:[0-9０-９]+\s*日)?)?$", lines[i])
            if ym and i+1 < len(lines):
                career.append({"date":lines[i],"event":lines[i+1]}); i+=2
            else:
                if career: career[-1]["event"] += " " + lines[i]
                i+=1
    return {"reading":reading,"birth":birth,"career":career}

def slug_of(href):
    """個別ページへのリンクから裁判官のスラッグ（URLの名前部分）を取り出す。
    リンクの書き方は人によって違うことがある（"./miura/index.html" / "yamamoto/index.html" /
    "/saikosai/about/saibankan/xxx/" など）ので、絶対URLに直してから末尾のフォルダ名を取る。
    """
    url = urljoin(LIST_URL, href or "").split("#")[0].split("?")[0]
    m = re.search(r"/saibankan/([^/]+)/(?:index\.html?)?$", url)
    return m.group(1) if m else None

def parse_list(html):
    """一覧ページから現職を取り出す。
    以前は「<dl> ごとに最初の <dt> のリンク1件」だけを拾っていたため、
    新任の行が既存の <dl> に追記されたり、別の組み方（表など）で足されたりすると読み飛ばしていた。
    ページの組み方に頼らず、個別ページ（/saibankan/<スラッグ>/）へのリンクをすべて拾う。
    """
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    judges = []; seen = set()
    for a in soup.find_all("a", href=True):
        href = a.get("href", "")
        slug = slug_of(href)
        if not slug or slug in ("hanzi_itiran",) or slug in seen:
            continue
        name = a.get_text(strip=True)
        # 氏名らしくないリンク（案内文など）は対象外
        if not re.fullmatch(r"[\u3400-\u9fff\uf900-\ufaff々〆ぁ-んァ-ヶー\s\u3000]{2,12}", name or ""):
            print(f"  注意: 氏名と判断できず読み飛ばしました: {name} -> {href}", file=sys.stderr)
            continue
        seen.add(slug)
        # 役職：直前の見出し（「最高裁判所長官」「最高裁判所判事」）
        h = a.find_previous(["h2", "h3", "h4"])
        ht = h.get_text(strip=True) if h else ""
        role = "長官" if "長官" in ht else "判事"
        # 所属：同じ行にある「第◯小法廷」。<dt>の隣の<dd>、無ければ行（tr / li / dl）の文字から探す
        court = None
        dt = a.find_parent("dt")
        dd = dt.find_next_sibling("dd") if dt else None
        row = dd or a.find_parent(["tr", "li", "dl"])
        if row:
            cm = re.search(r"(大法廷|第[一二三]小法廷)", row.get_text())
            court = cm.group(1) if cm else None
        judges.append({"judgeId":slug,"name":name,"nameNormalized":norm_name(name),
            "role":role,"division":court,"status":"現職",
            "detailUrl":urljoin(LIST_URL, href),"reading":None,"birth":None,"career":[]})
    return judges

def crawl_current(fetch_detail=True, sleep=1.5):
    import requests
    r = requests.get(LIST_URL, headers=HEADERS, timeout=30)
    r.raise_for_status(); r.encoding = r.apparent_encoding
    judges = parse_list(r.text)
    print("一覧から取得: " + "、".join(f"{j['name']}({j['judgeId']})" for j in judges), file=sys.stderr)
    if fetch_detail:
        for j in judges:
            try:
                j.update(parse_judge_page(j["detailUrl"]))
            except Exception as e:
                print(f"  詳細取得失敗 {j['name']}: {e}", file=sys.stderr)
            time.sleep(sleep)
    return judges

RETIRED_RAW = """
三淵忠彦|みぶち ただひこ|1947/08/04|1950/03/02|慶応大学講師|初代長官
塚崎直義|つかさき なおよし|1947/08/04|1951/02/14|東京弁護士会所属弁護士|
長谷川太一郎|はせがわ たいちろう|1947/08/04|1951/11/30|第一東京弁護士会所属弁護士|
澤田竹治郎|さわだ たけじろう|1947/08/04|1952/08/01|行政裁判所長官|
霜山精一|しもやま せいいち|1947/08/04|1954/10/14|大審院長，貴族院議員|
井上登|いのうえ のぼり|1947/08/04|1955/04/09|大審院部長|
栗山茂|くりやま しげる|1947/08/04|1956/10/05|外交官|
真野毅|まの つよし|1947/08/04|1958/06/08|第二東京弁護士会所属弁護士|
庄野理一|しょうの りいち|1947/08/04|1948/06/28|東京弁護士会所属弁護士|
小谷勝重|こたに かつしげ|1947/08/04|1960/12/23|大阪弁護士会所属弁護士|
島保|しま たもつ|1947/08/04|1961/08/24|大審院部長|
齋藤悠輔|さいとう ゆうすけ|1947/08/04|1962/05/20|大阪控訴院検事長|
藤田八郎|ふじた はちろう|1947/08/04|1962/08/04|大阪控訴院長|
岩松三郎|いわまつ さぶろう|1947/08/04|1956/11/10|福岡控訴院長|
河村又介|かわむら またすけ|1947/08/04|1963/12/31|九州大学教授|
穂積重遠|ほづみ しげとお|1949/02/26|1951/07/29|東京大学教授,東宮侍従長|
田中耕太郎|たなか こうたろう|1950/03/03|1960/10/24|参議院議員，学習院大学教授|2代長官
谷村唯一郎|たにむら ただいちろう|1951/04/12|1956/11/10|東京弁護士会所属弁護士|
小林俊三|こばやし しゅんぞう|1951/10/05|1958/06/02|東京高等裁判所長官|
本村善太郎|もとむら ぜんたろう|1952/01/21|1957/01/14|第一東京弁護士会所属弁護士|
入江俊郎|いりえ としお|1952/08/30|1971/01/09|貴族院議員，衆議院法制局長|
池田克|いけだ かつ|1954/11/02|1963/05/22|大審院次長検事|
垂水克己|たるみ かつみ|1955/05/26|1963/11/14|東京高等裁判所長官|
河村大助|かわむら だいすけ|1956/11/22|1963/06/01|東京弁護士会所属弁護士|
下飯坂潤夫|しもいいざか ますお|1956/11/22|1964/01/28|大阪高等裁判所長官|
奥野健一|おくの けんいち|1956/11/22|1968/11/17|参議院法制局長|
高橋潔|たかはし きよし|1957/01/30|1961/12/29|第一東京弁護士会所属弁護士|
高木常七|たかぎ つねしち|1958/06/28|1963/03/14|名古屋高等裁判所長官|
石坂修一|いしさか しゅういち|1958/06/28|1965/09/13|大阪高等裁判所長官|
横田喜三郎|よこた きさぶろう|1960/10/25|1966/08/05|東京大学教授|3代長官
山田作之助|やまだ さくのすけ|1960/12/27|1966/04/21|神戸弁護士会所属弁護士|
五鬼上堅磐|ごきじょう かきわ|1961/08/26|1966/12/31|大阪高等裁判所長官|
横田正俊|よこた まさとし|1962/02/28|1969/01/10|東京高等裁判所長官|4代長官
齋藤朔郎|さいとう きたろう|1962/05/29|1964/08/09|参議院法制局長|
草鹿淺之介|くさか あさのすけ|1962/08/12|1970/10/24|大阪高等検察庁検事長|
長部謹吾|おさべ きんご|1963/04/05|1971/03/31|最高検察庁次長検事|
石田和外|いしだ かずと|1963/06/06|1973/05/19|東京高等裁判所長官|5代長官
城戸芳彦|きど よしひこ|1963/06/06|1970/12/19|東京弁護士会所属弁護士|
柏原語六|かしはら ごろく|1963/12/13|1967/09/19|東京弁護士会所属弁護士|
田中二郎|たなか じろう|1964/01/16|1973/03/31|東京大学教授|
松田二郎|まつだ じろう|1964/01/31|1970/07/29|大阪高等裁判所長官|
岩田誠|いわた まこと|1964/08/31|1972/11/25|東京高等裁判所判事部総括|
下村三郎|しもむら かずお|1965/09/14|1973/01/01|東京高等裁判所長官|
色川幸太郎|いろかわ こうたろう|1966/05/10|1973/01/29|大阪弁護士会所属弁護士|
大隅健一郎|おおすみ けんいちろう|1966/09/09|1974/10/01|京都大学教授|
松本正雄|まつもと まさお|1967/01/17|1971/12/05|第二東京弁護士会所属弁護士|
飯村義美|いいむら よしみ|1967/09/20|1971/04/26|東京弁護士会所属弁護士|
村上朝一|むらかみ ともかず|1968/11/19|1976/05/24|東京高等裁判所長官|6代長官
関根小郷|せきね こさと|1969/01/17|1975/12/02|大阪高等裁判所長官|
藤林益三|ふじばやし えきぞう|1970/07/31|1977/08/25|第一東京弁護士会所属弁護士|7代長官
岡原昌男|おかはら まさお|1970/10/28|1979/03/31|大阪高等検察庁検事長|8代長官
小川信雄|おがわ のぶお|1970/12/22|1975/08/06|東京弁護士会所属弁護士|
下田武三|しもだ たけそう|1971/01/12|1977/04/02|外交官|
岸盛一|きし せいいち|1971/04/02|1978/07/13|東京高等裁判所長官|
天野武一|あまの ぶいち|1971/05/21|1978/09/20|大阪高等検察庁検事長|
坂本吉勝|さかもと よしかつ|1971/12/07|1976/03/26|第二東京弁護士会所属弁護士|
岸上康夫|きしがみ やすお|1972/11/28|1978/09/21|東京高等裁判所長官|
江里口清雄|えりくち きよお|1973/01/09|1980/03/19|福岡高等裁判所長官|
大塚喜一郎|おおつか きいちろう|1973/02/02|1980/02/04|第一東京弁護士会所属弁護士|
高辻正己|たかつじ まさみ|1973/04/04|1980/01/18|内閣法制局長官|
吉田豊|よしだ ゆたか|1973/05/21|1979/02/28|大阪高等裁判所長官|
團藤重光|だんどう しげみつ|1974/10/04|1983/11/07|東京大学教授|
本林譲|もとばやし ゆずる|1975/08/08|1979/03/30|東京弁護士会所属弁護士|
服部高顯|はっとり たかあき|1975/12/03|1982/09/30|大阪高等裁判所長官|9代長官
環昌一|たまき しょういち|1976/03/27|1982/04/11|第二東京弁護士会所属弁護士|
栗本一夫|くりもと かずお|1976/05/25|1982/05/26|名古屋高等裁判所長官|
藤崎萬里|ふじさき まさと|1977/04/05|1984/12/15|外交官|
本山亨|もとやま とおる|1977/08/26|1982/08/10|名古屋弁護士会所属弁護士|
戸田弘|とだ ひろむ|1978/07/14|1980/03/25|東京高等裁判所長官|
中村治朗|なかむら じろう|1978/09/22|1984/02/19|東京高等裁判所判事部総括|
横井大三|よこい だいぞう|1978/09/22|1984/06/10|名古屋高等検察庁検事長|
木下忠良|きのした ただよし|1979/03/01|1986/01/14|大阪高等裁判所長官|
塚本重頼|つかもと しげより|1979/04/02|1981/10/17|東京弁護士会所属弁護士|
鹽野宜慶|しおの やすよし|1979/04/02|1985/05/22|東京高等検察庁検事長|
伊藤正己|いとう まさみ|1980/01/19|1989/09/20|東京大学教授|
宮崎梧一|みやざき ごいち|1980/02/06|1984/05/04|第一東京弁護士会所属弁護士|
寺田治郎|てらだ じろう|1980/03/22|1985/11/03|東京高等裁判所長官|10代長官
谷口正孝|たにぐち まさたか|1980/04/16|1987/01/27|東京地方裁判所長|
大橋進|おおはし すすむ|1981/11/02|1986/06/12|東京弁護士会所属弁護士|
木戸口久治|きどぐち ひさはる|1982/04/12|1986/01/08|第二東京弁護士会所属弁護士|
牧圭次|まき けいじ|1982/05/28|1989/11/24|名古屋高等裁判所長官|
和田誠一|わだ せいいち|1982/08/16|1986/04/23|大阪弁護士会所属弁護士|
安岡満彦|やすおか みつひこ|1982/10/01|1990/05/04|大阪高等裁判所長官|
角田礼次郎|つのだ れいじろう|1983/11/08|1990/12/03|内閣法制局長官|
矢口洪一|やぐち こういち|1984/02/20|1990/02/19|東京高等裁判所長官|11代長官
島谷六郎|しまたに ろくろう|1984/05/08|1990/01/23|第一東京弁護士会所属弁護士|
長島敦|ながしま あつし|1984/06/12|1988/03/16|名古屋高等検察庁検事長|
高島益郎|たかしま ますお|1984/12/17|1988/05/02|外交官|
藤島昭|ふじしま あきら|1985/05/23|1994/01/01|最高検察庁次長検事|
大内恒夫|おおうち つねお|1985/11/05|1992/03/23|東京高等裁判所長官|
香川保一|かがわ やすかず|1986/01/17|1991/05/04|名古屋高等裁判所長官|
坂上壽夫|さかうえ としお|1986/01/17|1993/03/31|第二東京弁護士会所属弁護士|
佐藤哲郎|さとう てつろう|1986/05/21|1990/01/04|東京弁護士会所属弁護士|
林藤之輔|はやし とうのすけ|1986/06/13|1987/08/06|大阪弁護士会所属弁護士|
四ッ谷巖|よつや いわお|1987/01/28|1992/02/08|東京高等裁判所長官|
奧野久之|おくの ひさゆき|1987/09/05|1990/08/26|神戸弁護士会所属弁護士|
貞家克己|ていか かつみ|1988/03/17|1993/09/12|大阪高等裁判所長官|
大堀誠一|おおほり せいいち|1988/06/17|1995/08/10|東京高等検察庁検事長|
園部逸夫|そのべ いつお|1989/09/21|1999/03/31|成蹊大学教授|
草場良八|くさば りょうはち|1989/11/27|1995/11/07|東京高等裁判所長官|12代長官
橋元四郎平|はしもと しろうへい|1990/01/11|1993/04/12|東京弁護士会所属弁護士|
中島敏次郎|なかじま としじろう|1990/01/24|1995/09/01|外交官|
佐藤庄市郎|さとう しょういちろう|1990/02/20|1994/02/15|第一東京弁護士会所属弁護士|
可部恒雄|かべ つねお|1990/05/10|1997/03/08|福岡高等裁判所長官|
木崎良平|きざき りょうへい|1990/09/03|1994/07/24|大阪弁護士会所属弁護士|
味村治|みむら おさむ|1990/12/10|1994/02/06|内閣法制局長官|
大西勝也|おおにし かつや|1991/05/13|1998/09/09|東京高等裁判所長官|
小野幹雄|おの もとお|1992/02/13|2000/03/15|大阪高等裁判所長官|
三好達|みよし とおる|1992/03/25|1997/10/30|東京高等裁判所長官|13代長官
大野正男|おおの まさお|1993/04/01|1997/09/02|第二東京弁護士会所属弁護士|
大白勝|おおしろ まさる|1993/04/13|1995/02/13|神戸弁護士会所属弁護士|
千種秀夫|ちくさ ひでお|1993/09/13|2002/02/20|最高裁判所事務総長|
根岸重治|ねぎし しげはる|1994/01/11|1998/12/03|東京高等検察庁検事長|
高橋久子|たかはし ひさこ|1994/02/09|1997/09/20|労働省婦人少年局長|
尾崎行信|おざき ゆきのぶ|1994/02/16|1999/04/18|第一東京弁護士会所属弁護士|
河合伸一|かわい しんいち|1994/07/25|2002/06/10|大阪弁護士会所属弁護士|
遠藤光男|えんどう みつお|1995/02/13|2000/09/12|東京弁護士会所属弁護士|
井嶋一友|いじま かずとも|1995/08/11|2002/10/06|最高検察庁次長検事|
福田博|ふくだ ひろし|1995/09/04|2005/08/01|外交官|
藤井正雄|ふじい まさお|1995/11/07|2002/11/06|大阪高等裁判所長官|
山口繁|やまぐち しげる|1997/03/10|2002/11/03|福岡高等裁判所長官|14代長官
元原利文|もとはら としふみ|1997/09/08|2001/04/21|神戸弁護士会所属弁護士|
大出峻郎|おおで たかお|1997/09/24|2001/12/19|内閣法制局長官|
金谷利広|かなたに としひろ|1997/10/31|2005/05/16|東京高等裁判所長官|
北川弘治|きたがわ ひろはる|1998/09/10|2004/12/26|福岡高等裁判所長官|
亀山継夫|かめやま つぎお|1998/12/04|2004/02/25|名古屋高等検察庁検事長|
奥田昌道|おくだ まさみち|1999/04/01|2002/09/27|京都大学教授|
梶谷玄|かじたに げん|1999/04/21|2005/01/14|第一東京弁護士会所属弁護士|
町田顯|まちだ あきら|2000/03/22|2006/10/15|東京高等裁判所長官|15代長官
深澤武久|ふかざわ たけひさ|2000/09/14|2004/01/04|東京弁護士会所属弁護士|
濱田邦夫|はまだ くにお|2001/05/01|2006/05/23|第二東京弁護士会所属弁護士|
横尾和子|よこお かずこ|2001/12/19|2008/09/11|駐アイルランド国大使|
上田豊三|うえだ とよぞう|2002/02/21|2007/05/22|大阪高等裁判所長官|
滝井繁男|たきい しげお|2002/06/11|2006/10/30|大阪弁護士会所属弁護士|
藤田宙靖|ふじた ときやす|2002/09/30|2010/04/05|東北大学教授|
甲斐中辰夫|かいなか たつお|2002/10/07|2010/01/01|東京高等検察庁検事長|
泉徳治|いずみ とくじ|2002/11/06|2009/01/24|東京高等裁判所長官|
島田仁郎|しまだ にろう|2002/11/07|2008/11/21|大阪高等裁判所長官|16代長官
才口千晴|さいぐち ちはる|2004/01/06|2008/09/02|東京弁護士会所属弁護士|
津野修|つの おさむ|2004/02/26|2008/10/19|内閣法制局長官|
今井功|いまい いさお|2004/12/27|2009/12/25|東京高等裁判所長官|
中川了滋|なかがわ りょうじ|2005/01/19|2009/12/22|第一東京弁護士会所属弁護士|
堀籠幸男|ほりごめ ゆきお|2005/05/17|2010/06/15|大阪高等裁判所長官|
古田佑紀|ふるた ゆうき|2005/08/02|2012/04/07|最高検察庁次長検事|
那須弘平|なす こうへい|2006/05/25|2012/02/10|第二東京弁護士会所属弁護士|
涌井紀夫|わくい のりお|2006/10/16|2009/12/17|大阪高等裁判所長官|
田原睦夫|たはら むつお|2006/11/01|2013/04/22|大阪弁護士会所属弁護士|
近藤崇晴|こんどう たかはる|2007/05/23|2010/11/21|仙台高等裁判所長官|
宮川光治|みやかわ こうじ|2008/09/03|2012/02/27|東京弁護士会所属弁護士|
櫻井龍子|さくらい りゅうこ|2008/09/11|2017/01/15|労働省女性局長|
竹内行夫|たけうち ゆきお|2008/10/21|2013/07/19|外務事務次官|
竹﨑博允|たけさき ひろのぶ|2008/11/25|2014/03/31|東京高等裁判所長官|17代長官
金築誠志|かねつき せいし|2009/01/26|2015/03/31|大阪高等裁判所長官|
須藤正彦|すどう まさひこ|2009/12/28|2012/12/26|東京弁護士会所属弁護士|
千葉勝美|ちば かつみ|2009/12/28|2016/08/24|仙台高等裁判所長官|
横田尤孝|よこた ともゆき|2010/01/06|2014/10/01|最高検察庁次長検事|
白木勇|しらき ゆう|2010/01/15|2015/02/14|東京高等裁判所長官|
岡部喜代子|おかべ きよこ|2010/04/12|2019/03/19|慶應義塾大学大学院法務研究科教授|
大谷剛彦|おおたに たけひこ|2010/06/17|2017/03/09|大阪高等裁判所長官|
寺田逸郎|てらだ いつろう|2010/12/27|2018/01/08|広島高等裁判所長官|18代長官
大橋正春|おおはし まさはる|2012/02/13|2017/03/30|第一東京弁護士会所属弁護士|
山浦善樹|やまうら よしき|2012/03/01|2016/07/03|東京弁護士会所属弁護士|
小貫芳信|おぬき よしのぶ|2012/04/11|2018/01/16|東京高等検察庁検事長|
鬼丸かおる|おにまる かおる|2013/02/06|2019/02/06|東京弁護士会所属弁護士|
木内道祥|きうち みちよし|2013/04/25|2018/01/01|大阪弁護士会所属弁護士|
山本庸幸|やまもと つねゆき|2013/08/20|2019/09/25|内閣法制局長官|
山﨑敏充|やまさき としみつ|2014/04/01|2019/08/30|東京高等裁判所長官|
池上政幸|いけがみ まさゆき|2014/10/02|2021/08/28|大阪高等検察庁検事長|
大谷直人|おおたに なおと|2015/02/17|2022/06/22|大阪高等裁判所長官|19代長官
小池裕|こいけ ひろし|2015/04/02|2021/07/02|東京高等裁判所長官|
木澤克之|きざわ かつゆき|2016/07/19|2021/08/26|東京弁護士会所属弁護士|
菅野博之|かんの ひろゆき|2016/09/05|2022/07/02|大阪高等裁判所長官|
山口厚|やまぐち あつし|2017/02/06|2023/11/05|第一東京弁護士会所属弁護士|
戸倉三郎|とくら さぶろう|2017/03/14|2024/08/10|東京高等裁判所長官|20代長官
林景一|はやし けいいち|2017/04/10|2021/02/07|外交官|
宮崎裕子|みやざき ゆうこ|2018/01/09|2021/07/08|第一東京弁護士会所属弁護士|
深山卓也|みやま たくや|2018/01/09|2024/09/01|東京高等裁判所長官|
草野耕一|くさの こういち|2019/02/13|2025/03/21|第一東京弁護士会所属弁護士|
宇賀克也|うが かつや|2019/03/20|2025/07/20|東京大学大学院法学政治学研究科教授|
長嶺安政|ながみね やすまさ|2021/02/08|2024/04/15|外交官|
岡正晶|おか まさあき|2021/09/03|2026/02/01|第一東京弁護士会所属弁護士|
三浦守|みうら まもる|2018/02/26|2026/10/22|大阪高等検察庁検事長|
"""

_WAREKI_RE = re.compile(r"(昭和|平成|令和)\s*(\d+|元)年(?:\s*(\d+)月)?(?:\s*(\d+)日)?")

def wareki_to_slash(text):
    """'平成30年2月26日' -> '2018/02/26'。月日が無ければ 01 で補う。読めなければ None。"""
    m = _WAREKI_RE.search(text or "")
    if not m: return None
    y = to_seireki(m.group(1), 1 if m.group(2)=="元" else int(m.group(2)))
    if not y: return None
    return f"{y}/{int(m.group(3) or 1):02d}/{int(m.group(4) or 1):02d}"

def mandatory_retire_date(birth):
    """定年退官日＝70歳の誕生日の前日（年齢計算ニ関スル法律・裁判所法50条）。不明なら None。"""
    try:
        b = datetime.date(birth["seireki"] + 70, birth["month"], birth["day"])
    except Exception:
        return None
    return b - datetime.timedelta(days=1)

def auto_retired_fields(rec, today):
    """RETIRED_RAW に行が無い退官者の 任命日・退官日・前職・note を略歴から補う。"""
    career = rec.get("career") or []
    idx = next((i for i in range(len(career) - 1, -1, -1)
                if "最高裁判所判事" in (career[i].get("event") or "")), None)
    appointed = wareki_to_slash(career[idx].get("date")) if idx is not None else None
    prev = (career[idx - 1].get("event") or "").strip() if idx else ""
    rd = mandatory_retire_date(rec.get("birth") or {})
    if rd and rd <= today:
        retired_date, note = rd.strftime("%Y/%m/%d"), ""
    else:
        # 定年前に一覧から消えた（依願退官・死去など）。正確な日付は分からない
        seen = rec.get("leftDetectedAt") or today.isoformat()
        retired_date, note = seen.replace("-", "/"), "退官日は自動検知日（要確認）"
    return appointed, retired_date, prev, note

def load_json(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return default

def update_archive(archive, prev, current_norms, today):
    """前回は現職で、今回の一覧にいない人を保管する。返り値は新しく保管した氏名。"""
    added = []
    for j in prev or []:
        nn = j.get("nameNormalized") or norm_name(j.get("name"))
        if j.get("status") != "現職" or nn in current_norms or nn in archive:
            continue
        rec = {k: j.get(k) for k in ("judgeId", "name", "nameNormalized", "role",
                                     "reading", "birth", "career")}
        rec["leftDetectedAt"] = today.isoformat()
        archive[nn] = rec
        added.append(j.get("name"))
    return added

def build_retired(existing_norms, archive=None, today=None):
    archive = archive or {}
    today = today or datetime.date.today()
    retired = []; listed = set()
    for line in RETIRED_RAW.strip().split("\n"):
        line = line.strip()
        if not line: continue
        p = line.split("|")
        name, yomi, appointed, retired_date, prev = p[0],p[1],p[2],p[3],p[4]
        note = p[5] if len(p)>5 else ""
        norm = norm_name(name)
        listed.add(norm)
        if norm in existing_norms:  # 現職優先
            continue
        chokan = bool(re.search(r"\d+代長官|初代長官", note))
        rec = {"judgeId":"ret_"+norm,"name":name,"nameNormalized":norm,
            "role":"長官" if chokan else "判事","division":None,"status":"退官",
            "reading":yomi.replace("　"," ").strip(),"appointed":appointed,
            "retired":retired_date,"previousPost":prev,"note":note,"birth":None,"career":[]}
        a = archive.get(norm)
        if a:  # 現職時代の judgeId・生年月日・略歴を引き継ぐ
            rec["judgeId"] = a.get("judgeId") or rec["judgeId"]
            rec["name"] = a.get("name") or rec["name"]
            rec["birth"] = a.get("birth")
            rec["career"] = a.get("career") or []
        retired.append(rec)
    # 保管されているが RETIRED_RAW に行が無い人（退官直後）。略歴から自動で補う
    for norm, a in archive.items():
        if norm in listed or norm in existing_norms:
            continue
        appointed, retired_date, prev, note = auto_retired_fields(a, today)
        retired.append({"judgeId":a.get("judgeId") or "ret_"+norm,"name":a.get("name") or norm,
            "nameNormalized":norm,"role":a.get("role") or "判事","division":None,"status":"退官",
            "reading":a.get("reading") or "","appointed":appointed,"retired":retired_date,
            "previousPost":prev,"note":note,"birth":a.get("birth"),"career":a.get("career") or []})
    return retired

if __name__ == "__main__":
    fetch = "--no-detail" not in sys.argv
    out = os.environ.get("OUT_JSON", "judges.json")
    prev_path = os.environ.get("PREV_JSON", "data/judges.json")
    archive_path = os.environ.get("ARCHIVE_JSON", "data/judges_archive.json")
    today = datetime.date.today()

    current = crawl_current(fetch_detail=fetch)
    # 裁判所サイトの構造が変わるなどして取れなかったときに、現職を全員「退官」にしてしまわない
    if len(current) < int(os.environ.get("MIN_CURRENT", "10")):
        sys.exit(f"現職が{len(current)}名しか取得できませんでした。裁判所サイトの構造変更の可能性があるため中止します。")
    existing = {j["nameNormalized"] for j in current}

    archive = load_json(archive_path, {})
    added = update_archive(archive, load_json(prev_path, []), existing, today)
    if added:
        print("一覧から外れた現職を保管しました: " + "、".join(added))
        os.makedirs(os.path.dirname(archive_path) or ".", exist_ok=True)
        json.dump(archive, open(archive_path,"w",encoding="utf-8"), ensure_ascii=False, indent=2)

    retired = build_retired(existing, archive, today)
    merged = current + retired
    json.dump(merged, open(out,"w",encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"現職{len(current)}名 + 退官{len(retired)}名 = 計{len(merged)}名 を {out} に保存")
    if len(current) != 15:
        print(f"注意: 現職が15名ではありません（{len(current)}名）。後任が未掲載か、欠員の可能性があります。")
