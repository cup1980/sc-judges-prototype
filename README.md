# 最高裁ウォッチ（sc-judges.net）

最高裁判所の裁判官と判例を、個別意見（反対意見・補足意見・意見）を軸に整理する非公式サイト。

| 項目 | 内容 |
|---|---|
| 公開URL | https://sc-judges.net |
| 構成 | React（Vite）の単一ページアプリ。`src/App.jsx` 1ファイル |
| 公開 | Vercel。`main` に push すると自動でビルド・公開 |
| データ更新 | GitHub Actions（Python）。結果をリポジトリにコミット |
| AI | Anthropic API。判決要約・個別意見要約・問いの生成 |
| 規模（2026-11-12時点） | 判例 29,468件 ／ 裁判官 197名（現職15・退官182）／ 個別意見の要約 1,491件 ／ 問い 750件 |

---

## 1. 全体の流れ

```mermaid
flowchart LR
  A[裁判所サイト] -->|第1段 一覧| B[opinions_list_stage1.json]
  A -->|PDF| C[第3段 個別意見の抽出<br>opinions_detail.json]
  B --> C
  C --> D[第4段 判決の要約<br>opinions_summary.json]
  C --> E[本文インデックス<br>text_index.jsonl.gz]
  E --> F[第5段 個別意見の要約<br>opinion_summaries.json]
  D --> G[build_app_data<br>public/app-data]
  F -->|merge| G
  G --> H[第6段 問いの生成<br>case_questions.json]
  H -->|merge| G
  E --> T[テーマ別<br>topics.json]
  T --> G
  G -->|push| V[Vercel ビルド・公開]
```

- `data/` … 作業用データ（各段の出力）。`public/` の外に置いているので、サイトからは取得できない（2026-11-16 に `public/data/` から移動）。
- `public/app-data/` … サイトが読むデータ。`data/` から生成する。
- どの段も「未処理のものだけ処理する」作り。やり直したいときは、対象を消してから再実行する（→ 5章）。

---

## 2. 更新フロー

### 2-1. 毎日（自動）：新着判例の取り込み

ワークフロー `daily-update`。毎日 19:17（日本時間）。

| 順 | 処理 | スクリプト |
|---|---|---|
| 1 | 直近180日の一覧を取り直し、新しい判例を見つける | `scraper_stage1.py` |
| 2 | 未処理の件数を数える。0件ならここで終了（約1分） | `daily_update.py pending` |
| 3 | 個別意見・裁判体の抽出（第3段） | `scraper_stage3_full.py` |
| 4 | 判決の要約（第4段） | `scraper_stage4_full.py` |
| 5 | 本文インデックスに追加 | `build_text_index.py` |
| 6 | 個別意見の要約（第5段） | `opinion_summaries.py`（extract → direct） |
| 7 | サイト用データを作り直し、要約を統合 | `build_app_data.py` → `merge_opinion_summaries.py` |
| 8 | 問いの生成と反映（第6段） | `case_questions.py`（direct → merge） |
| 9 | テーマ別の更新 | `count_topics.py` → `build_topics.py` |
| 10 | 開廷期日の取り込み（新着判例の有無にかかわらず毎日）。一覧の取得 → 「事案の概要」PDFから問いと説明を生成 → 事案ごとにまとめて固定ページ（`/hearing/…`）のデータを作り、判決が出たものは結果とつなぐ。期日の前に一覧から消えた行は「変更・取消」として残す | `hearings.py`（fetch → describe → publish） |
| 10-2 | ページの更新日の台帳。中身が変わったページだけ日付を今日にする | `update_lastmod.py` |
| 11 | コミット → Vercel が公開 | |

- PDFは裁判所サイトから直接取得する（Xserver のコピーは使わない）。
- AIはその場で1件ずつ呼ぶ（バッチではない）。新着は1日数件のため。
- 途中で失敗しても、翌日の実行で残りを拾う。
- 手動実行では `mode=check`（確認だけ・書き込まない）と `mode=run` を選べる。
- 特定の判例を個別意見の抽出からやり直したいときは、`mode=run` で `reextract_ids` に判例IDをカンマ区切りで入れる（抽出の条件を直したあとなど）。
- 安全装置：全体は20分で打ち切り。本文インデックスは1回200件を超えると中止する。

### 2-2. 毎月（自動）：裁判官の更新

ワークフロー `build-judges`。毎月2日 3:00（日本時間）。手動実行も可。

これとは別に毎週金曜 3:00（日本時間）にも起動する。略歴が就任の1行だけの現職（新任で裁判所サイトに略歴が未掲載）がいるときだけ取り直し、いなければ何もせず終わる。

| 順 | 処理 |
|---|---|
| 1 | 裁判所サイトの一覧から現職を取得（個別ページへのリンクをすべて拾う） |
| 2 | 前回は現職で今回いない人を `judges_archive.json` に保管し、退官者として引き継ぐ（URL・生年月日・略歴を維持） |
| 3 | サイト用の `app-data/judges.json` に反映（判例データには触れない） |
| 4 | コミット → Vercel が公開 |

- 退官・就任は手作業なしで反映される。
- 退官日は定年（70歳の誕生日の前日）で自動計算。定年前の退官は検知日が仮に入るので、`build_judges.py` の `RETIRED_RAW` に1行足して正す。
- 現職が15名でないときは、ログに注意が出る。

### 2-3. 公開（自動）：push → Vercel

`npm run build` が次の順で走る。

