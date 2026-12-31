# 作業用：裁判所サイトから下級審判決の全文を取り出す（読み物の引用を照合するため）
import io, json, os, re, sys, time
import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_lower_courts as c
from pdfminer.high_level import extract_text
OUT = "tmp_text"; os.makedirs(OUT, exist_ok=True)
NUMS = ["平成7(ワ)3841", "平成11(ネ)3208", "平成10(ワ)16832", "平成12(ワ)5572", "平成14(ネ)6451",
        "平成3(ワ)9782", "平成6(ネ)3790", "昭和46(ワ)8643", "昭和47(ネ)2816", "昭和55(ネ)911", "昭和61(ネ)1712",
        "平成13(ワ)17772", "平成14(ワ)20521"]
IDS = {"12487", "11464", "13769", "14507", "14408", "14138"}
found = {}
for n in NUMS:
    try:
        rows, why = c.search_by_number(n)
    except Exception as e:
        rows, why = None, repr(e)
    found[n] = rows if rows is not None else why
    for r in rows or []:
        if c.norm(r["line1"]).startswith(c.norm(n)) and not re.match(r"\d", c.norm(r["line1"])[len(c.norm(n)):]):
            IDS.add(r["id"])
json.dump(found, open(OUT + "/found.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
for i in sorted(IDS):
    try:
        r = requests.get(f"https://www.courts.go.jp/assets/hanrei/hanrei-pdf-{i}.pdf", headers=c.HEADERS, timeout=60)
        r.raise_for_status()
        open(f"{OUT}/{i}.txt", "w", encoding="utf-8").write(extract_text(io.BytesIO(r.content)) or "")
        print(i, len(r.content))
    except Exception as e:
        print(i, "NG", repr(e))
    time.sleep(1.5)