| 順 | 処理 | スクリプト |
|---|---|---|
| 1 | 注目記事のリンク検証（不一致ならビルド失敗） | `check-notable-links.mjs` |
| 2 | アプリ本体のビルド | `vite build` |
| 2-2 | 検索エンジンに登録させる判例（index対象）に印を付ける。個別意見・問い・テーマ・下級審・ランキング・直近1年・解説の実例・通称のどれかに当てはまる判例。それ以外は noindex・サイトマップ対象外 | `gen-indexable.mjs` |
| 2-3 | 判例ごとの人数（多数・補足意見・意見・反対意見）を数えて、一覧用のデータの各行に `vt` として付ける（一覧に出す人数の丸）。「問いごとの答えと人数」のある判例には、見出しの問いへの人数 `iv` も付ける。テーマ別の各行には問い・答え・事件番号も付ける | `gen-votes.mjs` |
| 2-4 | 判決・弁論の予定の固定ページのデータに、結果・法廷の裁判官・同じ争点のこれまでの判決・関連する解説を足す。テーマのページに出す予定も付ける | `gen-hearings.mjs` |
| 3 | サイトマップ・robots.txt。更新日（lastmod）は `data/lastmod.json`（実際に中身が変わった日） | `gen-sitemap.mjs` |
| 4 | 対立マトリクスの集計 `copair.json` | `gen-copair.mjs` |
| 5 | トップ用データ `home.json`（今日の問い・最近の判決・今週の3本・テーマ名と件数） | `gen-home.mjs` |
| 5-2 | 現職裁判官の判断の記録 `report.json`（関与件数・個別意見・判断が分かれた相手） | `gen-report.mjs` |
| 5-3 | 現職裁判官の関与判例と立場 `judge_cases.json`（判例ページの図・裁判官ページの関与判例・判断の早見表） | `gen-judge-cases.mjs` |
| 6 | 静的HTML化（裁判官・注目記事／一覧系タブ／判例／テーマ／判決・弁論の予定／解説／トップ） | `prerender-*.mjs` |
| 7 | AdSense の広告コードを、解説・裁判官・テーマ・一覧など（279ページ）だけに残す。判例ページ・判決や弁論の予定のページ・noindex のページ・静的HTMLの無いURL（`app-shell.html`）からは外す。必ず最後に実行 | `limit-ads.mjs` |

デプロイ後、ワークフロー `indexnow` が更新したページを Bing などに通知する（`scripts/indexnow.mjs`。Google は IndexNow 非対応のためサイトマップのみ）。

### 2-4. 手元での作業

```bash
bash scripts/sync.sh                   # 取り込みだけ（Actionsの結果を手元に反映）
bash scripts/sync.sh "コミットの説明"   # 取り込み → コミット → push
```

Actions がコミットするたびに手元は古くなる。作業前に必ず取り込む。

### 2-5. 手で行う更新

| やりたいこと | 編集するもの | その後 |
|---|---|---|
| お知らせを足す | `public/news.json` の先頭に1行。本文中に `[見出し](/guide/…)` と書くと、その部分がリンクになる。トップには最新3件、全件はお知らせのページ（`/news`）。日付を先の日にすると、その日（日本時間）になるまで表示しない（予約掲載） | push |
| テーマを足す・調整する | `data/topics_keywords.json` | `build-topics` を実行 |
| テーマの解説文 | `data/topics_essays.json` | `build-topics` を実行 |
| テーマの「まず読む判例」を選ぶ | `data/topics_essays.json` の該当テーマに `picks`：`[{"id": 判例ID, "why": 選んだ理由}]`。理由は判決原文で確かめて書く | 同上 |
| 選挙の判例で「何年のどの選挙か」が自動で読み取れない | `data/topics_essays.json` の `labels` に `"判例ID": {"elec": "1980年参院選", "src": 根拠}`。根拠が無いものは空のままにする | 同上 |
| 判決・弁論の予定に、通称・テーマ・関連する解説を結びつける。「事案の概要」が未公表の事件に問いと説明を足す | `data/hearing_notes.json`（キーは裁判所の一覧にある事件番号。書き方はファイルの冒頭） | `python scripts/hearings.py publish`（毎日の更新でも反映される） |
| 注目の個別意見（編集記事） | `src/notable_opinions.json` | push |
| 解説（`/guide`）を足す・直す | `src/guides.json`（1本＝1要素。一覧・トップ・サイトマップ・静的HTMLに自動で載る。章（`sections`）が3つ以上あると目次が自動で付く＝広い画面は左に固定、スマホは本文の上。一覧の検索も本文・表まで自動で対象になる）。`"draft": true` を付けると下書き＝URLを直接開いたときだけ表示し、一覧・トップ・あわせて読む・サイトマップには出さず noindex。公開するときは `draft` を消す | push |
| 判例の通称を足す（「Winny事件」など） | `src/case_aliases.json` の `cases` に `"判例ID": {"name": "Winny事件", "aka": ["ウィニー事件"]}`。判例ページの h1・title・説明文・JSON-LD（alternateName）・パンくず・一覧のカード・サイト内検索（通称に当たった判例を先頭に）に入り、index対象になる。一覧の見出しが事件名のときは「事件名（通称）」になる（App の `nameWithAlias`、静的HTMLは `scripts/case-alias.mjs`）。Xの投稿にも `#通称` のタグが付く（括弧の補足は外す。「・」「」」を含む通称は付けない） | push |
| 診断の設問を足す・直す | `src/quiz.json`（反対意見が付いた判例のIDを使う。`majority` は最高裁の結論が `yes` と `no` のどちらか） | push |
| 衆院選が行われた | `src/App.jsx` の `GENERAL_ELECTIONS` に1行 | push |
| 退官日を正確にする | `scripts/build_judges.py` の `RETIRED_RAW` に1行 | `build-judges` を実行 |
| 答えとは別の重要な判断を添える | `data/case_questions.json` の該当判例に `"also": "…"`（例：95548「警備員の欠格規定そのものは違憲と判断」）。答えの下に「あわせて：…」と出て、票数が答えに対するものだと分かる | `MODE=merge python scripts/case_questions.py` → push |
| 問いごとの答えと人数を出す（反対意見の人数と、「答え」への人数が違う判例） | `data/case_questions.json` の該当判例に `issues`：`[{"q": 問い, "a": 答え, "split": [{"label": 立場, "n": 人数, "names": [氏名]}]}]`。答えと同じ側を先に書き、ほかの側に氏名を書く。判決原文で確かめて `issuesChecked` に日付。ページの見出しの問いに当たるものに `"main": true` を付けると、一覧・ランキング・今日の問い・Xの投稿の人数にも使う（答えが2つの争点にまたがるときは付けない＝人数を書かない）。各問いの短い呼び名は `src/editorial.json` の `issueLabels`。人数の合計や氏名が裁判体と合わないとビルドが止まる。`issues` の無い判例は「結論は4対1」と出る（反対意見は賠償・差し戻しなど別の点への反対を含むため） | `MODE=merge python scripts/case_questions.py` → `python scripts/build_ranking.py enrich` → push |
| AIの問い・答えを手で直す | `data/case_questions.json` の `question` / `answer` などを直し、`"fixed"` に日付と理由 | 同上。ランキングは `python scripts/build_ranking.py enrich`（問い・答えとも付け直す） |
| Xに出したくない判例がある | `data/x_posts.json` の `posts` に `{"key": "case:判例ID"}` を1行足す（投稿済み扱いになる） | push |
| アフィリエイトのリンクを足す・替える | `src/affiliate.json`。A8のリンクコードから、`<a href="…">` のURLを `href`、1pxの `<img src="…0.gif?a8mat=…">` のURLを `pixel` にそのまま貼る（バナーは画像のURLを `img`）。`lead` は枠の小見出し、`text` はリンクの文言、`note` は補足1行。置き場所は `slots`（`guide-end`＝解説・読み物の本文の後、`case-end`＝判例ページの末尾）で、キーは解説の `group`／判例の `field`（刑事・民事・行政）、合わなければ `*`、`null` ならその枠を出さない。`enabled` を `false` にすると全部止まる | push |
| 関連サイトのリンクを足す・替える | `src/related_sites.json`（`name`・`url`・`note`）。全ページのフッターと、トップの静的HTMLに出る | push |

### 2-6. 毎日（自動）：X への投稿

ワークフロー `x-post`。毎日 21:07（日本時間）に1件。中身は `scripts/x_post.py`。

| ネタ | 条件 | 優先 |
|---|---|---|
| 新着の判決 | 判決日から7日以内で問いがある判例。大法廷・反対意見ありを優先 | 高 |
| 判決・弁論の予告 | 開廷期日の1〜3日前で問いがあるもの | 中 |
| 割れた判決 | 反対意見がある過去の判例（約380件・2026-12時点）。現職裁判官の反対を優先 | 定番 |

- 文面の末尾に判例ページ（予告は事案ごとの固定ページ `/hearing/…`）へのリンクと「#最高裁＋事件ごとのタグ」を付ける。事件ごとのタグは `data/x_tags.json`（例 `{"case:94179": ["#持続化給付金"]}`）と、判例の通称（`src/case_aliases.json`）。画像1枚（1200×675）を付ける。
- APIで投稿する場合は URL 付きが1件 $0.20（無しは $0.015）になるため、`LINK=0` でリンクを外せる。
- 同じ判例・同じ問い・同じ日の同種事件は二度出さない。記録は `data/x_posts.json`。
- 定時実行は Variables `X_POST_ENABLED=1` を入れるまで下書きだけ。下書きは実行結果の Summary と Artifacts `x-drafts` で見られる。
- 手動実行では `dry_run`（1=下書き／0=投稿）・`pick`（ネタの指定。例 `case:97313`）・`max_posts` を選べる。
- 自動で行うのは投稿だけ。フォロー・フォローバック・いいねはXの自動化ルールで禁止または凍結の恐れがあるため手で行う。

**現在の運用（2026-12〜）：x.com の予約投稿（API費用なし）**

APIは使わず、週1回 Claude が内蔵ブラウザ（@sc_judges でログイン済み）から x.com の予約投稿に7日分を登録する。

| 手順 | コマンド・操作 |
|---|---|
| 1. 7日分の下書きを作る | `PLAN_DAYS=7 python scripts/x_post.py`（`x_out/plan.json` と画像。日ごとにネタを選ぶので予告は開廷の1〜3日前に入る） |
| 2. 確認して予約登録 | 本人が一覧を確認 → Claude が x.com の予約（各日21:00）に文面と画像を登録 |
| 3. 記録 | `RECORD_PLAN=x_out/plan.json python scripts/x_post.py` → `data/x_posts.json` を push |

---

## 3. ファイル一覧

### 3-1. ワークフロー（`.github/workflows/`）

**定常運用**

| ファイル | 起動 | 用途 | サイト反映 |
|---|---|---|---|
| `daily-update.yml` | 毎日19:17／手動 | 新着判例の取り込み（2-1） | する |
| `build-judges.yml` | 毎月2日／毎週金曜（略歴未掲載の現職がいるときだけ）／手動 | 裁判官の更新（2-2） | する |
| `indexnow.yml` | daily-update 成功後／main へ push 後／手動 | 更新したページ（lastmod が昨日以降）を IndexNow で Bing などに通知。手動で all=true にすると全URL。鍵は `public/<鍵>.txt` | しない |
| `build-topics.yml` | 手動 | テーマ別の集計と公開 | する |
| `x-post.yml` | 毎日21:07／手動 | X への自動投稿（2-6）。`X_POST_ENABLED=1` までは下書きだけ | しない |

**まとめて処理するとき（バッチ・全件）**

| ファイル | 用途 | サイト反映 |
|---|---|---|
| `scrape-list-csv.yml` | 第1段：期間を指定して一覧を取得 | しない |
| `stage3-opinions.yml` | 第3段：個別意見の抽出（Xserver のPDFを読む） | しない |
| `stage4-submit.yml` / `stage4-collect.yml` | 第4段：判決要約をバッチ投入／回収 | しない |
| `stage4-summary.yml` | 第4段：その場で要約（バッチでない版） | しない |
| `build-text-index.yml` | 本文インデックスの作成（`extra_ids` で対象外の判例も追加できる）。`output=archive` で点検用の本文 `text_archive.jsonl.gz` に書く | しない |
| `opinion-summaries.yml` | 第5段：extract / submit / collect / fixnames | fixnames のみ |
| `merge-opinion-summaries.yml` | 第5段の要約を判例データに統合 | する |
| `case-questions.yml` | 第6段：preview / submit / collect / merge | merge のみ |
| `build-app-data.yml` | サイト用データを全件作り直す | する |
| `resummarize.yml` | 判決要約の作り直し（材料を増やして再生成）：preview / submit / collect | collect（publish=true）のみ |

**補修・調査**

| ファイル | 用途 |
|---|---|
| `patch-casenum.yml` | 事件名・分野を全データでそろえる |
| `opinion-pages.yml` | 判決PDFで各個別意見の書き出しの頁を探す（`opinion_pages.py`）。判例ページの「原文で読む（PDF・○頁）」に使う。dry_run=false で保存し、サイト用データも作り直す。新着分は毎日の更新でも処理する |
| `fill-outcome.yml` | 結果が空の判例（一部破棄・免訴・原判決変更など）の結果を、判決PDFの主文から補う（`fill_outcome.py` の MODE=pdf）。dry_run=false で保存し、サイト用データも作り直す |
| `patch-notext-summary.yml` | 本文が取れないPDFの要約を「抽出不可」に確定 |
| `check-review.yml` / `check-summary.yml` | 要チェック件数・要約の状態を表示するだけ |
| `verify-summaries.yml` | 判例ページの要約・問い・個別意見の要約を判決の原文と照らし合わせて点検（`verify_summaries.py`・Sonnet 5.6）。`scope=priority` は通称のある判例・ランキング・原稿で扱う判例。結果は `data/verify_summaries.json` に保存するだけで表示は変えない。直すかは人が見て決める（下の 8-2） |
| `count-topics.yml` | テーマのキーワードのヒット数を調べるだけ |
| `check-lower-courts.yml` | テーマ別の判例の下級審判決（控訴審・第一審）を裁判所サイトで探し、判例ページの「下級審の判決」を更新 |
| `judge-lower-courts.yml` | 裁判官出身の現職判事が最高裁に来る前に担当した下級審の判決を探し、裁判官ページの「経歴」に添える（毎月4日・手動実行も可。`only` に judgeId） |
| `lower-court-summaries.yml` | 下級審判決の要約（訴え／判断）を未作成分だけAIで作り、判例ページに反映。`preview` は確認だけ |
| `build-ranking.yml` | 毎日 20:43（日本時間）。GA4の閲覧数から「よく見られている判例」を作る。Secrets `GA4_PROPERTY_ID`・`GA4_SA_KEY` が必要（未設定なら何もしない） |
| `x-counts.yml` | 手動。X API の件数集計で、判決日前後の投稿件数（Xでの反応）を取る。対象は `data/x_watch.json` に手書き。Secrets `X_BEARER_TOKEN` が必要。1件あたり約$0.04 |

### 3-2. スクリプト（`scripts/`）

**データ取得・生成（Python）**

| ファイル | 段 | 用途 | 主な出力 |
|---|---|---|---|
| `scraper_stage1.py` | 1 | 判例一覧の取得（既存に統合して保存） | `opinions_list_stage1.json` |
| `casenum.py` | 1 | 事件番号の分解・分野判定（共通部品） | — |
| `make_csv.py` | 1 | 一覧をCSVに書き出す | `opinions_list_stage1.csv` |
| `scraper_stage3_full.py` | 3 | PDFから個別意見・裁判体を抽出 | `opinions_detail.json` |
| `scraper_stage4_full.py` | 4 | 判決の要約（その場で） | `opinions_summary.json` |
| `scraper_stage4_batch.py` | 4 | 判決の要約（バッチ） | 同上、`batch_state.json` |
| `make_review_list.py` | 4 | 要チェック案件の一覧 | `review_list.csv` |
| `resummarize.py` | 4 | 判決要約の作り直し（多数意見の冒頭と結論部分を渡す）。元の要約は `summary_backup.json` に退避 | `opinions_summary.json` |
| `build_text_index.py` | — | 判決本文のインデックス | `text_index.jsonl.gz` |
| `opinion_summaries.py` | 5 | 個別意見の本文切り出しと要約。submit は新しい意見と本文の長さが変わった意見を投入（手で直した `edited` は除く）。60字未満（`MIN_BODY`）はAIに投げず本文をそのまま記録。連名の意見は同じ本文を1回だけ投げ、共著者にも同じ要約を入れる | `opinion_bodies.json`、`opinion_summaries.json` |
| `merge_opinion_summaries.py` | 5 | 個別意見の要約を判例データに統合（同じ裁判官の2本目の意見は `@本文の長さ` のキーで突き合わせる。続けて何度動かしても結果は同じ） | `app-data/cases/*.json` |
| `verify_summaries.py` | — | 要約を判決の原文と照らし合わせて点検（MODE=preview / direct、SCOPE=priority / only） | `verify_summaries.json` |
| `case_questions.py` | 6 | 問いと最高裁の答えの生成・反映（個別意見のある判例と、2022年以降の個別意見のない判例。`NO_OPINION_SINCE`。上告理由に当たらないとだけ述べる決定は除く） | `case_questions.json`、`app-data` |
| `count_topics.py` / `build_topics.py` | — | テーマ別の集計／公開用データ | `topic_hits.json`、`app-data/topics.json` |
| `check_lower_courts.py` / `build_lower_courts.py` | — | テーマ別の判例の下級審判決を探す／サイト用データ | `lower_courts_check.json`、`app-data/lower_courts.json` |
| `judge_lower_courts.py` | — | 全文検索で氏名を探し、判決日・裁判所を経歴の時期・勤務先と照合、判決PDFの末尾の記名で役割（裁判長・裁判官）を確認。最高裁判事に就任した後の日付は除外 | `judge_lower_check.json`（判定理由）、`app-data/judge_lower.json` |
| `reextract_from_text.py` | — | 保存済みの判決本文（text_index）から個別意見をいまの第3段の処理で取り直す（AI・PDF取得なし）。既定は「本文に個別意見の見出しがあるのにデータが空」の判例。`IDS` で指定も可。`KEEP_OLD=1` なら取り直しで出てこなかった既存の意見を残す。`opinion_manual.json` に指定のある判例は自動の抽出ではなくその指定を使う。後で `fix_judge_names.py` と app-data の作り直し | `opinions_detail.json` |
| `opinion_manual.py` | — | `opinion_manual.json` の手指定で本文を切り分ける共通部品（単体では何も書き換えない）。書き出しが本文に見つからないときは止まる | — |
| `lower_court_summaries.py` | — | 下級審判決の要約（何を訴えたか／どう判断したか） | `lower_court_summaries.json` |
| `build_ranking.py` | — | よく見られている判例（GA4の閲覧数、直近7日・30日） | `app-data/ranking.json` |
| `x_counts.py` | `data/x_watch.json` | 判決日前後の日別投稿件数（件数のみ。本文・ユーザー情報は取らない） | `data/x_counts.json`、`app-data/x_reaction.json` |
| `x_post.py` | — | X への投稿。ネタ選び・文面・画像を作り、投稿する（2-6） | `data/x_posts.json`、`x_out/`（下書き） |
| `build_judges.py` | — | 裁判官一覧（現職の取得＋退官の引き継ぎ） | `judges.json`、`judges_archive.json` |
| `build_app_data.py` | — | サイト用データの生成。`JUDGES_ONLY=1` で裁判官だけ | `app-data/` 一式 |
| `daily_update.py` | — | 日次更新の補助（期間・未処理件数・PDF確認） | — |
| `hearings.py` | — | 開廷期日の取り込み・説明の生成・サイト用データの出力。事案のまとめ方とURLの決め方は「3-5」 | `hearings.json`、`hearing_briefs.json`、`hearing_pages.json`、`app-data/hearings.json`・`hearing_pages.json` |

**補修（Python）**

| ファイル | 用途 |
|---|---|
| `fix_judge_names.py` | 裁判官名の欠字・字体ずれを名簿に合わせて修復 |
| `patch_casenum.py` | 事件名・分野を全データでそろえる |
| `commit_with_rebuild.sh` | opinion-pages・fill-outcome のコミット用。最新の main に戻してから JSON を合わせ直し、app-data を作り直してコミットする（app-data の衝突を避ける） |
| `opinion_pages.py` | 判決PDFで「裁判官○○の反対意見は、次のとおりである」の頁を探す。出力 `data/opinion_pages.json`（`build_app_data.py` が個別意見に `page` を付ける。氏名の異体字はそろえて突き合わせる） |
| `fill_outcome.py` | 結果が空の判例について、主文から結果の種類と主文の各項を補う。文の結論（〜を破棄する、〜を取り消す など）だけを見て決め、決められないものは空のまま（画面は「主文のとおり」）。出力 `data/outcome_fill.json`（`build_app_data.py` が結果の空の判例と `override` の付いた判例にだけ使い、主文の各項は判例ページの冒頭に出す）。MODE=text は本文の控え（`text_index` と `text_archive`）から、MODE=pdf はPDFから。裁判所の一覧の「結果」が主文と食い違う判例は `FORCE_IDS=判例ID MODE=text` で実行すると `override` が付き、主文から決めた結果を優先する（例：56622。2026-12-25 時点で52件。種類の無い公訴棄却などは結果を空にして「主文のとおり」と出す） |
| `clean_summaries.py` | 判決要約から、AIが材料について書いた文（「提供された本文には…」「判決文には書かれていません」など）を取り除く。v2（12/17）で、内部のデータとの照合（「判例情報の『個別意見：なし』と食い違う」）や「原文での確認が必要」「本文抜粋からは読み取れない」も対象に。第4段・作り直しの取り込み時にも自動で通す。消した文は `data/clean_summaries_log.json`。**個別意見があること自体を書いた文まで消えることがあるので、`dissent` が空になった判例はログを見て事実だけ戻す** |
| `reset_cases.py` | 指定した判例を未抽出に戻す（`daily-update` の `reextract_ids` から使う） |
| `reset_stage3.py` | 第3段で失敗した分を未処理に戻す |
| `reset_needsreview.py` | 要チェックの分を未処理に戻す |
| `reset_summary.py` | 再要約が必要な分を未処理に戻す |

**ビルド時（Node）**

| ファイル | 用途 | 出力（`dist/`） |
|---|---|---|
| `check-notable-links.mjs` | 注目記事のリンク検証 | — |
| `votes.mjs` | 判例1件の人数の数え方（`gen-votes.mjs`・`gen-home.mjs`・`vite.config.js` で共用）。裁判体の全員を「多数・補足意見・意見・反対意見」に分ける。他の裁判官の意見に同調した人は、同調した側に数える。裁判体のデータが無い判例（主に2000年より前）と、氏名が裁判体と合わない判例は数えない。見出しの問いへの人数（`questionVotes`）と、`issues` の入力の確認（`issueErrors`）もここ | — |
| `gen-votes.mjs` | 上の数え方で `vt` と `iv` を付ける。付けた件数と、付けられなかった判例IDをログに出す。`issues` の人数の合計や氏名が裁判体と合わなければビルドを止める | `app-data/cases_index.json`・`topics.json`・`ranking.json` の各行 |
| `gen-hearings.mjs` | 判決・弁論の予定の固定ページのデータに、判例データから分かることを足す | `app-data/hearing_pages.json`、`topics.json` の `hearing` |
| `gen-sitemap.mjs` | サイトマップ・robots.txt | `sitemap*.xml`、`robots.txt` |
| `gen-copair.mjs` | 現職どうしの対立・同調の集計 | `app-data/copair.json` |
| `gen-home.mjs` | トップ用データ | `app-data/home.json` |
| `gen-report.mjs` | 現職裁判官の判断の記録（裁判官ページと在任・国民審査タブで使う） | `app-data/report.json` |
| `gen-quiz.mjs` | 「あなたの考えに近い裁判官は？」（`/shindan`）の設問に、各裁判官の立場を付ける。設問の条件を満たさないとビルドを止める | `app-data/quiz.json` |
| `prerender-seo.mjs` | 裁判官（判断の記録・個別意見の見出し・同席の多い裁判官・定年予定日）・注目記事の静的HTML | `judge/`、`opinion/` |
| `prerender-lists-seo.mjs` | 一覧系タブの静的HTML（トップの重複を防ぐ）。`prerender-home-seo.mjs` より前に実行 | `judges/`、`cases/`、`matrix/`、`timeline/`、`shindan/` |
| `judge-facts.mjs` | 上の2つが共有する裁判官の集計（和暦・定年日・個別意見・同席） | — |
| `prerender-cases-seo.mjs` | index対象の判例の静的HTML。末尾に「この判例に関連するページ」（`src/related.js`。画面と同じ中身） | `case/` |
| `prerender-topics-seo.mjs` | テーマ別の静的HTML | `topics/` |
| `prerender-hearings-seo.mjs` | 判決・弁論の予定（`/hearing`、`/hearing/<名前>`）の静的HTML。状態と文言は `src/hearing.js`（画面と共用） | `hearing/` |
| `prerender-guides-seo.mjs` | 解説（`/guide`、`/guide/<名前>`）の静的HTML | `guide/` |
| `prerender-home-seo.mjs` | トップの静的HTML | `index.html` |

**その他**

| ファイル | 用途 |
|---|---|
| `sync.sh` | git の取り込み・コミット・push を1コマンドで |

### 3-3. データ

**作業用（`data/`）**

| ファイル | 中身 |
|---|---|
| `opinions_list_stage1.json` / `.csv` | 判例一覧（第1段） |
| `opinions_detail.json` | 判例ごとの個別意見・裁判体（第3段）。裁判体を手で補った判例は `panelEdited`、個別意見を手で指定した判例は `opinionsEdited` に日付と理由 |
| `opinion_manual.json` | 見出しの書き方が特殊で自動では切り分けられない個別意見の手指定（判例ID → 筆者・種別・本文の書き出し・同調）。`reextract_from_text.py` と `opinion_summaries.py` が `opinion_manual.py` 経由で読む |
| `opinions_summary.json` | 判決の要約（第4段） |
| `text_index.jsonl.gz` | 判決本文（2000年以降・大法廷・個別意見ありが対象。ほかに `extra_ids` で足したもの） |
| `text_archive.jsonl.gz` | 点検用の判決本文（上のインデックスに無い1999年までの小法廷の判決24,885件）。要約や問いの処理は読まない。`fill_outcome.py` だけが読む |
| `opinion_bodies.json` | 個別意見ごとの本文（第5段） |
| `opinion_summaries.json` | 個別意見ごとの要約（第5段）。キーは「判例ID:氏名」、追加意見は「判例ID:氏名:追加」、同じ裁判官の2本目以降は「判例ID:氏名@本文の長さ」 |
| `case_questions.json` | 問いと最高裁の答え（第6段） |
| `hearings.json` | 開廷期日の行（裁判所の表の1行＝1件。過ぎた期日も蓄積） |
| `hearing_briefs.json` | 開廷期日の問いと説明（「事案の概要」PDFごと。AI） |
| `hearing_notes.json` | 開廷期日に手で足す補足（通称・テーマ・関連する解説・概要が未公表の事件の問い） |
| `hearing_pages.json` | 固定ページのURLの台帳（名前 → 決めたときの事件番号・日付）。消すとURLが変わることがあるので消さない |
| `judges.json` | 裁判官一覧（現職＋退官） |
| `judges_archive.json` | 退官者の現職時代の情報（引き継ぎ用） |
| `topics_keywords.json` / `topics_essays.json` | テーマの辞書／解説文・まず読む判例・選挙名の補い（手で編集） |
| `topic_hits.json` | テーマ集計の調査用結果 |
| `lower_courts_check.json` | テーマ別の判例ごとの下級審判決（控訴審・第一審）の有無と裁判所サイトのID（調査用） |
| `lower_court_summaries.json` | 下級審判決ごとの要約（claim＝訴え、ruling＝判断、outcome＝結論） |
| `x_posts.json` | X に投稿したネタの記録（キー・投稿ID・問い）。同じネタを二度出さないために使う |
| `batch_state.json` / `opinion_batch_state.json` / `question_batch_state.json` | 第4・5・6段のバッチの投入状態 |
| `review_list.csv` / `recheck_after_patch.json` / `opinion_extract_debug.json` | 要チェック一覧・やり直し対象・取りこぼしの記録 |

**サイト用（`public/app-data/`）**

| ファイル | 中身 | 作るもの |
|---|---|---|
| `cases_index.json` | 判例一覧（検索・一覧用。問い `q` / 答え `a` / 別の判断 `al`、個別意見の本数 `opn`・人数 `opp` を含む。`vt`＝`[多数, 補足意見, 意見, 反対意見]` の人数はビルド時に付くので、リポジトリのファイルには無い） | `build_app_data.py`、`case_questions.py` |
| `cases/0〜49.json` | 判例の本文データ（要約・個別意見・問い）。判例IDを50で割った余りで分割 | 同上＋`merge_opinion_summaries.py` |
| `judges.json` | 裁判官一覧 | `build_app_data.py` |
| `judge_index.json` | 裁判官ごとの個別意見の一覧。キーは名簿の表記（`nameNormalized`）にそろえる（斎藤／齋藤などの字体違い・「A同B」の連名も名簿に合わせる。合わない著者は入れずに警告） | `build_app_data.py` |
| `topics.json` | テーマ別。選挙の判例には選挙名 `elec`（2024年衆院選など）と議席の種類 `seat`（小選挙区・比例代表・選挙区など。判決文から読み取れたものだけ） | `build_topics.py` |
| `lower_courts.json` | 判例ページの「下級審の判決」（最高裁の判例ID → 下級審判決の一覧） | `build_lower_courts.py` |
| `judge_lower.json` | 裁判官ページの「経歴」に添える下級審の判決（judgeId → 経歴の番号ごとの判決） | `judge_lower_courts.py` |
| `ranking.json` | トップの「よく見られている判例」（直近7日・30日の上位） | `build_ranking.py` |
| `x_reaction.json` | 判例ページの「X（旧Twitter）での反応」グラフ | `x_counts.py` |
| `hearings.json` | トップとXの投稿用。これからの判決・弁論と、出た判決の結果（同じ日・同じ事案は1件にまとめる） | `hearings.py` |
| `hearing_pages.json` | 判決・弁論の予定の固定ページ用（事案ごとに1件。過ぎたものも残す） | `hearings.py` |
| `meta.json` | 件数・分割数・生成日時 | `build_app_data.py` |
| `copair.json` / `home.json` / `report.json` | 対立マトリクス／トップ用／判断の記録（ビルド時に `dist/` へ生成。リポジトリには無い） | `gen-*.mjs` |

**その他**

| ファイル | 中身 |
|---|---|
| `public/news.json` | トップの「お知らせ」（手で編集） |
| `public/privacy.html` | プライバシーポリシー |
| `src/notable_opinions.json` | 注目の個別意見（編集記事） |
| `src/guides.json` | 解説の本文（手で編集）。v1.0.38：`hook`（`{head, sub}`。一覧・トップで事件名の下に出す疑問の1文）、`next`（`{slug, reason}`。記事末尾の「次に読む」。無ければ `related` の最初の解説）、部品 `votes`（`{t:"votes", caseId}`。判例の人数図）・`viewpoints`（裁判官の視点。`items: [{names, type, stance, text, href, linkLabel}]`。原文の頁が分からないときは全文PDFにして、そう書く）。本文は `blocks`（`p` 文章／`table` 表／`flow` 流れ図／`list` 箇条書き／`note` 補足／`cases` 実例の判例／`timeline` 時系列（`href` で判例ページへリンク）／`branch` 小法廷→大法廷の分かれ道の図／`numbers` 大きな数字／`details` 開閉できる補足／`refs` 出典／`courts` 審級ごとの判断＝地裁→高裁→最高裁の縦並び。`items: [{court, date, judge, result, text, source, href}]`・`arrows: ["控訴", "上告"]`。グループ「事件をふり返る」で使う）で書く。`cases` は判例ID（`ids`）か条件（`sym` 事件番号の符号・`div` 法廷・`outcome` 結果）で指定し、条件の場合は新しい判例に自動で入れ替わる |
| `src/quiz.json` | 診断（`/shindan`）の設問。背景・問い・選択肢・最高裁の結論がどちらか（手で編集） |
| `src/features.json` | トップの「今週の3本」（手で編集。v1.0.38）。`items` の1本目は人数図付きで大きく、2・3本目は短い行で出す。`figure` は判例の「問いごとの答えと人数」（`case_questions.json` の `issues`）の何番目の問い（`issue`）のどの立場（`side`）かを書くだけで、人数はビルド（`gen-home.mjs`）が判例データから付ける（見つからなければビルドを止める）。過去の裁判は `year` に裁判の年を書く。`updated` から8日を過ぎると見出しが「おすすめの3本」に変わるので、週に1度入れ替える。3本は別々の事件から |
| `src/affiliate.json` | アフィリエイト（A8.net）の枠の設定（手で編集。書き方は「2-5」） |

### 3-4. 画面（`src/`）

| ファイル | 用途 |
|---|---|
| `App.jsx` | アプリ本体。表示版は冒頭の `APP_VERSION`（変更履歴も冒頭コメント） |
| `related.js` | 判例ページの「この判例に関連するページ」とタグ行の中身を決める（画面と `prerender-cases-seo.mjs` で共用。React を使わない素のJS）。①この判例を扱う解説・読み物（`guides.json` の `cases` ブロックと本文中の `/case/ID`、`editorial.json` の `article`、注目の個別意見）②同じテーマの判例（`topics.json`。テーマに入っていない判例は分類タグ＝`cases_index` の `tags` で、通称か問いがある判例だけ）③個別意見を書いた裁判官のほかの個別意見（反対意見→意見→補足意見を書いた人の順に最大3人・各2件）④同じ日に出た判決（事件名が同じもの・問いか通称があるもの）。候補は通称か問いがある判例を先にし、同じ判例・同じ見出しは1回だけ出す。件数は冒頭の定数 |
| `hearing.js` | 判決・弁論の予定のページの状態（予定・公開待ち・原文公開・変更や取消）と文言を決める（画面と `prerender-hearings-seo.mjs` で共用。React を使わない素のJS） |
| `main.jsx` | 起動部分 |
| `index.css` | 配色の変数（`:root`）と、押せる場所の共通の見た目。背景 `--bg`・罫線 `--line`・補足の文字 `--sub`・紺 `--navy` などはここだけで決める（`--bg` を変えるときは `index.html` の `html { background }` も同じ値に）。意見の4色は `App.jsx` の `TYPE_COLOR` |
| `notable_opinions.json` | 注目の個別意見 |

解説の一覧（`/guide`）の人数の丸は、`editorial.json` の `article` で判例と結び付いている記事にだけ出る。`vite.config.js` がビルド時に数えて `__GUIDE_VOTES__` として埋め込む。

URL：`/`（トップ＝注目の個別意見）、`/judge/<id>`、`/case/<判例ID>`、`/opinion/<id>`、`/topics/<slug>`、`/guide/<名前>`、`/about` など。サイト内検索は `/search?q=…`（上部の検索欄で「検索」かEnter。裁判官・テーマ・判例・解説をまとめて表示。noindex）。

---

### 3-5. 判決・弁論の予定のページ（`/hearing`）

一覧が `/hearing`、事案ごとの固定ページが `/hearing/<名前>`（例：`/hearing/r8-gyotsu-254`）。判決が出たあとも同じURLで、答えと判例ページへのリンクに変わる。

| 項目 | 決まり |
|---|---|
| 1ページにまとめる行 | 事件番号が同じ行（弁論と判決、変更前と変更後の期日）、「事案の概要」PDFが同じ行。PDFが無いうちは、弁論は日時と法廷、判決は期日・法廷・事件名が同じ行 |
| URLの名前 | 最初に載ったときの事件番号から作る（令和8年(行ツ)第254号 → `r8-gyotsu-254`）。`data/hearing_pages.json` に残し、以後は変えない。別々だった事案が1つにまとまったら古いほうを使い、もう片方のURLでも同じページが開く |
| 表示の段階 | 予定 → 言い渡し → 原文公開。日付が変われば自動で進む。「言い渡し」と「原文公開」が済みになるのは、判決文が判例データに入ったとき（期日を過ぎただけでは「判決文の公開待ち」） |
| 変更・取消 | 期日の前に裁判所の一覧から消えた行に `missingSince` を付け、ページに「一覧から消えました」と出す。トップとXの予告からは外す。新しい期日が載れば「期日が変わりました」と出す。一度に大半が消えたときは読み取りの失敗とみなして何もしない |
| 検索エンジン | 問いと説明があるページだけ。まだ無いものと、結果が出て60日を過ぎたものは noindex・サイトマップ対象外 |

## 4. 設定

| 場所 | 名前 | 用途 |
|---|---|---|
| GitHub Secrets | `ANTHROPIC_API_KEY` | AIの呼び出し |
| GitHub Secrets | `X_API_KEY`、`X_API_SECRET`、`X_ACCESS_TOKEN`、`X_ACCESS_TOKEN_SECRET` | X への投稿（`x-post`）。アプリの権限は Read and write |
| GitHub Variables | `X_POST_ENABLED` | `1` で `x-post` の定時実行が投稿する（それ以外は下書きだけ） |
| Vercel 環境変数 | `SITE_URL` | サイトマップ・静的HTMLの正規URL（未設定だと vercel.app になる） |
| Vercel 環境変数 | `VITE_ADS_ENABLED`、`VITE_ADSENSE_CLIENT`、`VITE_ADSENSE_SLOT_BOTTOM` | 広告。判例ページ・判決や弁論の予定・検索ページには出さない（静的HTMLは `limit-ads.mjs` の `keepAds`、画面は `App.jsx` の `adsAllowed`。出す範囲を変えるときは両方直す） |
| リポジトリ | `src/affiliate.json` | アフィリエイト（A8.net）の枠。書き方は「2-5」。枠には「PR」表記と `rel="sponsored"` が自動で付く。クリックで GTM の `dataLayer` に `affiliate_click`（`affiliate_slot`＝枠、`affiliate_ad`＝広告のID）を送るので、GA4 で枠ごとのクリック数を見るには GTM にこのイベントのタグを足す |
| Vercel 環境変数 | `VITE_SITE_OPERATOR`、`VITE_GTM_ID` | 運営者表示・計測（問い合わせ先はGoogleフォーム固定：`CONTACT_FORM_LINK`。メールアドレスは掲載しない） |

AIのモデル（各スクリプトの既定値。環境変数 `MODEL` などで変更可）

| 段 | モデル |
|---|---|
| 第4段（現職が関与した判例） | `claude-sonnet-5-6`（2026-12-25 変更。旧 `claude-sonnet-5-5`） |
| 第4段（それ以外） | `claude-haiku-5-5`（2026-11-20 変更。旧 `claude-haiku-4-5-20251001`） |
| 第5段・第6段・問い・開廷期日の説明（hearings）・要約の点検（verify_summaries） | `claude-sonnet-5-6`（2026-12-25 変更。旧 `claude-sonnet-5-5`） |
| 下級審判決の要約（lower_court_summaries） | `claude-sonnet-5-6`（2026-12-25 変更。旧 `claude-sonnet-4-6`） |

モデルを替えるときは、先に `smoke-models`（第5段・第6段・下級審）と `compare-haiku55`（第4段）で数件を新旧並べて確かめる。どちらも保存データは変えない。
前のモデルで作ったものだけを作り直すときは、`opinion-summaries` / `case-questions` の submit で `regen_model` に前のモデル名を入れる。手で直したもの（`edited`・`fixed`・`issues`・`also`）は対象外で、結果が読み取れなかったものは元の文が残る。

---

## 5. 運用ルールと注意点

1. **書き込むワークフローを同時に動かさない。** push が競合する。`daily-update`（毎日19:17）の時間帯も避ける。
2. **バッチは「投入 → 回収」の順を守る。** 状態ファイルは段ごとに1件だけ。回収前に次を投入しない（第6段は投入時に検査して止める）。
3. **やり直しは「消してから再実行」。** どの段も処理済みを飛ばすため、`reset_*.py` や各ワークフローの `regenerate` / `reset_*` 入力で対象を未処理に戻す。
4. **`build-app-data` を単独で実行したら、続けて `merge-opinion-summaries` を実行する。** 作り直すと個別意見の要約が外れるため（問いは自動で載る）。`daily-update` はこの順で実行している。
5. **Xserver のPDFコピー（`https://cup1980.xsrv.jp/pdf/`）には新着分が入らない。** 全件処理系（`stage3-opinions` など）は Xserver を読むので、使う前に新着分のPDFを置く。
6. **バッチの `custom_id` に日本語は使えない**（英数字・ハイフン・アンダースコアのみ）。
7. **Actions の無料枠は月2,000分。** 日次は未処理0件なら約1分。全件処理は 500〜1,000件ずつに分ける。
8. **判決要約（第4段）は、判決文の一部だけをAIに渡して作っている。** 2026-11-16 以前の要約は抜粋（最大1,800字）が材料で、事案を取り違えたものがあった。日次更新は多数意見の冒頭と結論部分を渡す方式（`rich_gist`）に変更済み。過去分は `resummarize` で作り直す。本文を保持していない判例（主に2000年より前）は作り直せない。
8-2. **AIの出力は全件を人が確認しているわけではない。** 誤りを見つけたら `case_questions.json` などの該当レコードを直すか消して再生成する。判決要約を手で直したら `opinions_summary.json` の該当レコードに `"summaryEdited": "日付 理由"` を入れる（作り直しの対象から外れる）。個別意見の要約を手で直したら `opinion_summaries.json` の該当レコードに `"edited": "日付 理由"` を入れる（`RESUMMARIZE` や本文の長さの変化でも作り直さない）。よく読まれる判例は `verify-summaries` で原文と照合できる（2026-12-09 に優先分196件を点検し、原文で確かめたうえで事実の誤りを訂正。事件名は公式の記載なので点検対象外）。
8-4. **同じ裁判官が同じ判例で別々の個別意見を書くことがある**（判示ごとの反対意見、単独の補足意見と連名の補足意見など）。個別意見の要約は「判例ID:氏名」で1件しか持てないため、2本目は「判例ID:氏名@本文の長さ」のキーで足し、`matchBodyLength` に判例データ側の本文の長さを入れる（`merge_opinion_summaries.py` が長さの合う方を使う）。例：52269 の河合裁判官ら（判示三３と三４）、福田裁判官。`opinion_manual.json` に指定した判例（論点ごとに13本の意見がある 54227 大阪空港訴訟など）は、このキーも自動で付き、要約もまとめて作れる。
8-3. **判決くらべ（`src/quiz.json`）は、反対意見を書いた裁判官を少数側として数える。** 違憲としつつ結論には賛成した「意見」のように、問いへの答えが結論と分かれる裁判官がいる設問は、`minority`（問いに少数側の答えをした裁判官の氏名）・`minorityLabel`・`also`（もう一つの争点の内訳）・`note` を書く（例：夫婦の名字、一票の格差）。
9. **`package-lock.json` は `package.json` と一致していない**（`npm ci` は失敗する。Vercel は `npm install` で動いている）。

---

## 6. 既知の課題

| 課題 | 内容 |
|---|---|
| 個別意見の見出しの書き方 | 第3段は見出しの文言で個別意見を見つける。新しい書き方（例：令和8年からの「共同意見」）や古い書き方（昭和期の「次の通りである」「左のとおりである」。2026-12-12 に対応）、見出しが無く「裁判官○○の補足意見がある。」の直後に「私は、…」と本文が始まる書き方（82708・90502。2026-12-24 に対応）が出ると取りこぼし、直前の意見の本文に後ろの意見がつながる。「裁判官○○の少数意見は」「…に対する意見は」「上告理由第○点についての反対意見は」のような昭和の見出しは自動では拾っていないため、`data/opinion_manual.json` に手で指定している（分け方は HANDOFF 33章）。大法廷判決は判決文の「なお、裁判官…の…意見がある。」とサイトの件数を見比べるとよい |
| AdSense | 「有用性の低いコンテンツ」で不承認が続いている。2026-12-18 に広告コードを279ページに絞った（HANDOFF 25章）。再申請は2027年1月中旬以降の予定 |
| 個別意見の抽出 | 第3段で `needsReview` が残っている判例がある。1999年までの小法廷の判決は、反対意見などの記載がある368件を2026-12-25に判決文と照らし、中身が書かれている182件を補った。ほかの判決の意見を引くだけの186件は、個別意見のデータに入れていない（線引きと判例IDは HANDOFF 35章）。補足意見や意見だけの判決はまだ調べきれていない。判決の「結果」は2026-12-25に主文と照らし、192件を直した（HANDOFF 37章）。ほかに、登録はあるが本文を切り出せず要約の無い個別意見が52本ある |
