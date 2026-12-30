import NOTABLE_OPINIONS from "./notable_opinions.json";
import GUIDES_RAW from "./guides.json";
import CASE_ALIASES from "./case_aliases.json"; // 判例の通称（Winny事件など）。判例ページの見出し・title・サイト内検索に使う
import EDITORIAL from "./editorial.json"; // 運営者が書いた裁判官の紹介文・判例の「ここがポイント」
import SITE_INFO from "./site_pages.json";
import AFFILIATE from "./affiliate.json"; // アフィリエイト（A8.net）の枠の設定。AffiliateSlot が読む
import RELATED_SITES from "./related_sites.json"; // フッターの「関連サイト」。トップの静的HTML（prerender-home-seo.mjs）と共用
import { useState, useRef, useEffect, useMemo, Fragment } from "react";
import { buildRelatedContext, relatedFor, caseTopicsFor, caseTitle as relCaseTitle } from "./related.js"; // 判例ページの関連の枠とタグ行（静的HTMLと共用）
import { hearingState, hearingNotice, hearingMoved, hearingLog, hearingHead, hearingLists, hearingListHead, HEARING_LEAD, hearingTitle, hearingName, hearingNo, lowerLine, ymdLong, ymdShort, weekday, isoLong } from "./hearing.js"; // 判決・弁論の予定のページ（静的HTMLと共用）

// =====================
// 最高裁ウォッチ 本体（src/App.jsx に上書き）。表示版は APP_VERSION（ファイル名の vNN とは別管理）。
// =====================
//
// ▼ 機能メモ：解説の難易度トグル（一般向け⇔やさしい）
//   役割 … 表示“項目”は変えず、解説テキストの“難易度”だけを差し替える（項目の出し入れではない）。
//   判例詳細(CaseDetail) … data.summary(一般向け/既定) ⇔ data.summaryEasy(やさしい)。両方あるときだけトグル表示。
//                          「📌 判決のポイント」(legalPoint=争点と判断の核心)は解説の“上”に常時表示。
//   注目記事(OpinionDetail) … opinion.aiSummary(一般向け/既定) ⇔ opinion.aiSummaryEasy(やさしい)。
//                          aiSummaryEasy が無い記事はトグル非表示（背景・多数意見・意義などは常時表示）。
//                          notable_opinions.json に aiSummaryEasy を足すと自動でトグルが出る（第4段 summaryEasy を流用可）。
//   注目記事の型拡張（任意フィールド・あれば表示／無ければ従来描画）:
//     instances[] = 訴訟経過ステッパー [{court,result}]（地裁→高裁→最高裁の各結論）
//     legalPoint  = 「📌 判決のポイント」（争点と判断の核心）
//     opinions[]  = 個別意見チップ [{judge,background,type,gist}]（著者ごとに種別＋一言）
//   難易度トグルの対象拡張: リードは aiSummaryEasy、各ブロックは backgroundEasy / majorityEasy / significanceEasy / dissentEasy / legalPointEasy があれば easy 時に差し替え（無ければ一般のまま）。
//
// ▼ 機能メモ：テーマ別（TopicsView）
//   役割 … 最高裁の事件名は「損害賠償請求事件」等の法律上の名称で中身が分からないため、判決本文をもとに争点ごとに束ねて見せる。
//          例: 「損害賠償代位」→政教分離、「選挙無効請求事件」→一票の格差、「殺人被告事件」→オウム真理教。
//   データ … app-data/topics.json（判例IDで固定。データ更新でトピックの中身は揺れない）。
//   生成経路 … build_text_index.py（PDF本文抽出）→ count_topics.py（辞書を当てて判定）→ build_topics.py（公開用に変換）。
//              辞書は data/topics_keywords.json。ワークフロー build-topics.yml で集計〜生成まで一括実行。
//   誤爆対策 … 辞書は primary(主要語)/support(補助語)/min_count(最低出現回数)の3点で判定。
//              support は単独では拾わない（例:「利息制限法」だけで昭和の農地事件を拾う類を防ぐ）。
//              事件名に primary を含む場合は出現回数を問わず採用（最も確実な根拠）。
//   トピック追加時 … topics_keywords.json に1件足して build-topics を実行するだけ。JSX変更不要。
//   解説 … data/topics_essays.json に人が書いた記事を置き、build_topics.py が topics.json へ取り込む。
//          判例の要約ではなく、事件どうしのつながりと変化を書く（例:「オウムから統一教会へ」）。
//          テーマページをリンク集で終わらせないための中核であり、サイトの独自性そのもの。
//   SEO … /topics と /topics/<slug> を prerender-topics-seo.mjs が静的HTML化する。
//         一般の人は「最高裁 判例」ではなく「NHK 受信料 判決」で検索するため、ここが主要な入口になる。
//         本文に事件名・日付・一行要約まで含める（クローラが読めるように）。sitemapにも priority 0.8 で掲載。
//   並び順 … トピックは件数の多い順、各トピック内の判例は新しい順（sd降順）。
//   一行要約 … 「棄却」だけでは誰が何を求めた事件か伝わらないため、カードに争点の1文を出す。
//              build_topics.py がシャードの legalPoint（無ければ summary）を gist として取り込む。
//              CaseCard は c.gist があるときだけ表示するので、判例検索タブ（cases_index由来・gistなし）は従来どおり。
//   戻り先 … テーマ→判例詳細を閉じたら元のテーマへ戻る（caseFromTopic に記録）。タブ手動切替時は選択を解除。
//
// ▼ 機能メモ：個別意見の要約（OpinionList）
//   役割 … 判例詳細の個別意見を、裁判官名と種別だけでなく中身まで読めるようにする。
//          同じ「補足意見」でも多数意見を強く批判するものと過去意見の引用だけのものがあり、
//          バッジだけでは区別がつかなかった。
//   データ … app-data/cases/*.json の individualOpinions[] に headline/summary/stance/bodyLength を付与。
//   生成経路 … opinion_summaries.py（extract→submit→collect）→ merge_opinion_summaries.py。
//              extract は判決本文から各裁判官の意見を切り出す（連名・異体字・予告文に対応）。
//   stance … 結論に反対 / 結論は同じだが理由が異なる / 多数意見を補強 / 運用や立法への注文 / 過去意見の引用のみ。
//            STANCE_STYLE で色分けする。200字未満の意見はAIに投げず「引用のみ」と自動記録。
//   難易度 … 一般向け/やさしいトグルに追随（headline⇔headlineEasy、summary⇔summaryEasy）。
//            要約は1回のAI呼び出しで両方生成する（同じ本文を2回投げるとコストが倍になる）。
//   連名 … 共同意見は判決文に本文が1つしか無いため、そのままだと同じ要約が人数分並ぶ。
//          merge_opinion_summaries.py が bodyLength と種別の一致で1件に畳み、judges[] に連名を持たせる。
//          （例: 夫婦別姓大法廷決定の深山・岡村・長嶺3判事の補足意見）
//   要約がある場合、判例単位の弱い要約（data.dissent）は重複するので出さない。
//   判事名の欠字は scripts/fix_judge_names.py が judges.json との照合で修復する
//   （個別の対応表ではなく名簿を正解とする方式。今後の欠字も同じ仕組みで拾える）。
//   判例カードは CaseCard を再利用（判例検索タブと見た目を統一）。
//
// ▼ 変更履歴（直近。v45以前は handoff メモ v5 を参照）
//   v0.1.16 (file v81): [機能] 「🏷 テーマ別」タブ新設(/topics)＝争点ごとに判例を束ねて表示。全10テーマ・延べ210件。
//                       判決本文から抽出したキーワードで判定するため、事件名からは中身が分からない判例も拾える。
//                       データは app-data/topics.json（判例IDで固定）。テーマ選択時はSEOタイトル・descriptionも切替。
//                       テーマの追加・調整は data/topics_keywords.json の編集＋build-topics 実行のみで完結。
//   v0.1.17 (file v82): [UX] テーマ別の判例カードに争点の一行要約を表示（結果バッジだけでは事件の中身が伝わらないため）。
//                       [Fix] テーマ→判例詳細を閉じると「判例を探す」へ飛んでいたのを、元のテーマへ戻すよう修正。
//                       [Fix] /topics を TAB_PATH・PATH_TAB に登録（直リンク・履歴が効くように）。
//   v0.1.18 (file v83): [機能] 個別意見を1件ずつ要約して判例詳細に表示（全1,471件）。チップをタップで開閉。
//                       多数意見との関係（stance）を色分けし、種別バッジだけでは伝わらなかった中身を出す。
//                       [Fix] 判事名の欠字・字形ずれ219箇所を名簿照合で修復（泉治→泉徳治、団藤重光→團藤重光ほか）。
//   v0.1.19 (file v84): [UI] 個別意見の要約を「一般向け／やさしい」トグルに対応。
//                       [UI] 連名の共同意見を1件にまとめて表示（同じ要約が人数分並ぶのを解消）。
//                       [Fix] 判例シャード側の判事名も修復対象に追加（渡惠理子→渡辺恵理子ほか133箇所）。
//   v0.1.20 (file v85): [SEO] テーマ別を静的HTML化（/topics・/topics/<slug>）。sitemap・JSON-LD・OGPに対応。
//                       テーマ選択でURLが変わるようにし、直リンクとブラウザバックが効くようにした。
//   v0.1.21 (file v86): [コンテンツ] テーマ別に運営者による解説記事を追加（全11本・約6,400字）。
//                       判例の羅列ではなく編集記事として読ませる。静的HTMLにも本文を出力。
//   v1.0.1: 下記 v0.1.22〜v0.1.25 をまとめてリリース（フッター表示 APP_VERSION）。
//   v1.0.3: 憲法の条文の枠に「原文どおりの表記」の注記を追加。
//   v1.0.4: IndexNow（更新ページを Bing などに通知）を追加。
//   v1.0.5: 図解を追加＝判例ページ「裁判官の判断」（1人1マスの多数・反対）、裁判官ページ「関与した判例」（立場の内訳・絞り込み）、在任・国民審査タブ「判断の早見表」（割れた判例×現職）。データは scripts/gen-judge-cases.mjs → app-data/judge_cases.json。
//   v1.0.6: 判断の早見表を見直し＝多数側は灰色の丸・反対は赤の「反対」の2種類に、名前を横書き、初期表示を「現職が反対した判例」に。表の縦スクロールバーを解消。
//   v1.0.7: 判断の早見表を4種類の記号（多・補・意・反）に戻し、初期表示を「すべて」に。裁判官名の見出し行を上部に固定、マウスが載った行・列を薄く強調。
//   v1.0.8: 判例ページの「Xでの反応」に、Xの検索結果へのリンク（期間全体・選んだ日）を追加。
//   v1.0.9: v1.0.8 でサイト全体が表示されなくなった不具合を修正（LINK_COLOR を定義前に参照していた）。
//   v1.0.10: 読み物「同性どうしで結婚できないのは違憲か。国は賠償すべきか。」（guides.json の yomu-doseikon-daihotei）を追加。記事の表に cards 指定（スマホ幅で1行1カード表示）を追加。
//   v1.0.11: 解説「大法廷と小法廷の違い」に図解を追加＝小法廷→大法廷の分かれ道の図（ブロック branch）、人数の数字（numbers）、開閉できる補足（details）、相続分の判例の時系列（timeline の href で判例ページへリンク）。
//   v1.0.38: 改善指示書（メディア型の組み直し）P0・P1。判例検索を裁判年月日だけで並べ、通称に当たった判例は「まず読む判例」として別枠に。
//            今崎裁判官の就任日を判事就任（令和4年6月24日）にし、長官就任を別に表示（build_app_data.py の appointed_of・chief_of）。
//            トップを「今週の3本」（src/features.json。人数図は gen-home.mjs が判例データから付ける）中心に組み直し、直近の予定・裁判官の視点・事件をふり返る・参加する・新着・人気・基礎から知るの順に。
//            判例ページは冒頭に問い・結論・人数（IssueVotes。PCは2列、丸1つ＝裁判官1人、色と模様）、ひとことで言うと（editorial.json の lead）、疑問形の見出し（whyHeading）。
//            個別意見に「この問いへの立場」と原文の頁。解説の部品 votes・viewpoints、記事末尾の「次に読む」（guides.json の next）と事件名の下の1文（hook）。
//            サイト内検索の解説はタイトル・通称の一致を先に。メニューを「判例・裁判官・解説・国民審査・判決くらべ」に、スマホは判例・裁判官をバーに出す。
//   v1.0.66: 判決・弁論の予定に事案ごとの固定ページ（/hearing/事件番号の名前）と一覧（/hearing）を作った。予定 → 言い渡し → 原文公開を同じURLで更新し、期日の変更・取消も出す（改善指示書12）。
//            データは scripts/hearings.py publish（まとめ方・URLの台帳・一覧から消えた期日の印）→ ビルド時に scripts/gen-hearings.mjs（結果・裁判官・同じ争点の判決）。状態と文言は src/hearing.js（静的HTMLと共用）。
//            テーマ別の判例の見出しを事件名から問いに変え、一票の格差は衆院選・参院選・地方議会で絞り込めるようにした。「まず読む判例」を選んだ理由つきで置いた（TopicCases。改善指示書11）。
//   v1.0.65: 「答え」の横の人数を、その問いへの人数にそろえた。反対意見の人数をそのまま出していたため、15人全員が違憲とした性別変更の手術要件が「12対3」などになっていた。
//            有名な判例10件に「問いごとの答えと人数」を追加（性別変更・生活保護・夫婦別姓2015・再婚禁止期間・国籍法2件・空知太神社・在外選挙権・NHK受信料・2026年参院選の2件目）。
//            一覧・ランキング・今日の問い・裁判官ページ・早見表も同じ（iv。benchLabel・answerVotes・voteTextNear）。人数を確かめていない判例は「結論は4対1」と書く。NHK受信料の問いと要約を中心の争点に直した。
//   v1.0.64: 1999年までの小法廷の判決を全件、本文と照らし、抜けていた個別意見106本（84件の判例）を要約付きで追加。主文と違っていた結果16件（棄却と却下の取り違え、公訴棄却など）を訂正。
//   v1.0.63: 判決の「結果」を主文と照らし直し、192件を訂正（棄却とあるが一部または全部が破棄だったものなど）。主文が途中で切れていたり出ていなかったりした81件の主文も出す。
//            判例ページは、裁判官の構成が分からない判例では右列を作らず、本文にコンテナの幅をすべて使う。
//   v1.0.62: よく読まれる判例130件の要約を判決の原文と照合し、見つかった誤りを訂正（画面の変更なし）。
//   v1.0.61: v1.0.60 で、同じ裁判官が2本の意見を書いた判例など8件に別の意見の要約が出ていたのを直した。松川事件（57786）で別々の反対意見が1枚にまとまっていたのも分けた。
//   v1.0.60: 個別意見の要約1,361件と、判例の問い・答え681件を新しいAIモデルで作り直した（画面の変更なし）。
//   v1.0.59: 1999年までの小法廷の判決の個別意見の抜けを182件補った。昭和30年10月12日（75268）・昭和30年12月22日（75592）・昭和40年4月28日（51761）の判決の結果を「棄却」から「破棄自判」に訂正。個別意見の「○○判事のページへ」が旧字体の裁判官12人でも出るように。「反対意見が多い裁判官」の数字と順位を更新。
//   v1.0.58: 残っていた個別意見の抜けを40件補った（死刑の合憲判決・国労久留米駅事件・平成16年の参院定数訴訟など）。昭和30年10月12日の大法廷判決（56622）の結果を「棄却」から「破棄自判」に訂正。「反対意見が多い裁判官」は数字の更新と、未集計の判決があることの注記（表の下）。
//   v1.0.57: 見出しが「少数意見」などの昭和の判例の個別意見の抜けを120件補った（尊属傷害致死・奈良県ため池条例・取締役の第三者への責任など）。「反対意見が多い裁判官」の数字と順位も更新（画面の変更なし）。
//   v1.0.56: 2000年より前の判例の個別意見の抜けを41件補った（税関検査・有責配偶者の離婚・大阪空港訴訟など）。「反対意見が多い裁判官」の数字も更新（画面の変更なし）。
//   v1.0.55: 連名の個別意見などの抜けを11件補った。「反対意見が多い裁判官」の数字も更新（画面の変更なし）。
//   v1.0.54: 「事件をふり返る」に日野町事件を公開（画面の変更なし）。
//   v1.0.53: 判例カードの日付の行が、折り返したときに「・」で始まらないようにした。「・」の後ろでだけ折り返す指定が Safari で効いていなかったので、共通部品 DotText にまとめて直した。
//   v1.0.52: 横に流れるほかの表も、見出し行と左端の列を固定（対立関係・現職裁判官の判断の記録・在任タイムライン・出身分野の現職一覧・解説の表）。
//            解説の表はスマホ幅で余白と折り返しを詰め、なるべく横に流さず収める。在任タイムラインの「今日」と「審査」の年の札が枠で切れて見えなかったのを修正。
//   v1.0.51: 分野マトリクスの分野名の行と裁判官名の列を固定（スクロールしても見える）。早見表と共通の useStickyTable にまとめた。
//   v1.0.50: 配色の見直し。背景を石のような暖かい灰に、紺を少し明るくした（色は index.css の変数にまとめた）。判例の一覧・ランキング・解説の一覧に人数の丸（1人＝丸1つ、色は意見の種類）、
//                       裁判官一覧に個別意見の内訳（1本＝四角1つ）。意見の要約を載せるカードは意見の種類の色で薄く塗る。トップの「割れた判決」の人数は、反対意見に同調した裁判官も数える。
//                       裁判官ページの「在任期間」に出ていた余分な「0」を消した。
//   v1.0.49: 「2026年の最高裁 10大判決」の生活保護の2章から、生活保護ウォッチの該当ページへリンク。解説の links ブロックは他サイトの href を新しいタブで開く。
//   v1.0.48: フッターに「関連サイト」の行（src/related_sites.json）。
//   v1.0.47: AdSense の広告コードを、解説・裁判官・テーマ・一覧などに絞った（scripts/limit-ads.mjs）。判例ページと検索ページでは広告枠も出さない（画面の見た目の変更なし）。
//   v1.0.46: 「データで見る」に「2026年の最高裁 10大判決」を追加（画面の変更なし）。
//   v1.0.45: 解説・読み物の日付をタイトル下の独立した1行に（読み物は「公開：」「更新：」、制度の解説は「内容の確認：」を上部に移した）。
//   v1.0.44: 「事件をふり返る」にNHK受信料訴訟・尊属殺重罰規定違憲判決・名張毒ぶどう酒事件を公開（画面の変更なし）。
//   v1.0.43: 判例ページの「個別意見の要約」に出ていた要約作成時のメモ（「本文に示されていない」「判例情報と食い違う」等）を、判決本文に沿って書き直した（約180件。画面の変更なし。HANDOFF の21章）。
//   v1.0.42: 解説・読み物35本（公開前に照合した4本を除く全部）を判決の原文・公的資料と照合し、19本の誤りと古くなった記述を直した（画面の変更なし。一覧は HANDOFF の20章）。
//   v1.0.41: 「事件をふり返る」に光市母子殺害・東電OL殺人・DNA鑑定と父子関係を公開（画面の変更なし）。
//   v1.0.40: 「事件をふり返る」に満員電車の痴漢事件を公開（画面の変更なし）。
//   v1.0.39: トップの上段を組み替え（画面案04を参考。区画は消さずに並べ替え）。PCは左に最近の最高裁（新着・意見が割れた判決・個別意見つきのタブ）・今週の3本・テーマから探す、
//            右に閲覧ランキング（判例・裁判官のタブ、5位→10位）・直近の予定・過去の今日の判決・次の定年退官。見出しを左の縦線つきにそろえた。
//            home.json に topics（テーマ名と件数）を追加（gen-home.mjs v3）。判例・裁判官などの下層ページは変更なし。
//   v1.0.35: 判例ページの横の導線。末尾に「この判例に関連するページ」（解説・読み物／同じテーマ（無ければ分類タグ）の判例／個別意見を書いた裁判官のほかの個別意見／同じ日に出た判決）、
//            上部にタグ行（テーマ・分野・法廷の一覧へ）。中身は src/related.js（静的HTMLと共用）。線のアイコン（Icon。Lucide の図形）を日付などの行と見出しに追加。
//            「争点の条文と裁判官の読み分け」の「あわせて読む」を判例IDではなく見出しで表示。
//   v1.0.32: 解説・読み物の「実例」に、答えとは別の判断（also）を「あわせて：」として表示。憲法25条のページに旭川市国保の判例を追加。
//   v1.0.30: 注目の個別意見の誤りを訂正（事件の取り違え2件・意見の中身1件・事件名1件・原文にない引用3件）。ビルド時の照合を強化（check-notable-links.mjs）。
//   v1.0.29: 一覧の見出しが事件名のときは「事件名（通称）」にする（nameWithAlias。静的HTMLは scripts/case-alias.mjs）。
//   v1.0.28: お知らせを独立したページ（/news。NewsPage）に。ホームは最新3件と「すべて見る」。日付が先のお知らせはその日まで出さない（予約掲載。visibleNews）。
//            「事件をふり返る」に堀越事件・世田谷事件と東電旧経営陣の強制起訴を公開。
//   v1.0.27: 上部の検索欄を「検索」ボタン／Enter で検索ページ（/search?q=）へ移る方式に変更。検索ページは裁判官・テーマ・判例・解説をまとめて表示（SearchPage）。
//            一覧の絞り込み語（query）は各一覧の検索欄と URL だけで持ち、別の一覧へ移るときは消す。裁判官一覧にも検索欄を追加。
//   v1.0.26: 詳細ページを開いた後に上部の検索欄へ入力しても結果に切り替わらなかった不具合を修正（onHeaderSearch）。読み物「Winny事件」を公開。
//   v1.0.25: 判例の通称（src/case_aliases.json）を判例ページの見出し・title・説明文・一覧・サイト内検索に反映。通称のある判例は index 対象。
//            解説・読み物に「事件をふり返る」の部品 courts（審級ごとの判断）と下書き（draft: true＝一覧・サイトマップに出さず noindex）を追加。
//   v1.0.24: アフィリエイト（A8.net）の枠 AffiliateSlot を追加。設定は src/affiliate.json だけ（enabled=false の間は何も出さない）。
//            置き場所は解説・読み物の本文の後（guide-end）と判例ページの末尾（case-end）。「PR」表記・rel="sponsored"・外部リンクの印は部品が付ける。
//            クリックで dataLayer に affiliate_click（枠と広告のID）を送る。プライバシーポリシーにA8.netを追記。
//   v1.0.15: 解説の一覧の検索欄を検索らしい見た目に（虫めがね・濃い枠・検索ボタン・件数の案内）。
//   v1.0.14: 解説の一覧（/guide）に検索を追加。タイトル・説明・本文・表まで対象。複数語はすべて含むものだけ。本文で当たったものは該当箇所を抜き出して表示。
//   v1.0.13: 解説・読み物の表で、長い列は折り返す（横スクロールを解消）。1列目の「見出し：中身」を2行に分ける。ページ末の「あわせて読む」を、同じグループの最大6本のリンク一覧に整理。
//   v1.0.12: 解説・読み物のページに、章へ移動できる目次を追加（広い画面は左に固定し、今いる章を強調。スマホは本文の上に一覧）。章が3つ以上のページだけ。
//   v1.0.2: 憲法の条文ページ8本と判例13件の読み分けを追加（下記 v0.1.26）。
//   v0.1.26 (file v91): [コンテンツ] 憲法の条文ページ（guides.json の group「憲法の条文を読む」）と、判例ページの「争点の条文と裁判官の読み分け」（editorial.json の cases[id].reading）を表示。
//   v0.1.25 (file v90): [コンテンツ] 運営者の原稿（src/editorial.json）を表示＝現職裁判官の紹介文、判例冒頭の「ここがポイント」と読み物への導線。
//   v0.1.24 (file v89): [UI] 読み物の署名を外し「公開日（更新日）」の表示に変更。
//   v0.1.23 (file v88): [コンテンツ] 読み物「判例を読む」（guides.json の kind:"article"）に対応。ブロック law（条文）・timeline・refs（出典）・note の見出しを追加。
//   v0.1.22 (file v87): [SEO] データの乏しい退任裁判官ページ（judges.json の noindex＝gen-thin-judges.mjs）にnoindexを付与。
//   v0.1.15 (file v80): [機能] AdSense対策＝固定ページ新設（/about・/privacy・/contact・/guide/*解説3本、フッターにリンク）＋
//                       opi=0の判例ページにnoindex付与。解説3本に図解SVG（投票用紙・15人構成・意見3類型）を追加(v80)。お問い合わせフォームは CONTACT_FORM_URL 定数に埋め込みURLを設定すること。
//   v0.1.14 (file v78): [機能] 分野マトリクスタブに「⚖️ 対立関係」モード追加＝現職15名の対立/同調ペア・マトリクス。
//                       データはビルド時生成の app-data/copair.json（scripts/gen-copair.mjs v2、buildコマンドへの追加が必要）。セル＝対立率、クリックで割れた判例リスト（判例詳細・判事詳細へリンク）、TOPペアカード付き。
//   v0.1.13 (file v75): [機能] 「📅 在任・国民審査」タブ新設(/timeline)＝現職の任命→定年(満70歳・年単位近似)をバー表示。
//                       国民審査の済/待ちは GENERAL_ELECTIONS(衆院選年月)と任命年月の比較で自動判定（judges.json変更不要）。
//                       次回衆院選の実施時は GENERAL_ELECTIONS に1行追加すること。任命日は appointedSort 優先・日精度(v67)。審査判定は公示日基準（公示日より前の任命→対象）。2026-02-08衆院選を登録済み。
//   v0.1.12 (file v64): [UI] 注目記事の一覧・詳細に「判決/決定」を事件番号の記号から判定して表示（日付　裁判所　判決/決定　事件番号）。
//   v0.1.11 (file v63): [UI] 注目記事のメタ行（法廷・日付・結果）をタイトル直下（サマリの上）へ移動。
//   v0.1.10 (file v62): [UI] 「やさしい解説を表示中」表示を撤去（トグルの濃色アクティブで十分・冗長解消）。
//   v0.1.9 (file v61): [UI] 全体フォントを明朝→ゴシックに変更。注目記事トグルに「やさしい解説を表示中」表示（手応え改善）。
//   v0.1.8 (file v60): [UX] 注目記事のトグルを読み物の上へ移動。トグルがリード以外の各ブロック(*Easy)も切替対応（背景/多数意見/意義/個別意見/判決のポイント）。
//   v0.1.7 (file v59): [UX] タグ行を整理＝field と topic が重複(一致/包含)する時はtopicだけ表示。topicの左ボーダー(線)を撤去。
//   v0.1.6 (file v58): [UX] 注目記事に型拡張＝訴訟経過ステッパー(instances)・判決のポイント(legalPoint)・複数個別意見チップ(opinions[])を追加（データがあれば表示）。
//   v0.1.5 (file v57): [UX] 判例詳細で「判決のポイント」を解説の“上”へ並べ替え＋改称（旧「法的なポイント」）。先頭コメント刷新。
//          (file v56): [UX] 注目記事を白基調の記事レイアウトに刷新。両ページに難易度トグル（テキストのみ差し替え／項目数は不変）。
//   v0.1.2 (v52): ヘッダー人数を固定定数 JUDGE_COUNT 化（2段階表示の解消）。
//   v0.1.1 (v51): 直リンクA案の副作用（URL化け）を urlReady で修正。
//   v0.1.0 (v46): タイトル3段構成・トップから（非公式）削除・プリレンダー同規則。
//   ※ 運用・SEO・パイプライン・環境変数の詳細は handoff メモ v5 に集約。

const APP_VERSION = "v1.0.66";

// お知らせ（public/news.json）。日付が今日（日本時間）より先のものは、その日になるまで出さない（予約掲載）
const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const visibleNews = (list) => (Array.isArray(list) ? list : []).filter(n => n && n.date && n.text && String(n.date) <= todayJst());

// 解説・読み物。draft: true は下書き（URLを直接開いたときだけ表示。一覧・トップ・あわせて読む・サイトマップには出さず noindex）
const GUIDES = GUIDES_RAW.filter(g => !g.draft);
// 判例の通称。{ name: "Winny事件", aka: ["ウィニー事件"] }。無ければ null
const caseAlias = (id) => (CASE_ALIASES.cases || {})[String(id)] || null;
// 一覧の見出し用。事件名に通称を添える（「著作権法違反幇助被告事件（Winny事件）」）。scripts/case-alias.mjs と同じ
const nameWithAlias = (name, id) => { const a = caseAlias(id); if (!a) return name || ""; return name ? `${name}（${a.name}）` : a.name; };
// 通称の検索用の文字（全角半角・大文字小文字・空白をそろえる）
const normKey = (t) => String(t || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
const ALIAS_KEYS = new Map(Object.entries(CASE_ALIASES.cases || {}).map(([id, a]) => [id, normKey([a.name, ...(a.aka || [])].join("|"))]));

// =====================
// 広告・運営の設定（Vercelの環境変数で上書き可。未設定なら広告は一切表示されません）
// =====================
const ENV = (typeof import.meta !== "undefined" && import.meta.env) ? import.meta.env : {};
const ADS_ENABLED = String(ENV.VITE_ADS_ENABLED || "false") === "true";
const ADSENSE_CLIENT = ENV.VITE_ADSENSE_CLIENT || ""; // 例: ca-pub-XXXXXXXXXXXXXXXX
// 問い合わせ・削除依頼はGoogleフォームのみで受け付ける（メールアドレスは掲載しない）
const CONTACT_FORM_LINK = "https://forms.gle/Q1fapeYZPQG7Fu1G8";
// /contact に埋め込む用（上の短縮URLの転送先に ?embedded=true を付けたもの）
const CONTACT_FORM_EMBED = "https://docs.google.com/forms/d/e/1FAIpQLSdGIIjYZvM9-207LKs-l_z4Kc3ebqL0TEFtDnbKjnQBca_7MQ/viewform?embedded=true";
const SITE_OPERATOR = ENV.VITE_SITE_OPERATOR || "ゆうさく"; // 運営者表示（ハンドル名でも可）

// AdSense 広告枠。ADS_ENABLED かつ client/slot が揃ったときだけ描画（揃わなければ null＝レイアウトに影響なし）
function AdSlot({ slot, style }) {
  useEffect(() => {
    if (!ADS_ENABLED || !ADSENSE_CLIENT || !slot) return;
    // 判例ページの静的HTMLには広告コードが無い（scripts/limit-ads.mjs）。そこから移ってきたときは、ここで読み込む
    if (!document.querySelector('script[src*="adsbygoogle.js"]')) {
      const s = document.createElement("script");
      s.async = true; s.crossOrigin = "anonymous";
      s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + ADSENSE_CLIENT;
      document.head.appendChild(s);
    }
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* noop */ }
  }, [slot]);
  if (!ADS_ENABLED || !ADSENSE_CLIENT || !slot) return null;
  return (
    <div style={{ margin: "20px 0", ...style }}>
      <div style={{ fontSize: 10, color: "var(--sub)", marginBottom: 4 }}>広告</div>
      <ins className="adsbygoogle"
        style={{ display: "block" }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true" />
    </div>
  );
}

// アフィリエイト（A8.net）の枠。中身は src/affiliate.json だけで管理する（README「2-5」「4」）
//   slot  … "guide-end"（解説・読み物の本文の後）/ "case-end"（判例ページの末尾）
//   group … 出し分けのキー（解説＝group、判例＝field）。設定に無ければ "*"。値が null の枠は出さない
//   enabled が false、または広告の href が空なら何も描かない（レイアウトに影響なし）
function pickAffiliate(slot, group) {
  if (!AFFILIATE || AFFILIATE.enabled !== true) return null;
  const rules = (AFFILIATE.slots || {})[slot];
  if (!rules) return null;
  const key = group && Object.prototype.hasOwnProperty.call(rules, group) ? group : "*";
  const adId = rules[key];
  const ad = adId ? (AFFILIATE.ads || {})[adId] : null;
  return ad && ad.href ? { ...ad, id: adId } : null;
}
function AffiliateSlot({ slot, group }) {
  const ad = pickAffiliate(slot, group);
  if (!ad) return null;
  // どの枠が押されたかを計測（GTM 側で affiliate_click をGA4のイベントに送る。A8の管理画面では置き場所が分からないため）
  const onClick = () => {
    try { (window.dataLayer = window.dataLayer || []).push({ event: "affiliate_click", affiliate_slot: slot, affiliate_ad: ad.id }); } catch (e) { /* noop */ }
  };
  return (
    <aside aria-label="広告" style={{ position: "relative", marginTop: 20, background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#475569", border: "1px solid var(--line-strong)", borderRadius: 4, padding: "0 6px", lineHeight: 1.7 }}>PR</span>
        {ad.lead && <span style={{ fontSize: 12.5, color: "#475569" }}>{ad.lead}</span>}
      </div>
      <a href={ad.href} target="_blank" rel="sponsored nofollow noopener" onClick={onClick}
        style={{ display: "inline-block", color: LINK_COLOR, fontSize: 14.5, fontWeight: 700, lineHeight: 1.7, textDecoration: "underline", textUnderlineOffset: 3 }}>
        {ad.img && <img src={ad.img} alt={ad.text || ""} loading="lazy" style={{ display: "block", maxWidth: "100%", height: "auto", border: 0, marginBottom: 6 }} />}
        {ad.text}<ExtIcon />
      </a>
      {ad.note && <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4, lineHeight: 1.7 }}>{ad.note}</div>}
      {/* A8 の表示回数の計測用（1px）。URLは改変しない */}
      {ad.pixel && <img src={ad.pixel} width="1" height="1" alt="" style={{ position: "absolute", left: 0, bottom: 0, width: 1, height: 1, border: 0 }} />}
    </aside>
  );
}

// =====================
// データ
// =====================
// field … 集計用の正規化分野（マトリクスはこれを使う）
// topic … 表示用の自由記述（カード等で使う）
// dateISO … ソート用ISO日付（日が不明な場合は1日で代用）
// 注目の個別意見データは notable_opinions.json に外出し（SEOプリレンダーと共有）

// ===== 色のルール（v1.0.16〜。v1.0.50 で背景と紺を変え、意見の色を一覧にも広げた）=====
// 背景・罫線・補足の文字・紺は src/index.css の変数（--bg / --tag / --panel / --line / --line-strong / --sub / --navy / --navy-2）で一括して決める。
// 色は「意見の種類」（多数・補足・意見・反対）だけに使い、全ページで同じ4色にする。
//   bar … 丸・マス・帯の色（人数の丸 BenchDots、裁判官の判断、関与判例の帯など）
//   on  … 紺の面の上に置くときの明るい色（トップの特集の図）
//   bg / border / text … バッジと、意見の要約を読ませるカードの薄い塗り（opinionCard）
// 出身分野・テーマ・件数・見出しラベルはグレー、ボタンと選択中の表示は紺（INK）。
const TYPE_COLOR = {
  maj: { bg: "var(--tag)", text: "#475569", border: "var(--line-strong)", bar: "#c3cad4", on: "#e2e8f0" }, // 多数意見
  con: { bg: "#e8f0fa", text: "#1f4f8a", border: "#b9cde8", bar: "#4f7bba", on: "#7ea6de" }, // 補足意見
  opi: { bg: "#fbf0d9", text: "#865400", border: "#e8cf98", bar: "#cf9a30", on: "#e6b956" }, // 意見
  dis: { bg: "#fbe9e6", text: "#a1342a", border: "#eec0b9", bar: "#c4554a", on: "#e5786c" }, // 反対意見
};
const TAG_GRAY = { bg: "var(--tag)", text: "#475569", border: "var(--line)" }; // 色を付けないタグ
const INK = "var(--navy)";      // ボタン・選択中・見出しの縦線
const LABEL_COLOR = "#475569";  // 区画の見出しラベル（ホームの「新着の判決」など）

const OPINION_TYPE_STYLE = {
  "反対意見":       TYPE_COLOR.dis,
  "意見":           TYPE_COLOR.opi,
  "意見（違憲寄り）": TYPE_COLOR.opi,
  "補足意見":       TYPE_COLOR.con,
  "多数意見（全員一致）": TYPE_COLOR.maj,
};

// 意見の要約を読ませるカードは、意見の種類の色で薄く塗る（トップの「裁判官の視点」・判例ページの「個別意見の要約」など。v1.0.50）。
// 見出しだけの一覧の行は塗らず、種類のバッジだけにする（件数が多く、全部塗ると見づらいため）
const opinionCard = (ts) => ({ background: ts.bg, border: `1px solid ${ts.border}` });
// 薄く塗ったカードの上に置く種類のバッジ（濃い地に白文字）
const opinionBadge = (ts) => ({ background: ts.text, color: "white", border: `1px solid ${ts.text}` });

// ===== 人数の丸（v1.0.50）=====
// 裁判官1人＝丸1つ。並びと色は意見の種類（多数 → 補足意見 → 意見 → 反対意見）。1行5人なので、小法廷は1行・大法廷は3行になる（cols で横1列にもできる）。
// vt は [多数, 補足意見, 意見, 反対意見] の人数で、ビルド時に scripts/votes.mjs が数えて付ける。
// 裁判体のデータが無い判例（主に2000年より前）には vt が無く、何も出さない（これまでの文字の表示のまま）。
// 判例ページの IssueVotes は「問いへの立場」（合憲・違憲など）の丸で、色の意味が違う（ISSUE_COLORS）。
const VOTE_KINDS = [["多数意見", TYPE_COLOR.maj], ["補足意見", TYPE_COLOR.con], ["意見", TYPE_COLOR.opi], ["反対意見", TYPE_COLOR.dis]];
// 「・」で区切った短い情報の行（日付・法廷・人数など）。「・」の後ろでだけ折り返し、「補足意見3人」や日付の途中では切らない。
// Safari は word-break: keep-all だと「・」の後ろでも折り返さず、途中の文字で折れる。折り返してよい位置に <wbr> を入れて、どのブラウザでも同じにする
function DotText({ text, style }) {
  const parts = String(text || "").split("・");
  return (
    <span className="dot-wrap" style={style}>
      {parts.map((x, i) => {
        const last = i === parts.length - 1, dot = last ? "" : "・";
        // 1行に入りきらない長い語（事件名など）は、ふつうの日本語の折り返しにする。Safari は「・」だけを次の行に送ることがあるので、最後の1字とつなげておく
        return (
          <Fragment key={i}>
            {x.length > 14 ? <span style={{ wordBreak: "normal" }}>{x.slice(0, -1)}<span style={{ whiteSpace: "nowrap" }}>{x.slice(-1)}{dot}</span></span> : x.replace(/ /g, "\u00a0") + dot}
            {!last && <wbr />}
          </Fragment>
        );
      })}
    </span>
  );
}
const votesText = (vt, from = 0) => VOTE_KINDS.map(([t], k) => (k >= from && vt[k] ? `${t}${vt[k]}人` : "")).filter(Boolean).join("・");
// 割れ方。補足意見と意見は多数側に数える（splitLabel と同じ）。事件の結論への賛否で、問いへの人数とは限らない
const votesResult = (vt) => (vt[3] ? `${vt[0] + vt[1] + vt[2]}対${vt[3]}` : "全員一致");
// 問いのそばに書く割れ方（v1.0.65）。問いへの人数 iv（scripts/votes.mjs の questionVotes）が結論への賛否と違う判例で
// 「12対3」と書くと、問いへの人数に見えてしまう。その場合は書いた意見の種類と人数にする（丸の色と同じ数え方）
const benchLabel = (c) => (c.iv != null && c.iv !== votesResult(c.vt) ? votesText(c.vt, 1) || "全員一致" : votesResult(c.vt));
function BenchDots({ vt, size = 8, gap = 2, cols = 5, style }) {
  if (!vt) return null;
  const seq = vt.flatMap((n, k) => Array.from({ length: n }, () => k));
  return (
    <span role="img" aria-label={votesText(vt)} title={votesText(vt)}
      style={{ display: "inline-grid", gridTemplateColumns: `repeat(${Math.min(cols, seq.length)}, ${size}px)`, gap, verticalAlign: "middle", flexShrink: 0, ...style }}>
      {seq.map((k, i) => <span key={i} style={{ width: size, height: size, borderRadius: "50%", background: VOTE_KINDS[k][1].bar }} />)}
    </span>
  );
}
// 丸の色の見方。丸だけで種類を書かない一覧の上に1回置く
function VoteLegend({ style }) {
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11.5, color: "var(--sub)", ...style }}>
      {VOTE_KINDS.map(([t, c], k) => (
        <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: c.bar }} />{k ? t : "多数"}
        </span>
      ))}
    </span>
  );
}
// 裁判官一覧：書いた個別意見の内訳。1本＝四角1つ（丸は人、四角は本数）
function OpinionTicks({ list }) {
  const n = [0, 0, 0, 0];
  for (const o of list) { const t = String(o.type || ""); n[t.includes("反対") ? 3 : t.includes("補足") ? 1 : 2]++; }
  return (
    <span style={{ display: "block", marginTop: 8 }}>
      <span aria-hidden="true" style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
        {n.flatMap((m, k) => Array.from({ length: m }, (_, i) => <span key={`${k}-${i}`} style={{ width: 7, height: 7, borderRadius: 1.5, background: VOTE_KINDS[k][1].bar }} />))}
      </span>
      <DotText style={{ display: "block", fontSize: 11, color: "#475569", lineHeight: "16px", marginTop: 3 }} text={VOTE_KINDS.map(([t], k) => (n[k] ? `${t}${n[k]}本` : "")).filter(Boolean).join("・")} />
    </span>
  );
}
// 解説の一覧：その記事が扱う判例の人数。中身は vite.config.js がビルド時に埋め込む（scripts/votes.mjs の guideVotes）
const GUIDE_VOTES = typeof __GUIDE_VOTES__ !== "undefined" ? __GUIDE_VOTES__ : {};
function GuideBench({ slug }) {
  const list = GUIDE_VOTES[slug];
  if (!list || !list.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px", marginTop: 6 }}>
      {list.map(x => (
        <span key={x.id} style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "#475569" }}>
          {x.label && <span>{x.label}</span>}<BenchDots vt={x.vt} cols={15} size={9} /><b style={{ color: "#334155" }}>{benchLabel(x)}</b>
        </span>
      ))}
    </div>
  );
}

// 訴訟結果のスタイル。色は付けず、違憲判断だけ枠と文字を濃くする
const OUTCOME_STYLE = {
  "違憲": { bg: "var(--tag)", text: "#0f172a", border: "var(--sub)", icon: "", label: "違憲判断" },
  "合憲": { bg: "var(--panel)", text: "#475569", border: "var(--line-strong)", icon: "", label: "合憲判断" },
  "棄却": { bg: "var(--panel)", text: "var(--sub)", border: "var(--line)", icon: "✕", label: "請求退け" },
  "認容": { bg: "var(--panel)", text: "#475569", border: "var(--line-strong)", icon: "✓", label: "請求認容" },
  "破棄": { bg: "var(--panel)", text: "#475569", border: "var(--line-strong)", icon: "↺", label: "原判決破棄" },
  "その他": { bg: "var(--panel)", text: "#475569", border: "var(--line-strong)", icon: "", label: "主文" },
};
const getOutcomeStyle = (k) => OUTCOME_STYLE[k] || OUTCOME_STYLE["棄却"];

// ===== 線のアイコン（v1.0.34）=====
// 図形は Lucide（https://lucide.dev、ISC License, Copyright (c) Lucide Icons and Contributors）から必要な分だけ写したもの。
// ライブラリは入れない。色は付けず、まわりの文字色（currentColor）か color で1色にする（色は意見の種類だけに使うルール）。
const ICON_PATHS = {
  calendar: '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>',
  calendarDays: '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M8 13h.01"/><path d="M12 13h.01"/><path d="M16 13h.01"/><path d="M8 17h.01"/><path d="M12 17h.01"/><path d="M16 17h.01"/>',
  landmark: '<path d="M10 18v-7"/><path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
  fileText: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  scale: '<path d="M12 3v18"/><path d="m19 8 3 8a5 5 0 0 1-6 0zV7"/><path d="M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1"/><path d="m5 8 3 8a5 5 0 0 1-6 0zV7"/><path d="M7 21h10"/>',
  message: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  quote: '<path d="M14 14a2 2 0 0 0 2-2V8h-2"/><path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/><path d="M8 14a2 2 0 0 0 2-2V8H8"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
  book: '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z"/>',
  lightbulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  scroll: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
  trendingUp: '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
  link: '<path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" x2="16" y1="12" y2="12"/>',
};
function Icon({ name, size = 15, color, style }) {
  const d = ICON_PATHS[name];
  if (!d) return null;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" style={{ display: "inline-block", flexShrink: 0, verticalAlign: "-0.15em", ...(color ? { color } : {}), ...style }}
      dangerouslySetInnerHTML={{ __html: d }} />
  );
}
const ICON_GRAY = "var(--sub)"; // 見出しの横のアイコン
// 見出しの中身（アイコン＋文字）。h2 の display を変えずに並べる
const HeadIcon = ({ name }) => <Icon name={name} size={16} color={ICON_GRAY} style={{ marginRight: 7, verticalAlign: "-0.17em" }} />;

const JUDGES = [
  { id: "miura",    name: "三浦 守",    background: "検察官", court: "—",          appointed: "2018年2月",  color: "#475569", status: "retired", termEnd: "2026年10月", endReason: "定年退官", birthYear: null, education: [], career: [] },
  { id: "hayashi",  name: "林 道晴",    background: "裁判官", court: "第三小法廷", appointed: "2020年9月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "okamura",  name: "岡村 和美",  background: "行政官", court: "第二小法廷", appointed: "2021年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "yasunami", name: "安浪 亮介",  background: "裁判官", court: "第一小法廷", appointed: "2022年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "watanabe", name: "渡邉 惠理子",background: "弁護士", court: "第三小法廷", appointed: "2022年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "sakai",    name: "堺 徹",      background: "検察官", court: "第一小法廷", appointed: "2022年9月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ojima",    name: "尾島 明",    background: "裁判官", court: "第二小法廷", appointed: "2023年1月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "miyagawa", name: "宮川 美津子",background: "弁護士", court: "第一小法廷", appointed: "2023年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ishikane", name: "石兼 公博",  background: "行政官", court: "第三小法廷", appointed: "2023年9月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "hiraki",   name: "平木 正洋",  background: "裁判官", court: "第三小法廷", appointed: "2024年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "nakamura", name: "中村 愼",    background: "弁護士", court: "第一小法廷", appointed: "2024年2月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "takasu",   name: "高須 順一",  background: "弁護士", court: "第二小法廷", appointed: "2025年3月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "okino",    name: "沖野 眞已",  background: "学者",   court: "第三小法廷", appointed: "2025年7月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ata",      name: "阿多 博文",  background: "弁護士", court: "第一小法廷", appointed: "令和8年2月2日", appointedSort: 20260202, color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: 1960, education: [], career: [] },
  { id: "imasaki",  name: "今崎 幸彦",  background: "裁判官", court: "長官",       appointed: "2024年8月",  color: "#475569", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  // 退任者（記録として保持。動作確認用サンプル）
  { id: "miyazaki", name: "宮崎 裕子",  background: "弁護士", court: "—",          appointed: "2018年1月",  color: "#475569", status: "retired", termEnd: "2022年6月", endReason: "定年退官", birthYear: null, education: [], career: [] },
  { id: "uga",      name: "宇賀 克也",  background: "学者",   court: "—",          appointed: "2019年3月",  color: "#475569", status: "retired", termEnd: "2024年3月", endReason: "定年退官", birthYear: null, education: [], career: [] },
];

// 出身分野のタグ。色分けはしない（色は意見の種類だけに使う）
const BG_STYLE = {
  裁判官: { ...TAG_GRAY, dot: "var(--sub)" },
  弁護士: { ...TAG_GRAY, dot: "var(--sub)" },
  検察官: { ...TAG_GRAY, dot: "var(--sub)" },
  行政官: { ...TAG_GRAY, dot: "var(--sub)" },
  学者:   { ...TAG_GRAY, dot: "var(--sub)" },
};

// マトリクスの分野列（key=集計キー / short=見出し）
const FIELDS = [
  { key: "刑事",          short: "刑事" },
  { key: "民事",          short: "民事" },
  { key: "行政",          short: "行政" },
  { key: "憲法・人権",     short: "人権" },
  { key: "家族法",        short: "家族" },
  { key: "労働",          short: "労働" },
  { key: "税務",          short: "税務" },
  { key: "選挙・民主主義", short: "選挙" },
];

// 個別意見＝多数意見（全員一致）以外。これが単一の集計ソース。
const isIndividualOpinion = (o) => o.opinionType !== "多数意見（全員一致）";
const individualOpinionsOf = (judgeId) =>
  NOTABLE_OPINIONS.filter((o) => o.judgeId === judgeId && isIndividualOpinion(o));

// URL付きリンクのクリック。修飾キー（新しいタブ等）や中クリックはブラウザに任せ、普通のクリックだけ画面内で移動する
const spaClick = (fn) => (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) { e.stopPropagation(); return; }
  e.preventDefault();
  e.stopPropagation();
  fn();
};

// 画面幅が px 以上か（段組の切り替え用）
function useMinWidth(px) {
  const q = `(min-width: ${px}px)`;
  const [ok, setOk] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOk(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return ok;
}

// 見出し行・左端の列を固定する表の共通処理（分野マトリクス・対立関係・判断の早見表・判断の記録・在任タイムライン・出身分野・判決くらべ・解説の表）。
// 横幅に収まる → 枠を作らず、見出し行をサイト上部の固定バーの下に止める。
// 収まらない（スマホ等） → 表を枠内スクロールにし、左端の列を枠の左に止める。画面1枚に入らない高さの表は、枠の高さを画面の75%までにして見出し行も枠の上端に止める。
// 使い方：wrapRef＝外枠、tableRef＝表、wrapStyle＝外枠のstyle、headTop＝見出し行の top。depKey＝表の大きさが変わるときに変わる値
//   headCell・nameCell・cornerCell＝見出し行・左端の列・左上の角のセルに足す style（下を通る文字が透けないよう白で塗る）。
//   <table> は borderCollapse: "separate"（STICKY_TABLE）にする。"collapse" だと固定したセルに罫線が付いてこない
const STICKY_TABLE = { width: "100%", borderCollapse: "separate", borderSpacing: 0 };
function useStickyTable(depKey) {
  const wrapRef = useRef(null), tableRef = useRef(null);
  const screenRef = useRef({ w: 0, h: 0 });
  const [fits, setFits] = useState(true);
  const [tall, setTall] = useState(false);
  const [barH, setBarH] = useState(0);
  useEffect(() => {
    const bar = document.querySelector("[data-sticky-bar]");
    const measure = () => {
      const w = wrapRef.current, t = tableRef.current, bh = bar ? bar.offsetHeight : 0;
      // スマホは住所欄の出入りで画面の高さが変わる。そのたびに枠の高さが変わらないよう、幅が変わったときだけ測り直す
      if (screenRef.current.w !== window.innerWidth) screenRef.current = { w: window.innerWidth, h: window.innerHeight };
      if (w && t) {
        setFits(t.scrollWidth <= w.clientWidth + 1);
        setTall(t.offsetHeight > screenRef.current.h - bh);
      }
      setBarH(bh);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) [wrapRef.current, tableRef.current, bar].forEach((el) => { if (el) ro.observe(el); });
    window.addEventListener("resize", measure);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [depKey]);
  const wrapStyle = fits ? { overflow: "visible" } : { overflow: "auto", maxHeight: tall ? "75vh" : "none", WebkitOverflowScrolling: "touch" };
  const headTop = fits ? Math.max(0, barH - 1) : 0; // 1px だけバーの下に入れる（表示倍率が125%などの画面で、境目に下の文字が細く透けるため）
  const headCell = { position: "sticky", top: headTop, zIndex: 2, background: "white" };
  const nameCell = fits ? {} : { position: "sticky", left: 0, zIndex: 1, background: "white" }; // 横に流れないときは固定も白塗りも要らない
  const cornerCell = fits ? headCell : { ...headCell, left: 0, zIndex: 3 };
  return { wrapRef, tableRef, fits, headTop, wrapStyle, headCell, nameCell, cornerCell };
}

// キーボード操作対応：EnterまたはSpaceでクリック相当を発火
const keyActivate = (fn) => (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn(e);
  }
};

// マトリクスのセル濃淡（件数が増えるほど濃い紺。赤は「危険」に見えるので使わない）
// 凡例も同じ配列から描く（色と説明がずれないように）
const MATRIX_LEVELS = [
  { label: "1", bg: "#e6ecf5", color: "#1e293b" },
  { label: "2", bg: "#c9d5e8", color: "#1e293b" },
  { label: "3", bg: "#8da3c6", color: "#ffffff" },
  { label: "4", bg: "#4f6ca0", color: "#ffffff" },
  { label: "5以上", bg: "#1f3a68", color: "#ffffff" },
];
function matrixCellStyle(v) {
  if (v === 0) return { bg: "var(--panel)", color: "var(--line-strong)" };
  return MATRIX_LEVELS[Math.min(v, MATRIX_LEVELS.length) - 1];
}

// =====================
// コンポーネント
// =====================

// 事件番号の記号から判決/決定を判定（受/オ/行ツ/行ヒ/あ=判決、ク/し/く/分/許=決定）
const CASE_KIND = { "受": "判決", "オ": "判決", "行ツ": "判決", "行ヒ": "判決", "あ": "判決", "わ": "判決", "ク": "決定", "し": "決定", "く": "決定", "分": "決定", "許": "決定" };
function kindFromCaseNumber(no) {
  if (!no) return "";
  const m = String(no).match(/\(([^)]+)\)/);
  return m ? (CASE_KIND[m[1]] || "") : "";
}

function OpinionCard({ opinion, onClick, isSelected }) {
  const ts = OPINION_TYPE_STYLE[opinion.opinionType] || OPINION_TYPE_STYLE["反対意見"];
  const activate = () => onClick(opinion);
  return (
    <div
      onClick={activate}
      role="button"
      tabIndex={0}
      onKeyDown={keyActivate(activate)}
      style={{
        ...opinionCard(ts),
        borderRadius: 10,
        padding: "20px 22px",
        cursor: "pointer",
        ...(isSelected ? { border: "1px solid var(--navy)", boxShadow: "0 0 0 1px var(--navy), 0 8px 30px rgba(0,0,0,0.12)" } : {}),
        transition: "all 0.2s",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div>
        {/* ヘッダー */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 999,
            ...opinionBadge(ts),
          }}>{opinion.opinionType}</span>
          <span style={{
            fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 999,
            background: TAG_GRAY.bg, color: TAG_GRAY.text,
          }}>{opinion.topic}</span>
        </div>
        {/* 訴訟結果 */}
        {opinion.outcome && (() => {
          const os = getOutcomeStyle(opinion.outcomeKind);
          return (
            <div style={{
              display: "flex", alignItems: "center", gap: 8, marginBottom: 12,
              padding: "8px 12px", borderRadius: 6,
              background: os.bg, border: `1px solid ${os.border}`,
            }}>
              {os.icon && <span style={{ fontSize: 13, color: os.text }}>{os.icon}</span>}
              <span style={{ fontSize: 10, fontWeight: 700, color: os.text, letterSpacing: 0.5 }}>結果</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: os.text }}>{opinion.outcome}</span>
            </div>
          );
        })()}
        <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", marginBottom: 6, lineHeight: 1.4 }}>
          {opinion.caseName}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span>
        </div>
        <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 10 }}>
          {[opinion.date, opinion.court, kindFromCaseNumber(opinion.caseNumber)].filter(Boolean).join("　")}
          {opinion.caseNumber && (
            <span style={{ display: "inline-block", marginLeft: 8, padding: "1px 7px", borderRadius: 6, background: "var(--tag)", color: "#475569", fontSize: 11 }}>
              {opinion.caseNumber}
            </span>
          )}
        </div>
        <div style={{
          fontSize: 13, color: "#334155", lineHeight: 1.7,
          display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
        }}>
          {opinion.aiSummary}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
          {opinion.judgeName ? (
            <>
              <div style={{
                width: 28, height: 28, borderRadius: "50%", flexShrink: 0,
                background: "#475569",
                display: "flex", alignItems: "center", justifyContent: "center",
                color: "white", fontSize: 11, fontWeight: 700,
              }}>{opinion.judgeName[0]}</div>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>{opinion.judgeName}</span>
              <span style={{
                fontSize: 11, padding: "2px 8px", borderRadius: 10,
                background: BG_STYLE[opinion.judgeBackground]?.bg,
                color: BG_STYLE[opinion.judgeBackground]?.text,
              }}>{opinion.judgeBackground}出身</span>
            </>
          ) : (
            <span style={{
              fontSize: 11, padding: "2px 10px", borderRadius: 10, fontWeight: 700,
              background: TAG_GRAY.bg, color: TAG_GRAY.text,
            }}>裁判官全員一致</span>
          )}
        </div>
      </div>
    </div>
  );
}

function OpinionDetail({ opinion, onClose, onJudgeClick }) {
  // 解説の難易度。normal=一般向け（既定・aiSummary）/ easy=やさしい（aiSummaryEasy）
  const [oLevel, setOLevel] = useState("normal");
  // やさしい版(*Easy)があれば easy 時に差し替える汎用ヘルパー。リード以外の各ブロックにも使う
  const pick = (normal, easy) => (oLevel === "easy" && easy) ? easy : normal;
  const hasEasy = !!(opinion.aiSummaryEasy || opinion.backgroundEasy || opinion.majorityEasy || opinion.significanceEasy || opinion.dissentEasy || opinion.legalPointEasy);
  const lead = pick(opinion.aiSummary, opinion.aiSummaryEasy);
  const ts = OPINION_TYPE_STYLE[opinion.opinionType] || OPINION_TYPE_STYLE["反対意見"];
  const os = getOutcomeStyle(opinion.outcomeKind);
  const unanimous = opinion.opinionType === "多数意見（全員一致）";
  const judge = JUDGES.find(j => j.id === opinion.judgeId);
  const judgeLink = opinion.judgeName ? (judge || { name: opinion.judgeName, nameNormalized: normJ(opinion.judgeName) }) : null;
  const goJudge = () => { if (judgeLink && onJudgeClick) onJudgeClick(judgeLink); };

  // 型拡張フィールド（いずれも任意。あれば表示／無ければ従来描画）
  const instances = Array.isArray(opinion.instances) ? opinion.instances : null;      // 訴訟経過 [{court,result}]
  const opinions = Array.isArray(opinion.opinions) ? opinion.opinions : null;          // 個別意見 [{judge,background,type,gist}]
  const resolveJudgeByName = (name) => name ? (JUDGES.find(j => j.name === name || normJ(j.name) === normJ(name)) || { name, nameNormalized: normJ(name) }) : null;
  // field と topic が重複（完全一致／包含）するときは、細かい topic だけ出す
  const showField = !!opinion.field && !(opinion.topic && (opinion.topic === opinion.field || opinion.topic.includes(opinion.field)));

  return (
    <article style={{ background: "var(--panel)", borderRadius: 10, padding: "18px 22px 22px", color: "#0f172a" }}>
      {/* 戻る */}

      {/* タグ */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 10 }}>
        {showField && <span style={{ fontSize: 12, padding: "3px 10px", borderRadius: 6, background: "var(--tag)", color: "#475569" }}>{opinion.field}</span>}
        {opinion.topic && <span style={{ fontSize: 12, padding: "3px 10px", borderRadius: 6, background: TAG_GRAY.bg, color: TAG_GRAY.text }}>{opinion.topic}</span>}
        {opinion.opinionType && <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 6, background: ts.bg, color: ts.text, border: `1px solid ${ts.border}` }}>{opinion.opinionType}</span>}
      </div>

      {/* タイトル */}
      <h1 style={{ fontSize: 21, fontWeight: 700, lineHeight: 1.45, margin: "0 0 8px" }}>{opinion.caseName}</h1>

      {/* メタ + 結果バッジ（サマリの上に配置） */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", alignItems: "center", fontSize: 13, color: "var(--sub)", margin: "0 0 12px" }}>
        {opinion.date && <span>{opinion.date}</span>}
        {opinion.court && <span>{opinion.court}</span>}
        {kindFromCaseNumber(opinion.caseNumber) && <span>{kindFromCaseNumber(opinion.caseNumber)}</span>}
        {opinion.caseNumber && <span>事件番号: {opinion.caseNumber}</span>}
        {opinion.outcome && <span style={{ padding: "2px 10px", borderRadius: 6, background: os.bg, border: `1px solid ${os.border}`, color: os.text, fontWeight: 700 }}>{os.icon ? os.icon + " " : ""}{opinion.outcome}</span>}
      </div>

      {/* 一般向け／やさしい トグル（読み物の上に配置。他の判例ページと統一） */}
      {hasEasy && (
        <div style={{ display: "flex", justifyContent: "flex-end", margin: "0 0 10px" }}>
          <div style={{ display: "inline-flex", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }} role="group" aria-label="解説の難易度">
            {[["normal", "一般向け"], ["easy", "やさしい"]].map(([lv, label]) => (
              <button key={lv} type="button" onClick={() => setOLevel(lv)} aria-pressed={oLevel === lv}
                style={{ border: "none", cursor: "pointer", padding: "6px 16px", fontSize: 13, fontWeight: 700, background: oLevel === lv ? "var(--navy)" : "white", color: oLevel === lv ? "white" : "var(--sub)" }}>{label}</button>
            ))}
          </div>
        </div>
      )}

      {/* リード（難易度で文章を差し替え。項目は常に同じ） */}
      {lead && <p style={{ fontSize: 15, color: "#0f172a", lineHeight: 1.8, margin: "0 0 12px" }}>{lead}</p>}

      {/* 訴訟経過ステッパー（instances があるときだけ。最後＝最高裁を強調） */}
      {instances && instances.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${instances.length}, 1fr)`, gap: 8, marginBottom: 22 }}>
          {instances.map((ins, i) => {
            const last = i === instances.length - 1;
            return (
              <div key={i} style={{ background: last ? "var(--tag)" : "white", border: last ? "2px solid var(--navy)" : "1px solid var(--line)", borderRadius: 10, padding: 11 }}>
                <p style={{ fontSize: 11, color: last ? "#334155" : "var(--sub)", margin: "0 0 3px" }}>{ins.court}</p>
                <p style={{ fontSize: 13, fontWeight: 700, color: last ? "#0f172a" : "#334155", margin: 0 }}>{ins.result}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* 判決のポイント（legalPoint があるときだけ。争点と判断の核心） */}
      {opinion.legalPoint && (
        <section style={{ marginBottom: 20 }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: "0 0 6px" }}>判決のポイント</p>
          <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.85, margin: 0 }}>{pick(opinion.legalPoint, opinion.legalPointEasy)}</p>
        </section>
      )}

      {/* 事件の背景（常時） */}
      {opinion.background && (
        <section style={{ marginBottom: 20 }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: "0 0 6px" }}>事件の背景</p>
          <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.85, margin: 0 }}>{pick(opinion.background, opinion.backgroundEasy)}</p>
        </section>
      )}

      {/* 多数意見と個別意見（常時） */}
      {(opinion.majority || opinion.dissent || unanimous || (opinions && opinions.length)) && (
        <section style={{ marginBottom: 20 }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: "0 0 10px" }}>多数意見と個別意見</p>
          {opinion.majority && (
            <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", marginBottom: 10 }}>
              <p style={{ fontSize: 12, color: "var(--sub)", margin: "0 0 4px" }}>多数意見</p>
              <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.8, margin: 0 }}>{pick(opinion.majority, opinion.majorityEasy)}</p>
            </div>
          )}

          {opinions && opinions.length > 0 ? (
            /* 型：個別意見を著者ごとにチップ＋一言で並べる */
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {opinions.map((op, i) => {
                const st = OPINION_TYPE_STYLE[op.type] || OPINION_TYPE_STYLE["反対意見"];
                const jl = resolveJudgeByName(op.judge);
                const go = () => { if (jl && onJudgeClick) onJudgeClick(jl); };
                return (
                  <div key={i} style={{ ...opinionCard(st), borderRadius: 10, padding: "10px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, ...opinionBadge(st) }}>{op.type}</span>
                      {op.judge && (
                        <span onClick={go} role={jl && onJudgeClick ? "button" : undefined} tabIndex={jl && onJudgeClick ? 0 : undefined} onKeyDown={jl && onJudgeClick ? keyActivate(go) : undefined}
                          style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", cursor: jl && onJudgeClick ? "pointer" : "default" }}>
                          {op.judge}{op.background ? `（${op.background}）` : ""}{jl && onJudgeClick ? <span style={{ fontSize: 9, marginLeft: 4 }}>▶</span> : ""}
                        </span>
                      )}
                      {op.gist && <span style={{ fontSize: 13, color: "#334155" }}>― {op.gist}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : unanimous ? (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 6, background: TAG_GRAY.bg, border: `1px solid ${TAG_GRAY.border}`, color: TAG_GRAY.text, fontSize: 13 }}>全員一致 ― 個別意見なし</div>
          ) : opinion.dissent ? (
            <div style={{ ...opinionCard(ts), borderRadius: 10, padding: "12px 16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, ...opinionBadge(ts) }}>{opinion.opinionType}</span>
                {opinion.judgeName && (
                  <span onClick={goJudge} role={judgeLink && onJudgeClick ? "button" : undefined} tabIndex={judgeLink && onJudgeClick ? 0 : undefined} onKeyDown={judgeLink && onJudgeClick ? keyActivate(goJudge) : undefined}
                    style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", cursor: judgeLink && onJudgeClick ? "pointer" : "default" }}>
                    {opinion.judgeName}{opinion.judgeBackground ? `（${opinion.judgeBackground}）` : ""}{judgeLink && onJudgeClick ? <span style={{ fontSize: 9, marginLeft: 4 }}>▶</span> : ""}
                  </span>
                )}
              </div>
              <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.8, margin: 0 }}>{pick(opinion.dissent, opinion.dissentEasy)}</p>
            </div>
          ) : null}

          {/* 引用（実抜粋のみ） */}
          {opinion.quote && (
            <blockquote style={{ margin: "12px 0 0", padding: "10px 16px", borderLeft: "4px solid var(--line-strong)", color: "#334155", fontSize: 13, lineHeight: 1.8 }}>
              <span style={{ display: "block", fontSize: 11, color: "var(--sub)", marginBottom: 4 }}>判決文より抜粋</span>
              <span style={{ fontStyle: "italic" }}>「{opinion.quote}」</span>
            </blockquote>
          )}
        </section>
      )}

      {/* 意義（常時） */}
      {opinion.significance && (
        <section style={{ marginBottom: 22 }}>
          <p style={{ fontSize: 16, fontWeight: 700, margin: "0 0 6px" }}>この判決の意義</p>
          <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.85, margin: 0 }}>{pick(opinion.significance, opinion.significanceEasy)}</p>
        </section>
      )}

      {/* 一次情報（常時） */}
      {opinion.hanreiUrl ? (
        <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px" }}>
          <p style={{ fontSize: 14, fontWeight: 700, margin: "0 0 8px" }}>一次情報</p>
          <a href={opinion.hanreiUrl} target="_blank" rel="noopener noreferrer" style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2, fontSize: 14, fontWeight: 600 }}>最高裁判所 判例全文を読む →</a>
        </div>
      ) : (
        <div style={{ background: "var(--tag)", borderRadius: 10, padding: "14px 16px", color: "var(--sub)", fontSize: 13, fontWeight: 600 }}>判例ページへのリンクは準備中です</div>
      )}

      {/* 注記 */}
      <p style={{ fontSize: 11, color: "var(--sub)", marginTop: 16, lineHeight: 1.6 }}>
        要約・背景・意義はAIによる要約および編集です。引用は判決全文からの実抜粋のみを掲載しています。正確な内容は判決全文をご確認ください。
      </p>
    </article>
  );
}

function Section({ title, color, textColor, children, highlight, icon }) {
  return (
    <div style={{
      marginBottom: 14,
      background: color,
      borderRadius: 10,
      padding: "14px 16px",
      border: highlight ? `1px solid color-mix(in srgb, ${textColor} 25%, transparent)` : "none",
    }}>
      <h2 style={{ ...CS.head, margin: "0 0 6px" }}>
        {icon && <HeadIcon name={icon} />}{title}
      </h2>
      <div style={CS.body}>{children}</div>
    </div>
  );
}

// 分野マトリクス：判事 × トピックで個別意見の集中を可視化（実データ）
// トピック＝AI要約タグ(12種)。未タグは刑事(field)→「刑事」、それ以外→「その他」。
const topicOf = (c) => {
  if (!c) return "その他";
  if (c.tags && c.tags.length) return c.tags[0];
  if (c.field === "刑事") return "刑事";
  return "その他";
};
const TOPIC_SHORT = { "損害賠償・交通": "損賠/交通", "不動産・借地借家": "不動産", "倒産・債権": "倒産/債権", "選挙": "選挙", "税務": "税務", "憲法・人権": "人権", "家族法": "家族", "労働": "労働", "消費者": "消費", "出入国・難民": "出入国", "知的財産": "知財", "社会保障": "社保", "刑事": "刑事", "その他": "その他" };
// 対立マトリクス（現職15名×15名）：ビルド時生成の copair.json を読む
// セル＝対立率（o/n）の赤の濃淡。クリックで「割れた判例リスト」を展開し、判例詳細・判事詳細へ遷移できる。
function PairMatrix({ judges, onJudge, openCase }) {
  const [data, setData] = useState(undefined); // undefined=読込中, null=取得失敗
  const [hover, setHover] = useState(null);
  const [selected, setSelected] = useState(null); // "a|b"
  const MIN_N = 5;   // これ未満の同席数は「データ不足」
  // 色スケール上限は実データの最大対立率に追随（下限5%）。データが育っても再調整不要

  const CELL = 30;
  const NAME_W = 56; // 左端の姓の列。スマホで固定しても表が狭くならない幅
  const { wrapRef, tableRef, wrapStyle, headCell, nameCell, cornerCell } = useStickyTable(`${data ? 1 : 0}-${(judges || []).length}`);

  useEffect(() => {
    let alive = true;
    fetch(`${DATA_BASE}/copair.json`).then(r => (r.ok ? r.json() : null)).then(d => { if (alive) setData(d); }).catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, []);

  const roster = useMemo(() => {
    const act = (judges || []).filter(j => j.status === "active");
    return act
      .map(j => ({ ...j, _t: (() => { const d = apptDateOf(j); return d ? d.getTime() : 0; })() }))
      .sort((a, b) => a._t - b._t);
  }, [judges]);
  const judgeOf = (id) => roster.find(j => j.id === id);

  if (data === undefined) return <div style={{ padding: 24, color: "var(--sub)", fontSize: 13 }}>対立マトリクスを読み込み中です…</div>;
  if (!data || !data.pairs) return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: 20, fontSize: 13, color: "var(--sub)", lineHeight: 1.8 }}>
      集計データ（app-data/copair.json）が見つかりませんでした。ビルドコマンドに <code>node scripts/gen-copair.mjs</code> が追加されているかご確認ください。
    </div>
  );

  const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const get = (a, b) => data.pairs[key(a, b)] || { n: 0, o: 0, d: 0, s: [] };
  const surname = (n) => String(n || "").split(/[\s\u3000]/)[0];
  const cmeta = data.cases || {};

  const RATE_CAP = Math.max(0.05, ...Object.values(data.pairs).filter(p => p.n >= MIN_N && p.o > 0).map(p => p.o / p.n));
  const cellBg = (p) => {
    if (!p.n || p.n < MIN_N) return "var(--tag)";
    if (!p.o) return "var(--panel)";
    const t = Math.min(1, (p.o / p.n) / RATE_CAP);
    const mix = (x, y) => Math.round(x + (y - x) * t);
    return `rgb(${mix(230, 31)}, ${mix(236, 58)}, ${mix(245, 104)})`;
  };

  // TOPカード（率ベース・同席8件以上のみ）
  const ranked = Object.entries(data.pairs)
    .filter(([, p]) => p.n >= 8)
    .map(([k, p]) => ({ k, ...p, rate: p.o / p.n }));
  const topOppose = [...ranked].filter(p => p.o > 0).sort((x, y) => y.rate - x.rate).slice(0, 3);
  const topAlign = [...ranked].filter(p => p.d > 0).sort((x, y) => y.d / y.n - x.d / x.n).slice(0, 3);

  const sel = selected ? data.pairs[selected] : null;
  const [selAId, selBId] = selected ? selected.split("|") : [null, null];
  const selA = judgeOf(selAId), selB = judgeOf(selBId);

  const pickPair = (k) => { setSelected(k === selected ? null : k); };

  return (
    <div>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--sub)", lineHeight: 1.8 }}>
        現職15名が同じ合議体に入った事件のうち、<b style={{ color: "#0f172a" }}>片方だけが反対意見</b>を書いた割合（＝結論が割れた率）を紺の濃さで表示します。数字は対立回数、「·」＝同席はあるが対立なし、「–」＝同席{MIN_N}件未満でデータ不足。<b>セルをクリックすると割れた判例の一覧</b>が下に出ます。
      </p>

      {(topOppose.length > 0 || topAlign.length > 0) && (
        <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          {topOppose.length > 0 && (
            <div style={{ flex: 1, minWidth: 240, background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 14px" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: LABEL_COLOR, marginBottom: 6 }}>よく対立するペア（同席8件以上）</div>
              {topOppose.map((p, i) => {
                const [a, b] = p.k.split("|").map(judgeOf);
                if (!a || !b) return null;
                return <div key={p.k} onClick={() => pickPair(p.k)} role="button" tabIndex={0} onKeyDown={keyActivate(() => pickPair(p.k))} style={{ fontSize: 12, padding: "2px 0", cursor: "pointer" }}>
                  {i + 1}. {surname(a.name)} × {surname(b.name)} <span style={{ color: "#0f172a", fontWeight: 700 }}>{p.rate < 0.1 ? (p.rate * 100).toFixed(1) : Math.round(p.rate * 100)}%</span> <span style={{ color: "var(--sub)" }}>({p.o}/{p.n}件)</span>
                </div>;
              })}
            </div>
          )}
          {topAlign.length > 0 && (
            <div style={{ flex: 1, minWidth: 240, background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 14px" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: LABEL_COLOR, marginBottom: 6 }}>連れ立って反対するペア（共同反対）</div>
              {topAlign.map((p, i) => {
                const [a, b] = p.k.split("|").map(judgeOf);
                if (!a || !b) return null;
                return <div key={p.k} onClick={() => pickPair(p.k)} role="button" tabIndex={0} onKeyDown={keyActivate(() => pickPair(p.k))} style={{ fontSize: 12, padding: "2px 0", cursor: "pointer" }}>
                  {i + 1}. {surname(a.name)} × {surname(b.name)} <span style={{ color: "#0f172a", fontWeight: 700 }}>{p.d}回</span> <span style={{ color: "var(--sub)" }}>(同席{p.n}件)</span>
                </div>;
              })}
            </div>
          )}
        </div>
      )}

      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: 12 }}>
        <div ref={wrapRef} style={wrapStyle}>
          <div ref={tableRef} style={{ minWidth: NAME_W + roster.length * CELL }}>
            <div style={{ ...headCell, display: "flex" }}>
              <div style={{ ...cornerCell, width: NAME_W, flexShrink: 0 }} />
              {roster.map(c => (
                <div key={c.id} style={{ width: CELL, fontSize: 10, color: "#475569", writingMode: "vertical-rl", textOrientation: "upright", height: 58, display: "flex", alignItems: "center", justifyContent: "center" }}>{surname(c.name)}</div>
              ))}
            </div>
            {roster.map((r, ri) => (
              <div key={r.id} style={{ display: "flex", alignItems: "center" }}>
                <div onClick={() => onJudge && onJudge(r)} role="button" tabIndex={0} onKeyDown={keyActivate(() => onJudge && onJudge(r))}
                  style={{ ...nameCell, width: NAME_W, height: CELL, lineHeight: `${CELL}px`, flexShrink: 0, fontSize: 11, color: "#0f172a", textAlign: "right", paddingRight: 6, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: onJudge ? "pointer" : "default" }}>
                  {surname(r.name)}
                </div>
                {roster.map((c, ci) => {
                  if (ri === ci) return <div key={c.id} style={{ width: CELL, height: CELL, background: "var(--line)" }} />;
                  const p = get(r.id, c.id);
                  const k = key(r.id, c.id);
                  const isSel = selected === k, isH = hover === k;
                  const short = p.n < MIN_N;
                  return (
                    <div key={c.id}
                      onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}
                      onClick={() => pickPair(k)}
                      title={short ? `同席${p.n}件（データ不足）` : `${surname(r.name)}×${surname(c.name)}: 同席${p.n} 対立${p.o} 共同反対${p.d}`}
                      style={{ width: CELL, height: CELL, background: cellBg(p), border: isSel ? "2px solid var(--navy)" : isH ? "2px solid var(--sub)" : "1px solid var(--panel)", boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 700, color: short ? "#cbd5e1" : p.o ? ((p.o / p.n) / RATE_CAP > 0.55 ? "#ffffff" : "#1e293b") : "#94a3b8", cursor: "pointer" }}>
                      {short ? "–" : (p.o || "·")}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <p style={{ margin: "10px 0 2px", fontSize: 10, color: "var(--sub)", lineHeight: 1.8 }}>
          「意見」（結論同旨・理由別）・補足意見は多数意見側として集計しています。同席数は合議体データを持つ判例（主に個別意見が付いた判例）が母数のため、実際の同席回数より少なくなります。行の氏名クリックで判事詳細へ。集計日: {data.generated}
        </p>
      </div>

      {sel && selA && selB && (
        <div style={{ background: "white", border: "1.5px solid var(--navy)", borderRadius: 10, padding: "14px 16px", marginTop: 14 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
            <b style={{ fontSize: 14 }}>
              <span onClick={() => onJudge && onJudge(selA)} role="button" tabIndex={0} onKeyDown={keyActivate(() => onJudge && onJudge(selA))} style={{ cursor: "pointer", textDecoration: "underline", textDecorationColor: "var(--line-strong)" }}>{surname(selA.name)}</span>
              {" × "}
              <span onClick={() => onJudge && onJudge(selB)} role="button" tabIndex={0} onKeyDown={keyActivate(() => onJudge && onJudge(selB))} style={{ cursor: "pointer", textDecoration: "underline", textDecorationColor: "var(--line-strong)" }}>{surname(selB.name)}</span>
            </b>
            <span style={{ fontSize: 12, color: "var(--sub)" }}>同席 {sel.n}件 ／ 対立 {sel.o}件{sel.n ? `（${(sel.o / sel.n) < 0.1 ? ((sel.o / sel.n) * 100).toFixed(1) : Math.round((sel.o / sel.n) * 100)}%）` : ""} ／ 共同反対 {sel.d}件</span>
            <span onClick={() => setSelected(null)} role="button" tabIndex={0} onKeyDown={keyActivate(() => setSelected(null))} style={{ marginLeft: "auto", fontSize: 12, color: "var(--sub)", cursor: "pointer" }}>× 閉じる</span>
          </div>
          {(!sel.s || sel.s.length === 0) ? (
            <p style={{ fontSize: 12, color: "var(--sub)", margin: 0 }}>このペアで結論が割れた事件はありません。</p>
          ) : (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: LABEL_COLOR, marginBottom: 4 }}>結論が割れた判例（クリックで判例詳細へ）</div>
              {sel.s.map(([cid, dj], i) => {
                const cm = cmeta[cid] || {};
                const dJudge = judgeOf(dj);
                return (
                  <div key={cid + i} style={{ padding: "8px 10px", borderTop: i ? "1px solid var(--line)" : "none", fontSize: 12, lineHeight: 1.7 }}>
                    <span onClick={() => openCase && openCase(cid)} role="button" tabIndex={0} onKeyDown={keyActivate(() => openCase && openCase(cid))} style={{ cursor: "pointer", fontWeight: 700, textDecoration: "underline", textDecorationColor: "var(--line-strong)" }}>
                      {cm.t || `判例 ${cid}`}
                    </span>
                    <span style={{ color: "var(--sub)" }}>　{cm.dt || ""}{cm.no ? `・${cm.no}` : ""}</span><br />
                    <span onClick={() => dJudge && onJudge && onJudge(dJudge)} role="button" tabIndex={0} onKeyDown={keyActivate(() => dJudge && onJudge && onJudge(dJudge))}
                      style={{ background: TYPE_COLOR.dis.bg, border: `1px solid ${TYPE_COLOR.dis.border}`, color: TYPE_COLOR.dis.text, borderRadius: 999, padding: "1px 8px", fontSize: 11, cursor: dJudge ? "pointer" : "default" }}>
                      反対意見: {dJudge ? dJudge.name : dj}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DissentMatrix({ onJudge, appData, judges }) {
  const [hover, setHover] = useState({ row: null, col: null });

  const ji = (appData && appData.judgeIndex) || {};
  const byId = (appData && appData.casesById) || new Map();
  const roster = (judges || []).filter((j) => j.status === "active"); // 現職

  // 各判事のトピック別件数を集計し、出現トピックを総数降順で列に
  const topicTotals = {};
  const rowsRaw = roster.map((j) => {
    const nn = j.nameNormalized || normJ(j.name);
    const ops = ji[nn] || [];
    const byTopic = {};
    ops.forEach((o) => {
      const t = topicOf(byId.get(o.id));
      byTopic[t] = (byTopic[t] || 0) + 1;
      topicTotals[t] = (topicTotals[t] || 0) + 1;
    });
    return { judge: j, byTopic, total: ops.length };
  });
  const topics = Object.keys(topicTotals).sort((a, b) => topicTotals[b] - topicTotals[a]);

  const rows = rowsRaw.filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const fieldTotals = topicTotals;
  const grand = rows.reduce((s, r) => s + r.total, 0);
  const { wrapRef, tableRef, headTop, wrapStyle } = useStickyTable(`${rows.length}-${topics.length}`);
  // 左端の列（裁判官名）を固定する
  const nameCol = { position: "sticky", left: 0, zIndex: 1, background: "white" };

  const headBase = {
    position: "sticky", top: headTop, zIndex: 3, gridRow: 1,
    display: "flex", alignItems: "flex-end", justifyContent: "center",
    padding: "4px 2px", fontSize: 11, whiteSpace: "nowrap",
    fontWeight: 600, borderRadius: 6, transition: "color 0.1s, background 0.1s",
  };

  return (
    <div>
      {/* 説明バナー */}
      <div style={{
        background: "white", borderRadius: 10, padding: "14px 18px",
        marginBottom: 18, display: "flex", gap: 12, alignItems: "flex-start",
        border: "1px solid var(--line)",
      }}>
        
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>分野マトリクスとは？</div>
          <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.7 }}>
            どの判事がどのトピックで個別意見（反対意見・意見・補足意見）を述べているかを集計したものです。セルの数字は個別意見の件数で、青が濃いほど件数が多くなります。判事ごとの関心の所在が読み取れます。判事名をタップすると詳細、セルの数字をタップするとその判事のそのトピックの意見一覧へ移動します。
          </div>
        </div>
      </div>

      {/* 凡例（表の直上） */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 10, fontSize: 12, color: "#475569" }}>
        <span style={{ fontWeight: 700, marginRight: 4 }}>個別意見の件数</span>
        {MATRIX_LEVELS.map((l) => (
          <span key={l.label} style={{
            minWidth: 30, padding: "1px 6px", textAlign: "center", borderRadius: 4,
            background: l.bg, color: l.color, fontWeight: 700, fontSize: 11,
          }}>{l.label}</span>
        ))}
        <span style={{ marginLeft: 4 }}>件</span>
      </div>

      {rows.length === 0 ? (
        <div style={{
          background: "white", borderRadius: 10, padding: "40px 24px",
          textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)",
        }}>
          現職裁判官の個別意見データを読み込み中です（全判決から集計します）。
        </div>
      ) : (
        <div style={{
          background: "white", borderRadius: 10, padding: "18px 16px",
          border: "1px solid var(--line)",
        }}>
          <div ref={wrapRef} style={wrapStyle}>
          <div ref={tableRef} style={{
            display: "grid",
            gridTemplateColumns: `108px repeat(${topics.length}, minmax(44px, 1fr)) 40px`,
            gap: 3, alignItems: "stretch", minWidth: Math.max(520, 148 + topics.length * 48),
          }}>
            {/* ヘッダー行（固定）。1枚の白い帯を下に敷き、列のすき間から数字が透けないようにする */}
            <div style={{ position: "sticky", top: headTop, zIndex: 2, gridRow: 1, gridColumn: "1 / -1", background: "white", borderBottom: "1px solid var(--line)" }} />
            <div style={{ ...nameCol, top: headTop, zIndex: 4, gridRow: 1, gridColumn: 1, borderBottom: "1px solid var(--line)" }} />
            {topics.map((t, ci) => (
              <div key={t} style={{
                ...headBase, gridColumn: ci + 2,
                color: hover.col === ci ? "#0f172a" : "var(--sub)",
                background: hover.col === ci ? "var(--tag)" : "transparent",
              }}>{TOPIC_SHORT[t] || t}</div>
            ))}
            <div style={{ ...headBase, gridColumn: topics.length + 2, color: "var(--sub)" }}>計</div>

            {/* 判事行 */}
            {rows.map((r) => (
              <RowFragment
                key={r.judge.id}
                r={r}
                topics={topics}
                hover={hover}
                setHover={setHover}
                onJudge={onJudge}
                nameCol={nameCol}
              />
            ))}

            {/* トピック計 */}
            <div style={{ ...nameCol, display: "flex", alignItems: "center", fontSize: 11, color: "var(--sub)", paddingTop: 6 }}>計</div>
            {topics.map((t) => (
              <div key={t} style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 12, fontWeight: 700, color: "var(--sub)", paddingTop: 6,
              }}>{fieldTotals[t]}</div>
            ))}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 12, fontWeight: 700, color: "var(--sub)", paddingTop: 6,
            }}>{grand}</div>
          </div>
          </div>
        </div>
      )}

      <div style={{
        marginTop: 14, padding: "12px 16px", borderRadius: 10,
        background: "var(--panel)", border: "1px solid var(--line)",
        fontSize: 11, color: "#475569", lineHeight: 1.7,
      }}>
        空欄はそのトピックで個別意見がないことを示し、賛成を意味しません。トピックはAI要約の分類（12種）で、未分類は刑事・その他に振り分けています。1件の判例は主たるトピック1つに集計。現職裁判官の全個別意見（全判決データ）から集計しています。
      </div>
    </div>
  );
}

function RowFragment({ r, topics, hover, setHover, onJudge, nameCol }) {
  const { judge, byTopic, total } = r;
  const goDetail = () => onJudge(judge, null);
  return (
    <>
      <div
        onClick={goDetail}
        role="button"
        tabIndex={0}
        onKeyDown={keyActivate(goDetail)}
        style={{
          ...nameCol, display: "flex", flexDirection: "column", justifyContent: "center",
          cursor: "pointer", paddingRight: 6,
        }}
      >
        <span style={{
          fontSize: 13, fontWeight: 700,
          color: hover.row === judge.id ? "#475569" : "#0f172a",
        }}>{judge.name}<span className="go-mark" style={{ fontSize: 9, marginLeft: 4 }}>▶</span></span>
        <span style={{ fontSize: 10, color: "var(--sub)", whiteSpace: "nowrap" }}>{judge.appointed}就任</span>
      </div>
      {topics.map((t, ci) => {
        const v = byTopic[t] || 0;
        const s = matrixCellStyle(v);
        const isActive = hover.row === judge.id && hover.col === ci;
        const go = () => { if (v > 0) onJudge(judge, t); };
        return (
          <div
            key={t}
            onClick={go}
            role={v > 0 ? "button" : undefined}
            tabIndex={v > 0 ? 0 : undefined}
            onKeyDown={v > 0 ? keyActivate(go) : undefined}
            onMouseEnter={() => setHover({ row: judge.id, col: ci })}
            onMouseLeave={() => setHover({ row: null, col: null })}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              height: 34, borderRadius: 6, fontSize: 13,
              background: s.bg, color: s.color,
              outline: isActive ? "2px solid var(--navy)" : "none",
              outlineOffset: -2,
              cursor: v > 0 ? "pointer" : "default",
            }}
          >{v === 0 ? "·" : v}</div>
        );
      })}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        height: 34, fontSize: 13, fontWeight: 700, color: "#0f172a",
      }}>{total}</div>
    </>
  );
}

// =====================
// メイン
// =====================
// 裁判官詳細ページ（v20デザイン準拠）
// 静的データ（JUDGES / NOTABLE_OPINIONS）から集計してUIを表示。
// 本番では judge_index.json を渡して idx を差し替える。
// ============================================================
// 在任タイムライン × 国民審査（timelineタブ）
// ・バー＝任命月〜定年（満70歳＝生年+70の年央で近似。birthYear無しは「今日」まで）
// ・審査済み判定＝「任命後に衆院総選挙があったか」で自動導出（データ追加不要）
// ============================================================
const GENERAL_ELECTIONS = [
  // election=投開票日 / announce=公示日。審査対象＝「公示日より前に任命され、未審査」の裁判官。
  // 次回実施時はここへ1行追加する。
  { election: "2012-12-16", announce: "2012-12-04" },
  { election: "2014-12-14", announce: "2014-12-02" },
  { election: "2017-10-22", announce: "2017-10-10" },
  { election: "2021-10-31", announce: "2021-10-19" },
  { election: "2024-10-27", announce: "2024-10-15" },
  { election: "2026-02-08", announce: "2026-01-27" },
];
const REVIEW_ACCENT = { main: "#334155", bg: "var(--tag)", border: "#94a3b8" }; // 審査待ち（色は付けず濃いグレー）
const localDate = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }; // "YYYY-MM-DD"をローカル日付で解釈（UTCずれ防止）
// 任命日の解釈：appointedSort（数値キー）を第一に、表示文字列を最後の手段に。日精度のDateを返す。
const apptDateOf = (j) => {
  const s = String(j.appointedSort || "");
  let m;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return new Date(+m[1], Math.min(Math.max(+m[2], 1), 12) - 1, Math.max(+m[3], 1)); // YYYYMMDD
  if ((m = s.match(/^(\d{4})(\d{2})$/)))        return new Date(+m[1], Math.min(Math.max(+m[2], 1), 12) - 1, 1); // YYYYMM
  if ((m = s.match(/^(\d{4})[-\/](\d{1,2})(?:[-\/](\d{1,2}))?/))) return new Date(+m[1], +m[2] - 1, m[3] ? +m[3] : 1); // ISO風
  if (/^\d{4}$/.test(s)) return new Date(+s, 6, 1); // 年のみ→年央
  if (/^\d{12,13}$/.test(s)) return new Date(+s); // epoch(ms)
  const d = String(j.appointed || "").match(/(\d{4})年\s*(\d{1,2})月(?:\s*(\d{1,2})日)?/);
  return d ? new Date(+d[1], +d[2] - 1, d[3] ? +d[3] : 1) : null;
};
const dateT = (d) => d.getFullYear() + d.getMonth() / 12 + (d.getDate() - 1) / 372; // 描画用の連続値
// 在任の書き方（v1.0.38）：判事から長官に昇任した人は「最高裁判事就任 ／ 長官就任」を分けて書く。直接長官に任命された人は「長官就任」
const tenureText = (j) => {
  const end = j.termEnd ? ` 〜 ${j.termEnd}退任` : "";
  if (j.chiefDisp && j.chiefSort && j.chiefSort !== j.appointedSort) return `最高裁判事就任 ${j.appointed}　／　長官就任 ${j.chiefDisp}${end}`;
  if (j.chiefDisp && j.chiefSort) return `長官就任 ${j.chiefDisp}${end}`;
  return j.appointed ? `${j.appointed}就任${end}` : end.trim();
};
// 定年（満70歳）の計算：birthDate("YYYY-MM-DD")があれば誕生日ベースの日精度、無ければbirthYear+70の年央近似
const retireInfoOf = (j) => {
  if (j.birthDate && /^\d{4}-\d{1,2}-\d{1,2}$/.test(j.birthDate)) {
    const b = localDate(j.birthDate);
    // 定年退官日＝満70歳に達する日＝70回目の誕生日の前日（年齢計算ニ関スル法律・裁判所法50条）
    const rd = new Date(b.getFullYear() + 70, b.getMonth(), b.getDate() - 1);
    return { retireT: dateT(rd), retireYear: rd.getFullYear(), retireDate: rd, retireDisp: `${rd.getFullYear()}年${rd.getMonth() + 1}月${rd.getDate()}日`, exact: true };
  }
  if (j.birthYear) {
    const ry = j.birthYear + 70;
    return { retireT: ry + 0.5, retireYear: ry, retireDate: null, retireDisp: `${ry}年ごろ`, exact: false };
  }
  return { retireT: null, retireYear: null, retireDate: null, retireDisp: "—", exact: false };
};
// 残り期間「◯年△日」（暦ベースで計算するため閏年も自動対応）
const remainDispOf = (info, now) => {
  if (info.retireDate) {
    const to = info.retireDate;
    if (to <= now) return "定年到達";
    let y = to.getFullYear() - now.getFullYear();
    let anchor = new Date(now.getFullYear() + y, now.getMonth(), now.getDate());
    if (anchor > to) { y -= 1; anchor = new Date(now.getFullYear() + y, now.getMonth(), now.getDate()); }
    const d = Math.round((to - anchor) / 86400000);
    return y > 0 ? `あと${y}年${d}日` : `あと${d}日`;
  }
  if (info.retireT != null) return `あと約${Math.max(0, Math.round(info.retireT - dateT(now)))}年`;
  return "";
};

function TenureTimeline({ judges, onJudge, appData, openCase }) {
  const [hover, setHover] = useState(null);
  const now = new Date();
  const nowT = dateT(now);

  const rows = useMemo(() => {
    return (judges || [])
      .filter((j) => j.status === "active")
      .map((j) => {
        const apptDate = apptDateOf(j);
        const apptT = apptDate ? dateT(apptDate) : null;
        const rinfo = retireInfoOf(j);
        const { retireT, retireYear, retireDisp } = rinfo;
        const remainDisp = remainDispOf(rinfo, now);
        // 審査済み＝「公示日より前に任命」かつ「その総選挙が実施済み」の選挙が存在する
        // ※10年経過後の再審査は、定年70歳との関係で現職に該当者が生じ得ないため未実装
        const reviewed = apptDate != null && GENERAL_ELECTIONS.some((e) => {
          return apptDate < localDate(e.announce) && localDate(e.election) <= now;
        });
        // 判事から長官に昇任した人は、長官就任の位置に印を付ける（v1.0.38）
        const chiefD = j.chiefSort && j.chiefSort !== j.appointedSort ? apptDateOf({ appointedSort: j.chiefSort }) : null;
        const chiefT = chiefD ? dateT(chiefD) : null;
        return { ...j, apptT, chiefT, retireYear, retireT, retireDisp, remainDisp, reviewed };
      })
      .filter((j) => j.apptT != null)
      .sort((a, b) => a.apptT - b.apptT);
  }, [judges, nowT]);

  const { wrapRef, tableRef, fits, wrapStyle, headCell, nameCell, cornerCell } = useStickyTable(rows.length);

  const { minT, maxT, ticks } = useMemo(() => {
    if (!rows.length) return { minT: nowT - 5, maxT: nowT + 5, ticks: [] };
    const min = Math.floor(Math.min(...rows.map((r) => r.apptT)));
    const max = Math.ceil(Math.max(nowT + 1, ...rows.map((r) => r.retireT || nowT))) + 1;
    const tk = [];
    for (let y = min; y <= max; y += 2) tk.push(y);
    return { minT: min, maxT: max, ticks: tk };
  }, [rows, nowT]);

  const pct = (t) => ((t - minT) / (maxT - minT)) * 100;
  const pending = rows.filter((r) => !r.reviewed);
  const activeCount = (judges || []).filter((j) => j.status === "active").length;

  if (!rows.length) {
    return (
      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 16px", fontSize: 13, color: "var(--sub)", lineHeight: 1.8 }}>
        {activeCount > 0
          ? `現職${activeCount}名の任命時期（appointedSort / appointedDisp）を解釈できませんでした。judges.json の該当フィールドの形式をご確認ください。`
          : "裁判官データを読み込み中です…"}
      </div>
    );
  }

  const nextRetire = rows.length ? [...rows].sort((a, b) => (a.retireT || Infinity) - (b.retireT || Infinity))[0] : null;
  const pastElections = GENERAL_ELECTIONS
    .map((e) => ({ ...e, t: dateT(localDate(e.election)), y: localDate(e.election).getFullYear() }))
    .filter((e) => e.t >= minT && e.t <= nowT);
  const NAME_W = 104;

  return (
    <div>
      {/* 国民審査パネル */}
      <div style={{ background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, borderRadius: 10, padding: "14px 16px", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: REVIEW_ACCENT.main }}>
            次の衆議院総選挙で国民審査を受ける裁判官：{pending.length}名
          </span>
          {pending.map((j) => (
            <span key={j.id} onClick={() => onJudge && onJudge(j)} role="button" tabIndex={0} onKeyDown={keyActivate(() => onJudge && onJudge(j))}
              style={{ fontSize: 12, padding: "3px 10px", borderRadius: 999, background: "white", border: `1px solid ${REVIEW_ACCENT.border}`, color: REVIEW_ACCENT.main, cursor: onJudge ? "pointer" : "default", fontWeight: 600 }}>
              {j.name}
            </span>
          ))}
        </div>
        <p style={{ margin: "8px 0 0", fontSize: 11, color: "#475569", lineHeight: 1.7 }}>
          最高裁判所の裁判官は、任命後はじめて行われる衆議院議員総選挙のときに国民審査を受けます（その後は10年を経過するごとの総選挙で再審査）。総選挙の期日は未定です。
        </p>
      </div>

      <ReviewCompare rows={rows} onJudge={onJudge} />

      <ReviewGrid rows={rows} appData={appData} openCase={openCase} onJudge={onJudge} />

      {/* 凡例 */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 10, fontSize: 11, color: "#475569" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 18, height: 8, borderRadius: 999, background: "var(--sub)", display: "inline-block" }} />在任済み
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 18, height: 8, borderRadius: 999, background: "var(--sub)", opacity: 0.25, display: "inline-block" }} />定年までの残り
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 10, height: 10, borderRadius: 999, border: `2px solid ${REVIEW_ACCENT.main}`, display: "inline-block", boxSizing: "border-box" }} />審査待ち
        </span>
      </div>

      {/* タイムライン本体 */}
      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 16px" }}>
        <div ref={wrapRef} style={wrapStyle}>
        <div ref={tableRef} style={{ minWidth: 640 }}>
        {/* 年目盛り（固定）。「今日」の札と、今日の線の続きもここに描く。年の数字は線の上に白地で重ねる */}
        <div style={{ ...headCell, zIndex: 8, display: "flex", height: 38 }}>
          <div style={{ ...cornerCell, width: NAME_W - 14, marginRight: 14, flexShrink: 0 }} />
          <div style={{ position: "relative", flex: 1 }}>
            <div style={{ position: "absolute", top: 16, bottom: 0, left: `${pct(nowT)}%`, width: 2, background: "#334155" }} />
            <span style={{ position: "absolute", top: 2, left: `${pct(nowT)}%`, transform: "translateX(calc(-50% + 1px))", fontSize: 9, fontWeight: 700, lineHeight: 1.4, background: "#334155", color: "white", padding: "1px 6px", borderRadius: 6, whiteSpace: "nowrap" }}>今日</span>
            {ticks.map((y) => (
              <span key={y} style={{ position: "absolute", bottom: 3, left: `${pct(y)}%`, transform: "translateX(-50%)", fontSize: 10, lineHeight: 1.4, padding: "0 1px", background: "white", color: "var(--sub)" }}>{y}</span>
            ))}
          </div>
        </div>

        <div style={{ position: "relative" }}>
          {/* グリッド・選挙マーカー・今日ライン */}
          <div style={{ position: "absolute", top: 0, bottom: 0, left: NAME_W, right: 0, pointerEvents: "none" }}>
            {ticks.map((y) => (
              <div key={y} style={{ position: "absolute", top: 0, bottom: 0, left: `${pct(y)}%`, width: 1, background: "var(--tag)" }} />
            ))}
            {pastElections.map((e) => (
              <div key={e.election} style={{ position: "absolute", top: 0, bottom: 0, left: `${pct(e.t)}%`, width: 1, borderLeft: `1px dashed ${REVIEW_ACCENT.border}` }} />
            ))}
            <div style={{ position: "absolute", top: 0, bottom: 0, left: `${pct(nowT)}%`, width: 2, background: "#334155", zIndex: 5 }} />
          </div>

          {/* 各裁判官の行 */}
          {rows.map((j, idx) => {
            const st = BG_STYLE[j.background] || { dot: "var(--sub)" };
            const startP = pct(j.apptT);
            const endP = pct(j.retireT || nowT);
            const servedP = pct(Math.min(nowT, j.retireT || nowT));
            const isHover = hover === j.id;
            const dim = hover && !isHover ? 0.45 : 1;
            const tipBox = { position: "absolute", zIndex: 20, background: "var(--navy)", color: "white", fontSize: 11, lineHeight: 1.6, padding: "6px 10px", borderRadius: 6, boxShadow: "0 4px 12px rgba(0,0,0,0.25)" };
            const tipOf = `${j.background}出身${j.court && j.court !== "—" ? `・${j.court}` : ""}`;
            const tipFrom = `任命 ${j.appointed}${j.chiefDisp && j.chiefSort !== j.appointedSort ? `（長官 ${j.chiefDisp}）` : ""}`;
            const tipTo = `定年 ${j.retireT ? `${j.retireDisp}（${j.remainDisp}）` : "—"}`;
            const tipWait = !j.reviewed && <span style={{ color: "var(--line-strong)" }}>審査待ち</span>;
            const open = () => onJudge && onJudge(j);
            return (
              <div key={j.id} style={{ display: "flex", alignItems: "center", height: 32 }}
                onMouseEnter={() => setHover(j.id)} onMouseLeave={() => setHover(null)}>
                <div onClick={open} role="button" tabIndex={0} onKeyDown={keyActivate(open)}
                  style={{ ...nameCell, zIndex: 6, width: NAME_W, height: "100%", lineHeight: "32px", paddingRight: 8, textAlign: "right", fontSize: 12, fontWeight: j.court === "長官" ? 700 : 500, color: "#0f172a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flexShrink: 0, cursor: onJudge ? "pointer" : "default" }}>
                  <span style={{ opacity: dim, transition: "opacity .15s" }}>
                  {j.court === "長官" && <span style={{ fontSize: 8, background: "var(--navy)", color: "white", padding: "1px 4px", borderRadius: 6, marginRight: 4, verticalAlign: "middle" }}>長官</span>}
                  {j.name}
                  </span>
                </div>
                {/* ツールチップ（横に流れる画面）。氏名の列のすぐ右に留め、横に流していても見える範囲に収める */}
                {isHover && !fits && (
                  <div style={{ position: "sticky", left: NAME_W + 4, zIndex: 20, width: 0, height: "100%", flexShrink: 0, pointerEvents: "none" }}>
                    <div style={{ ...tipBox, padding: "6px 8px", left: 0, width: "min(240px, calc(100vw - 174px))", ...(idx < 4 ? { top: 30 } : { bottom: 30 }) }}>
                      <b>{j.name}</b><br />{tipOf}<br />{tipFrom}<br />{tipTo}{tipWait && <br />}{tipWait}
                    </div>
                  </div>
                )}
                <div style={{ position: "relative", flex: 1, height: "100%", cursor: "pointer", opacity: dim, transition: "opacity .15s" }}
                  onClick={() => setHover(isHover ? null : j.id)}>
                  {/* 全任期（淡） */}
                  <div style={{ position: "absolute", left: `${startP}%`, width: `${Math.max(endP - startP, 0.5)}%`, top: 11, height: 10, borderRadius: 999, background: st.dot, opacity: isHover ? 0.34 : 0.18, transition: "opacity .15s", borderRight: j.retireT ? "none" : "2px dotted #94a3b8" }} />
                  {/* 在任済み（濃） */}
                  {servedP > startP && (
                    <div style={{ position: "absolute", left: `${startP}%`, width: `${servedP - startP}%`, top: 11, height: 10, borderRadius: 999, background: st.dot, boxShadow: isHover ? `0 0 0 3px color-mix(in srgb, ${st.dot} 20%, transparent)` : "none", transition: "box-shadow .15s" }} />
                  )}
                  {/* 長官就任の印 */}
                  {j.chiefT && (
                    <div title={`長官就任 ${j.chiefDisp}`} style={{ position: "absolute", left: `${pct(j.chiefT)}%`, top: 6, width: 3, height: 20, transform: "translateX(-50%)", background: "var(--navy)", borderRadius: 2, zIndex: 3 }} />
                  )}
                  {/* 審査待ちリング */}
                  {!j.reviewed && (
                    <div title="国民審査 未実施" style={{ position: "absolute", left: `${startP}%`, top: 7, width: 18, height: 18, transform: "translateX(-50%)", borderRadius: 999, border: `2.5px solid ${REVIEW_ACCENT.main}`, background: REVIEW_ACCENT.bg, boxSizing: "border-box", zIndex: 2 }} />
                  )}
                  {/* ツールチップ（横に流れない画面） */}
                  {isHover && fits && (
                    <div style={{ ...tipBox, whiteSpace: "nowrap",
                      ...(startP > 50 ? { right: `${Math.max(0, 100 - startP - 4)}%` } : { left: `${Math.min(startP, 55)}%` }),
                      ...(idx < 2 ? { top: 30 } : { top: -44 }) }}>
                      <b>{j.name}</b>（{tipOf}）<br />{tipFrom}／{tipTo}{tipWait && "　"}{tipWait}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {/* 点線（国民審査があった総選挙）の札。狭い幅で隣と重ならないよう2行に分ける */}
        <div style={{ display: "flex", height: 28 }}>
          <div style={{ ...nameCell, width: NAME_W, flexShrink: 0 }} />
          <div style={{ position: "relative", flex: 1 }}>
            {pastElections.map((e) => (
              <span key={e.election} style={{ position: "absolute", top: 3, left: `${pct(e.t)}%`, transform: "translateX(-50%)", fontSize: 9, lineHeight: 1.3, textAlign: "center", color: REVIEW_ACCENT.main, whiteSpace: "nowrap" }}>審査<br />{e.y}</span>
            ))}
          </div>
        </div>

        </div>
        </div>
        <p style={{ margin: "10px 0 6px", fontSize: 10, color: "var(--sub)", lineHeight: 1.8 }}>
          バーは最高裁判事への任命から定年まで（長官に昇任した人は長官就任の位置に縦線）。濃色＝在任済み・淡色＝今後の任期。最高裁裁判官の定年は法律で全員満70歳と決まっています（裁判所法50条）。「◯年ごろ」表記は生まれ年からの目安です。
          {nextRetire && nextRetire.retireT && <>次の交代見込み：{nextRetire.name}（{nextRetire.retireDisp}）。</>}
          審査済みかどうかは「任命後に総選挙があったか」から自動判定しています。
        </p>
      </div>
    </div>
  );
}

// 現職全員の「判断の記録」を横並びで見る表（在任・国民審査タブ）。
// 国民審査を受ける裁判官を先頭に置き、印を付ける。データは report.json（JudgeReport と共通）。
function ReviewCompare({ rows, onJudge }) {
  const [rep, setRep] = useState(null);
  // スマホは「氏名｜関与｜反対意見」の3列を初期表示にし、行を開くと残りを出す（横スクロールなしで比べられるように。2026-12-05 外部レビュー13）
  const wideTable = useMinWidth(640);
  const [allCols, setAllCols] = useState(false);
  const [open, setOpen] = useState(null);
  useEffect(() => { let alive = true; loadReport().then(d => { if (alive) setRep(d); }); return () => { alive = false; }; }, []);
  const compact = !wideTable && !allCols;
  const { wrapRef, tableRef, wrapStyle, headCell, nameCell, cornerCell } = useStickyTable(`${rep ? 1 : 0}-${compact ? 1 : 0}-${(rows || []).length}`);
  if (!rep || !rep.judges || !rows || !rows.length) return null;
  const list = [...rows].sort((a, b) => (a.reviewed === b.reviewed ? a.apptT - b.apptT : a.reviewed ? 1 : -1));
  const th = { fontSize: 11.5, color: "var(--sub)", fontWeight: 600, padding: "6px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" };
  const td = { fontSize: 13, color: "#0f172a", padding: "8px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  // スマホの全列表示では、固定した氏名の列が画面を占めすぎないよう幅を決め、入らない出身は次の行に送る
  const nameW = wideTable ? {} : { width: 124, minWidth: 124, maxWidth: 124, whiteSpace: "normal" };
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 2 }}>現職裁判官の判断の記録</div>
      <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 10, lineHeight: 1.7 }}>
        裁判所サイトに掲載された判例のうち、各裁判官が関与したものの件数です。「審査」の印は次の国民審査を受ける裁判官。{compact ? "行を押すと内訳と詳しい記録へのリンクが開きます。" : "名前を押すと詳しい記録を見られます。"}
      </div>
      {!wideTable && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
          <button type="button" onClick={() => { setAllCols(v => !v); setOpen(null); }}
            style={{ fontSize: 12, padding: "3px 10px", borderRadius: 999, border: "1px solid var(--line-strong)", background: "white", color: "#334155", cursor: "pointer", fontFamily: "inherit" }}>
            {allCols ? "要約表示に戻す" : "すべての列を表示"}
          </button>
        </div>
      )}
      <div ref={wrapRef} style={wrapStyle}>
      {compact ? (
        <table key="compact" ref={tableRef} style={STICKY_TABLE}>
          <thead>
            <tr>
              <th style={{ ...th, ...cornerCell, textAlign: "left" }}>裁判官</th>
              <th style={{ ...th, ...headCell }}>関与した<br />掲載判例</th><th style={{ ...th, ...headCell }}>反対意見</th><th style={{ ...th, ...headCell, width: 20 }} aria-label="開く" />
            </tr>
          </thead>
          <tbody>
            {list.map(j => {
              const m = rep.judges[j.id];
              const has = m && m.n > 0;
              const isOpen = open === j.id;
              const toggle = () => setOpen(isOpen ? null : j.id);
              const cell = { ...td, borderBottom: isOpen ? "none" : td.borderBottom };
              return (
                <Fragment key={j.id}>
                  <tr onClick={has ? toggle : undefined} role={has ? "button" : undefined} tabIndex={has ? 0 : undefined} onKeyDown={has ? keyActivate(toggle) : undefined} aria-expanded={has ? isOpen : undefined} style={{ cursor: has ? "pointer" : "default" }}>
                    <td style={{ ...cell, textAlign: "left", whiteSpace: "normal" }}>
                      {!j.reviewed && <span title="次の国民審査を受ける" style={{ marginRight: 6, fontSize: 10, fontWeight: 700, color: REVIEW_ACCENT.main, background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, borderRadius: 4, padding: "0 4px", verticalAlign: 1 }}>審査</span>}
                      <span style={{ fontWeight: 700, whiteSpace: "nowrap", marginRight: 6 }}>{j.name}</span>
                      <span style={{ fontSize: 11, color: "var(--sub)", display: "inline-block" }}>{j.background}</span>
                    </td>
                    {has ? (<><td style={cell}>{m.n}</td><td style={cell}>{m.dis}</td></>) : <td style={{ ...cell, color: "var(--sub)", fontSize: 12 }} colSpan={2}>掲載なし</td>}
                    <td style={{ ...cell, color: "var(--sub)", fontSize: 11, paddingLeft: 0 }}>{has ? (isOpen ? "▲" : "▼") : ""}</td>
                  </tr>
                  {isOpen && has && (
                    <tr>
                      <td colSpan={4} style={{ padding: "0 8px 10px", borderBottom: "1px solid var(--line)" }}>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "2px 12px", fontSize: 12.5, color: "#334155", background: "var(--panel)", borderRadius: 6, padding: "8px 10px", fontVariantNumeric: "tabular-nums" }}>
                          <span>個別意見を書いた</span><span>{m.op}件（{pctText(m.op, m.n)}）</span>
                          <span>反対意見</span><span>{m.dis}件</span>
                          <span>意見</span><span>{m.iken}件</span>
                          <span>補足意見</span><span>{m.hosoku}件</span>
                        </div>
                        {onJudge && <a href={buildPath("judge", j.id)} onClick={spaClick(() => onJudge(j))} style={{ display: "inline-block", marginTop: 6, fontSize: 12.5, fontWeight: 700, color: LINK_COLOR }}>{j.name}裁判官の記録を見る ▶</a>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      ) : (
        <table key="all" ref={tableRef} style={{ ...STICKY_TABLE, minWidth: 520 }}>
          <thead>
            <tr>
              <th style={{ ...th, ...cornerCell, textAlign: "left" }}>裁判官</th>
              {["関与", "個別意見を書いた", "反対意見", "意見", "補足意見"].map(h => <th key={h} style={{ ...th, ...headCell }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {list.map(j => {
              const m = rep.judges[j.id];
              const activate = () => onJudge && onJudge(j);
              return (
                <tr key={j.id} onClick={activate} role="button" tabIndex={0} onKeyDown={keyActivate(activate)} style={{ cursor: onJudge ? "pointer" : "default" }}>
                  <td style={{ ...td, ...nameCell, textAlign: "left", ...nameW }}>
                    {!j.reviewed && <span title="次の国民審査を受ける" style={{ marginRight: 6, fontSize: 10, fontWeight: 700, color: REVIEW_ACCENT.main, background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, borderRadius: 4, padding: "0 4px", verticalAlign: 1 }}>審査</span>}
                    <span style={{ fontWeight: 700, whiteSpace: "nowrap", marginRight: 6 }}>{j.name}</span>
                    <span style={{ fontSize: 11, color: "var(--sub)", display: "inline-block" }}>{j.background}</span>
                  </td>
                  {m && m.n > 0 ? (
                    <>
                      <td style={td}>{m.n}</td>
                      <td style={td}>{m.op}<span style={{ fontSize: 11, color: "var(--sub)", marginLeft: 4 }}>{pctText(m.op, m.n)}</span></td>
                      <td style={td}>{m.dis}</td><td style={td}>{m.iken}</td><td style={td}>{m.hosoku}</td>
                    </>
                  ) : (
                    <td style={{ ...td, textAlign: "left", color: "var(--sub)", fontSize: 12 }} colSpan={5}>掲載なし（掲載された判例はまだありません）</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      </div>
      <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.7, marginTop: 8 }}>
        ※ 掲載されるのは最高裁の事件の一部です。就任からの期間が違うため、件数をそのまま比べることはできません。「個別意見を書いた」の割合は、関与した判例に対するものです（現職の平均 {pctText(rep.avg.op, rep.avg.n)}）。件数は判断の記録であり、裁判官の評価ではありません。
      </div>
    </div>
  );
}

// 個人詳細ページ用：その裁判官1名分の在任ミニバー（現職のみ表示）
function TenureMiniBar({ judge }) {
  if (!judge || judge.status !== "active") return null;
  const apptDate = apptDateOf(judge);
  if (!apptDate) return null;
  const now = new Date();
  const nowT = dateT(now);
  const apptT = dateT(apptDate);
  const rinfo = retireInfoOf(judge);
  const { retireT, retireDisp } = rinfo;
  const remainDisp = remainDispOf(rinfo, now);
  const reviewed = GENERAL_ELECTIONS.some((e) => apptDate < localDate(e.announce) && localDate(e.election) <= now);
  const minT = Math.floor(apptT) - 1;
  const maxT = Math.ceil(retireT || nowT + 2) + 1;
  const pct = (t) => ((t - minT) / (maxT - minT)) * 100;
  const st = BG_STYLE[judge.background] || { dot: "var(--sub)" };
  const servedP = pct(Math.min(nowT, retireT || nowT));
  const yearTicks = [];
  for (let y = Math.ceil(minT); y <= Math.floor(maxT); y++) { if (y % 2 === 0) yearTicks.push(y); }
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>在任期間</span>
        {!reviewed && (
          <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 10, background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, color: REVIEW_ACCENT.main }}>次の総選挙で国民審査</span>
        )}
      </div>
      <div style={{ position: "relative", height: 42 }}>
        {/* 2年ごとの補助線＋年ラベル（各ページで縮尺が異なるため目盛りで明示） */}
        {yearTicks.map((y) => (
          <div key={y}>
            <span style={{ position: "absolute", left: `${pct(y)}%`, top: 0, transform: "translateX(-50%)", fontSize: 9, color: "var(--sub)" }}>{y}</span>
            <div style={{ position: "absolute", left: `${pct(y)}%`, top: 13, bottom: 0, width: 1, background: "var(--tag)" }} />
          </div>
        ))}
        <div style={{ position: "absolute", left: `${pct(apptT)}%`, width: `${Math.max(pct(retireT || nowT) - pct(apptT), 0.5)}%`, top: 24, height: 10, borderRadius: 999, background: st.dot, opacity: 0.18, borderRight: retireT ? "none" : "2px dotted #94a3b8" }} />
        {servedP > pct(apptT) && (
          <div style={{ position: "absolute", left: `${pct(apptT)}%`, width: `${servedP - pct(apptT)}%`, top: 24, height: 10, borderRadius: 999, background: st.dot }} />
        )}
        <div style={{ position: "absolute", left: `${pct(nowT)}%`, top: 16, bottom: 0, width: 2, background: "#334155" }} />
        {/* 長官就任（判事から昇任した人。v1.0.38） */}
        {!!judge.chiefSort && judge.chiefSort !== judge.appointedSort && (() => {
          const cd = apptDateOf({ appointedSort: judge.chiefSort });
          if (!cd) return null;
          const ct = dateT(cd);
          return (
            <div title={`長官就任 ${judge.chiefDisp}`} style={{ position: "absolute", left: `${pct(ct)}%`, top: 18, width: 3, height: 22, transform: "translateX(-50%)", background: "var(--navy)", borderRadius: 2 }}>
              <span style={{ position: "absolute", top: -14, left: "50%", transform: "translateX(-50%)", fontSize: 10, fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap", background: "white", padding: "0 2px" }}>長官</span>
            </div>
          );
        })()}
        {!reviewed && (
          <div style={{ position: "absolute", left: `${pct(apptT)}%`, top: 20, width: 18, height: 18, transform: "translateX(-50%)", borderRadius: 999, border: `2.5px solid ${REVIEW_ACCENT.main}`, background: REVIEW_ACCENT.bg, boxSizing: "border-box" }} />
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 11, color: "var(--sub)" }}>
        <span>最高裁判事に任命 <span style={{ whiteSpace: "nowrap" }}>{judge.appointed}</span>{judge.chiefDisp && judge.chiefSort !== judge.appointedSort && <>　<span style={{ whiteSpace: "nowrap" }}>長官就任 {judge.chiefDisp}</span></>}</span>
        <span>{retireT ? <><span style={{ whiteSpace: "nowrap" }}>定年 {retireDisp}</span><wbr /><span style={{ whiteSpace: "nowrap" }}>（{remainDisp}）</span></> : "定年 —"}</span>
      </div>
    </div>
  );
}

// =====================
// 判断の記録（現職裁判官の集計）
// データはビルド時生成の app-data/report.json（scripts/gen-report.mjs）。
// 取得できない・関与0件のときは何も描画しない。
// =====================
let reportPromise = null;
const loadReport = () => {
  if (!reportPromise) reportPromise = fetch(`${DATA_BASE}/report.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return reportPromise;
};
// =====================
// 裁判官ごとの立場（判例ページの図・裁判官ページの関与判例・判断の早見表）
// 立場の記号は scripts/gen-judge-cases.mjs と同じ。h（補足意見）と i（意見）は多数側として数える。
// =====================
const POS_STYLE = {
  m: { label: "多数意見", short: "多", ...TYPE_COLOR.maj },
  h: { label: "補足意見", short: "補", ...TYPE_COLOR.con },
  i: { label: "意見", short: "意", ...TYPE_COLOR.opi },
  d: { label: "反対意見", short: "反", ...TYPE_COLOR.dis },
};
const POS_RANK = { m: 0, h: 1, i: 2, d: 3 };
const posOfType = (t) => { t = String(t || ""); return t.includes("反対") ? "d" : t.includes("補足") ? "h" : "i"; };
// 判例データ（シャードの1件）から、裁判体の各裁判官の立場を出す。裁判体の読み取りが無い判例は空配列
function casePositions(data) {
  if (!data || !(data.panel || []).length) return [];
  const list = data.panel.map(p => ({ name: p.name, judgeId: p.judgeId, presiding: !!p.presiding, pos: "m" }));
  const find = (name, judgeId) => list.find(e => (judgeId && e.judgeId === judgeId) || normJ(e.name) === normJ(name));
  const put = (name, judgeId, k) => {
    let e = find(name, judgeId);
    if (!e) { e = { name, judgeId, presiding: false, pos: "m" }; list.push(e); } // 裁判体の読み取り漏れ
    if (POS_RANK[k] > POS_RANK[e.pos]) e.pos = k;
  };
  for (const op of data.individualOpinions || []) {
    const authors = (op.judges && op.judges.length) ? op.judges : [{ name: op.judge, judgeId: op.judgeId }];
    for (const a of authors) put(a.name, a.judgeId, posOfType(op.opinionType));
  }
  for (const c of data.concurrences || []) put(c.judge, null, posOfType(c.opinionType));
  return list;
}
let judgeCasesPromise = null;
const loadJudgeCases = () => {
  if (!judgeCasesPromise) judgeCasesPromise = fetch(`${DATA_BASE}/judge_cases.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return judgeCasesPromise;
};
function useJudgeCases() {
  const [d, setD] = useState(null);
  useEffect(() => { let alive = true; loadJudgeCases().then(x => { if (alive) setD(x); }); return () => { alive = false; }; }, []);
  return d;
}
const voteText = (v) => (v && v[1] > 0 ? `${v[0]}対${v[1]}` : "全員一致");
// 判例の見出し（問い）のそばに書くとき。問いへの人数 iv が結論への賛否と違う判例は「反対意見3人」と書く（benchLabel と同じ考え方）
const voteTextNear = (v, c) => (c && c.iv != null && v && v[1] > 0 && c.iv !== voteText(v) ? `反対意見${v[1]}人` : voteText(v));

// 判例ページ：裁判官の判断（多数意見と反対意見の人数を1人1マスで見せる）
// 判例ページの文字の段階（2026-12-05）。意味ごとに大きさを揃える
//   見出し H=16 太字 ／ 問い Q=14 太字 ／ 答え 20（問いごと）・18（最高裁の答え） ／ 本文 B=14.5 ／ 補足・注記 N=12
const CS = {
  head: { fontSize: 16, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 },
  q: { fontSize: 14, fontWeight: 700, color: "#334155", lineHeight: 1.55 },
  body: { fontSize: 16, color: "#334155", lineHeight: 1.75 }, // 本文16px・行間1.75（v1.0.38 改善指示書「文字と余白」）
  note: { fontSize: 12, color: "var(--sub)", lineHeight: 1.7 },
};

// 争点ごとの答えと人数（data.issues。判決原文で人数を確かめて手で入れたものだけ。2026-12-05 外部レビュー01/06）
// 「10対5」が何についての人数かを、問いごとに直接書く。1人1マスの帯は立場の数だけ（意見の種類は下の「裁判官の判断」で）
const ISSUE_COLORS = ["#1f4f6e", "#b4572e", "#7c8a99"];
// 1人＝1つの丸。側ごとに色（濃い青・オレンジ・灰）と模様（塗り・白抜き・半分）を変え、人数と立場は文字でも書く（v1.0.38）
const SIDE_MARK = ["fill", "ring", "half"];
function VoteDot({ k = 0, size = 12, color, title, style }) {
  const c = color || ISSUE_COLORS[k] || "#334155";
  const m = SIDE_MARK[k] || "fill";
  const base = { display: "inline-block", width: size, height: size, borderRadius: "50%", boxSizing: "border-box", flexShrink: 0, verticalAlign: "-0.1em", ...style };
  if (m === "ring") return <span title={title} aria-hidden={title ? undefined : "true"} style={{ ...base, border: `${size >= 12 ? 2.5 : 2}px solid ${c}`, background: "white" }} />;
  if (m === "half") return <span title={title} aria-hidden={title ? undefined : "true"} style={{ ...base, border: `2px solid ${c}`, background: `linear-gradient(90deg, ${c} 50%, white 50%)` }} />;
  return <span title={title} aria-hidden={title ? undefined : "true"} style={{ ...base, background: c }} />;
}
// 問いごとの立場の書き方。「全員一致」は「違憲 15人（全員）」のように、何に一致したかを書く
const splitText = (split) => {
  const sum = split.reduce((a, x) => a + (x.n || 0), 0);
  return split.length === 1 ? `${split[0].label} ${sum}人（全員）` : split.map(x => `${x.label} ${x.n}人`).join("／");
};
// 個別意見を書いた人の、問いごとの立場（names に名前があればその側、無ければ名前の付いていない側＝多数）
const issueStances = (names, issues, labels) => (issues || []).map((it, i) => {
  const split = it.split || [];
  const nm = (names || []).map(normJ);
  let k = split.findIndex(x => (x.names || []).some(n => nm.includes(normJ(n))));
  if (k < 0) {
    const open = split.map((x, j) => (x.names && x.names.length ? -1 : j)).filter(j => j >= 0);
    if (open.length === 1) k = open[0];
  }
  if (split.length === 1) k = 0;
  return k >= 0 ? { label: (labels && labels[i]) || `問い${i + 1}`, side: split[k].label, k } : null;
}).filter(Boolean);
function IssueVotes({ issues, total, wide }) {
  if (!Array.isArray(issues) || !issues.length) return null;
  const n = total || (issues[0].split || []).reduce((a, x) => a + (x.n || 0), 0);
  const two = wide && issues.length > 1;
  return (
    <section aria-labelledby="issues-head" style={{ marginBottom: 20, padding: wide ? "16px 22px 12px" : "14px 16px 10px", borderRadius: 10, background: "white", border: "1.5px solid var(--navy)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "2px 12px" }}>
        <h2 id="issues-head" style={{ ...CS.head, fontSize: 17, margin: 0 }}><HeadIcon name="scale" />{issues.length > 1 ? `${n}人の判断を${issues.length}つの問いで見る` : `最高裁の答えと人数`}</h2>
        <span style={{ ...CS.note, fontSize: 12 }}>丸1つが裁判官1人。人数は判決原文で確認</span>
      </div>
      {issues.length > 1 && <div style={{ ...CS.note, marginTop: 2 }}>問いごとに意見の分かれ方が違います。人数はそれぞれの問いへの答えです。</div>}
      <div style={{ display: "grid", gridTemplateColumns: two ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)", columnGap: 28 }}>
        {issues.map((it, i) => {
          const split = it.split || [];
          const one = split.length === 1;
          return (
            <div key={i} style={{ padding: "12px 0 8px", borderTop: "1px solid var(--line)", marginTop: 10 }}>
              {issues.length > 1 && <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)" }}>問い{i + 1}</div>}
              <div style={CS.q}>{it.q}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#0f172a", lineHeight: 1.4, margin: "4px 0 8px" }}>{it.a}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }} role="img" aria-label={splitText(split)}>
                {split.flatMap((x, k) => Array.from({ length: x.n || 0 }, (_, m) => <VoteDot key={`${k}-${m}`} k={k} size={14} />))}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 16px", fontSize: 14, fontWeight: 700, marginTop: 6 }}>
                {one
                  ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: ISSUE_COLORS[0] }}><VoteDot k={0} size={11} />{split[0].label} {split[0].n}人（全員）</span>
                  : split.map((x, k) => (
                    <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: ISSUE_COLORS[k] || "#334155" }}><VoteDot k={k} size={11} />{x.label} {x.n}人</span>
                  ))}
              </div>
              {split.filter(x => x.names && x.names.length).map((x, k) => (
                <div key={k} style={{ ...CS.note, marginTop: 4 }}>{x.label}：{x.names.join("、")}</div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function VoteBreakdown({ data, resolve, onOpenJudge }) {
  const list = casePositions(data);
  if (!list.length) return null;
  const maj = list.filter(e => e.pos !== "d");
  const dis = list.filter(e => e.pos === "d");
  const hasSub = maj.some(e => e.pos !== "m");
  // 「問いごとの答えと人数」があるページでは人数はそちらに任せ、ここは「誰が何を書いたか」だけにする（人数と色帯を二重に見せない）
  const writersOnly = Array.isArray(data.issues) && data.issues.length > 0;
  const chip = (e, i) => {
    const jd = resolve(e.name);
    const go = () => { if (jd && onOpenJudge) onOpenJudge(jd); };
    const st = POS_STYLE[e.pos];
    const can = !!(jd && onOpenJudge);
    return (
      <span key={i} onClick={can ? go : undefined} role={can ? "button" : undefined} tabIndex={can ? 0 : undefined} onKeyDown={can ? keyActivate(go) : undefined}
        style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, padding: "4px 10px", borderRadius: 999, background: "white", border: "1px solid var(--line)", color: "#0f172a", cursor: can ? "pointer" : "default" }}>
        {e.name}{e.presiding ? <span style={{ fontSize: 10.5, color: "var(--sub)" }}>裁判長</span> : null}
        {e.pos !== "m" && (e.pos !== "d" || writersOnly) && <span style={{ fontSize: 10.5, fontWeight: 700, padding: "0 6px", borderRadius: 999, background: st.bg, color: st.text }}>{st.label}</span>}
        {can && <span className="go-mark" style={{ fontSize: 9 }}>▶</span>}
      </span>
    );
  };
  const group = (label, items, color) => items.length > 0 && (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color, marginBottom: 6 }}>{label}（{items.length}人）</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{items.map(chip)}</div>
    </div>
  );
  if (writersOnly) {
    const writers = [...list].filter(e => e.pos !== "m").sort((a, b) => POS_RANK[a.pos] - POS_RANK[b.pos]);
    const others = list.filter(e => e.pos === "m");
    return (
      <div style={{ marginBottom: 16, padding: "14px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "white" }}>
        <h2 style={{ ...CS.head, margin: "0 0 8px" }}><HeadIcon name="users" />個別意見を書いた裁判官</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{writers.map(chip)}</div>
        {others.length > 0 && (
          <div style={{ ...CS.note, marginTop: 10 }}>
            このほかの裁判官（多数意見に加わり、個別意見は書いていない）：{others.map(e => e.name).join("、")}
          </div>
        )}
        <div style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7, marginTop: 8 }}>
          補足意見は多数意見に考えを付け足したもの、意見は結論は同じで理由が異なるもの、反対意見は結論に反対するものです。それぞれの問いでどちらの考えだったかは、上の人数の図と、各意見の「この問いへの立場」をご覧ください。
        </div>
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 16, padding: "14px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "white" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <h2 style={{ ...CS.head, margin: 0 }}><HeadIcon name="users" />裁判官の判断<span style={{ fontSize: 12, fontWeight: 400, color: "var(--sub)", marginLeft: 6 }}>（事件の結論について）</span></h2>
        <span style={{ fontSize: 14, fontWeight: 700, color: dis.length ? TYPE_COLOR.dis.text : "#334155" }}>
          {dis.length ? `${maj.length}対${dis.length}で判断が分かれた` : `${list.length}人全員が同じ結論`}
        </span>
      </div>
      {/* 1人1マス。意見の種類ごとに並べ替えて色分けする（色は全ページ共通の4色） */}
      <div style={{ display: "flex", gap: 3 }} aria-hidden="true">
        {[...maj].sort((a, b) => POS_RANK[a.pos] - POS_RANK[b.pos]).concat(dis).map((e, i) => (
          <div key={i} title={`${e.name}：${POS_STYLE[e.pos].label}`} style={{ flex: 1, height: 14, borderRadius: 3, background: POS_STYLE[e.pos].bar }} />
        ))}
      </div>
      {list.some(e => e.pos !== "m") && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", fontSize: 11.5, color: "#475569", marginTop: 6 }}>
          <span style={{ fontWeight: 700 }}>書いた意見の種類：</span>
          {["m", "h", "i", "d"].filter(k => list.some(e => e.pos === k)).map(k => (
            <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: POS_STYLE[k].bar }} />{k === "m" ? "多数意見のみ" : POS_STYLE[k].label}
            </span>
          ))}
        </div>
      )}
      {group(dis.length ? "多数意見" : "裁判体", maj, "#334155")}
      {group("反対意見", dis, TYPE_COLOR.dis.text)}
      {hasSub && (
        <div style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7, marginTop: 10 }}>
          補足意見は多数意見に加わったうえで考えを付け足したもの、意見は結論は同じで理由が異なるものです。どちらも多数意見の側に数えています。
        </div>
      )}
    </div>
  );
}

// 裁判官ページ：関与した判例の一覧（立場つき・絞り込み）。現職のみ（judge_cases.json）
// 「判断の記録」の件数から絞り込むときのキー: "all" | "split" | "op" | "d" | "f:<分野>:<n|d|i|h>"
const CASE_KIND_LABEL = { n: "関与", d: "反対意見", i: "意見", h: "補足意見" };
function JudgeCaseList({ judge, appData, openCase, filter: filterIn, setFilter: setFilterIn, listRef }) {
  const jc = useJudgeCases();
  const [filterOwn, setFilterOwn] = useState("all");
  const filter = filterIn != null ? filterIn : filterOwn;
  const setFilter = setFilterIn || setFilterOwn;
  const [limit, setLimit] = useState(20);
  useEffect(() => { setLimit(20); }, [filter]);
  const byId = (appData && appData.casesById) || new Map();
  const items = useMemo(() => {
    if (!jc || !jc.cases) return [];
    return Object.entries(jc.cases)
      .filter(([, c]) => c.p && c.p[judge.id])
      .map(([id, c]) => ({ id, pos: c.p[judge.id], conc: !!(c.c && c.c.includes(judge.id)), v: c.v, meta: byId.get(id) }))
      .sort((a, b) => ((b.meta && b.meta.sd) || 0) - ((a.meta && a.meta.sd) || 0));
  }, [jc, judge.id, byId]);
  if (!items.length) return null;
  const count = { m: 0, h: 0, i: 0, d: 0 };
  items.forEach(x => { count[x.pos]++; });
  const concN = items.filter(x => x.conc).length;
  // 同調（自分では書かず、他の裁判官の意見に加わっただけ）は「個別意見を書いた」に入れない（判断の記録の件数と合わせる）
  const wrote = x => x.pos !== "m" && !x.conc;
  const FILTERS = [
    ["all", "すべて", () => true],
    ["split", "判断が分かれた", x => x.v[1] > 0],
    ["d", "反対意見を書いた", x => x.pos === "d" && !x.conc],
    ["op", "個別意見を書いた", wrote],
  ];
  // 分野×種類（判断の記録の表から）
  const fm = /^f:(.+):([ndih])$/.exec(filter);
  if (fm) {
    const [, fld, kd] = fm;
    FILTERS.push([filter, `${fld}・${CASE_KIND_LABEL[kd]}`, x => x.meta && x.meta.field === fld && (kd === "n" || (x.pos === kd && !x.conc))]);
  }
  const fn = (FILTERS.find(f => f[0] === filter) || FILTERS[0])[2];
  const shown = items.filter(fn);
  const chipBase = { fontSize: 12, padding: "5px 11px", borderRadius: 999, border: "1px solid var(--line)", background: "white", color: "#475569", cursor: "pointer", fontFamily: "inherit" };
  return (
    <div ref={listRef} style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16, scrollMarginTop: 72 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 2 }}>関与した判例（{items.length}件）</div>
      <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 12 }}>裁判所サイトに掲載された判例のうち、この裁判官が裁判体に入っていたものです（新しい順）。</div>

      {/* 立場の内訳（100%の横棒） */}
      <div style={{ display: "flex", height: 14, borderRadius: 4, overflow: "hidden", background: "var(--tag)" }} aria-hidden="true">
        {["m", "h", "i", "d"].filter(k => count[k] > 0).map(k => (
          <div key={k} style={{ width: `${count[k] / items.length * 100}%`, background: POS_STYLE[k].bar }} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12, color: "#475569", margin: "6px 0 12px" }}>
        {["m", "h", "i", "d"].map(k => (
          <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, display: "inline-block", background: POS_STYLE[k].bar }} />
            {k === "m" ? "多数意見のみ" : POS_STYLE[k].label} {count[k]}件{k === "h" && concN > 0 ? `（うち同調 ${concN}件）` : ""}
          </span>
        ))}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {FILTERS.map(([k, label, f]) => {
          const n = items.filter(f).length;
          if (k !== "all" && !n) return null;
          const on = filter === k;
          return (
            <button key={k} type="button" onClick={() => { setFilter(k); setLimit(20); }} aria-pressed={on}
              style={{ ...chipBase, ...(on ? { background: "var(--navy)", color: "white", border: "1px solid var(--navy)", fontWeight: 700 } : {}) }}>
              {label} {n}
            </button>
          );
        })}
      </div>

      {shown.slice(0, limit).map(x => {
        const c = x.meta;
        const st = POS_STYLE[x.pos];
        const open = () => openCase && openCase(x.id);
        return (
          <div key={x.id} onClick={open} role="button" tabIndex={0} onKeyDown={keyActivate(open)}
            style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 0", borderTop: "1px solid var(--tag)", cursor: "pointer" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11.5, color: "var(--sub)", marginBottom: 2 }}>
                {c ? `${c.date}・${c.div}` : ""}{x.v[1] > 0 ? `・${voteTextNear(x.v, c)}` : ""}
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>
                {c ? (c.q || nameWithAlias(c.name, x.id)) : `判例 ${x.id}`}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span>
              </div>
            </div>
            <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: st.bg, color: st.text, border: `1px solid ${st.border}`, whiteSpace: "nowrap" }}>{x.conc ? `${st.label}に同調` : st.label}</span>
          </div>
        );
      })}
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(l => l + 30)} style={{ ...chipBase, display: "block", width: "100%", marginTop: 8, fontWeight: 700 }}>
          もっと見る（残り{shown.length - limit}件）
        </button>
      )}
      <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.7, marginTop: 10 }}>
        ※ 最高裁の事件の大半は掲載されないため、ここにあるのは一部です。立場は判決文の個別意見の記載から機械的に判定しています。
      </div>
    </div>
  );
}

function ReviewGrid({ rows, appData, openCase, onJudge }) {
  const jc = useJudgeCases();
  const [mode, setMode] = useState("all"); // all | active（現職が反対） | big（大法廷）
  const [cols, setCols] = useState("all"); // all（現職全員の列）| review（次の審査対象者の列だけ。スマホで横に流さず見られる。外部レビュー11）
  const [hover, setHover] = useState(null); // { r: 判例ID, c: 裁判官ID }（マウス操作の端末だけ）
  const canHover = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(hover: hover)").matches;
  const byId = (appData && appData.casesById) || new Map();
  const all = useMemo(() => {
    if (!jc || !jc.cases) return [];
    return Object.entries(jc.cases)
      .filter(([, c]) => c.v && c.v[1] > 0)
      .map(([id, c]) => ({ id, ...c, meta: byId.get(id) }))
      .sort((a, b) => ((b.meta && b.meta.sd) || 0) - ((a.meta && a.meta.sd) || 0));
  }, [jc, byId]);
  const { wrapRef, tableRef, headTop, wrapStyle } = useStickyTable(`${all.length}-${cols}`);
  if (!all.length || !rows || !rows.length) return null;
  const MODES = [
    ["all", "すべて", () => true],
    ["active", "現職が反対", x => Object.values(x.p).includes("d")],
    ["big", "大法廷", x => x.meta && x.meta.div === "大法廷"],
  ];
  const list = all.filter((MODES.find(m => m[0] === mode) || MODES[0])[2]);
  const targets = rows.filter(j => !j.reviewed);
  const showRows = cols === "review" && targets.length ? targets : rows;
  // 対象者だけの表示では、対象者のだれかが加わった判例だけを並べる
  const showList = showRows === rows ? list : list.filter(x => showRows.some(j => x.p[j.id]));
  const surname = (n) => String(n || "").split(/[\s　]/)[0];
  const CELL = 36, BOX = 26;
  const LABEL_W = "clamp(140px, 22vw, 230px)";
  const HL = "var(--tag)", HL2 = "var(--line)"; // マウスが載った行・列／その交点
  const bgOf = (r, c) => {
    if (!hover) return "white";
    const hr = r != null && hover.r === r, hc = c != null && hover.c === c;
    return hr && hc ? HL2 : (hr || hc) ? HL : "white";
  };
  const enter = (r, c) => canHover ? () => setHover({ r, c }) : undefined;
  const thBase = { position: "sticky", top: headTop, zIndex: 2, borderBottom: "1px solid var(--line)" };
  const disCount = (jid) => list.filter(x => x.p[jid] === "d").length;
  const inCount = (jid) => list.filter(x => x.p[jid]).length;
  const chipBase = { fontSize: 12, padding: "5px 11px", borderRadius: 999, border: "1px solid var(--line)", background: "white", color: "#475569", cursor: "pointer", fontFamily: "inherit" };
  const box = (k) => (
    <span style={{ width: BOX, height: BOX, borderRadius: 4, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, background: POS_STYLE[k].bg, color: POS_STYLE[k].text, border: `1px solid ${POS_STYLE[k].border}`, boxSizing: "border-box" }}>{POS_STYLE[k].short}</span>
  );
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 2 }}>判断の早見表</div>
      <div style={{ fontSize: 12.5, color: "#475569", marginBottom: 12, lineHeight: 1.7 }}>
        反対意見が付いた（判断が分かれた）判例で、現職の裁判官がどちらの側に立ったかの一覧です。
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {MODES.map(([v, label, f]) => (
          <button key={v} type="button" onClick={() => setMode(v)} aria-pressed={mode === v}
            style={{ ...chipBase, ...(mode === v ? { background: "var(--navy)", color: "white", border: "1px solid var(--navy)", fontWeight: 700 } : {}) }}>{label} {all.filter(f).length}</button>
        ))}
      </div>
      {targets.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 12, color: "#475569", marginRight: 2 }}>表示する裁判官：</span>
          {[["all", `現職全員（${rows.length}人）`], ["review", `次の審査対象者だけ（${targets.length}人）`]].map(([v, label]) => (
            <button key={v} type="button" onClick={() => setCols(v)} aria-pressed={cols === v}
              style={{ ...chipBase, ...(cols === v ? { background: "var(--navy)", color: "white", border: "1px solid var(--navy)", fontWeight: 700 } : {}) }}>{label}</button>
          ))}
        </div>
      )}
      {showRows !== rows && (
        <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 12.5, color: "#334155", lineHeight: 1.8 }}>
          {targets.map(j => {
            const n = inCount(j.id), d = disCount(j.id);
            return (
              <div key={j.id}>
                <b>{j.name}</b>：{n === 0
                  ? "判断が分かれた判例に加わった例はまだありません（掲載なし）"
                  : `判断が分かれた判例 ${n}件に加わり、うち反対意見 ${d}件${d === 0 ? "（反対意見なし）" : ""}`}
              </div>
            );
          })}
        </div>
      )}
      {showList.length > 0 && (
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: "#475569", marginBottom: 12 }}>
        {["m", "h", "i", "d"].map(k => (
          <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>{box(k)}{POS_STYLE[k].label}</span>
        ))}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "var(--line-strong)" }}>・</span>加わっていない</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ fontSize: 10, fontWeight: 700, color: REVIEW_ACCENT.main, background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, borderRadius: 4, padding: "0 5px" }}>審査</span>次の国民審査の対象</span>
      </div>
      )}
      {showList.length > 0 && (
      <div ref={wrapRef} onMouseLeave={canHover ? () => setHover(null) : undefined}
        style={wrapStyle}>
        <table ref={tableRef} style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%" }}>
          <thead>
            <tr>
              <th style={{ ...thBase, left: 0, zIndex: 3, background: "white", width: LABEL_W, minWidth: LABEL_W, textAlign: "left", fontSize: 11.5, color: "var(--sub)", fontWeight: 600, verticalAlign: "bottom", padding: "0 10px 8px 0" }}>判例（新しい順）</th>
              {showRows.map(j => (
                <th key={j.id} onClick={() => onJudge && onJudge(j)} onMouseEnter={enter(null, j.id)} title={`${j.name}（押すと裁判官ページへ）`}
                  style={{ ...thBase, background: bgOf(null, j.id), minWidth: CELL, padding: "6px 2px 8px", verticalAlign: "bottom", cursor: onJudge ? "pointer" : "default", whiteSpace: "nowrap" }}>
                  {!j.reviewed && <div style={{ fontSize: 9.5, fontWeight: 700, color: REVIEW_ACCENT.main, background: REVIEW_ACCENT.bg, border: `1px solid ${REVIEW_ACCENT.border}`, borderRadius: 4, padding: "0 4px", margin: "0 auto 3px", width: "fit-content" }}>審査</div>}
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>{surname(j.name)}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {showList.map(x => {
              const c = x.meta;
              const open = () => openCase && openCase(x.id);
              return (
                <tr key={x.id}>
                  <td onClick={open} role="button" tabIndex={0} onKeyDown={keyActivate(open)} onMouseEnter={enter(x.id, null)}
                    style={{ position: "sticky", left: 0, zIndex: 1, background: bgOf(x.id, null), width: LABEL_W, minWidth: LABEL_W, maxWidth: LABEL_W, padding: "8px 10px 8px 0", borderBottom: "1px solid var(--tag)", cursor: "pointer", verticalAlign: "middle" }}>
                    <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 2 }}>
                      {c ? c.date : ""}<span style={{ marginLeft: 6, fontWeight: 700, color: "#334155" }}>{voteTextNear(x.v, c)}</span>
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>
                      {c ? (c.q || nameWithAlias(c.name, x.id)) : `判例 ${x.id}`}<span className="go-mark" style={{ fontSize: 9, marginLeft: 4 }}>▶</span>
                    </div>
                  </td>
                  {showRows.map(j => {
                    const k = x.p[j.id];
                    return (
                      <td key={j.id} onMouseEnter={enter(x.id, j.id)} title={k ? `${j.name}：${POS_STYLE[k].label}` : `${j.name}：この判例に加わっていない`}
                        style={{ padding: "4px 2px", borderBottom: "1px solid var(--tag)", textAlign: "center", verticalAlign: "middle", background: bgOf(x.id, j.id) }}>
                        {k ? box(k) : <span style={{ color: "var(--line-strong)", fontSize: 11 }}>・</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            <tr>
              <td style={{ position: "sticky", left: 0, zIndex: 1, background: "white", fontSize: 11.5, fontWeight: 700, color: "#475569", padding: "10px 10px 0 0", lineHeight: 1.5 }}>反対した数<br /><span style={{ fontWeight: 400, color: "var(--sub)" }}>（加わった数）</span></td>
              {showRows.map(j => (
                <td key={j.id} onMouseEnter={enter(null, j.id)} style={{ textAlign: "center", fontSize: 12, color: "#475569", padding: "10px 0 0", lineHeight: 1.5, fontVariantNumeric: "tabular-nums", verticalAlign: "top", background: bgOf(null, j.id) }}>
                  <b style={{ color: disCount(j.id) ? TYPE_COLOR.dis.text : "#94a3b8" }}>{disCount(j.id)}</b><br /><span style={{ color: "var(--sub)" }}>({inCount(j.id)})</span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      )}
      <div style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7, marginTop: 12 }}>
        ※ 補足意見は多数意見に加わったうえで考えを付け足したもの、意見は結論は同じで理由が異なるもので、どちらも多数意見の側です。名前を押すと裁判官ページ、判例名を押すと判例ページへ移ります。裁判所サイトに掲載された判例のみで、立場は判決文の記載から機械的に判定しています。判断の記録であり、裁判官の評価や国民審査での投票をすすめるものではありません。
      </div>
    </div>
  );
}

// 下級審の判決（build_lower_courts.py が生成。最高裁の判例ID → 下級審判決の配列）
let lowerCourtsPromise = null;
const loadLowerCourts = () => {
  if (!lowerCourtsPromise) lowerCourtsPromise = fetch(`${DATA_BASE}/lower_courts.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return lowerCourtsPromise;
};
const COURTS_HANREI = "https://www.courts.go.jp";
// 一覧で「下級審掲載」を出すための判定用。読み込み前は null。
function useLowerCourts() {
  const [map, setMap] = useState(null);
  useEffect(() => {
    let alive = true;
    loadLowerCourts().then(d => { if (alive) setMap(d || {}); });
    return () => { alive = false; };
  }, []);
  return map;
}
// 判例カードの右端に出す、掲載している下級審の段階（地裁・高裁）。
// 結果や個別意見のラベルと混ざらないよう、枠なしの丸と文字で示す。塗りつぶし＝掲載あり。
const LowerStages = ({ items }) => {
  const has = (re) => (items || []).some(it => re.test(it.court || ""));
  const stages = [["地裁", has(/地方裁判所|家庭裁判所|簡易裁判所/)], ["高裁", has(/高等裁判所/)]];
  return (
    <span title="このサイトに地裁・高裁の判決も掲載しています" style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: "#475569", whiteSpace: "nowrap" }}>
      <span style={{ marginRight: 2 }}>下級審掲載</span>
      {stages.map(([label, on], i) => (
        <span key={label} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {i > 0 && <span style={{ width: 10, height: 1, background: "var(--line-strong)" }} />}
          <span style={{ width: 8, height: 8, borderRadius: "50%", boxSizing: "border-box", background: on ? "#334155" : "transparent", border: on ? "none" : "1.5px solid var(--line-strong)" }} />
          <span style={{ color: on ? "#334155" : "var(--sub)" }}>{label}</span>
        </span>
      ))}
    </span>
  );
};

function LowerCourts({ id }) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    setItems(null);
    loadLowerCourts().then(d => { if (alive) setItems((d && d[id]) || null); });
    return () => { alive = false; };
  }, [id]);
  if (!items || items.length === 0) return null;
  return (
    <div style={{ marginTop: 20 }}>
      <h2 style={{ ...CS.head, margin: "0 0 8px" }}><HeadIcon name="layers" />この事件の下級審の判決</h2>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {items.map((it, i) => (
          <div key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 14px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--panel)" }}>
            <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 6, background: "var(--navy)", color: "white" }}>{it.role}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>{it.court}　{it.date}</div>
              <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.6 }}>{it.caseNumber}{it.caseName ? `　${it.caseName}` : ""}</div>
              {it.outcome && <div style={{ display: "inline-block", marginTop: 6, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: "white", border: "1px solid var(--line-strong)", color: "#334155" }}>{it.outcome}</div>}
              {it.claim && (
                <div style={{ marginTop: 8, fontSize: 13, color: "#334155", lineHeight: 1.75 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--sub)", marginRight: 6 }}>訴え</span>{it.claim}
                </div>
              )}
              {it.ruling && (
                <div style={{ marginTop: 4, fontSize: 13, color: "#334155", lineHeight: 1.75 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--sub)", marginRight: 6 }}>判断</span>{it.ruling}
                </div>
              )}
              <div style={{ display: "flex", gap: 14, marginTop: 4, fontSize: 12 }}>
                <a href={`${COURTS_HANREI}/assets/hanrei/hanrei-pdf-${it.id}.pdf`} target="_blank" rel="noopener noreferrer" style={{ color: LINK_COLOR }}>判決全文（PDF）</a>
                <a href={`${COURTS_HANREI}/hanrei/${it.id}/detail${it.dt}/index.html`} target="_blank" rel="noopener noreferrer" style={{ color: LINK_COLOR }}>裁判所サイト</a>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 6, fontSize: 11, color: "var(--sub)", lineHeight: 1.7 }}>裁判所サイトに掲載されている判決だけを表示しています。{items.some(it => it.claim || it.ruling) ? "「訴え」「判断」はClaudeによる要約です。" : ""}</div>
    </div>
  );
}

// X上の反応量（x_counts.py が生成。判例ID → 判決日前後の日別投稿件数）
let xReactionPromise = null;
const loadXReaction = () => {
  if (!xReactionPromise) xReactionPromise = fetch(`${DATA_BASE}/x_reaction.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return xReactionPromise;
};
const X_BAR = "#94a3b8";      // 通常の日
const X_BAR_HOT = "var(--navy)";  // 判決当日・選択中の日
const fmtN = (n) => n.toLocaleString("ja-JP");
const mdText = (iso) => { const [, m, d] = iso.split("-"); return `${+m}/${+d}`; };
const addDays = (iso, n) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// Xの検索結果へのリンク。グラフと同じキーワード・同じ日本時間の区切りで開く
// （since/until は終わりの日を含まないので翌日0時を渡す）。live=true なら「最新」順。
const xSearchUrl = (q, from, toExcl, live) =>
  "https://x.com/search?q=" + encodeURIComponent(`${q} since:${from}_00:00:00_JST until:${toExcl}_00:00:00_JST`) +
  "&src=typed_query" + (live ? "&f=live" : "");
// LINK_COLOR はこのファイルの後ろで定義されるので、読み込み時ではなく描画時に参照する
const xLink = () => ({ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2 });

// 判例ページの「Xでの反応」。日別件数の棒グラフ（1系列）。棒に触れるとその日の件数を上の行に出す。
function XReaction({ id }) {
  const [x, setX] = useState(null);
  const [sel, setSel] = useState(null);
  useEffect(() => {
    let alive = true;
    setX(null); setSel(null);
    loadXReaction().then(d => { if (alive) setX((d && d[id]) || null); });
    return () => { alive = false; };
  }, [id]);
  if (!x || !x.all || x.all.length === 0) return null;
  const days = x.all.map((_, i) => addDays(x.from, i));
  const di = days.indexOf(x.decided);
  const max = Math.max(...x.all, 1);
  const peakI = x.all.indexOf(Math.max(...x.all));
  const dayN = di >= 0 ? x.all[di] : 0;
  // 判決前がほぼ0件（1日10件未満）だと倍率が極端になるため出さない
  const ratio = x.beforeAvg >= 10 && dayN > 0 ? dayN / x.beforeAvg : null;
  const after = di >= 0 ? x.all.slice(di) : x.all;
  const afterOrig = di >= 0 ? x.orig.slice(di) : x.orig;
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const cur = sel ?? (di >= 0 ? di : peakI);
  const rel = di >= 0 ? cur - di : null;
  const relText = rel === null ? "" : rel === 0 ? "判決当日" : rel < 0 ? `判決${-rel}日前` : `判決${rel}日後`;
  const H = 96;
  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 8, letterSpacing: 1 }}><Icon name="trendingUp" size={14} style={{ marginRight: 5 }} />X（旧Twitter）での反応</div>
      <div style={{ padding: "14px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--panel)" }}>
        <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.7 }}>
          判決当日の投稿は<b style={{ color: "#0f172a" }}>{fmtN(dayN)}件</b>
          {ratio && ratio >= 2 && <>。判決前1週間の1日平均（{fmtN(Math.round(x.beforeAvg))}件）の<b style={{ color: "#0f172a" }}>約{ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}倍</b></>}
          {peakI !== di && di >= 0 && <>。最も多かったのは{mdText(days[peakI])}（{fmtN(x.all[peakI])}件）</>}
        </div>
        <div style={{ fontSize: 12, color: "#475569", margin: "10px 0 6px", minHeight: 18 }} aria-live="polite">
          {mdText(days[cur])}{relText && `（${relText}）`}　{fmtN(x.all[cur])}件<span style={{ color: "var(--sub)" }}>（リポストを除くと{fmtN(x.orig[cur])}件）</span>
          {x.all[cur] > 0 && <>　<a href={xSearchUrl(x.q, days[cur], addDays(days[cur], 1), true)} target="_blank" rel="noopener noreferrer nofollow" style={xLink()}>この日の投稿を見る ↗</a></>}
        </div>
        <div role="img" aria-label={`判決日前後の日別投稿件数。判決当日${fmtN(dayN)}件`}
          onMouseLeave={() => setSel(null)}
          style={{ display: "flex", alignItems: "flex-end", height: H, borderBottom: "1px solid var(--line-strong)" }}>
          {x.all.map((v, i) => {
            const h = v > 0 ? Math.max(2, Math.round(v / max * H)) : 0;
            const hot = i === cur || i === di;
            return (
              <div key={i} onMouseEnter={() => setSel(i)} onClick={() => setSel(i)}
                style={{ flex: "1 1 0", height: "100%", display: "flex", alignItems: "flex-end", justifyContent: "center", padding: "0 1px", cursor: "default" }}>
                <div style={{ width: "100%", maxWidth: 24, height: h, borderRadius: "3px 3px 0 0", background: hot ? X_BAR_HOT : X_BAR, opacity: i === cur || sel === null ? 1 : 0.85 }} />
              </div>
            );
          })}
        </div>
        <div style={{ position: "relative", height: 16, fontSize: 11, color: "var(--sub)", marginTop: 4 }}>
          <span style={{ position: "absolute", left: 0 }}>{mdText(days[0])}</span>
          {di >= 0 && <span style={{ position: "absolute", left: `${(di + 0.5) / days.length * 100}%`, transform: "translateX(-50%)", color: "#334155", whiteSpace: "nowrap" }}>判決日</span>}
          <span style={{ position: "absolute", right: 0 }}>{mdText(days[days.length - 1])}</span>
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: "#475569", lineHeight: 1.7 }}>
          判決後{x.complete ? `${after.length - 1}日間` : `、${mdText(days[days.length - 1])}まで`}の合計 {fmtN(sum(after))}件（リポストを除くと{fmtN(sum(afterOrig))}件）
        </div>
        <div style={{ marginTop: 6, fontSize: 12.5 }}>
          <a href={xSearchUrl(x.q, days[0], addDays(days[days.length - 1], 1), false)} target="_blank" rel="noopener noreferrer nofollow" style={xLink()}>
            Xでこの期間の投稿を見る ↗
          </a>
        </div>
      </div>
      <div style={{ marginTop: 6, fontSize: 11, color: "var(--sub)", lineHeight: 1.7 }}>
        X上で「{x.q}」に当てはまる投稿の件数（リポストを含む、日本時間の日別）。キーワードで数えているため、関係のない投稿も含む目安です。X APIの件数集計による（{x.fetched}時点）。リンク先はXの検索結果で、表示にはXへのログインが必要な場合があります。削除された投稿は出ないため、件数と一致しないことがあります。
      </div>
    </div>
  );
}

const pctText = (a, b) => (b > 0 ? (a === 0 ? "0%" : `${(a / b * 100).toFixed(a / b < 0.1 ? 1 : 0)}%`) : "—");
const ymText = (sd) => (sd ? `${Math.floor(sd / 10000)}年${Math.floor(sd / 100) % 100}月` : "");

function JudgeReport({ judge, judges, onJudgeId, onShowCases }) {
  const [rep, setRep] = useState(null);
  useEffect(() => { let alive = true; loadReport().then(d => { if (alive) setRep(d); }); return () => { alive = false; }; }, []);
  const me = rep && rep.judges && rep.judges[judge.id];
  if (!me || !me.n) return null;
  const nameOf = (id) => { const j = (judges || []).find(x => x.judgeId === id); return j ? j.name : id; };
  const tile = { flex: "1 1 150px", background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" };
  const lab = { fontSize: 12, color: "var(--sub)", marginBottom: 4 };
  const num = { fontSize: 24, fontWeight: 700, color: "#0f172a", lineHeight: 1.2 };
  const sub = { fontSize: 11.5, color: "var(--sub)", marginTop: 4, lineHeight: 1.5 };
  const th = { fontSize: 11.5, color: "var(--sub)", fontWeight: 600, padding: "6px 8px", textAlign: "right", borderBottom: "1px solid var(--line)" };
  const td = { fontSize: 13, color: "#0f172a", padding: "7px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", fontVariantNumeric: "tabular-nums" };
  const rivals = (me.rivals || []).filter(r => r.o >= 2); // 1件だけの食い違いは偶然の範囲なので出さない
  const allies = me.allies || [];
  const chip = { fontSize: 12.5, padding: "5px 11px", borderRadius: 999, border: "1px solid var(--line)", background: "white", color: "#0f172a", cursor: "pointer", fontFamily: "inherit" };
  const fields = ["民事", "刑事", "行政"].filter(f => me.fields && me.fields[f] && me.fields[f].n > 0);
  // 件数を押すと、下の「関与した判例」をその条件で絞り込んで見せる
  const tileBtn = { ...tile, textAlign: "left", cursor: onShowCases ? "pointer" : "default", fontFamily: "inherit", color: "inherit" };
  const more = <div style={{ fontSize: 11.5, color: LINK_COLOR, marginTop: 6, fontWeight: 700 }}>判例を見る<span className="go-mark" style={{ fontSize: 10, marginLeft: 4 }}>▶</span></div>;
  const show = (k) => () => onShowCases && onShowCases(k);
  const cellBtn = (v, k) => (v > 0 && onShowCases
    ? <button type="button" onClick={show(k)} title="この条件の判例を見る" style={{ font: "inherit", color: LINK_COLOR, background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: "var(--line-strong)" }}>{v}</button>
    : v);
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 2 }}>判断の記録</div>
      <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 12 }}>
        裁判所サイトに掲載された判例のうち、この裁判官が関与したものの集計です（集計期間 {ymText(me.from)}〜{ymText(me.to)}。掲載された判例の日付の範囲で、在任期間とは異なります）。
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <button type="button" style={tileBtn} onClick={show("all")}>
          <div style={lab}>関与した判例</div>
          <div style={num}>{me.n}<span style={{ fontSize: 13, marginLeft: 3 }}>件</span></div>
          {onShowCases && more}
        </button>
        <button type="button" style={tileBtn} onClick={show("op")}>
          <div style={lab}>個別意見を書いた判例</div>
          <div style={num}>{me.op}<span style={{ fontSize: 13, marginLeft: 3 }}>件</span></div>
          <div style={sub}>関与した判例の {pctText(me.op, me.n)}（現職の平均 {pctText(rep.avg.op, rep.avg.n)}）</div>
          {onShowCases && me.op > 0 && more}
        </button>
        <button type="button" style={tileBtn} onClick={show("split")}>
          <div style={lab}>反対意見が付いた判例</div>
          <div style={num}>{me.split}<span style={{ fontSize: 13, marginLeft: 3 }}>件</span></div>
          <div style={sub}>多数側 {me.split - me.splitDis}件・反対側 {me.splitDis}件{me.lone > 0 ? `（うち1人だけの反対 ${me.lone}件）` : ""}</div>
          {onShowCases && me.split > 0 && more}
        </button>
      </div>

      {fields.length > 0 && (
        <div style={{ overflowX: "auto", marginBottom: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>分野</th>
                <th style={th}>関与</th><th style={th}>反対意見</th><th style={th}>意見</th><th style={th}>補足意見</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(f => (
                <tr key={f}>
                  <td style={{ ...td, textAlign: "left" }}>{f}</td>
                  <td style={td}>{cellBtn(me.fields[f].n, `f:${f}:n`)}</td><td style={td}>{cellBtn(me.fields[f].dis, `f:${f}:d`)}</td><td style={td}>{cellBtn(me.fields[f].iken, `f:${f}:i`)}</td><td style={td}>{cellBtn(me.fields[f].hosoku, `f:${f}:h`)}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...td, textAlign: "left", fontWeight: 700, borderBottom: "none" }}>合計</td>
                <td style={{ ...td, fontWeight: 700, borderBottom: "none" }}>{me.n}</td><td style={{ ...td, fontWeight: 700, borderBottom: "none" }}>{me.dis}</td><td style={{ ...td, fontWeight: 700, borderBottom: "none" }}>{me.iken}</td><td style={{ ...td, fontWeight: 700, borderBottom: "none" }}>{me.hosoku}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {rivals.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ ...lab, marginBottom: 6 }}>判断が分かれた相手（どちらか一方だけが反対意見を書いた判例）</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {rivals.map(r => (
              <button key={r.id} type="button" style={chip} onClick={() => onJudgeId && onJudgeId(r.id)}>
                {nameOf(r.id)}　<b>{r.o}件</b><span style={{ color: "var(--sub)" }}>／同席{r.n}件</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {allies.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ ...lab, marginBottom: 6 }}>一緒に反対意見を書いた相手</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {allies.map(r => (
              <button key={r.id} type="button" style={chip} onClick={() => onJudgeId && onJudgeId(r.id)}>
                {nameOf(r.id)}　<b>{r.d}件</b>
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.7 }}>
        ※ 最高裁の事件の大半は掲載されないため、ここにあるのは一部です。「意見」は結論が同じで理由が異なるもの、「補足意見」は多数意見に加わったうえで付け足すもので、どちらも多数側として数えています。件数は判断の記録であり、裁判官の評価ではありません。{me.n < 20 ? "関与した判例が少ないため、割合は参考値です。" : ""}
      </div>
    </div>
  );
}

// =====================
// 出身分野で比べる（在任1年あたりの個別意見の本数）。裁判官ページの区画と /origins で共用
// 出身分野は judges.json の background（公式「最高裁判所判事一覧表」の前職・現職は経歴から）
// 在任期間は scFrom（判事に就任した日。長官に昇任した人も判事就任から）〜 scTo（退官日）／現職は今日
// =====================
const ORIGIN_GROUPS = ["裁判官", "弁護士", "検察官", "行政官", "学者"];
const OP_KINDS = [
  { key: "dis", label: "反対意見", match: (t) => (t || "").includes("反対"), color: TYPE_COLOR.dis },
  { key: "con", label: "補足意見", match: (t) => (t || "").includes("補足"), color: TYPE_COLOR.con },
  { key: "opi", label: "意見", match: (t) => !/(反対|補足)/.test(t || ""), color: TYPE_COLOR.opi },
];
const ORIGIN_ERAS = [{ key: "1990", label: "1990年以降に就任", from: 1990 }, { key: "all", label: "全期間（1947年〜）", from: 0 }];
const ORIGIN_X_MAX = 3.5; // 横軸の上限（本／年）。これより多い人は右端に置く
const ymdYear = (n) => (n ? Math.floor(n / 10000) + (Math.floor(n / 100) % 100 - 1) / 12 + ((n % 100) - 1) / 365 : null);
const medianOf = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const fmtRate = (v) => v.toFixed(2);
function originRows(judges, judgeIndex) {
  const d = new Date();
  const now = d.getFullYear() + d.getMonth() / 12 + (d.getDate() - 1) / 365;
  return (judges || []).map((j) => {
    if (!ORIGIN_GROUPS.includes(j.background) || !j.scFrom) return null;
    const active = j.isActive || j.status === "active" || j.status === "現職";
    const from = ymdYear(j.scFrom);
    const to = active ? now : ymdYear(j.scTo);
    if (from == null || to == null) return null;
    const nn = j.nameNormalized || normJ(j.name);
    const ops = (judgeIndex && judgeIndex[nn]) || [];
    const n = {};
    OP_KINDS.forEach((k) => { n[k.key] = ops.filter((o) => k.match(o.type)).length; });
    return { id: j.judgeId || j.id, name: j.name, g: j.background, active, from, yrs: Math.max(to - from, 0.1), n };
  }).filter(Boolean);
}
const originPct = (v) => `${(Math.min(v, ORIGIN_X_MAX) / ORIGIN_X_MAX * 100).toFixed(2)}%`;

// 出身分野ごとの点の図。点1つが判事1人、縦線は中央値、白抜きは在任2年未満
function OriginDots({ pool, kind, meId, labelTop }) {
  const k = OP_KINDS.find((x) => x.key === kind) || OP_KINDS[0];
  const lab = { width: meId ? 92 : 72, flexShrink: 0, fontSize: 12, lineHeight: 1.4 };
  const inner = { position: "absolute", top: 0, bottom: 0, left: 7, right: 7 }; // 0本・右端の点がはみ出さないよう内側に置く
  const wide = useMinWidth(640);
  return (
    <div>
      {ORIGIN_GROUPS.map((g) => {
        const ds = pool.filter((r) => r.g === g).map((r) => ({ r, v: r.n[kind] / r.yrs, me: r.id === meId }))
          .sort((a, b) => (a.v - b.v) || (b.me - a.me));
        const lanes = [];
        ds.forEach((d) => { let l = 0; while (lanes[l] !== undefined && d.v - lanes[l] < 0.08) l++; lanes[l] = d.v; d.lane = Math.min(l, 6); });
        const m = medianOf(ds.map((d) => d.v));
        const top = ds.length && ds[ds.length - 1].v > 0 ? ds[ds.length - 1] : null;
        // いちばん多い人の名前の位置。狭い画面で点が右寄りのときは、枠からはみ出したりほかの点を隠したりしないよう、点の下に右寄せで置く
        const below = top && !wide && top.v >= 1.6;
        const under = below ? Math.max(...ds.filter((d) => d.v >= Math.min(top.v, ORIGIN_X_MAX) - 1.9).map((d) => d.lane)) : 0;
        const topPos = !top ? null : below ? { top: 18 + under * 7, transform: "translateX(calc(-100% + 6px))" }
          : { top: 4 + top.lane * 7, transform: top.v >= 2.6 ? "translateX(calc(-100% - 9px))" : "translateX(9px)" };
        return (
          <div key={g} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: "1px solid var(--tag)" }}>
            <div style={lab}>
              <div style={{ fontWeight: 700, color: "#0f172a" }}>{g}</div><div style={{ color: "var(--sub)" }}>{ds.length}人</div>
              {ds.filter((d) => d.me).map((d) => (
                <div key="me" style={{ color: INK, fontWeight: 700, marginTop: 2, whiteSpace: "nowrap" }}><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: INK, marginRight: 4 }} />{d.r.name}</div>
              ))}
            </div>
            <div style={{ position: "relative", flex: 1, height: 64 }}><div style={inner}>
              <div title={`中央値 ${fmtRate(m)}本／年`} style={{ position: "absolute", top: 4, bottom: 4, width: 2, background: "#94a3b8", left: originPct(m) }} />
              {ds.map((d) => {
                const short = d.r.yrs < 2;
                const base = { position: "absolute", transform: "translateX(-50%)", borderRadius: "50%", boxSizing: "border-box", left: originPct(d.v) };
                const st = d.me
                  ? { ...base, top: 2, width: 14, height: 14, background: INK, border: "2px solid white", boxShadow: `0 0 0 1.5px ${INK}`, zIndex: 2 }
                  : { ...base, top: 8 + d.lane * 7, width: 9, height: 9, ...(short ? { background: "white", border: `1.5px solid ${k.color.bar}` } : { background: k.color.bar, opacity: 0.85 }) };
                return <span key={d.r.id} title={`${d.r.name}　${k.label} ${d.r.n[kind]}本（在任${d.r.yrs.toFixed(1)}年）`} style={st} />;
              })}
              {labelTop && top && (
                <span style={{ position: "absolute", ...topPos, left: originPct(top.v), fontSize: 11, color: "#334155", whiteSpace: "nowrap", background: "rgba(255,255,255,0.85)", padding: "0 2px" }}>{top.r.name} {fmtRate(top.v)}</span>
              )}
            </div></div>
          </div>
        );
      })}
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ width: 72, flexShrink: 0 }} />
        <div style={{ position: "relative", flex: 1, height: 22, borderTop: "1px solid var(--line-strong)", fontSize: 11, color: "var(--sub)" }}><div style={inner}>
          {[0, 1, 2, 3].map((v) => (
            <span key={v} style={{ position: "absolute", top: 4, left: originPct(v), transform: "translateX(-50%)", whiteSpace: "nowrap" }}>{v}</span>
          ))}
        </div></div>
      </div>
      <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.6, marginTop: 2 }}>横軸は在任1年あたりの本数（右端は{ORIGIN_X_MAX}本以上）。点1つが判事1人、縦線は中央値、白抜きは在任2年未満{labelTop ? "、名前は各分野で最も多い人" : ""}です。</div>
    </div>
  );
}

const OriginPills = ({ items, value, onChange }) => (
  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
    {items.map((it) => (
      <button key={it.key} type="button" onClick={() => onChange(it.key)}
        style={{ padding: "6px 14px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", border: value === it.key ? `1.5px solid ${INK}` : "1px solid var(--line-strong)", background: value === it.key ? INK : "white", color: value === it.key ? "white" : "#475569" }}>
        {it.label}
      </button>
    ))}
  </div>
);

// 裁判官ページの区画「出身分野の中で見る」
// 3種類（反対意見・補足意見・意見）それぞれ、この人と同じ出身の平均を棒2本で比べ、
// 平均との差が大きい種類だけを上に書き出す（3本以上書いた種類で平均の2倍以上）。
const ORIGIN_MIN_N = 3;
const ratioText = (r) => (r >= 3 ? String(Math.round(r)) : r.toFixed(1));
function JudgeOriginPosition({ judge, appData, onOrigins }) {
  const wide = useMinWidth(640);
  const rows = useMemo(() => originRows(appData && appData.judges, appData && appData.judgeIndex), [appData]);
  const me = rows.find((r) => r.id === judge.id);
  if (!me) return null;
  const era = me.from >= 1990 ? ORIGIN_ERAS[0] : ORIGIN_ERAS[1];
  const grp = rows.filter((r) => r.from >= era.from && r.g === me.g);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const kinds = OP_KINDS.map((k) => {
    const r = me.n[k.key] / me.yrs;
    const a = avg(grp.map((x) => x.n[k.key] / x.yrs));
    const n = me.n[k.key];
    const ratio = a > 0 ? r / a : 0;
    const notable = n >= ORIGIN_MIN_N && ratio >= 2;
    const side = n === 0 ? "書いていない" : ratio >= 1.5 ? `平均の約${ratioText(ratio)}倍` : ratio <= 0.67 ? "平均より少ない" : "平均並み";
    return { ...k, r, a, n, ratio, notable, side, strong: notable || (n === 0 && a >= 0.1) };
  });
  // 棒の長さは全員共通の物差し（0〜3本／年。3本を超える人がいればそこまで伸ばす）。本数の少ない人の棒が大きく見えないように
  const mx = Math.max(3, ...kinds.map((k) => Math.max(k.r, k.a))) * 1.05;
  const chipStyle = (c) => ({ fontSize: 13, fontWeight: 700, padding: "5px 12px", borderRadius: 999, background: c.bg, color: c.text, border: `1px solid ${c.border}` });
  const chips = kinds.filter((k) => k.notable).sort((x, y) => y.ratio - x.ratio)
    .map((k) => ({ text: `${k.label}が多い（平均の約${ratioText(k.ratio)}倍）`, c: k.color }));
  if (kinds[0].n === 0) chips.push({ text: "反対意見は0本", c: TAG_GRAY });
  if (!chips.length) chips.push({ text: kinds.every((k) => k.n < ORIGIN_MIN_N) ? "まだ本数が少なく、はっきりした特徴はありません" : "平均と大きな差はありません", c: TAG_GRAY });
  // 単位は「本/年」まで書く（累計の本数と取り違えないように。2026-12-05 外部レビュー12）
  const fmt = (v) => (v === 0 ? "0本/年" : `${v < 1 ? v.toFixed(2) : v.toFixed(1)}本/年`);
  const grpText = `${era.from ? "1990年以降に就任した" : "全期間の"}${me.g}出身${grp.length}人`;
  const bar = (v, mine) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ height: mine ? 14 : 10, borderRadius: 3, width: v > 0 ? `${(v / mx * 100).toFixed(1)}%` : 3, background: mine ? INK : "var(--line-strong)" }} />
    </div>
  );
  const barRow = (label, v, mine) => (
    <div style={{ display: "grid", gridTemplateColumns: wide ? "150px minmax(0,1fr)" : "104px minmax(0,1fr)", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: 12, color: mine ? INK : "var(--sub)", fontWeight: mine ? 700 : 400, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 8, height: 16 }}>
        {bar(v, mine)}
        <span style={{ fontSize: 12, width: wide ? 72 : 62, flexShrink: 0, whiteSpace: "nowrap", color: mine ? INK : "var(--sub)", fontWeight: mine ? 700 : 400 }}>{fmt(v)}</span>
      </div>
    </div>
  );
  const badge = (k) => (
    <span style={{ display: "inline-flex", flexDirection: wide ? "column" : "row", alignItems: wide ? "flex-start" : "baseline", gap: wide ? 3 : 8 }}>
      <span style={{ display: "inline-block", fontSize: 12, fontWeight: 700, padding: "2px 9px", borderRadius: 6, background: k.color.bg, color: k.color.text, border: `1px solid ${k.color.border}`, whiteSpace: "nowrap" }}>{k.label}</span>
      <span style={{ fontSize: 11.5, color: "var(--sub)", whiteSpace: "nowrap" }}>累計{k.n}本</span>
    </span>
  );
  const sideEl = (k) => <span style={{ fontSize: k.strong ? 14 : 12.5, fontWeight: 700, color: k.strong ? k.color.text : "var(--sub)", whiteSpace: "nowrap" }}>{k.side}</span>;
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>出身分野の中で見る</div>
      {/* 何と比べた数字かを図の前に書く（単位・期間・比較対象） */}
      <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.7, marginBottom: 10 }}>
        在任1年あたりの本数を、{grpText}の平均と比べます。{judge.name}氏の在任は{me.yrs.toFixed(1)}年{me.yrs < 2 ? "（2年未満のため参考値）" : ""}です。
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {chips.map((c) => <span key={c.text} style={chipStyle(c.c)}>{c.text}</span>)}
      </div>
      {kinds.map((k) => (
        <div key={k.key} style={wide
          ? { display: "grid", gridTemplateColumns: "84px minmax(0,1fr) 120px", alignItems: "center", gap: 14, borderTop: "1px solid var(--tag)", padding: "10px 0" }
          : { borderTop: "1px solid var(--tag)", padding: "10px 0" }}>
          {wide ? <div>{badge(k)}</div> : <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>{badge(k)}{sideEl(k)}</div>}
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {barRow(judge.name, k.r, true)}
            {barRow(wide ? `${me.g}出身${grp.length}人の平均` : "同じ出身の平均", k.a, false)}
          </div>
          {wide && <div style={{ textAlign: "right" }}>{sideEl(k)}</div>}
        </div>
      ))}
      <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.7, marginTop: 6 }}>
        ※ 1年あたりの本数は、掲載判例で数えた累計を在任年数で割った値です。出身分野は最高裁判所の「最高裁判所判事一覧表」の前職によります（現職は経歴から）。本数は裁判所サイトに掲載された判例で数えています。本数は判断の記録であり、裁判官の評価ではありません。
        {onOrigins && <> <a href="/origins" onClick={spaClick(onOrigins)} style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2, fontWeight: 700 }}>出身分野で比べる</a></>}
      </div>
    </div>
  );
}

// 一覧ページ「出身分野で比べる」（/origins）
function OriginsView({ appData, onJudge }) {
  const [kind, setKind] = useState("dis");
  const [eraKey, setEraKey] = useState("1990");
  const rows = useMemo(() => originRows(appData && appData.judges, appData && appData.judgeIndex), [appData]);
  const t1 = useStickyTable(rows.length), t2 = useStickyTable(rows.length);
  if (!rows.length) return <div style={{ color: "var(--sub)", fontSize: 13 }}>読み込み中…</div>;
  const era = ORIGIN_ERAS.find((e) => e.key === eraKey);
  const pool = rows.filter((r) => r.from >= era.from);
  const k = OP_KINDS.find((x) => x.key === kind);
  const card = { background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16 };
  const th = { fontSize: 11.5, color: "var(--sub)", fontWeight: 600, padding: "6px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" };
  const td = { fontSize: 13, color: "#0f172a", padding: "7px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  const active = rows.filter((r) => r.active).sort((a, b) => a.from - b.from);
  return (
    <div>
      <p style={{ fontSize: 14, lineHeight: 1.9, color: "#334155", margin: "0 0 14px" }}>
        最高裁の判事は慣行として裁判官・弁護士・検察官・行政官・学者の各分野から選ばれます。出身分野ごとに在任1年あたりに書いた個別意見の本数を比べました。
      </p>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><span style={{ fontSize: 12, color: "var(--sub)" }}>就任時期</span><OriginPills items={ORIGIN_ERAS} value={eraKey} onChange={setEraKey} /></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><span style={{ fontSize: 12, color: "var(--sub)" }}>種類</span><OriginPills items={OP_KINDS} value={kind} onChange={setKind} /></div>
      </div>
      <div style={card}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 10px" }}>出身分野ごとの{k.label}（{era.label}・{pool.length}人）</h2>
        <div ref={t1.wrapRef} style={{ ...t1.wrapStyle, marginBottom: 14 }}>
          <table ref={t1.tableRef} style={STICKY_TABLE}>
            <thead><tr>
              <th style={{ ...th, ...t1.cornerCell, textAlign: "left" }}>出身分野</th><th style={{ ...th, ...t1.headCell }}>人数</th><th style={{ ...th, ...t1.headCell, whiteSpace: "normal" }}>1年あたり<br />分野全体</th><th style={{ ...th, ...t1.headCell, whiteSpace: "normal" }}>1年あたり<br />中央値</th><th style={{ ...th, ...t1.headCell }}>0本の人</th>
            </tr></thead>
            <tbody>
              {ORIGIN_GROUPS.map((g) => {
                const grp = pool.filter((r) => r.g === g);
                const yrs = grp.reduce((s, r) => s + r.yrs, 0);
                const cnt = grp.reduce((s, r) => s + r.n[kind], 0);
                return (
                  <tr key={g}>
                    <td style={{ ...td, ...t1.nameCell, textAlign: "left", fontWeight: 700 }}>{g}</td>
                    <td style={td}>{grp.length}人</td>
                    <td style={td}>{fmtRate(yrs ? cnt / yrs : 0)}本</td>
                    <td style={td}>{fmtRate(medianOf(grp.map((r) => r.n[kind] / r.yrs)))}本</td>
                    <td style={td}>{grp.filter((r) => r.n[kind] === 0).length}人</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <OriginDots pool={pool} kind={kind} labelTop />
      </div>
      <div style={card}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 4px" }}>現職{active.length}人</h2>
        <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 10 }}>在任が短く本数も少ないため、現職は1年あたりの本数ではなく本数そのものを載せています。</div>
        <div ref={t2.wrapRef} style={t2.wrapStyle}>
          <table ref={t2.tableRef} style={{ ...STICKY_TABLE, minWidth: 440 }}>
            <thead><tr>
              <th style={{ ...th, ...t2.cornerCell, textAlign: "left" }}>氏名</th><th style={{ ...th, ...t2.headCell, textAlign: "left" }}>出身分野</th><th style={{ ...th, ...t2.headCell }}>在任</th>
              {OP_KINDS.map((x) => <th key={x.key} style={{ ...th, ...t2.headCell }}>{x.label}</th>)}
            </tr></thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.id}>
                  <td style={{ ...td, ...t2.nameCell, textAlign: "left", fontWeight: 700 }}>
                    <a href={buildPath("judge", r.id)} onClick={spaClick(() => onJudge && onJudge(r.id))} style={{ color: "#0f172a", textDecoration: "none" }}>{r.name}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></a>
                  </td>
                  <td style={{ ...td, textAlign: "left" }}>{r.g}</td>
                  <td style={td}>{r.yrs.toFixed(1)}年</td>
                  {OP_KINDS.map((x) => <td key={x.key} style={td}>{r.n[x.key]}本</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div style={card}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 8px" }}>この比較の読み方</h2>
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.85, color: "#334155" }}>
          <li>出身分野は最高裁判所の「最高裁判所判事一覧表」にある前職によります。現職は裁判所の経歴によります。</li>
          <li>本数は裁判所サイトに掲載された判例で数えています。最高裁の事件の大半は掲載されないため、実際に書いた数とは異なります。</li>
          <li>連名の意見は書いた人それぞれに1本として数えています。</li>
          <li>出身分野の差には担当した事件の違いや時代による書き方の違いも表れます。出身分野だけで意見の傾向が決まるわけではありません。</li>
          <li>本数は判断の記録であり、裁判官の評価ではありません。</li>
        </ul>
      </div>
    </div>
  );
}

// 外部サイトへのリンクに付ける印（四角から右上へ出る矢印）。サイト内リンクの「▶」と見分ける
const ExtIcon = ({ size = 12, color = "var(--sub)" }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" style={{ display: "inline-block", verticalAlign: "-1px", marginLeft: 6, color, flexShrink: 0 }}>
    <path d="M9.5 2H14v4.5M14 2L7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const SR_ONLY = { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 };

// 下級審の判決（judge_lower.json。scripts/judge_lower_courts.py が作る）
let lowerJudgePromise = null;
const loadJudgeLower = () => {
  if (!lowerJudgePromise) lowerJudgePromise = fetch(`${DATA_BASE}/judge_lower.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return lowerJudgePromise;
};
const ymdWareki = (n) => {
  if (!n) return "";
  const y = Math.floor(n / 10000), m = Math.floor(n / 100) % 100, d = n % 100;
  const [g, base] = y > 2019 || (y === 2019 && m >= 5) ? ["令和", 2018] : y > 1989 || (y === 1989 && (m > 1 || d >= 8)) ? ["平成", 1988] : ["昭和", 1925];
  const ny = y - base;
  return `${g}${ny === 1 ? "元" : ny}年${m}月${d}日`;
};

function JudgeDetail({ judge, onBack, onOpinionClick, appData, openCase, topicFilter, onClearTopic, onJudgeId, onOrigins }) {
  const [showOnlyOpinions, setShowOnlyOpinions] = useState(false);
  const [careerOpen, setCareerOpen] = useState(false);
  const [lowerAll, setLowerAll] = useState(null);
  useEffect(() => { let alive = true; loadJudgeLower().then(d => { if (alive) setLowerAll(d || {}); }); return () => { alive = false; }; }, []);
  const lower = lowerAll && lowerAll[judge.id];
  const lowerByCareer = {};
  ((lower && lower.items) || []).forEach((it) => { (lowerByCareer[it.careerIndex] = lowerByCareer[it.careerIndex] || []).push(it); });
  const lowerN = (lower && lower.items && lower.items.length) || 0;
  const careerRef = useRef(null);
  // 「判断の記録」の件数 → 「関与した判例」の絞り込み
  const [caseFilter, setCaseFilter] = useState("all");
  const caseListRef = useRef(null);
  useEffect(() => { setCaseFilter("all"); }, [judge.id]);
  const showCases = (k) => {
    setCaseFilter(k);
    setTimeout(() => { if (caseListRef.current) caseListRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 0);
  };
  const opinionsRef = useRef(null);
  const scrollToRef = (r) => r.current && r.current.scrollIntoView({ behavior: "smooth", block: "start" });
  const chipBase = { fontSize: 12, fontWeight: 700, padding: "6px 12px", borderRadius: 999, border: "1px solid var(--line)", background: "white", color: "#475569", cursor: "pointer", fontFamily: "inherit" };
  const chipAccent = { ...chipBase, background: "var(--navy)", color: "white", border: "none" };
  const bs = BG_STYLE[judge.background] || BG_STYLE["裁判官"];
  const nn = judge.nameNormalized || normJ(judge.name);
  const backgrounds = judge.backgrounds && judge.backgrounds.length ? judge.backgrounds : [judge.background];

  // 注目意見（解説記事）は氏名で名寄せ
  const myOpinions = NOTABLE_OPINIONS.filter(o => normJ(o.judgeName) === nn);
  // 実データ（全判決から）の個別意見
  const realOps = (appData && appData.judgeIndex && appData.judgeIndex[nn]) || [];
  const hasReal = realOps.length > 0;
  const totalIndiv = hasReal ? realOps.length : myOpinions.filter(isIndividualOpinion).length;
  // 個別意見は「本」（文章の数）、判例は「件」で数える。同じ判例に意見と追加意見を書くと2本・1件（外部レビュー12）
  const indivCases = hasReal ? new Set(realOps.map(o => o.id)).size : null;
  const dissentCount = hasReal
    ? realOps.filter(o => (o.type || "").includes("反対")).length
    : myOpinions.filter(o => o.opinionType === "反対意見").length;
  const supplementCount = hasReal
    ? realOps.filter(o => (o.type || "").includes("補足")).length
    : myOpinions.filter(o => o.opinionType === "補足意見").length;
  const fieldTally = {};
  if (hasReal && appData.casesById) {
    realOps.forEach(o => { const c = appData.casesById.get(o.id); const f = c && c.field; if (f) fieldTally[f] = (fieldTally[f] || 0) + 1; });
  } else {
    myOpinions.forEach(o => { if (o.field) fieldTally[o.field] = (fieldTally[o.field] || 0) + 1; });
  }
  const maxField = Math.max(1, ...Object.values(fieldTally));
  const hasCareer = Array.isArray(judge.career) && judge.career.length > 0 && typeof judge.career[0] === "object";

  // 絞り込み条件は isIndividualOpinion に統一（単一ソース化）
  const cases = showOnlyOpinions ? myOpinions.filter(isIndividualOpinion) : myOpinions;

  return (
    <div>

      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "20px 22px", marginBottom: 16, position: "relative", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, paddingLeft: 8 }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", flexShrink: 0, background: "#475569", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 22, fontWeight: 700 }}>{judge.name[0]}</div>
          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, color: "#0f172a", margin: 0, lineHeight: 1.3 }}>{judge.name}</h1>
              {judge.court === "長官" && <span style={{ fontSize: 10, background: "var(--navy)", color: "white", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>長官</span>}
              {backgrounds.filter(Boolean).map((b) => {
                const st = BG_STYLE[b] || { bg: "var(--tag)", text: "#475569" };
                return <span key={b} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text, fontWeight: 600 }}>{b}</span>;
              })}
              {judge.status === "retired" && <span style={{ fontSize: 10, background: "var(--line)", color: "#475569", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>退任</span>}
            </div>
            <div style={{ fontSize: 13, color: "var(--sub)", marginTop: 4 }}>{judge.reading ? judge.reading + "　" : ""}{judge.court}</div>
            <div style={{ fontSize: 13, color: "var(--sub)", marginTop: 2 }}>
              {tenureText(judge)}{judge.birthYear ? `　/　${judge.birthYear}年生` : ""}
            </div>
          </div>
        </div>
      </div>

      {(() => {
        const ed = EDITORIAL.judges && EDITORIAL.judges[judge.judgeId || judge.id];
        if (!ed) return null;
        return (
          <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 8 }}>紹介</div>
            <p style={{ fontSize: 14, lineHeight: 1.95, color: "#334155", margin: 0 }}>{ed.text.join("")}</p>
            <EditorialSources sources={ed.sources} openCase={openCase} />
          </div>
        );
      })()}

      <TenureMiniBar judge={judge} />

      <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        <div style={{ flex: 1, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 4 }}>{hasReal ? "個別意見（全データ）" : "掲載中の意見"}</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#0f172a" }}>{totalIndiv}<span style={{ fontSize: 13, marginLeft: 3 }}>本</span></div>
          {indivCases != null && <div style={{ fontSize: 11.5, color: "var(--sub)", marginTop: 2 }}>書いた判例 {indivCases}件</div>}
        </div>
        <div style={{ flex: 1, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 4 }}>反対意見（累計）</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: TYPE_COLOR.dis.text }}>{dissentCount}<span style={{ fontSize: 13, marginLeft: 3 }}>本</span></div>
        </div>
        <div style={{ flex: 1, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 4 }}>補足意見（累計）</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: TYPE_COLOR.con.text }}>{supplementCount}<span style={{ fontSize: 13, marginLeft: 3 }}>本</span></div>
        </div>
      </div>

      {(hasCareer || totalIndiv > 0) && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {hasCareer && <button onClick={() => scrollToRef(careerRef)} style={chipBase}>経歴</button>}
          {totalIndiv > 0 && <button onClick={() => scrollToRef(opinionsRef)} style={chipAccent}>個別意見 {totalIndiv}本 ↓</button>}
        </div>
      )}

      <JudgeReport judge={judge} judges={appData && appData.judges} onJudgeId={onJudgeId} onShowCases={showCases} />

      <JudgeOriginPosition judge={judge} appData={appData} onOrigins={onOrigins} />

      <JudgeCaseList judge={judge} appData={appData} openCase={openCase} filter={caseFilter} setFilter={setCaseFilter} listRef={caseListRef} />

      {Object.keys(fieldTally).length > 0 && (
        <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 12 }}>分野の傾向</div>
          {Object.entries(fieldTally).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 7 }}>
              <span style={{ fontSize: 13, color: "#475569", width: 84, flexShrink: 0 }}>{k}</span>
              <div style={{ flex: 1, background: "var(--tag)", borderRadius: 6, height: 18 }}>
                <div style={{ width: `${Math.round(v / maxField * 100)}%`, height: "100%", background: "#4f6ca0", borderRadius: 6 }} />
              </div>
              <span style={{ fontSize: 12, color: "var(--sub)", width: 28, textAlign: "right" }}>{v}</span>
            </div>
          ))}
        </div>
      )}

      {(hasCareer || judge.previousPost || judge.note) && (
        <div ref={careerRef} style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px", marginBottom: 16, scrollMarginTop: 80 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 12 }}>経歴</div>
          {judge.note && <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 8 }}>{judge.note}</div>}
          {judge.previousPost && <div style={{ fontSize: 12, color: "#334155", marginBottom: 8 }}>前職: {judge.previousPost}</div>}
          {lower && (
            <div style={{ fontSize: 12, color: "#475569", lineHeight: 1.7, marginBottom: 10 }}>
              {lowerN > 0
                ? `裁判所サイトに掲載された下級審（高裁・地裁）の判決のうち、この裁判官がいた時期・裁判所と合うものが${lowerN}件あります。経歴の該当する時期に添えています。`
                : "裁判所サイトに掲載された下級審（高裁・地裁）の判決で、この裁判官の経歴と合うものは見つかりませんでした。"}
            </div>
          )}
          {hasCareer && (
            <div style={{ borderLeft: "2px solid var(--line)", paddingLeft: 14 }}>
              {/* 閉じているときは先頭4件と、下級審の判決がある時期だけを出す（間は「…」） */}
              {judge.career.map((c, i) => ({ c, i })).filter(({ i }) => careerOpen || i < 4 || lowerByCareer[i]).map(({ c, i }, k, arr) => (
                <div key={i}>
                  {k > 0 && arr[k - 1].i !== i - 1 && <div style={{ fontSize: 12, color: "#94a3b8", margin: "-2px 0 6px" }}>…</div>}
                  <div style={{ position: "relative", marginBottom: 8 }}>
                    <span style={{ position: "absolute", left: -19, top: 4, width: 7, height: 7, borderRadius: "50%", background: lowerByCareer[i] ? INK : judge.color }} />
                    <div style={{ fontSize: 11, color: "var(--sub)" }}>{c.date}</div>
                    <div style={{ fontSize: 12, color: "#334155", lineHeight: 1.6 }}>{c.event}</div>
                    {lowerByCareer[i] && (
                      <div style={{ marginTop: 6, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "8px 12px" }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", marginBottom: 4 }}>この時期の判決（裁判所サイトに掲載のもの）{lowerByCareer[i].length}件</div>
                        {lowerByCareer[i].map((h) => (
                          <a key={h.id} href={`https://www.courts.go.jp/hanrei/${h.id}/detail${h.detail || 2}/index.html`} target="_blank" rel="noopener noreferrer" title="裁判所サイトで開きます（新しいタブ）"
                            style={{ display: "block", padding: "5px 0", textDecoration: "none", color: "#0f172a" }}>
                            <span style={{ display: "block", fontSize: 11.5, color: "var(--sub)" }}>{ymdWareki(h.date)}・{h.court}・{h.no}{h.role === "裁判長" ? "・裁判長" : ""}</span>
                            <span style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.5 }}>{(h.name || "判決").replace(/[（(]原審[・･].*$/, "")}<ExtIcon /><span style={SR_ONLY}>（裁判所サイト・新しいタブで開きます）</span></span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {lower && lowerN > 0 && (
            <div style={{ fontSize: 11, color: "var(--sub)", lineHeight: 1.7, marginTop: 6 }}>
              ※ 判決文の末尾に裁判官として名前があり、日付と裁判所が経歴と合うものだけを載せています{lower.excluded ? `（最高裁判事に就任した後の日付のもの${lower.excluded}件は、判決文で触れられているだけとみて除いています）` : ""}。高裁・地裁の判決は複数の裁判官の合議で出されることが多く、この裁判官1人の判断を示すものではありません。掲載されるのはごく一部です。リンク先は裁判所サイトです。
            </div>
          )}
          {hasCareer && judge.career.length > 4 && (
            <button onClick={() => setCareerOpen(o => !o)} style={{ marginTop: 6, fontSize: 12, fontWeight: 700, color: "#0f172a", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 }}>
              {careerOpen ? "経歴を閉じる ▲" : `経歴をすべて表示（全${judge.career.length}件）▼`}
            </button>
          )}
        </div>
      )}

      {myOpinions.length > 0 && (<>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>注目の判例（解説つき）</div>
        <label style={{ fontSize: 12, color: "var(--sub)", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
          <input type="checkbox" checked={showOnlyOpinions} onChange={e => setShowOnlyOpinions(e.target.checked)} />
          個別意見を書いた判例のみ
        </label>
      </div>

      {cases.map((c) => {
        const os = OPINION_TYPE_STYLE[c.opinionType] || OPINION_TYPE_STYLE["反対意見"];
        const open = () => onOpinionClick && onOpinionClick(c);
        return (
          <div key={c.id} onClick={open}
            role={onOpinionClick ? "button" : undefined}
            tabIndex={onOpinionClick ? 0 : undefined}
            onKeyDown={onOpinionClick ? keyActivate(open) : undefined}
            style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", marginBottom: 10, cursor: onOpinionClick ? "pointer" : "default" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{c.caseName}{onOpinionClick ? <span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span> : ""}</span>
              <span style={{ fontSize: 11, background: os.bg, color: os.text, border: `1px solid ${os.border}`, padding: "2px 8px", borderRadius: 6, whiteSpace: "nowrap", height: "fit-content" }}>{c.opinionType}</span>
            </div>
            <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 8 }}>{c.date}{c.field ? ` ・ ${c.field}` : ""}</div>
            <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.7 }}>{c.aiSummary || c.background || ""}</div>
          </div>
        );
      })}
      </>)}

      {/* 実データ（全判決）からの個別意見一覧（トピック絞り込み対応） */}
      <div ref={opinionsRef} style={{ marginTop: 24, scrollMarginTop: 80 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>個別意見（全判決データ）</div>
          {topicFilter && (
            <span onClick={onClearTopic} role="button" tabIndex={0} onKeyDown={keyActivate(onClearTopic)}
              style={{ fontSize: 11, fontWeight: 700, color: "#0f172a", background: TAG_GRAY.bg, border: "1px solid var(--line-strong)", borderRadius: 999, padding: "3px 10px", cursor: "pointer" }}>
              絞り込み: {topicFilter} ✕
            </span>
          )}
        </div>
        {(() => {
          const filtered = topicFilter
            ? realOps.filter(o => topicOf(appData.casesById && appData.casesById.get(o.id)) === topicFilter)
            : realOps;
          return (<>
            <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 10 }}>
              {hasReal
                ? (topicFilter ? `「${topicFilter}」の個別意見 ${filtered.length}件（新しい順）` : `この裁判官が書いた反対意見・補足意見・意見 ${realOps.length}件（新しい順）`)
                : (appData && appData.loaded ? "全データ中に個別意見は見つかりませんでした" : "実データを読み込み中…")}
            </div>
            {filtered.map((o) => {
              const c = appData.casesById ? appData.casesById.get(o.id) : null;
              const st = pipeOpStyle(o.type);
              const open = () => openCase && openCase(o.id);
              return (
                <div key={o.id} onClick={open} role="button" tabIndex={0} onKeyDown={keyActivate(open)}
                  style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px", marginBottom: 8, cursor: "pointer" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", lineHeight: 1.45 }}>{c ? nameWithAlias(c.name, o.id) : `判例 ${o.id}`}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
                    <span style={{ fontSize: 11, background: st.bg, color: st.text, border: `1px solid ${st.border}`, padding: "2px 8px", borderRadius: 6, whiteSpace: "nowrap", height: "fit-content" }}>{o.type}</span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--sub)" }}>{c ? `${c.date} ・ ${c.div}${c.tags && c.tags.length ? " ・ " + c.tags[0] : ""}` : ""}</div>
                </div>
              );
            })}
          </>);
        })()}
      </div>
    </div>
  );
}

// =====================
// v24: app-data（パイプライン実データ）連携
// =====================
// 同梱データの配信ルート。サブパス配信なら import.meta.env.BASE_URL 等に合わせて変更。
const DATA_BASE = "/app-data";

// パイプラインの個別意見種別（反対意見/補足意見/意見/追加…）の色
const pipeOpStyle = (t) => {
  if (t && t.includes("反対")) return TYPE_COLOR.dis;
  if (t && t.includes("補足")) return TYPE_COLOR.con;
  return TYPE_COLOR.opi;
};
// 結果文字列 → OUTCOME_STYLE のキー
// 結果が空のときは null（「× —」のように棄却の見た目で出さない。2026-12-02 外部レビュー）
const outcomeKindOf = (o) => {
  if (!o) return null;
  if (o.includes("違憲")) return "違憲";
  if (o.includes("破棄") || o.includes("変更") || o.includes("取消")) return "破棄";
  if (o.includes("認容")) return "認容";
  if (o.includes("棄却") || o.includes("却下")) return "棄却";
  return "その他"; // 懲戒・手続終了・免訴など
};
const judgeBySlug = (id) => JUDGES.find((j) => j.id === id);

// app判事 ↔ パイプラインの突合は「氏名」で行う（idは食い違う場合があるため）。
// パイプラインの individualOpinions[].judge / judge_index のキーは正規化済み氏名。
const NAME_ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
const normJ = (s) => (s || "").replace(/\s+/g, "").replace(/[邉邊惠眞槇德奧郞顯﨑濱澤齋齊廣髙圓國莊黑對萬與縣來瀨瀧龜寶鐵學廳樂拔盜顏臺禮]/g, (c) => NAME_ITAIJI[c] || c);
const APP_JUDGE_BY_NAME = new Map(JUDGES.map((j) => [normJ(j.name), j]));
const resolveAppJudge = (name) => APP_JUDGE_BY_NAME.get(normJ(name));

// 出身（枠）→ アバター色
const BG_COLOR = {}; // 出身分野による色分けはやめた（v1.0.16）。頭文字アイコンはすべて同じグレー
const bgColorOf = (b) => BG_COLOR[b] || "#475569";
// 退官者日付 "1950/03/03" → "1950年3月"
const fmtSlashDate = (s) => {
  if (!s) return null;
  const m = String(s).match(/(\d+)\/(\d+)/);
  return m ? `${parseInt(m[1])}年${parseInt(m[2])}月` : s;
};
// app-data の判事(enriched) → UI形
const mapJudge = (j) => ({
  id: j.judgeId,
  name: j.name,
  nameNormalized: j.nameNormalized || normJ(j.name),
  background: j.background || "—",
  backgrounds: (j.backgrounds && j.backgrounds.length) ? j.backgrounds : (j.background ? [j.background] : ["—"]),
  court: j.role === "長官" ? "長官" : (j.division || "—"),
  role: j.role || "判事",
  appointed: j.appointedDisp || "",
  appointedSort: j.appointedSort || 0,
  chiefDisp: j.chiefDisp || null, // 長官就任（v1.0.38。判事から昇任した人は appointed と別の日）
  chiefSort: j.chiefSort || 0,
  scFrom: j.scFrom || null,
  scTo: j.scTo || null,
  status: j.isActive ? "active" : "retired",
  termEnd: fmtSlashDate(j.retired),
  birthYear: j.birthYear ?? (j.birth && j.birth.seireki) ?? null,
  // 生年月日：birthDate("YYYY-MM-DD")を優先し、スクレイパー生形式（birthオブジェクト）からも導出
  birthDate: j.birthDate || (j.birth && j.birth.seireki && j.birth.month && j.birth.day
    ? `${j.birth.seireki}-${String(j.birth.month).padStart(2, "0")}-${String(j.birth.day).padStart(2, "0")}`
    : null) || null,
  reading: j.reading || "",
  career: j.career || [],
  previousPost: j.previousPost || null,
  note: j.note || null,
  color: bgColorOf(j.background),
});

// 事件番号の表記ゆれをそろえる。裁判所の正式表記「令和2年（ク）第102号」も、
// サイトの表記「令和2(ク)102」も同じキーにする。事件番号の形でなければ null。
const KANJI_DIGIT = { "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
const KANJI_UNIT = { "十": 10, "百": 100, "千": 1000 };
const kanjiNum = (s) => {
  if (s === "元") return 1;
  if (/^[0-9]+$/.test(s)) return parseInt(s, 10);
  if (![...s].some(ch => ch in KANJI_UNIT)) return parseInt([...s].map(ch => KANJI_DIGIT[ch] ?? "").join(""), 10);
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in KANJI_DIGIT) cur = KANJI_DIGIT[ch];
    else if (ch in KANJI_UNIT) { total += (cur || 1) * KANJI_UNIT[ch]; cur = 0; }
  }
  return total + cur;
};
const NUM = "[0-9〇一二三四五六七八九十百千]+";
const CASE_NO_RE = new RegExp(`^(明治|大正|昭和|平成|令和)(元|${NUM})年?\\(([^()]+)\\)(?:第?(${NUM})号?)?$`);
const caseNoKey = (s) => {
  const t = String(s || "").normalize("NFKC").replace(/\s+/g, "");
  const m = t.match(CASE_NO_RE);
  if (!m) return null;
  return { head: `${m[1]}${kanjiNum(m[2])}(${m[3]})`, num: m[4] ? kanjiNum(m[4]) : null };
};
// 判例の事件番号（「令和6(行ツ)193、令和6(行ヒ)230」のように複数あることもある）が検索キーに当たるか
const caseNoMatches = (no, key) => String(no || "").normalize("NFKC").replace(/\s+/g, "").split(/[、,，]/)
  .some(part => key.num == null ? part.startsWith(key.head) : part === `${key.head}${key.num}`);

// 個別意見の数の表示。連名や追加意見があると「本数」と「人数」がずれるので両方出す
//（opn/opp は build_app_data.py が付ける。無い古いデータは opi のまま）
// 個別意見の数の表記。本数（連名は1本）と書いた人数をいつも並べる（画面ごとに数え方が違って見えないように。外部レビュー12）
const opiLabel = (c) => {
  if (!c.opn) return `個別意見あり`;
  return `個別意見 ${c.opn}本・執筆${c.opp || c.opn}人`;
};

// 判例検索の結果カード（cases_index の軽い項目だけで描画）
// 個別意見の一覧。要約があれば開いて読めるようにする。
// 同じ「補足意見」でも多数意見を強く批判するものと過去意見の引用だけのものがあり、
// 種別バッジだけでは中身が伝わらないため、立場（stance）と要約を出す。
// 立場は種別バッジの補足なので色は付けない（色は意見の種類だけ）
const STANCE_STYLE = {
  "結論に反対":               TAG_GRAY,
  "結論は同じだが理由が異なる": TAG_GRAY,
  "多数意見を補強":            TAG_GRAY,
  "運用や立法への注文":         TAG_GRAY,
  "過去意見の引用のみ":         TAG_GRAY,
};

// 同調（「裁判官Aは、裁判官Bの追加意見に同調する」）がどの意見カードに属するか
const concurOf = (o, concurrences) => (concurrences || []).filter(c =>
  normJ(c.withJudge) === normJ(o.judge) && c.opinionType === o.opinionType);

// 個別意見の並び：氏名 → 意見の種類 → この問いへの立場 → 意見の要約 → 原文（v1.0.38 改善指示書06）
function OpinionList({ opinions, concurrences, onOpenJudge, resolve, level, pdfHref, pdfFull, issues, issueLabels }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (i) => setOpen(prev => {
    const n = new Set(prev);
    n.has(i) ? n.delete(i) : n.add(i);
    return n;
  });
  // やさしい版があれば easy 時に差し替える（無ければ一般のまま）
  const pick = (normal, easy) => (level === "easy" && easy) ? easy : normal;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      {opinions.map((o, i) => {
        const st = pipeOpStyle(o.opinionType);
        const ss = STANCE_STYLE[o.stance] || null;
        // 連名の共同意見は judges[] を持つ。単独なら judge から組み立てる
        const members = (o.judges && o.judges.length)
          ? o.judges
          : [{ name: o.judge, judgeId: o.judgeId }];
        const headline = pick(o.headline, o.headlineEasy);
        const summary = pick(o.summary, o.summaryEasy);
        const has = !!(summary || headline);
        const isOpen = open.has(i);
        const only = members.length === 1 ? resolve(members[0].name) : null;
        const joined = concurOf(o, concurrences);
        // 追加意見は、直前の共同意見などに付け足したものなので一段下げて見せる
        const isAdd = String(o.opinionType || "").startsWith("追加");
        const act = () => { if (has) toggle(i); else if (only && onOpenJudge) onOpenJudge(only); };
        return (
          <div key={i} style={{ ...opinionCard(st), borderRadius: 10, overflow: "hidden", marginLeft: isAdd ? 18 : 0 }}>
            <div onClick={act} role="button" tabIndex={0} onKeyDown={keyActivate(act)}
              style={{ padding: "10px 12px", cursor: "pointer" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>
                  {members.map(m => m.name).join("・")}
                </span>
                {members.length > 1 && (
                  <span style={{ fontSize: 10, fontWeight: 700, color: "var(--sub)" }}>{members.length}名の連名</span>
                )}
                {isAdd && <span style={{ fontSize: 10, color: "var(--sub)" }}>↳</span>}
                <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 7px", borderRadius: 10, ...opinionBadge(st) }}>{o.opinionType}</span>
                {ss && <span style={{ fontSize: 10, fontWeight: 700, color: ss.text, padding: "1px 7px", borderRadius: 10, background: "white", border: `1px solid ${ss.border}` }}>{o.stance}</span>}
                <span style={{ marginLeft: "auto", fontSize: 10, color: "var(--sub)" }}>{has ? (isOpen ? "▲" : "▼") : (only && onOpenJudge ? "▶" : "")}</span>
              </div>
              {/* この問いへの立場（「問いごとの答えと人数」がある判例だけ） */}
              {(() => {
                const st = issueStances(members.map(m => m.name), issues, issueLabels);
                if (!st.length) return null;
                return (
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "2px 12px", marginTop: 6, fontSize: 12.5, color: "#334155" }}>
                    <span style={{ fontSize: 12, color: "var(--sub)" }}>この問いへの立場</span>
                    {st.map((x, k) => (
                      <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <VoteDot k={x.k} size={10} />{x.label}：<b style={{ color: ISSUE_COLORS[x.k] || "#334155" }}>{x.side}</b>
                      </span>
                    ))}
                  </div>
                );
              })()}
              {headline && (
                <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginTop: 6, lineHeight: 1.55 }}>{headline}</div>
              )}
              {joined.length > 0 && (
                <div style={{ fontSize: 11.5, color: "#475569", marginTop: 4 }}>
                  {joined.map(c => c.judge).join("・")}判事が同調
                </div>
              )}
              {/* 要約がない意見も、原文の頁へは進めるようにする */}
              {!has && o.page > 0 && pdfHref && (
                <a href={pdfHref(o.page)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
                  style={{ display: "inline-block", marginTop: 6, fontSize: 12, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2 }}>原文で読む（PDF・{o.page}頁）</a>
              )}
            </div>
            {isOpen && has && (
              <div style={{ padding: "12px 14px", borderTop: `1px solid ${st.border}`, background: "white" }}>
                {summary && <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 4 }}>意見の要約（このサイトが原文をもとに作成）</div>}
                {summary && <div style={{ fontSize: 14.5, color: "#334155", lineHeight: 1.8 }}>{summary}</div>}
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
                  {o.page > 0 && pdfHref ? (
                    <a href={pdfHref(o.page)} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2 }}>
                      {members.length > 1 ? `${members.length}名の${o.opinionType}` : `${members[0].name}裁判官の${o.opinionType}`}を原文で読む（PDF・{o.page}頁から）<ExtIcon size={11} />
                    </a>
                  ) : pdfFull && (
                    // 書き出しの頁が分からない意見は全文へ（頁を指定できないことを文言で示す）
                    <a href={pdfFull} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2 }}>
                      原文で読む（判決全文PDF・頁は未確認）<ExtIcon size={11} />
                    </a>
                  )}
                  {o.bodyLength > 0 && <span style={{ fontSize: 11, color: "var(--sub)" }}>意見の全文 約{o.bodyLength.toLocaleString()}字</span>}
                  {members.map((m, k) => {
                    const jd = resolve(m.name);
                    if (!jd || !onOpenJudge) return null;
                    const go = (e) => { e.stopPropagation(); onOpenJudge(jd); };
                    return (
                      <span key={k} onClick={go} role="button" tabIndex={0} onKeyDown={keyActivate(go)}
                        style={{ fontSize: 11, fontWeight: 700, color: "#334155", cursor: "pointer" }}>
                        {m.name}判事のページへ ▶
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// テーマ別：事件名からは中身が分からない判例を、争点ごとに束ねて見せる
// テーマのページの「まず読む判例」と判例の一覧（v1.0.66・改善指示書11）。
//   見出しは事件名ではなく問い（q）。問いの無い判例は、これまでどおり事件名と一行要約。q・a・no はビルド時に scripts/gen-votes.mjs が付ける。
//   選挙の判例（elec のあるテーマ）は、衆院選・参院選・地方議会で絞り込める。選んだ種類は URL（?elec=）にも残し、
//   判例を読んで戻ったときや、リンクを送ったときに同じ一覧になるようにする。
//   key={slug} で使う（別のテーマへ移ったら、絞り込みを初めの状態に戻す）。
const ELEC_KINDS = ["衆院選", "参院選", "地方議会"];
const elecKind = (e) => (!e ? null : /衆院選$/.test(e) ? "衆院選" : /参院選$/.test(e) ? "参院選" : "地方議会");
function TopicCases({ topic, lower, onOpenCase }) {
  const all = topic.cases || [];
  const kinds = ELEC_KINDS.map(k => [k, all.filter(c => elecKind(c.elec) === k).length]).filter(x => x[1] > 0);
  const [kind, setKind] = useState(() => {
    const k = new URLSearchParams(window.location.search).get("elec");
    return kinds.length > 1 && kinds.some(x => x[0] === k) ? k : null;
  });
  const [onlyLower, setOnlyLower] = useState(false);
  const pickKind = (k) => {
    setKind(k);
    window.history.replaceState({}, "", window.location.pathname + (k ? `?elec=${encodeURIComponent(k)}` : ""));
  };
  const base = kind ? all.filter(c => elecKind(c.elec) === kind) : all;
  const nLower = lower ? base.filter(c => lower[c.id]).length : 0;
  const shown = onlyLower && lower ? base.filter(c => lower[c.id]) : base;
  const byId = new Map(all.map(c => [String(c.id), c]));
  const picks = (topic.picks || []).map(p => ({ c: byId.get(String(p.id)), why: p.why })).filter(p => p.c);
  // 同じ選挙（elec）・同じ日の判決を束ねて見出しを付ける。正式事件名が同じでも選べるように（2026-12-05 外部レビュー10）
  const groups = [];
  for (const c of shown) {
    const key = c.elec ? `e:${c.elec}` : `d:${c.sd}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(c);
    else groups.push({ key, elec: c.elec, date: c.date, items: [c] });
  }
  return (
    <>
      {picks.length > 0 && (
        <section aria-labelledby="topic-picks" style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "16px 18px 6px", marginBottom: 18 }}>
          <h2 id="topic-picks" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", margin: "0 0 8px", lineHeight: 1.5 }}><HeadIcon name="book" />まず読む判例</h2>
          {picks.map(({ c, why }) => (
            <a key={c.id} href={buildPath("case", c.id)} onClick={spaClick(() => onOpenCase(c.id))}
              style={{ display: "block", padding: "10px 0", borderTop: "1px solid var(--line)", textDecoration: "none", color: "#0f172a" }}>
              <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)", lineHeight: 1.6 }}>
                {c.elec && <span style={{ fontWeight: 700, marginRight: 10 }}>{c.elec}</span>}{c.date}判決
              </span>
              <span style={{ display: "block", fontSize: 14.5, fontWeight: 700, lineHeight: 1.6 }}>{why}<span className="go-mark" style={{ fontSize: 9, marginLeft: 6 }}>▶</span></span>
            </a>
          ))}
        </section>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px 14px", flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", margin: 0, lineHeight: 1.5 }}>このテーマの判例（新しい順）</h2>
          {kinds.length > 1 && (
            <div role="group" aria-label="選挙の種類で絞り込む" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {[[null, all.length], ...kinds].map(([k, n]) => {
                const on = kind === k;
                return (
                  <button key={k || "all"} type="button" onClick={() => pickKind(k)} aria-pressed={on}
                    style={{ padding: "6px 13px", borderRadius: 999, border: "none", cursor: "pointer", fontSize: 12.5, fontWeight: 700, background: on ? "var(--navy)" : "var(--line)", color: on ? "white" : "#475569", fontFamily: "inherit" }}>{k || "すべて"} {n}</button>
                );
              })}
            </div>
          )}
        </div>
        {(nLower > 0 || onlyLower) && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#334155", cursor: "pointer" }}>
            <input type="checkbox" checked={onlyLower} onChange={e => setOnlyLower(e.target.checked)} />
            下級審掲載あり（{nLower}件）
          </label>
        )}
      </div>
      {!shown.length && <p style={{ fontSize: 14, color: "#475569", margin: "0 0 14px" }}>条件に合う判例はありません。</p>}
      <div style={{ display: "grid", gap: 14 }}>
        {groups.map(g => {
          const head = g.elec
            ? `${g.elec}${g.items.length > 1 ? `（${g.items.length}件）` : ""}`
            : g.items.length > 1 ? `${g.date}に出た${g.items.length}つの判決` : null;
          return (
            <div key={g.key + g.items[0].id}>
              {head && (
                <h3 style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 6px", display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  {head}
                  {g.elec && <span style={{ fontSize: 12, fontWeight: 400, color: "var(--sub)" }}>{g.date}判決</span>}
                </h3>
              )}
              <div style={{ display: "grid", gap: 8 }}>
                {/* 問いがある判例は、問いと答えで中身が分かるので一行要約（gist）を省く */}
                {g.items.map(c => <CaseCard key={c.id} c={c.q ? { ...c, gist: "" } : c} onClick={onOpenCase} lower={lower && lower[c.id]} />)}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function TopicsView({ data, active, setActive, onOpenCase }) {
  const wide = useMinWidth(900);
  const lower = useLowerCourts();
  if (!data) {
    return <div style={{ background: "white", borderRadius: 10, padding: "40px 24px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>テーマを読み込んでいます…</div>;
  }
  const topics = data.topics || [];
  if (!topics.length) {
    return <div style={{ background: "white", borderRadius: 10, padding: "40px 24px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>テーマがまだありません。</div>;
  }

  const cur = topics.find(t => t.slug === active);

  if (!cur) {
    return (
      <div>
        <div style={{ background: "white", borderRadius: 10, padding: "14px 18px", marginBottom: 18, display: "flex", gap: 12, alignItems: "flex-start", border: "1px solid var(--line)" }}>
          
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>テーマ別とは？</div>
            <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.7 }}>
              最高裁の事件名は「損害賠償請求事件」のような法律上の名称のため、一覧を見ても何が争われたのか分かりません。ここでは判決本文をもとに、争点ごとに判例を束ねています。
              {data.topicCount ? `全${data.topicCount}テーマ・延べ${data.caseCount}件。` : ""}
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gap: 10, gridTemplateColumns: wide ? "repeat(2, minmax(0, 1fr))" : "1fr" }}>
          {topics.map(t => {
            const open = () => setActive(t.slug);
            return (
              <div key={t.slug} onClick={open} role="button" tabIndex={0} onKeyDown={keyActivate(open)}
                style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, marginBottom: 6 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
                    {t.label}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span>
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", whiteSpace: "nowrap" }}>{t.count}件</span>
                </div>
                {t.lead && <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.6, marginBottom: 6 }}>{t.lead}</div>}
                {t.span && <div style={{ fontSize: 11, color: "var(--sub)" }}>{t.span}</div>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div>

      <div style={{ background: "linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%)", borderRadius: 10, padding: "20px 22px", marginBottom: 14 }}>
        <h1 style={{ fontSize: 19, fontWeight: 700, color: "white", margin: "0 0 8px" }}>{cur.label}の判例</h1>
        {cur.lead && <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.7, marginBottom: 8 }}>{cur.lead}</div>}
        <div style={{ fontSize: 12, color: "#94a3b8" }}>{cur.count}件{cur.span ? ` ・ ${cur.span}` : ""}</div>
      </div>

      {/* このテーマの、これからの判決・弁論（ビルド時に scripts/gen-hearings.mjs が付ける。v1.0.66） */}
      {(cur.hearing || []).filter(h => h.d >= jstToday()).map(h => (
        <a key={h.slug} href={hearingHref(h.slug)} onClick={spaClick(() => goPath(hearingHref(h.slug)))}
          style={{ display: "flex", gap: 14, alignItems: "center", background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 16px", marginBottom: 14, textDecoration: "none", color: "#0f172a" }}>
          <DateBox d={h.d} today={jstToday()} />
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--sub)", lineHeight: 1.6 }}>{h.kind}の予定・{h.div}・{h.t}{h.label ? `　${h.label}` : ""}</span>
            <span style={{ display: "block", fontSize: 15, fontWeight: 700, lineHeight: 1.6 }}>{h.title}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
          </span>
        </a>
      ))}

      {/* 解説（人が書いた記事）。判例リストの前に置き、テーマの全体像から読ませる */}
      {(cur.essay || []).length > 0 && (
        <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "20px 22px", marginBottom: 16 }}>
          {cur.essayTitle && (
            <h2 style={{ fontSize: 17, fontWeight: 700, color: "#0f172a", margin: "0 0 14px", lineHeight: 1.5 }}>{cur.essayTitle}</h2>
          )}
          {cur.essay.map((para, i) => (
            <p key={i} style={{ fontSize: 14, color: "#334155", lineHeight: 2, margin: i === 0 ? "0 0 14px" : "0 0 14px" }}>{para}</p>
          ))}
        </div>
      )}

      <TopicCases key={cur.slug} topic={cur} lower={lower} onOpenCase={onOpenCase} />
    </div>
  );
}

// =====================
// トップの「今日の問い」「新着の割れた判決」
// データはビルド時生成の app-data/home.json（scripts/gen-home.mjs）。
// 取得できない・問いが0件のときは何も描画しない（既存のトップ表示に影響させない）。
// =====================
// 日本時間の今日を yyyymmdd の数値で返す（端末のタイムゾーンに依らず全員同じ日付にする）
const jstToday = () => {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};
// 割れ方の表示（事件の結論への賛否）。裁判体の人数が分かれば「3対2」、分からなければ反対意見の人数だけ
const splitLabel = (c) => {
  if (!c.dn) return c.opi ? `個別意見 ${c.opi}件` : "";
  if (c.iv != null && c.vt && c.iv !== votesResult(c.vt)) return votesText(c.vt, 1); // benchLabel と同じ
  if (c.pn > c.dn) return `${c.pn - c.dn}対${c.dn}`;
  return `反対意見 ${c.dn}人`;
};
// 「最高裁の答え」の横に書く人数（v1.0.65）。問いへの人数（iv）が分かればそれ。分からなければ、結論への賛否だと分かるように書く
const answerVotes = (c) => (c.iv != null ? c.iv : c.dn && c.pn > c.dn ? `結論は${splitLabel(c)}` : splitLabel(c));

function HomeFeed({ openCase, judges, onJudge, openPage, onOpinion, onAllOpinions, onReview }) {
  const [list, setList] = useState(null);
  const [features, setFeatures] = useState(null); // 今週の3本（home.json の features。src/features.json に人数を付けたもの）
  const [schedAll, setSchedAll] = useState(false); // 直近の予定：最初は2件だけ
  const [news, setNews] = useState([]);
  const newsShown = 3; // ホームに出す件数。残りはお知らせのページ（/news）で
  const [hearings, setHearings] = useState([]);
  const [revealed, setRevealed] = useState(false);
  const [ready, setReady] = useState(false);
  const [topics, setTopics] = useState([]); // テーマから探す（home.json の topics。v1.0.39）
  const [recentTab, setRecentTab] = useState("new"); // 最近の最高裁：new 新着 / split 割れた判決 / fresh 個別意見つき
  const [rankType, setRankType] = useState("cases"); // 閲覧ランキング：cases / judges
  const [rankMore, setRankMore] = useState(false); // 閲覧ランキング：最初は5位まで
  const rank = useRanking();
  const wide = useMinWidth(900); // 広い画面は2段組（右列は短い区画）
  useEffect(() => {
    let alive = true;
    // 3つのデータをまとめて待ってから一度に表示する（枠が1つずつ遅れて出て、画面がずれるのを防ぐ）。
    // トップを直接開いたときは、index.html の先読み（window.__homePre）を使う。
    const get = (url) => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const pre = (typeof window !== "undefined" && window.__homePre) || {};
    Promise.all([
      pre.home || get(`${DATA_BASE}/home.json`),
      // 開廷期日：scripts/hearings.py が毎日更新する（これからの判決・弁論と、出た判決の結果）
      pre.hearings || get(`${DATA_BASE}/hearings.json`),
      // お知らせ：public/news.json を手で編集する（新しいものを上に足す）
      // [{date:"YYYY-MM-DD", text:"…"}]。本文中に [見出し](/guide/…) と書くと、その部分がリンクになる
      pre.news || get("/news.json"),
    ]).then(([h, hr, nw]) => {
      if (!alive) return;
      setList(h && Array.isArray(h.cases) ? h.cases : []);
      setFeatures(h && h.features && Array.isArray(h.features.items) && h.features.items.length ? h.features : null);
      setTopics(h && Array.isArray(h.topics) ? h.topics : []);
      setHearings(hr && Array.isArray(hr.items) ? hr.items : []);
      setNews(visibleNews(nw));
      setReady(true);
    });
    return () => { alive = false; };
  }, []);

  // 注目の個別意見：日替わりで3件（日付から決まるので、全員に同じものが出る）
  // 「裁判官の視点」なので、裁判官の名前がある意見だけから選ぶ（全員一致の多数意見は除く。v1.0.38）
  const picks = useMemo(() => {
    const pool = NOTABLE_OPINIONS.filter(o => o.judgeName);
    const n = pool.length;
    if (!n) return [];
    const start = (Math.imul(jstToday(), 40503) >>> 0) % n;
    return [0, 1, 2].map(k => pool[(start + k * Math.max(1, Math.floor(n / 3))) % n]).filter((o, i, arr) => arr.indexOf(o) === i);
  }, []);

  // 今日の問い：日付から決まる1件（全員に同じものが出る。日付が変われば入れ替わる）
  const today = useMemo(() => {
    if (!list || !list.length) return null;
    const pool = [...list].sort((a, b) => Number(a.id) - Number(b.id));
    const h = Math.imul(jstToday(), 2654435761) >>> 0;
    return pool[h % pool.length];
  }, [list]);

  // 新着の割れた判決：反対意見のあるものを新しい順に5件。
  // 同じ日・同じ事件名（選挙無効訴訟など、同種の事件が並ぶもの）は1件にまとめる
  const split = useMemo(() => {
    if (!list) return [];
    const groups = new Map();
    for (const c of list) {
      if (!c.dn) continue;
      const k = `${c.dt}|${c.t}`;
      const g = groups.get(k);
      if (g) g.more++;
      else if (groups.size < 5) groups.set(k, { c, more: 0 });
    }
    return [...groups.values()];
  }, [list]);

  // 新着の判例（最近の最高裁の「新着」タブ）：新しい順に5件。同じ日・同じ事件名は1件にまとめる（v1.0.39）
  const latest = useMemo(() => {
    if (!list) return [];
    const groups = new Map();
    for (const c of list) {
      const k = `${c.dt}|${c.t}`;
      const g = groups.get(k);
      if (g) g.more++;
      else if (groups.size < 5) groups.set(k, { c, more: 0 });
    }
    return [...groups.values()];
  }, [list]);

  // これからの最高裁：今日以降の期日（早い順）と、直近14日に出た判決（新しい順）
  const schedule = useMemo(() => {
    const t = jstToday();
    const d0 = new Date(Date.UTC(Math.floor(t / 10000), Math.floor(t / 100) % 100 - 1, t % 100) - 14 * 86400000);
    const from = d0.getUTCFullYear() * 10000 + (d0.getUTCMonth() + 1) * 100 + d0.getUTCDate();
    return {
      today: t,
      upcoming: hearings.filter(h => h.d >= t),
      decided: hearings.filter(h => h.d < t && h.d >= from && h.kind === "判決").reverse(),
    };
  }, [hearings]);

  // 新着の個別意見つき判決：結論は一致したが補足意見・意見が付いたものを新しい順に5件。
  // 反対意見つきは「新着の割れた判決」に出るので、ここには出さない（重複させない）。
  // 当日の大法廷判決のように、結論は全員一致でも理由が分かれた判決を拾うための枠。
  const fresh = useMemo(() => {
    if (!list) return [];
    const groups = new Map();
    for (const c of list) {
      // 反対意見つきは「割れた判決」へ。個別意見0本の判決は説明（補足意見・意見つき）に合わないので出さない（2026-12-05 外部レビュー05）
      if (c.dn || !c.opi) continue;
      const k = `${c.dt}|${c.t}`;
      const g = groups.get(k);
      if (g) g.more++;
      else if (groups.size < 5) groups.set(k, { c, more: 0 });
    }
    return [...groups.values()];
  }, [list]);

  // 過去の今日の判決：今日と同じ月日の判決を最大3件。
  // その日に該当が無い年もあるので、無ければ1日ずつ（最大6日前まで）さかのぼって探す
  const anniv = useMemo(() => {
    if (!list || !list.length) return null;
    const ymd = jstToday();
    const base = Date.UTC(Math.floor(ymd / 10000), Math.floor(ymd / 100) % 100 - 1, ymd % 100);
    for (let off = 0; off < 7; off++) {
      const d = new Date(base - off * 86400000);
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
      const items = list.filter(c => c.sd % 10000 === m * 100 + day && Math.floor(c.sd / 10000) < y);
      if (!items.length) continue;
      // 割れた判決を先に、その中では新しい順
      items.sort((a, b) => (b.dn > 0) - (a.dn > 0) || b.sd - a.sd);
      return { off, m, day, items: items.slice(0, 3).map(c => ({ c, years: y - Math.floor(c.sd / 10000) })) };
    }
    return null;
  }, [list]);

  // 次の定年退官：生年月日が分かる現職のうち、退官日がいちばん近い人
  const nextRetire = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let best = null;
    for (const j of judges || []) {
      if (j.status !== "active") continue;
      const info = retireInfoOf(j);
      if (!info.exact || !info.retireDate || info.retireDate < start) continue;
      if (!best || info.retireDate < best.info.retireDate) best = { j, info };
    }
    return best ? { ...best, days: Math.round((best.info.retireDate - start) / 86400000) } : null;
  }, [judges]);

  // 読み込み中は画面1枚ぶんの場所を空けておく（下の一覧が先に出て、あとから押し下げられるのを防ぐ）
  if (!ready) return <div aria-hidden="true" style={{ minHeight: "100vh" }} />;
  // ===== トップの組み立て（v1.0.39 画面案04を参考に上段を組み替え。v1.0.38 までの区画はすべて残す）=====
  // PC：上段2列［左：最近の最高裁 → 今週の3本 → テーマから探す｜右：閲覧ランキング → 直近の予定 → 過去の今日の判決 → 次の定年退官］
  //     → 裁判官の視点 → 事件をふり返る → 参加する → 基礎から知る → お知らせ
  // スマホ：最近の最高裁 → 閲覧ランキング → 今週の3本 → テーマから探す → 直近の予定 → 過去の今日 → 定年退官 → 以下PCと同じ
  // 見出しは左の縦線つきにそろえる（区画の外の見出しも、カードの中の見出しも同じ形）
  const head = { fontSize: wide ? 21 : 19, fontWeight: 800, color: "#0f172a", lineHeight: 1.4, letterSpacing: 0 };
  const card = { background: "white", borderRadius: 10, border: "1px solid var(--line)", padding: wide ? "18px 22px" : "16px 16px" };
  const barTitle = (text, style, id) => (
    <h2 id={id} style={{ ...style, margin: 0, display: "flex", alignItems: "center", gap: 9 }}>
      <span aria-hidden="true" style={{ flexShrink: 0, width: 4, height: "1.05em", borderRadius: 2, background: INK }} />{text}
    </h2>
  );
  const secHead = (text, right) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "4px 12px", flexWrap: "wrap", margin: "0 0 12px" }}>
      {barTitle(text, head)}
      {right}
    </div>
  );
  // カードの中の見出し（下に細い線）
  const cardHead = (id, text, right) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px 12px", flexWrap: "wrap", paddingBottom: 10, marginBottom: 2, borderBottom: "1px solid var(--line)" }}>
      {barTitle(text, { fontSize: 17.5, fontWeight: 800, color: "#0f172a", lineHeight: 1.4 }, id)}
      {right}
    </div>
  );
  const subNote = (text) => <span style={{ fontSize: 12, color: "var(--sub)" }}>{text}</span>;
  // 切り替えタブ（最近の最高裁・閲覧ランキング）
  const tabs = (label, items, value, onPick, stretch) => (
    <div role="tablist" aria-label={label} style={{ display: stretch ? "flex" : "inline-flex", gap: 2, padding: 3, borderRadius: 8, background: "var(--tag)", border: "1px solid var(--line)" }}>
      {items.map(([k, t]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onPick(k)}
          style={{ flex: stretch ? 1 : "none", padding: stretch ? "4px 6px" : "4px 11px", borderRadius: 6, border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap",
            background: value === k ? INK : "transparent", color: value === k ? "white" : "#475569" }}>{t}</button>
      ))}
    </div>
  );
  const more = (href, text, onClick) => (
    <a href={href} onClick={spaClick(onClick || (() => goPath(href)))} style={{ fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{text} →</a>
  );
  const go = (href) => spaClick(() => goPath(href));
  const todaySplit = today ? answerVotes(today) : "";

  // ---- 今週の3本 ----
  const featuresEl = features && (() => {
    const [main, ...rest] = features.items;
    const upd = String(features.updated || "");
    const stale = (() => { const d = new Date(upd + "T00:00:00+09:00"); return isNaN(d) || (Date.now() - d.getTime()) > 8 * 86400000; })();
    const updText = upd ? `特集の更新 ${upd.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, "$1年$2月$3日")}` : "";
    return (
      <section aria-labelledby="feat-head" style={{ marginBottom: 20 }}>
        {secHead(<span id="feat-head">{stale ? "おすすめの3本" : "今週の3本"}</span>, <span style={{ fontSize: 12.5, color: "var(--sub)" }}>過去の裁判を読み解く{updText && !stale ? `　${updText}` : ""}</span>)}
        {/* 1本目：人数図・見出し・補足・記事へのリンク */}
        <article style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
          {main.figure && (
            <a href={main.href} onClick={go(main.href)} style={{ display: "block", background: INK, color: "white", padding: wide ? "18px 24px 16px" : "16px 16px 14px", textDecoration: "none" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#cbd5e1" }}>{main.kicker}{main.year ? `　／　${main.year}` : ""}</div>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${main.figure.length}, minmax(0, 1fr))`, marginTop: 10 }}>
                {main.figure.map((fg, k) => (
                  <div key={k} style={{ display: "flex", flexDirection: "column", paddingLeft: k ? (wide ? 22 : 12) : 0, paddingRight: 8, borderLeft: k ? "1px solid #475569" : "none", minWidth: 0 }}>
                    <div style={{ flex: 1, fontSize: wide ? 14.5 : 13, fontWeight: 700, color: "#e2e8f0", lineHeight: 1.5 }}>{fg.label}</div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 4, flexWrap: "wrap" }}>
                      <span style={{ fontSize: wide ? 60 : 46, fontWeight: 800, lineHeight: 1.1 }}>{fg.n}</span>
                      <span style={{ fontSize: wide ? 18 : 15, fontWeight: 700 }}>人</span>
                      <span style={{ fontSize: 12, color: "#cbd5e1", marginLeft: 4 }}>{fg.total}人中</span>
                    </div>
                    {/* 裁判体の全員を並べ、その側の人だけを意見の種類の色にする（暗い丸はそれ以外の人） */}
                    <div className="bench-row" style={{ "--dot": `${wide ? 13 : 11}px`, marginTop: 6 }} role="img" aria-label={`${fg.total}人中${fg.n}人${fg.names.length ? `：${fg.names.join("、")}` : ""}`}><div>
                      {[...Array.from({ length: Math.max(0, fg.total - fg.n) }, () => -1), ...(fg.kinds || Array.from({ length: fg.n }, () => 0))].map((kd, m) => (
                        <span key={m} style={{ height: "var(--dot)", borderRadius: "50%", background: kd < 0 ? "#4a5f86" : VOTE_KINDS[kd][1].on }} />
                      ))}
                    </div></div>
                  </div>
                ))}
              </div>
              {main.diff && main.diff.length > 0 && (
                <div style={{ fontSize: 12.5, color: "#e2e8f0", marginTop: 10, lineHeight: 1.6 }}>
                  {main.diffKinds && <span aria-hidden="true" style={{ display: "inline-block", width: 11, height: 11, borderRadius: "50%", background: VOTE_KINDS[main.diffKinds[0]][1].on, verticalAlign: "-0.08em", marginRight: 6 }} />}
                  {main.diffNote || `差の${main.diff.length}人：${main.diff.join("・")}`}
                  <span style={{ color: "#cbd5e1" }}>（2つの数字は別々の問いへの人数です）</span>
                </div>
              )}
            </a>
          )}
          <div style={{ padding: wide ? "16px 24px 18px" : "14px 16px 16px" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--sub)" }}>{main.slot}{!main.figure && main.year ? `　／　${main.year}` : ""}</div>
            <h3 style={{ fontSize: wide ? 25 : 21, fontWeight: 800, color: "#0f172a", lineHeight: 1.45, margin: "4px 0 8px" }}>
              <a href={main.href} onClick={go(main.href)} style={{ color: "inherit", textDecoration: "none" }}>{main.title}</a>
            </h3>
            {main.sub && <p style={{ fontSize: 15.5, lineHeight: 1.75, color: "#475569", margin: "0 0 10px" }}>{main.sub}</p>}
            <a href={main.href} onClick={go(main.href)} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 4 }}>{main.cta || "記事を読む"} →</a>
          </div>
        </article>
        {/* 2本目・3本目：短い行 */}
        <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, marginTop: 10, padding: wide ? "0 22px" : "0 16px" }}>
          {rest.map((it, i) => (
            <a key={it.href} href={it.href} onClick={go(it.href)} style={{ display: "flex", gap: 14, alignItems: "flex-start", padding: "14px 0", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
              {it.mark && (
                <span aria-hidden="true" style={{ flexShrink: 0, width: wide ? 76 : 62, padding: "8px 4px", borderRadius: 8, background: TAG_GRAY.bg, border: `1px solid ${TAG_GRAY.border}`, textAlign: "center", fontSize: wide ? 14 : 12.5, fontWeight: 700, color: "#334155", lineHeight: 1.5 }}>
                  {it.mark[0]}<span style={{ display: "block", height: 1, background: "#94a3b8", margin: "3px 6px" }} />{it.mark[1]}
                </span>
              )}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--sub)" }}>{it.slot}{it.kicker ? `　／　${it.kicker}` : ""}</span>
                <span style={{ display: "block", fontSize: wide ? 18 : 16.5, fontWeight: 800, lineHeight: 1.5, margin: "2px 0 2px" }}>{it.title}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
                {it.sub && <span style={{ display: "block", fontSize: 14, color: "#475569", lineHeight: 1.7 }}>{it.sub}</span>}
                {it.year && <span style={{ display: "block", fontSize: 12, color: "var(--sub)", marginTop: 2 }}>{it.year}</span>}
              </span>
            </a>
          ))}
        </div>
      </section>
    );
  })();

  // ---- 直近の予定（PCは特集の右に2件、スマホは3本の直後）。残りと「判決が出ました」は開いて見る ----
  const upcoming = schedule.upcoming;
  const shownUp = schedAll ? upcoming : upcoming.slice(0, 2);
  const hiddenN = (upcoming.length - shownUp.length) + (schedAll ? 0 : schedule.decided.length);
  const hearingsEl = (upcoming.length > 0 || schedule.decided.length > 0) && (
    <section aria-labelledby="sched-head" style={{ ...card, marginBottom: 20 }}>
      {cardHead("sched-head", "直近の予定", subNote("最高裁が公表している判決・弁論の予定"))}
      {shownUp.map((h, i) => {
        return (
          <div key={`${h.d}-${h.no}`} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "10px 0", borderTop: i ? "1px solid var(--line)" : "none" }}>
            <DateBox d={h.d} today={schedule.today} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>{h.kind}{h.div ? `・${h.div}` : ""}{h.t ? `・${h.t}` : ""}{h.n > 1 ? `・同種${h.n}件` : ""}</div>
              {/* 事案ごとの固定ページへ（v1.0.66）。判決が出たあとも同じURLで結果を読める */}
              {h.slug
                ? <a href={hearingHref(h.slug)} onClick={spaClick(() => openPage(`hearing-${h.slug}`))} style={{ display: "block", fontSize: 14.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.5, textDecoration: "none" }}>{h.q || `${h.name}事件`}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></a>
                : <div style={{ fontSize: 14.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>{h.q || `${h.name}事件`}</div>}
              {schedAll && h.sum && <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.7, marginTop: 4 }}>{h.sum}</div>}
              {schedAll && (
                <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 4, lineHeight: 1.7 }}>
                  {h.q ? `${h.name}　` : ""}{h.no}{h.presiding ? `　裁判長：${h.presiding}` : ""}{h.note ? `　傍聴：${h.note}` : ""}
                  {h.gaiyo && <>　<a href={h.gaiyo} target="_blank" rel="noopener noreferrer" style={{ color: LINK_COLOR }}>事案の概要（裁判所PDF）</a></>}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {schedAll && schedule.decided.length > 0 && (
        <div style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 2 }}>判決が出ました</div>
          {schedule.decided.map((h, i) => {
            const c = h.caseId && list ? list.find(x => x.id === h.caseId) : null;
            const sp = c ? answerVotes(c) : "";
            // 判決文が載ったものは判例ページへ、まだのものは固定ページへ
            const to = h.caseId ? () => openCase(h.caseId) : h.slug ? () => openPage(`hearing-${h.slug}`) : null;
            return (
              <div key={`${h.d}-${h.no}`} onClick={to || undefined} role={to ? "button" : undefined} tabIndex={to ? 0 : undefined} onKeyDown={to ? keyActivate(to) : undefined}
                style={{ padding: "8px 0", cursor: to ? "pointer" : "default", borderTop: i ? "1px solid var(--line)" : "none" }}>
                <div style={{ fontSize: 12, color: "var(--sub)" }}>{Math.floor(h.d / 100) % 100}/{h.d % 100}　{h.div}{h.n > 1 ? `　同種${h.n}件` : ""}</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>{h.rq || h.q || `${h.name}事件`}{to && <span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span>}</div>
                {h.ra
                  ? <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.6, marginTop: 2 }}>→ {h.ra}{sp ? `（${sp}）` : ""}</div>
                  : <div style={{ fontSize: 12, color: "var(--sub)", marginTop: 2 }}>{h.caseId ? "判決が掲載されました" : "判決文が公開され次第、結果を載せます。"}</div>}
              </div>
            );
          })}
        </div>
      )}
      {(hiddenN > 0 || schedAll) && (
        <button type="button" onClick={() => setSchedAll(v => !v)} aria-expanded={schedAll}
          style={{ display: "block", width: "100%", marginTop: 8, padding: "8px 0", borderRadius: 8, border: "1px solid var(--line)", background: "var(--panel)", color: "#334155", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
          {schedAll ? "閉じる" : `ほかの予定と最近の判決（${hiddenN}件）`}
        </button>
      )}
      {schedAll && <div style={{ marginTop: 10, textAlign: "right" }}>{more("/hearing", "予定と結果をすべて見る", () => openPage("hearing"))}</div>}
      {schedAll && (
        <div style={{ fontSize: 11.5, color: "var(--sub)", marginTop: 8, lineHeight: 1.7 }}>
          ※ 最高裁が二審の結論を変えるときは、原則として弁論を開きます（<span onClick={() => openPage && openPage("guide-benron")} role="button" tabIndex={0} onKeyDown={keyActivate(() => openPage && openPage("guide-benron"))} style={{ color: LINK_COLOR, cursor: "pointer", textDecoration: "underline" }}>くわしく</span>）。問いと説明は、主に裁判所が公表した「事案の概要」をもとにAIが作成したものです。
        </div>
      )}
    </section>
  );

  // ---- 裁判官の視点（注目の個別意見から3件。日替わり）：氏名 → 事件名 → 意見の種類 → 理由の要約 → この意見を読む ----
  const viewpointsEl = onOpinion && picks.length > 0 && (
    <section aria-labelledby="vp-head" style={{ marginBottom: 22 }}>
      {secHead(<span id="vp-head">裁判官の視点</span>, more("/opinions", `注目の個別意見をすべて見る（${NOTABLE_OPINIONS.length}件）`, onAllOpinions))}
      <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(3, minmax(0, 1fr))" : "minmax(0, 1fr)", gap: 12 }}>
        {picks.map(o => {
          const ts = OPINION_TYPE_STYLE[o.opinionType] || TYPE_COLOR.maj;
          const jd = (judges || []).find(j => j.id === o.judgeId || normJ(j.name) === normJ(o.judgeName));
          return (
            <article key={o.id} style={{ ...card, ...opinionCard(ts), display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {jd && onJudge
                  ? <a href={`/judge/${encodeURIComponent(jd.id)}`} onClick={spaClick(() => onJudge(jd))} style={{ fontSize: 16, fontWeight: 800, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: "var(--line-strong)" }}>{o.judgeName} 裁判官</a>
                  : <span style={{ fontSize: 16, fontWeight: 800, color: "#0f172a" }}>{o.judgeName || "裁判官全員"}</span>}
                <span style={{ fontSize: 12, fontWeight: 700, padding: "1px 8px", borderRadius: 6, ...opinionBadge(ts) }}>{String(o.opinionType || "").replace(/（.*）/, "")}</span>
              </div>
              <div style={{ fontSize: 13, color: "#475569", marginTop: 4, lineHeight: 1.6 }}>{o.caseName}<span style={{ color: "var(--sub)" }}>　{o.date}</span></div>
              <p style={{ fontSize: 14.5, color: "#334155", lineHeight: 1.75, margin: "8px 0 10px", display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden", flex: 1 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginRight: 6 }}>意見の要約</span>{o.dissent || o.aiSummary || o.significance || ""}
              </p>
              <a href={`/opinion/${o.id}`} onClick={spaClick(() => onOpinion(o))} style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 3 }}>この意見を読む →</a>
            </article>
          );
        })}
      </div>
    </section>
  );

  // ---- 事件をふり返る（特集と重ならない3本）：事件名と、その事件ならではの疑問 ----
  const featHrefs = new Set(((features && features.items) || []).map(x => x.href));
  const furikaeri = GUIDES.filter(g => g.group === "事件をふり返る" && !featHrefs.has(`/guide/${g.slug}`))
    .sort((a, b) => String(b.published || "").localeCompare(String(a.published || ""))).slice(0, 3);
  const nFurikaeri = GUIDES.filter(g => g.group === "事件をふり返る").length;
  const furikaeriEl = furikaeri.length > 0 && (
    <section aria-labelledby="fk-head" style={{ marginBottom: 22 }}>
      {secHead(<span id="fk-head">事件をふり返る</span>, more("/guide", `シリーズ一覧へ（全${nFurikaeri}本）`, () => openPage && openPage("guide")))}
      <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(3, minmax(0, 1fr))" : "minmax(0, 1fr)", gap: 12 }}>
        {furikaeri.map(g => (
          <a key={g.slug} href={`/guide/${g.slug}`} onClick={spaClick(() => openPage && openPage("guide-" + g.slug))} style={{ ...card, display: "block", textDecoration: "none", color: "#0f172a" }}>
            <span style={{ display: "block", fontSize: 13, fontWeight: 700, color: "var(--sub)" }}>{g.title.split(" — ")[0]}</span>
            <span style={{ display: "block", fontSize: 17, fontWeight: 800, lineHeight: 1.5, margin: "4px 0 4px" }}>{(g.hook && g.hook.head) || g.title.split(" — ")[1] || g.title}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
            {g.hook && g.hook.sub && <span style={{ display: "block", fontSize: 14, color: "#475569", lineHeight: 1.7 }}>{g.hook.sub}</span>}
          </a>
        ))}
      </div>
    </section>
  );

  // ---- 参加する：1問だけ答えを見る「今日の問い」と、複数の事件に答える「判決くらべ」を分けて見せる ----
  const participateEl = (today || openPage) && (
    <section aria-labelledby="join-head" style={{ marginBottom: 22 }}>
      {secHead(<span id="join-head">参加する</span>)}
      <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 12 }}>
        {today && (
          <div style={{ ...card }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--sub)" }}>今日の問い　<span style={{ fontWeight: 400 }}>1問・答えを見るだけ</span></div>
            <div style={{ fontSize: 18, fontWeight: 800, color: "#0f172a", lineHeight: 1.5, margin: "6px 0 4px" }}>{today.qe || today.q}</div>
            <div style={{ fontSize: 12.5, color: "var(--sub)", marginBottom: 10 }}>{today.dt}　{today.div}{today.f ? `　${today.f}` : ""}</div>
            {revealed ? (
              <div>
                <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "12px 14px", marginBottom: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 2 }}>最高裁の答え{todaySplit ? `（${todaySplit}）` : ""}</div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: "#0f172a", lineHeight: 1.5 }}>{today.qe && today.ae ? today.ae : today.a}</div>
                  {today.qe && <div style={{ fontSize: 13, color: "#475569", marginTop: 4, lineHeight: 1.6 }}>法律上の問い：{today.q} → {today.a}</div>}
                  {today.al && <div style={{ fontSize: 13, color: "#475569", marginTop: 2, lineHeight: 1.6 }}>あわせて：{today.al}</div>}
                </div>
                <a href={`/case/${today.id}`} onClick={spaClick(() => openCase(today.id))} style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 3 }}>判決と個別意見を読む →</a>
              </div>
            ) : (
              <button type="button" onClick={() => setRevealed(true)} style={{ border: "none", cursor: "pointer", borderRadius: 8, padding: "10px 18px", fontSize: 14, fontWeight: 700, background: INK, color: "white", fontFamily: "inherit" }}>答えを見る</button>
            )}
          </div>
        )}
        {openPage && (
          <a href="/shindan" onClick={spaClick(() => openPage("shindan"))} style={{ ...card, display: "block", textDecoration: "none", background: INK, border: `1px solid ${INK}`, color: "white" }}>
            <span style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "#cbd5e1" }}>判決くらべ　<span style={{ fontWeight: 400 }}>複数の事件に答える・約3分</span></span>
            <span style={{ display: "block", fontSize: 18, fontWeight: 800, lineHeight: 1.5, margin: "6px 0 4px" }}>あなたの考えに近い裁判官は？</span>
            <span style={{ display: "block", fontSize: 14, color: "#e2e8f0", lineHeight: 1.7, marginBottom: 10 }}>意見が分かれた実際の事件に答えると、同じ結論だった現職の裁判官が分かります。</span>
            <span style={{ display: "inline-block", fontSize: 14, fontWeight: 700, color: INK, background: "white", borderRadius: 8, padding: "9px 16px" }}>答えてみる →</span>
          </a>
        )}
      </div>
    </section>
  );

  // ---- 新着・人気：見出しと日付を中心にした一覧 ----
  const listRow = (c, more, i, badge) => (
    <a key={c.id} href={`/case/${c.id}`} onClick={spaClick(() => openCase(c.id))} style={{ display: "block", padding: "10px 0", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
      <span style={{ display: "block", fontSize: 15, fontWeight: 700, lineHeight: 1.55 }}>{c.q}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
      <DotText style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginTop: 2 }} text={[c.dt, c.div, badge, more && `ほか同種${more}件`].filter(Boolean).join("・")} />
      {c.vt && <span style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}><BenchDots vt={c.vt} cols={15} /><span style={{ fontSize: 12, fontWeight: 700, color: "#334155", lineHeight: 1 }}>{benchLabel(c)}</span></span>}
    </a>
  );
  // ---- 最近の最高裁（v1.0.39）：新着・割れた判決・個別意見つきをタブで切り替える。日付を左に置いた行 ----
  // v1.0.38 までの「新着の割れた判決」「新着の個別意見つき判決」は、ここのタブに入れた
  const dateRow = (c, more, i, badge) => (
    <a key={c.id} href={`/case/${c.id}`} onClick={spaClick(() => openCase(c.id))} style={{ display: "flex", gap: 14, alignItems: "baseline", padding: "11px 0", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
      <span style={{ flexShrink: 0, width: 54, fontSize: 13.5, fontWeight: 700, color: "#334155", fontVariantNumeric: "tabular-nums" }}>
        {c.sd ? `${Math.floor(c.sd / 100) % 100}.${String(c.sd % 100).padStart(2, "0")}` : ""}
        <BenchDots vt={c.vt} size={9} style={{ display: "grid", marginTop: 6 }} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 15, fontWeight: 700, lineHeight: 1.55 }}>{c.q}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
        <DotText style={{ display: "block", fontSize: 12.5, color: "var(--sub)", marginTop: 2 }} text={[c.dt, c.div, badge, more && `ほか同種${more}件`].filter(Boolean).join("・")} />
      </span>
    </a>
  );
  // 結論が一致した判決は、付いた意見の種類と人数を書く（人数の分からない判例だけ本数）
  const opinionsNote = (c) => (c.vt ? votesText(c.vt, 1) : c.opi ? `個別意見${c.opi}本` : "");
  const RECENT = [
    ["new", "新着", "新しく掲載した判決", latest, (c) => (c.dn ? splitLabel(c) : opinionsNote(c))],
    ["split", "意見が割れた判決", "反対意見が付いた最近の判決", split, (c) => splitLabel(c)],
    ["fresh", "個別意見つき", "結論は一致し、補足意見や意見が付いた判決", fresh, opinionsNote],
  ].filter(r => r[3].length > 0);
  const recentCur = RECENT.find(r => r[0] === recentTab) || RECENT[0];
  const recentEl = recentCur && (
    <section aria-labelledby="recent-head" style={{ ...card, marginBottom: 20 }}>
      {cardHead("recent-head", "最近の最高裁", wide && RECENT.length > 1 && tabs("最近の判決の種類", RECENT.map(r => [r[0], r[1]]), recentCur[0], setRecentTab))}
      {!wide && RECENT.length > 1 && <div style={{ marginTop: 10 }}>{tabs("最近の判決の種類", RECENT.map(r => [r[0], r[1]]), recentCur[0], setRecentTab, true)}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "2px 12px", fontSize: 12, color: "var(--sub)", margin: "8px 0 0" }}>{recentCur[2]}<VoteLegend /></div>
      {recentCur[3].map(({ c, more }, i) => dateRow(c, more, i, recentCur[4](c)))}
      <div style={{ textAlign: "right", paddingTop: 8, borderTop: "1px solid var(--line)" }}>{more("/cases", "判例検索へ")}</div>
    </section>
  );

  // ---- 閲覧ランキング（v1.0.39）：判例・裁判官をタブで。5位まで出し、10位まで開ける。全20位はランキングのページで ----
  // v1.0.38 までの「よく見られている判例」（5件）は、ここの判例タブに入れた
  const rankList = (rank && rank[rankType]) || [];
  const rankingEl = rank && ((rank.cases || []).length > 0 || (rank.judges || []).length > 0) && (
    <section aria-labelledby="rank-head" style={{ ...card, marginBottom: 20 }}>
      {cardHead("rank-head", "閲覧ランキング", subNote(`直近${rank.days || 30}日${rank.generated ? `・${fmtGenerated(rank.generated).replace(/^\d+年/, "")}時点` : ""}`))}
      <div style={{ margin: "10px 0 4px" }}>{tabs("ランキングの種類", [["cases", "判例"], ["judges", "裁判官"]], rankType, (k) => { setRankType(k); setRankMore(false); }, true)}</div>
      {rankList.slice(0, rankMore ? 10 : 5).map((r, i) => rankType === "judges" ? <JudgeRankRow key={r.id} r={r} i={i} /> : <CaseRankRow key={r.id} r={r} i={i} />)}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", paddingTop: 10, borderTop: "1px solid var(--line)" }}>
        {rankList.length > 5
          ? <button type="button" onClick={() => setRankMore(v => !v)} aria-expanded={rankMore} style={{ padding: 0, border: "none", background: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{rankMore ? "5位までに戻す" : `6〜${Math.min(10, rankList.length)}位も見る ＋`}</button>
          : <span />}
        {more(rankType === "judges" ? "/ranking?type=judges" : "/ranking", `${rankList.length}位まで見る`)}
      </div>
      <p style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7, margin: "8px 0 0" }}>※ このサイト内での閲覧の多さで、判例の重要度や裁判官の評価を表すものではありません。</p>
    </section>
  );

  // ---- テーマから探す（v1.0.39）：topics.json のテーマ。押すとテーマのページへ ----
  const topicsEl = topics.length > 0 && (
    <section aria-labelledby="topic-head" style={{ ...card, marginBottom: 20 }}>
      {cardHead("topic-head", "テーマから探す", more("/topics", "テーマ一覧"))}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>
        {topics.map(t => (
          <a key={t.slug} href={`/topics/${encodeURIComponent(t.slug)}`} onClick={go(`/topics/${encodeURIComponent(t.slug)}`)}
            style={{ ...TAG_CHIP, fontSize: 13.5, padding: "5px 13px", color: "#334155" }}>
            {t.label}{t.n ? <span style={{ fontSize: 11.5, fontWeight: 400, color: "var(--sub)" }}>{t.n}件</span> : null}
          </a>
        ))}
      </div>
    </section>
  );

  const annivEl = anniv && (
    <section aria-labelledby="anniv-head" style={{ ...card, marginBottom: 20 }}>
      {cardHead("anniv-head", anniv.off === 0 ? "過去の今日の判決" : "過去の今週の判決", subNote(`${anniv.m}月${anniv.day}日`))}
      {anniv.items.map(({ c, years }, i) => listRow(c, 0, i, `${years}年前`))}
    </section>
  );
  const retireEl = nextRetire && (() => {
    const { j, info, days } = nextRetire;
    const activate = () => onJudge && onJudge(j);
    return (
      <div style={{ ...card, marginBottom: 20, cursor: onJudge ? "pointer" : "default" }} onClick={activate} role="button" tabIndex={0} onKeyDown={keyActivate(activate)}>
        <div style={{ marginBottom: 4 }}>{barTitle("次の定年退官まで", { fontSize: 16, fontWeight: 800, color: "#0f172a", lineHeight: 1.4 })}</div>
        <div style={{ fontSize: 34, fontWeight: 800, color: "#0f172a", lineHeight: 1.2 }}>あと{days}<span style={{ fontSize: 15, marginLeft: 4 }}>日</span></div>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginTop: 6 }}>{j.name} {j.role === "長官" ? "長官" : "裁判官"}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></div>
        <div style={{ fontSize: 12.5, color: "var(--sub)", marginTop: 2, lineHeight: 1.6 }}>{info.retireDisp}に定年（70歳）を迎えます。</div>
        {onReview && <a href="/timeline" onClick={spaClick(onReview)} style={{ display: "inline-block", marginTop: 6, fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 2 }}>次の国民審査の対象者を見る</a>}
      </div>
    );
  })();

  // ---- 基礎から知る：分類ごとの入口。下にお知らせ ----
  const BASICS = ["裁判のしくみ", "判例の読み方", "憲法の条文を読む", "データで見る"];
  const basicsEl = openPage && (
    <section aria-labelledby="basic-head" style={{ marginBottom: 22 }}>
      {secHead(<span id="basic-head">基礎から知る</span>, more("/guide", "解説をすべて見る", () => openPage("guide")))}
      <div style={{ display: "grid", gridTemplateColumns: wide ? "repeat(4, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))", gap: 12 }}>
        {BASICS.map(gr => {
          const items = GUIDES.filter(g => g.group === gr);
          if (!items.length) return null;
          return (
            <div key={gr} style={{ ...card, padding: "14px 16px" }}>
              <h3 style={{ fontSize: 15, fontWeight: 800, color: "#0f172a", margin: "0 0 6px" }}>{gr}<span style={{ fontSize: 12, fontWeight: 400, color: "var(--sub)", marginLeft: 6 }}>{items.length}本</span></h3>
              {items.slice(0, 3).map(g => (
                <a key={g.slug} href={`/guide/${g.slug}`} onClick={spaClick(() => openPage("guide-" + g.slug))} style={{ display: "block", fontSize: 14, lineHeight: 1.6, padding: "5px 0", color: "#0f172a", textDecoration: "none", borderTop: "1px solid var(--tag)" }}>{g.short}<span className="go-mark" style={{ fontSize: 9, marginLeft: 5 }}>▶</span></a>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
  const newsEl = news.length > 0 && (
    <div style={{ ...card, padding: "14px 20px" }}>
      <h2 style={{ fontSize: 16, fontWeight: 800, color: "#0f172a", margin: "0 0 6px" }}>お知らせ</h2>
      {news.slice(0, newsShown).map((n, i) => (
        <div key={i} style={{ display: "flex", gap: 12, padding: "6px 0", fontSize: 13.5, lineHeight: 1.7, borderTop: i ? "1px solid var(--line)" : "none" }}>
          <span style={{ flexShrink: 0, color: "var(--sub)" }}>{String(n.date).replace(/-/g, ".")}</span>
          <span style={{ color: "#334155" }}><NewsText text={n.text} /></span>
        </div>
      ))}
      {news.length > newsShown && openPage && (
        <a href="/news" onClick={spaClick(() => openPage("news"))}
          style={{ display: "block", textAlign: "center", marginTop: 8, fontSize: 13, padding: "7px 0", borderRadius: 6, border: "1px solid var(--line)", background: "var(--panel)", color: "#334155", textDecoration: "none" }}>
          お知らせをすべて見る（{news.length}件）
        </a>
      )}
    </div>
  );

  if (wide) {
    return (
      <div style={{ marginBottom: 28 }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 360px", gap: 20, alignItems: "start", marginBottom: 2 }}>
          <div style={{ minWidth: 0 }}>{recentEl}{featuresEl}{topicsEl}</div>
          <div style={{ minWidth: 0 }}>{rankingEl}{hearingsEl}{annivEl}{retireEl}</div>
        </div>
        {viewpointsEl}{furikaeriEl}{participateEl}{basicsEl}{newsEl}
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 28 }}>
      {recentEl}{rankingEl}{featuresEl}{topicsEl}{hearingsEl}{annivEl}{retireEl}{viewpointsEl}{furikaeriEl}{participateEl}{basicsEl}{newsEl}
    </div>
  );
}

// 一覧のページ内の検索欄（入力した時点で絞り込む）。判例を探す・裁判官一覧・注目の個別意見で共通
function ListFilter({ value, onChange, placeholder, label }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, background: "white", border: "1px solid var(--line-strong)", borderRadius: 8, padding: "0 12px", height: 42, marginBottom: 12 }}>
      {SEARCH_ICON(18, "var(--sub)")}
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label}
        style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontSize: 14, color: "#0f172a", fontFamily: "inherit", height: "100%" }} />
      {value && <button type="button" onClick={() => onChange("")} aria-label="絞り込みの語を消す" style={{ border: "none", background: "transparent", color: "var(--sub)", cursor: "pointer", fontSize: 14, padding: "2px 4px" }}>✕</button>}
    </div>
  );
}

// 判例の一覧の1件。見出しはURL付きリンク（新しいタブで開く・リンクのコピーができる）。カードのほかの部分を押しても開く
function CaseCard({ c, onClick, lower, topic }) {
  const os = OUTCOME_STYLE[outcomeKindOf(c.outcome)] || OUTCOME_STYLE["その他"];
  const activate = () => onClick(c.id);
  return (
    <div onClick={activate}
      style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", cursor: "pointer" }}>
      {topic && <div style={{ fontSize: 11, fontWeight: 700, color: "var(--sub)", marginBottom: 4 }}>テーマ「{topic}」の判例</div>}
      {c.q && caseAlias(c.id) && <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", marginBottom: 3 }}>{caseAlias(c.id).name}</div>}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
        <a href={buildPath("case", c.id)} onClick={spaClick(activate)}
          style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", lineHeight: 1.45, textDecoration: "none" }}>
          {c.q || nameWithAlias(c.name, c.id) || "（事件名なし）"}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span>
        </a>
      </div>
      {c.q && c.a && <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.6, marginBottom: 6 }}>→ {c.a}</div>}
      {/* 日付・法廷・分野・原審は1つの文にして「・」の後ろでだけ折り返す（1つずつ分けると、折り返した行が「・」で始まる） */}
      <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 8, display: "flex", gap: "6px 12px", flexWrap: "wrap" }}>
        {c.q && c.name && <span>{c.name}</span>}
        <DotText text={[c.date, c.div, c.field, c.gc && `原審 ${c.gc}`].filter(Boolean).join("・")} />
        {/* 選挙の判例：どの議席の選挙が争われたか（テーマ別の一票の格差だけ。scripts/build_topics.py の seat） */}
        {c.seat && <span style={{ padding: "0 6px", borderRadius: 6, background: "var(--tag)", color: "#475569" }}>{c.seat}</span>}
        {c.no && <span style={{ padding: "0 6px", borderRadius: 6, background: "var(--tag)", color: "#475569" }}>{c.no}</span>}
      </div>
      {c.gist && (
        <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.75, marginBottom: 10 }}>{c.gist}</div>
      )}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {c.outcome && <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: os.bg, color: os.text, border: `1px solid ${os.border}` }}>{os.icon ? os.icon + " " : ""}{c.outcome}</span>}
        {/* 人数の丸と、意見の種類ごとの人数。裁判体のデータが無い判例は、これまでどおり本数と反対意見の有無 */}
        {c.vt ? (
          <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "3px 8px", padding: "2px", fontSize: 12, color: "#475569" }}>
            <BenchDots vt={c.vt} cols={15} /><DotText text={votesText(c.vt, 1) || "全員一致"} />
          </span>
        ) : (<>
          {c.opi > 0 && <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: TAG_GRAY.bg, color: TAG_GRAY.text }}>{opiLabel(c)}</span>}
          {c.dis && <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: TYPE_COLOR.dis.bg, color: TYPE_COLOR.dis.text }}>反対意見あり</span>}
        </>)}
        {lower && <LowerStages items={lower} />}
      </div>
    </div>
  );
}

// 判例詳細（シャードから取得した本文を表示）
// ===== 判例ページの上部のタグ行と、末尾の関連の枠（v1.0.34）=====
const META_ITEM = { display: "inline-flex", alignItems: "center", gap: 5 };
const TAG_CHIP = { display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 11px", borderRadius: 999, background: TAG_GRAY.bg, border: `1px solid ${TAG_GRAY.border}`, color: TAG_GRAY.text, fontSize: 12.5, fontWeight: 700, textDecoration: "none", lineHeight: 1.5 };
// テーマ・分野・法廷を押すと、その一覧が開く（ニュースサイトの「トピック」と同じ役割）
function CaseTags({ id, data, relCtx, guideCount }) {
  const topics = caseTopicsFor(id, relCtx);
  const self = relCtx && relCtx.byId.get(String(id));
  const field = (self && self.field) || data.field;
  const div = (self && self.div) || data.division;
  const chips = [];
  for (const tp of topics) chips.push({ href: `/topics/${tp.slug}`, icon: "tag", label: `テーマ：${tp.label}` });
  if (field && ["刑事", "民事", "行政"].includes(field)) chips.push({ href: `/cases?field=${encodeURIComponent(field)}`, icon: "scale", label: `${field}の判例` });
  if (div) chips.push({ href: `/cases?div=${encodeURIComponent(div)}`, icon: "landmark", label: `${div}の判例` });
  if (!chips.length) return null;
  const toRelated = (e) => {
    e.preventDefault();
    const el = document.getElementById("related");
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.pageYOffset - stickyOffset() - 12, behavior: "smooth" });
  };
  return (
    <nav aria-label="この判例のテーマ・分野・法廷" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {chips.map(c => (
        <a key={c.href} href={c.href} onClick={spaClick(() => goPath(c.href))} style={TAG_CHIP}><Icon name={c.icon} size={14} />{c.label}</a>
      ))}
      {guideCount > 0 && <a href="#related" onClick={toRelated} style={TAG_CHIP}><Icon name="book" size={14} />解説・読み物 {guideCount}本</a>}
    </nav>
  );
}
function RelatedPages({ groups, narrow }) {
  if (!groups || !groups.length) return null;
  const go = (href) => spaClick(() => goPath(href));
  return (
    <section id="related" aria-labelledby="related-head" style={{ marginTop: 28, paddingTop: 20, borderTop: "1px solid var(--line)" }}>
      <h2 id="related-head" style={{ ...CS.head, margin: 0 }}><HeadIcon name="link" />この判例に関連するページ</h2>
      {/* 広い画面は2段。枠ごとの高さが違うので、格子ではなく段組（上から詰める）にして隙間を作らない。枠が1つだけのときは1段（右半分を空けない） */}
      <div style={narrow || groups.length < 2 ? undefined : { columnCount: 2, columnGap: 36 }}>
        {groups.map(g => (
          <div key={g.key} style={{ minWidth: 0, paddingTop: 16, paddingBottom: 6, breakInside: "avoid" }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: LABEL_COLOR, margin: "0 0 6px", lineHeight: 1.5 }}><Icon name={g.icon} size={14} style={{ marginRight: 6 }} />{g.title}</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {g.items.map(it => {
                const ts = it.type && OPINION_TYPE_STYLE[it.type];
                return (
                  <li key={it.href} style={{ borderTop: "1px solid var(--line)" }}>
                    <a href={it.href} onClick={go(it.href)} style={{ display: "block", padding: "9px 2px", textDecoration: "none", color: "#0f172a" }}>
                      {it.kicker && <span style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--sub)", lineHeight: 1.5 }}>{it.kicker}</span>}
                      <span style={{ display: "block", fontSize: 14, fontWeight: 700, lineHeight: 1.6 }}>{it.title}<span className="go-mark" style={{ fontSize: 9, marginLeft: 6 }}>▶</span></span>
                      {(it.sub || ts) && (
                        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 2, fontSize: 12, color: "var(--sub)", lineHeight: 1.5 }}>
                          {ts && <span style={{ fontSize: 11, fontWeight: 700, padding: "0 6px", borderRadius: 4, background: ts.bg, color: ts.text, border: `1px solid ${ts.border}` }}>{it.type}</span>}
                          {it.sub}
                        </span>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
            {g.more && <a href={g.more.href} onClick={go(g.more.href)} style={{ display: "inline-block", marginTop: 4, fontSize: 12.5, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{g.more.label}</a>}
          </div>
        ))}
      </div>
    </section>
  );
}

function CaseDetail({ id, data, loading, error, onClose, onOpenJudge, resolveJudge, pdfUrl, courtsUrl, openPage, relCtx }) {
  const resolve = resolveJudge || resolveAppJudge;
  const alias = caseAlias(id);
  // 解説の難易度。normal=一般向け（既定）/ easy=やさしい解説
  const [caseLevel, setCaseLevel] = useState("normal");
  // 広い画面は2段組（右に答えと裁判官の判断）。狭い画面は外枠を外して本文の幅を確保する
  const wide = useMinWidth(900);
  const narrow = !useMinWidth(720);
  const sideRef = useRef(null);
  const [side, setSide] = useState({ sticky: false, top: 72 });
  useEffect(() => {
    if (!wide) return;
    const el = sideRef.current;
    if (!el) return;
    const check = () => {
      const top = stickyOffset();
      // 右列が画面に収まるときだけ固定する（収まらないと下が見えなくなるため）
      setSide({ sticky: el.offsetHeight + top + 16 < window.innerHeight, top });
    };
    check();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null;
    if (ro) ro.observe(el);
    window.addEventListener("resize", check);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", check); };
  }, [wide, data, loading]);
  return (
    <div style={narrow ? {} : { background: "white", borderRadius: 10, border: "2px solid var(--navy)" }}>
      <div style={{ background: "linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%)", padding: narrow ? "20px 18px" : "24px 28px", position: "relative", borderRadius: narrow ? 10 : "8px 8px 0 0" }}>
        {data?.question ? (
          <>
            <h1 style={{ fontSize: narrow ? 22 : 26, fontWeight: 700, color: "white", lineHeight: 1.45, margin: "0 0 6px" }}>
              {/* 通称（src/case_aliases.json）。検索は通称で来るため h1 に含める */}
              {alias && <span style={{ display: "block", fontSize: narrow ? 14 : 15, color: "#e2e8f0", marginBottom: 4 }}>{alias.name}</span>}
              {caseLevel === "easy" && data.questionEasy ? data.questionEasy : data.question}
            </h1>
            <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.5, marginBottom: 8 }}>{data.caseName}</div>
          </>
        ) : (
          alias ? (
            <>
              <h1 style={{ fontSize: narrow ? 22 : 26, fontWeight: 700, color: "white", lineHeight: 1.45, margin: "0 0 6px" }}>{alias.name}</h1>
              {data?.caseName && <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.5, marginBottom: 8 }}>{data.caseName}</div>}
            </>
          ) : (
          <h1 style={{ fontSize: 18, fontWeight: 700, color: "white", lineHeight: 1.4, margin: "0 0 8px" }}>
            {data?.caseName || (loading ? "読み込み中…" : "判例")}
          </h1>
          )
        )}
        {data && (
          // 日付・法廷・判決/決定・事件番号。項目ごとにアイコンを付けて区切る（v1.0.34）
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 16px", fontSize: 12.5, color: "#94a3b8", lineHeight: 1.6 }}>
            {data.date && <span style={META_ITEM}><Icon name="calendar" size={14} />{data.date}</span>}
            {data.division && <span style={META_ITEM}><Icon name="landmark" size={14} />最高裁判所 {data.division}</span>}
            {data.judgeKind && <span style={META_ITEM}><Icon name="fileText" size={14} />{data.judgeKind}</span>}
            {data.caseNumber && (
              <span style={META_ITEM}><Icon name="hash" size={14} />事件番号 {data.caseNumber}
                {openPage && <span onClick={() => openPage("guide-jiken-bango")} role="button" tabIndex={0} onKeyDown={keyActivate(() => openPage("guide-jiken-bango"))} title="事件番号の読み方" style={{ marginLeft: 4, cursor: "pointer", textDecoration: "underline", color: "#cbd5e1" }}>読み方</span>}
              </span>
            )}
            {/* 原文へのリンクを見出しの近くに（v1.0.38 改善指示書04） */}
            {pdfUrl && !data.noPdf && (
              <a href={pdfUrl(id)} target="_blank" rel="noopener noreferrer" style={{ ...META_ITEM, color: "#e2e8f0", fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 }}>
                <Icon name="fileText" size={14} />原文（PDF）<ExtIcon size={11} color="#cbd5e1" />
              </a>
            )}
          </div>
        )}
      </div>

      <div style={{ padding: narrow ? "16px 0 0" : "24px 28px" }}>
        {loading && <div style={{ padding: "40px 0", textAlign: "center", color: "var(--sub)", fontSize: 13 }}>本文を読み込んでいます…</div>}
        {error && !loading && <div style={{ padding: "20px", borderRadius: 10, background: "var(--tag)", color: "#334155", fontSize: 13 }}>本文を取得できませんでした。時間をおいて開き直してください。</div>}
        {data && !loading && (
          (() => {
            const outcomeEl = (data.outcome || (data.shubun && data.shubun.length > 0)) && (() => {
              // 判決の結果は本文の冒頭に細い帯で出す（右列は「裁判官がどう判断したか」にまとめる。2026-12-05）
              const os = OUTCOME_STYLE[outcomeKindOf(data.outcome)] || OUTCOME_STYLE["その他"];
              const lines = data.shubun || [];
              return (
                <div style={{ marginBottom: 16, padding: "10px 14px", borderRadius: 8, background: "var(--panel)", border: "1px solid var(--line)", borderLeft: `4px solid ${os.border}` }}>
                  <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "2px 10px" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)" }}>判決の結果</span>
                    <span style={{ fontSize: 15, fontWeight: 700, color: os.text }}>{os.icon ? `${os.icon} ` : ""}{data.outcome || "主文のとおり"}</span>
                    {os.label && data.outcome && !data.outcome.startsWith("一部") && <span style={{ fontSize: 12, color: "var(--sub)" }}>{os.label}</span>}
                    {openPage && <span onClick={() => openPage("guide-kekka-no-kotoba")} role="button" tabIndex={0} onKeyDown={keyActivate(() => openPage("guide-kekka-no-kotoba"))} style={{ fontSize: 12, color: LINK_COLOR, cursor: "pointer", textDecoration: "underline" }}>この言葉の意味</span>}
                  </div>
                  {lines.length > 0 && (
                    <div style={{ marginTop: 6 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--sub)" }}>主文（訴訟費用の部分を除く）</div>
                      {lines.map((l, i) => <div key={i} style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.7, marginTop: i ? 2 : 0 }}>{l}</div>)}
                    </div>
                  )}
                </div>
              );
            })();
            // ===== 冒頭：問い・結論・人数（v1.0.38 改善指示書04）=====
            const ed = (EDITORIAL.cases && EDITORIAL.cases[String(id)]) || {};
            const hasN = !!data.summary, hasE = !!data.summaryEasy;
            const opsEasy = (data.individualOpinions || []).some(o => o.summaryEasy); // 判例要約にやさしい版が無くても、個別意見にあれば切替を出す
            const bothLv = (hasN && hasE) || (hasN && opsEasy);
            const lv = bothLv ? caseLevel : (hasN ? "normal" : "easy");
            const isEasy = lv === "easy" && hasE;
            // 一般向け／やさしい の切替は冒頭に置く。問い（見出し）・答え・要約・個別意見の要約を一緒に切り替える
            const levelToggle = bothLv && (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
                <span style={{ fontSize: 12, color: "var(--sub)" }}>文章</span>
                <div style={{ display: "inline-flex", border: "1px solid var(--line-strong)", borderRadius: 10, overflow: "hidden" }} role="group" aria-label="文章のやさしさ（問い・答え・要約・個別意見の要約が切り替わります）">
                  {[["normal", "一般向け"], ["easy", "やさしい"]].map(([v, label]) => (
                    <button key={v} type="button" onClick={() => setCaseLevel(v)} aria-pressed={lv === v}
                      style={{ border: "none", cursor: "pointer", padding: "6px 14px", fontSize: 13, fontWeight: 700, background: lv === v ? "var(--navy)" : "white", color: lv === v ? "white" : "#475569", fontFamily: "inherit" }}>{label}</button>
                  ))}
                </div>
              </div>
            );
            const hasIssues = Array.isArray(data.issues) && data.issues.length > 0;
            const pos = casePositions(data);
            const nDis = pos.filter(e => e.pos === "d").length;
            // 結論への賛否。答え（問い）への人数とは限らないので「結論は」と書く（v1.0.65）。問いごとの人数を確かめた判例は IssueVotes に出る
            const voteLine = pos.length ? (nDis ? `結論は${pos.length - nDis}対${nDis}（反対意見${nDis}人）` : `${pos.length}人全員が同じ結論`) : "";
            const conclusionEl = hasIssues
              ? <IssueVotes issues={data.issues} total={(data.panel || []).length} wide={wide} />
              : (data.question && data.answer && (
                <div style={{ marginBottom: 20, padding: narrow ? "14px 16px" : "16px 22px", borderRadius: 10, background: "var(--navy)" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 12px", marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#cbd5e1" }}>最高裁の答え</span>
                    {voteLine && <span style={{ fontSize: 12.5, color: "#cbd5e1" }}>{data.division}・{voteLine}</span>}
                  </div>
                  <div style={{ fontSize: narrow ? 19 : 21, fontWeight: 700, color: "white", lineHeight: 1.5 }}>
                    {caseLevel === "easy" && data.answerEasy ? data.answerEasy : data.answer}
                  </div>
                  {data.also && <div style={{ fontSize: 14, color: "#e2e8f0", marginTop: 6, lineHeight: 1.6 }}>あわせて：{data.also}</div>}
                </div>
              ));
            const sideBlocks = (
              <>
            {/* 裁判官の判断（誰がどの意見を書いたか。人数は冒頭の図） */}
            <VoteBreakdown data={data} resolve={resolve} onOpenJudge={onOpenJudge} />
              </>
            );
            // ひとことで言うと：結論を先に最大3文。運営者の原稿（editorial.json の lead）があればそれを使う（v1.0.38 改善指示書05）
            const leadText = isEasy ? data.summaryEasy : (ed.lead || data.summary);
            const leadEl = !data.noText && leadText && (
              <Section icon="message" title={isEasy ? "やさしく言うと" : "ひとことで言うと"} color="var(--panel)" textColor="#334155">{leadText}</Section>
            );
            // 続く見出しは、その事件で読者が抱く疑問（editorial.json の whyHeading）。無ければ「争点と判断の決め手」
            const whyEl = !data.noText && data.legalPoint && (
              <Section icon="target" title={ed.whyHeading || "争点と判断の決め手"} color="var(--panel)" textColor="#334155">{data.legalPoint}</Section>
            );
            const mainBlocks = (
              <>
            {/* 運営者による「ここがポイント」と読み物への導線（src/editorial.json） */}
            {(() => {
              const ed = EDITORIAL.cases && EDITORIAL.cases[String(id)];
              if (!ed) return null;
              const art = ed.article && GUIDES.find(g => g.slug === ed.article); // GUIDES は下書きを含まない
              return (
                <>
                  {ed.points && ed.points.length > 0 && (
                    <div style={{ marginBottom: 14, padding: "14px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "white" }}>
                      <h2 style={{ ...CS.head, margin: "0 0 6px" }}><HeadIcon name="lightbulb" />ここがポイント</h2>
                      {ed.points.map((t, i) => <p key={i} style={{ ...CS.body, margin: "0 0 6px" }}>{t}</p>)}
                      <EditorialSources sources={ed.sources} />
                    </div>
                  )}
                  {ed.reading && <CaseReading r={ed.reading} titleOf={relCtx ? (x) => { const c = relCtx.byId.get(String(x)); return c ? relCaseTitle(c, relCtx) : null; } : null} />}
                  {art && (
                    <a href={`/guide/${art.slug}`} onClick={e => { e.preventDefault(); openPage && openPage("guide-" + art.slug); }}
                      style={{ display: "block", marginBottom: 14, padding: "12px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--panel)", textDecoration: "none", color: "#0f172a" }}>
                      <span style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--sub)" }}><Icon name="book" size={14} style={{ marginRight: 5 }} />読み物{art.series ? `（${art.series}）` : ""}</span>
                      <span style={{ display: "block", fontSize: 14.5, fontWeight: 700, lineHeight: 1.6 }}>{art.title}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
                    </a>
                  )}
                </>
              );
            })()}

            {data.noText ? (
              <div style={{ padding: "16px 18px", borderRadius: 10, background: "var(--panel)", border: "1px solid var(--line)", color: "var(--sub)", fontSize: 13, lineHeight: 1.8 }}>
                この判例は原文PDFが画像のみで本文テキストを抽出できないため、自動要約はありません。原文PDFをご参照ください。
              </div>
            ) : (
              data.dissent && !(data.individualOpinions || []).some(o => o.summary || o.summaryEasy) && <Section icon="quote" title="個別意見の要約" color="var(--panel)" textColor="#334155" highlight>{data.dissent}</Section>
            )}

            {/* 個別意見一覧 */}
            {(data.individualOpinions || []).length > 0 && (
              <div style={{ marginTop: 16, marginBottom: 8 }}>
                <h2 style={{ ...CS.head, margin: "0 0 8px" }}>
                  <HeadIcon name="quote" />個別意見の要約
                  {data.individualOpinions.some(o => o.summary || o.summaryEasy) && <span style={{ fontSize: 12, fontWeight: 400, color: "var(--sub)", marginLeft: 6 }}>（名前を押すと開きます）</span>}
                </h2>
                <OpinionList
                  opinions={data.individualOpinions}
                  concurrences={data.concurrences}
                  onOpenJudge={onOpenJudge}
                  resolve={resolve}
                  level={lv}
                  pdfHref={pdfUrl ? (p) => `${pdfUrl(id)}#page=${p}` : null}
                  pdfFull={pdfUrl ? pdfUrl(id) : null}
                  issues={data.issues}
                  issueLabels={ed.issueLabels}
                />
              </div>
            )}

            {/* 同調 */}
            {/* カードに載せられなかった同調だけをここに出す */}
            {(() => {
              const ops = data.individualOpinions || [];
              const rest = (data.concurrences || []).filter(c => !ops.some(o => concurOf(o, [c]).length));
              return rest.length > 0 && (
                <div style={{ marginBottom: 8, fontSize: 12, color: "#475569", lineHeight: 1.9 }}>
                  {rest.map((c, i) => (
                    <div key={i}>↳ {c.judge}判事は {c.withJudge}判事の{c.opinionType}に同調</div>
                  ))}
                </div>
              );
            })()}

            {/* Xでの反応（件数の推移） */}
            <XReaction id={id} />

            {/* 下級審の判決 */}
            <LowerCourts id={id} />

            {/* リンク */}
            <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
              <a href={pdfUrl(id)} target="_blank" rel="noopener noreferrer" style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 8, justifyContent: "center", padding: "12px", background: "var(--navy)", color: "white", borderRadius: 10, textDecoration: "none", fontSize: 13, fontWeight: 600 }}>判例全文（PDF）→</a>
              <a href={courtsUrl(id)} target="_blank" rel="noopener noreferrer" style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 8, justifyContent: "center", padding: "12px", background: "var(--tag)", color: "#334155", borderRadius: 10, textDecoration: "none", fontSize: 13, fontWeight: 600 }}>裁判所サイトで見る →</a>
            </div>
            <div style={{ marginTop: 12, fontSize: 11, color: "var(--sub)", lineHeight: 1.7 }}>
              {/* どの部分がAIの作成かを具体的に書く（2026-12-05 外部レビュー15） */}
              このページの問い・答え・要約・判断の決め手・個別意見の要約は、判決全文をもとにAI（Claude）が作成しています{ed.lead ? "（「ひとことで言うと」は運営者が作成）" : ""}。{hasIssues ? "人数の図は判決原文で確かめたものです。" : ""}正確な内容は判決全文でご確認ください。
            </div>

            {/* アフィリエイトの枠（src/affiliate.json の case-end。分野 field で出し分け）。AI作成の注記が枠の説明に見えないよう注記の後に置く */}
            <AffiliateSlot slot="case-end" group={data && data.field} />
              </>
            );
            // 上部のタグ行と、末尾の「この判例に関連するページ」（src/related.js。静的HTMLと同じ中身）
            const related = relatedFor(id, data, relCtx);
            const tagsEl = <CaseTags id={id} data={data} relCtx={relCtx} guideCount={(related.find(g => g.key === "guides") || { items: [] }).items.length} />;
            const relatedEl = <RelatedPages groups={related} narrow={narrow} />;
            // 冒頭：タグと文章の切替 → 問い・結論・人数 → ひとことで言うと → 判決の結果（手続） → 判断の決め手。その後に個別意見など
            const topRow = (tagsEl || levelToggle) && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "8px 12px", marginBottom: 14 }}>{tagsEl}{levelToggle}</div>
            );
            const topMain = <>{leadEl}{outcomeEl}{whyEl}</>;
            // 右列に出すのは「裁判官の判断」だけ。構成が分からない判例（主に2000年より前）では列を作らず、本文にコンテナの幅をすべて使う（v1.0.63）
            const twoCol = wide && pos.length > 0;
            return twoCol ? (
              <>
                {topRow}
                {conclusionEl}
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 330px", gap: 24, alignItems: "start" }}>
                  <div style={{ minWidth: 0 }}>{topMain}{mainBlocks}</div>
                  <aside ref={sideRef} aria-label="裁判官の判断" style={side.sticky ? { position: "sticky", top: side.top } : undefined}>{sideBlocks}</aside>
                </div>
                {relatedEl}
              </>
            ) : <>{topRow}{conclusionEl}{topMain}{sideBlocks}{mainBlocks}{relatedEl}</>;
          })()
        )}
      </div>
    </div>
  );
}

// ===== URLルーティング（History API・依存ライブラリなし）=====
const TAB_PATH = { home: "/", opinions: "/opinions", judges: "/judges", cases: "/cases", matrix: "/matrix", origins: "/origins", timeline: "/timeline", topics: "/topics" };
const PATH_TAB = { "": "home", opinions: "opinions", judges: "judges", cases: "cases", matrix: "matrix", origins: "origins", timeline: "timeline", topics: "topics" };
function parseLoc() {
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/");
  const topic = new URLSearchParams(window.location.search).get("topic") || null;
  if (seg[0] === "judge" && seg[1]) return { kind: "judge", id: decodeURIComponent(seg[1]), topic };
  if (seg[0] === "case" && seg[1]) return { kind: "case", id: decodeURIComponent(seg[1]) };
  if (seg[0] === "opinion" && seg[1]) return { kind: "opinion", id: decodeURIComponent(seg[1]) };
  if (seg[0] === "guide" && seg[1]) return { kind: "page", id: "guide-" + decodeURIComponent(seg[1]) };
  if (seg[0] === "guide") return { kind: "page", id: "guide" };
  if (["about", "privacy", "contact", "shindan", "ranking", "search", "news"].includes(seg[0])) return { kind: "page", id: seg[0] };
  if (seg[0] === "hearing") return { kind: "page", id: seg[1] ? "hearing-" + decodeURIComponent(seg[1]) : "hearing" }; // 判決・弁論の予定（v1.0.66）
  if (seg[0] === "topics" && seg[1]) return { kind: "topic", slug: decodeURIComponent(seg[1]) };
  return { kind: "tab", tab: PATH_TAB[seg[0]] || "home" };
}
function buildPath(kind, arg, topic) {
  if (kind === "judge") return `/judge/${encodeURIComponent(arg)}` + (topic ? `?topic=${encodeURIComponent(topic)}` : "");
  if (kind === "case") return `/case/${encodeURIComponent(arg)}`;
  if (kind === "opinion") return `/opinion/${encodeURIComponent(arg)}`;
  if (kind === "topic") return `/topics/${encodeURIComponent(arg)}`;
  if (kind === "page") return arg.startsWith("guide-") ? `/guide/${arg.slice(6)}` : arg.startsWith("hearing-") ? hearingHref(arg.slice(8)) : `/${arg}`;
  return TAB_PATH[arg] || "/";
}

// ========== 固定ページ（サイト情報・解説） ==========
// 運営者表示は既存の SITE_OPERATOR（ENV.VITE_SITE_OPERATOR）を使用。お問い合わせページは CONTACT_FORM_EMBED を埋め込み表示（表示されない場合用に CONTACT_FORM_LINK も併記）。

// 解説ページ用の図解（インラインSVG・依存なし。灰色と紺は index.css の変数、ほかの色は図の説明用に固定）
const GD = {
  grayF: "var(--panel)", grayS: "var(--line-strong)", ink: "#0f172a", sub: "var(--sub)",
  redF: "#fef2f2", redS: "#fecaca", redT: "#b91c1c",
  tealF: "#e6f5ef", tealS: "#6ec6a4", tealT: "#085041",
  purF: "#f5f3ff", purS: "#c4b5fd", purT: "#5b21b6",
  ambF: "#fff7ed", ambS: "#fdba74", ambT: "#c2410c",
};
const GUIDE_SVGS = {
  ballot: (
    <svg width="100%" viewBox="0 0 680 340" role="img" aria-label="国民審査の投票用紙のしくみ" style={{ display: "block" }}>
      <defs><marker id="gArw" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M2 1L8 5L2 9" fill="none" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></marker></defs>
      <rect x="60" y="40" width="260" height="240" rx="8" fill={GD.grayF} stroke={GD.grayS} strokeWidth="1" />
      <text x="190" y="66" textAnchor="middle" dominantBaseline="central" fontSize="14" fontWeight="700" fill={GD.ink}>国民審査 投票用紙</text>
      {[["裁判官A", 88, true], ["裁判官B", 140, false], ["裁判官C", 192, false]].map(([nm, y, x]) => (
        <g key={nm}>
          <rect x="84" y={y} width="212" height="40" rx="4" fill="white" stroke={GD.grayS} strokeWidth="1" />
          <text x="150" y={y + 20} textAnchor="middle" dominantBaseline="central" fontSize="13" fill={GD.ink}>{nm}</text>
          {x && <text x="256" y={y + 20} textAnchor="middle" dominantBaseline="central" fontSize="24" fontWeight="700" fill={GD.redT}>×</text>}
        </g>
      ))}
      <text x="190" y="256" textAnchor="middle" fontSize="12" fill={GD.sub}>何も書かない＝信任</text>
      <line x1="340" y1="108" x2="420" y2="108" stroke="#94a3b8" strokeWidth="1.5" markerEnd="url(#gArw)" />
      <rect x="430" y="80" width="210" height="56" rx="8" fill={GD.redF} stroke={GD.redS} strokeWidth="1" />
      <text x="535" y="98" textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="700" fill={GD.redT}>×が有効投票の過半数</text>
      <text x="535" y="118" textAnchor="middle" dominantBaseline="central" fontSize="12" fill={GD.redT}>→ 罷免（辞めさせる）</text>
      <line x1="340" y1="212" x2="420" y2="212" stroke="#94a3b8" strokeWidth="1.5" markerEnd="url(#gArw)" />
      <rect x="430" y="184" width="210" height="56" rx="8" fill={GD.tealF} stroke={GD.tealS} strokeWidth="1" />
      <text x="535" y="202" textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="700" fill={GD.tealT}>過半数に届かない</text>
      <text x="535" y="222" textAnchor="middle" dominantBaseline="central" fontSize="12" fill={GD.tealT}>→ 続投（これまで罷免例なし）</text>
    </svg>
  ),
  courts: (
    <svg width="100%" viewBox="0 0 680 300" role="img" aria-label="最高裁判所の構成（大法廷と3つの小法廷）" style={{ display: "block" }}>
      <rect x="40" y="40" width="600" height="220" rx="16" fill={GD.purF} stroke={GD.purS} strokeWidth="1" />
      <text x="340" y="66" textAnchor="middle" dominantBaseline="central" fontSize="14" fontWeight="700" fill={GD.purT}>大法廷 ＝ 15人全員</text>
      <text x="340" y="86" textAnchor="middle" dominantBaseline="central" fontSize="12" fill={GD.purT}>違憲判断・判例変更はここで</text>
      {[["第一小法廷", 64], ["第二小法廷", 252], ["第三小法廷", 440]].map(([nm, x], gi) => (
        <g key={nm}>
          <rect x={x} y="106" width="176" height="110" rx="10" fill="white" stroke={GD.tealS} strokeWidth="1" />
          <text x={x + 88} y="128" textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="700" fill={GD.tealT}>{nm}</text>
          {[0, 1, 2, 3, 4].map(i => (
            <circle key={i} cx={x + 40 + i * 24} cy="160" r="11"
              fill={gi === 1 && i === 0 ? GD.ambF : GD.tealF} stroke={gi === 1 && i === 0 ? GD.ambT : GD.tealS} strokeWidth="1.5" />
          ))}
          <text x={x + 88} y="196" textAnchor="middle" dominantBaseline="central" fontSize="11" fill={GD.sub}>5人・通常事件を審理</text>
        </g>
      ))}
      <rect x="252" y="230" width="176" height="22" rx="11" fill={GD.ambF} stroke={GD.ambS} strokeWidth="1" />
      <text x="340" y="241" textAnchor="middle" dominantBaseline="central" fontSize="11" fill={GD.ambT}>● ＝ 長官（内閣が指名）</text>
    </svg>
  ),
  opinions: (
    <svg width="100%" viewBox="0 0 680 320" role="img" aria-label="個別意見の3類型（補足意見・意見・反対意見）" style={{ display: "block" }}>
      <text x="215" y="52" textAnchor="middle" dominantBaseline="central" fontSize="12" fill={GD.sub}>多数意見と比べて…</text>
      <text x="450" y="80" textAnchor="middle" dominantBaseline="central" fontSize="14" fontWeight="700" fill={GD.ink}>結論</text>
      <text x="580" y="80" textAnchor="middle" dominantBaseline="central" fontSize="14" fontWeight="700" fill={GD.ink}>理由づけ</text>
      {[
        ["補足意見", "賛成したうえで考えを付け加える", 100, TYPE_COLOR.con, true, true],
        ["意見", "結論は同じ、たどり着き方が違う", 168, TYPE_COLOR.opi, true, false],
        ["反対意見", "結論そのものに反対する", 236, TYPE_COLOR.dis, false, false],
      ].map(([nm, subT, y, tc, same1, same2]) => (
        <g key={nm}>
          <rect x="50" y={y} width="330" height="56" rx="8" fill={tc.bg} stroke={tc.border} strokeWidth="1" />
          <text x="70" y={y + 20} dominantBaseline="central" fontSize="13" fontWeight="700" fill={tc.text}>{nm}</text>
          <text x="70" y={y + 40} dominantBaseline="central" fontSize="12" fill={tc.text}>{subT}</text>
          {[[450, same1], [580, same2]].map(([x, same]) => (
            <text key={x} x={x} y={y + 28} textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="700" fill={same ? GD.sub : GD.ink}>{same ? "同じ ○" : "違う ×"}</text>
          ))}
        </g>
      ))}
    </svg>
  ),
};

// サイト情報（about / privacy / contact）は src/site_pages.json。静的HTML（prerender-guides-seo.mjs）と共用。
// 本文の {{OPERATOR}} は運営者表示に置き換える。
const fillSitePage = (pg) => JSON.parse(JSON.stringify(pg).split("{{OPERATOR}}").join(SITE_OPERATOR));
const SITE_PAGES = {
  about: fillSitePage(SITE_INFO.about),
  privacy: fillSitePage(SITE_INFO.privacy),
  contact: fillSitePage(SITE_INFO.contact),
  // 解説（guide-*）は src/guides.json にある。下で SITE_PAGES に加える。
};

// 固定ページの表示コンポーネント
// =====================
// あなたに近い裁判官は？（/shindan）
// 設問は src/quiz.json（人が書く）。各裁判官の立場はビルド時に判例データから付ける
// （scripts/gen-quiz.mjs → app-data/quiz.json）。回答はブラウザの中だけで扱い、保存も送信もしない。
// =====================
const QUIZ_MIN_OVERLAP = 3; // 関与した設問がこれ未満の裁判官は、順位に入れない（偶然の影響が大きいため）

function QuizPage({ judges, openCase, onJudgeId }) {
  const [quiz, setQuiz] = useState(undefined); // undefined=読込中, null=取得失敗
  const [step, setStep] = useState(-1);         // -1=はじめに, 0..n-1=設問, n=結果
  const [answers, setAnswers] = useState({});   // { 判例ID: "yes" | "no" | "skip" }
  useEffect(() => {
    let alive = true;
    fetch(`${DATA_BASE}/quiz.json`).then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setQuiz(d && Array.isArray(d.items) && d.items.length ? d.items : null); })
      .catch(() => { if (alive) setQuiz(null); });
    return () => { alive = false; };
  }, []);
  const top = () => requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  const { wrapRef, tableRef, wrapStyle, headCell, nameCell, cornerCell } = useStickyTable(step); // 結果の「現職の裁判官との一致」の表

  const card = { background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "22px 24px", marginBottom: 14 };
  const note = { fontSize: 11.5, color: "var(--sub)", lineHeight: 1.8 };
  const btn = { border: "none", cursor: "pointer", borderRadius: 10, padding: "12px 18px", fontSize: 14, fontWeight: 700, fontFamily: "inherit" };

  if (quiz === undefined) return <div style={{ ...card, color: "var(--sub)", fontSize: 13 }}>読み込んでいます…</div>;
  if (quiz === null) return <div style={{ ...card, color: "var(--sub)", fontSize: 13 }}>設問を読み込めませんでした。時間をおいて開き直してください。</div>;
  const n = quiz.length;
  const nameOf = (id) => { const j = (judges || []).find(x => x.id === id); return j ? j.name : id; };

  // ── はじめに ──
  if (step < 0) {
    return (
      <div>
        <div style={{ ...card, background: "linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%)", border: "none" }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: "white", lineHeight: 1.5, marginBottom: 10 }}>あなたの考えに近い裁判官は？</div>
          <div style={{ fontSize: 13.5, color: "#cbd5e1", lineHeight: 1.9, marginBottom: 18 }}>
            最高裁で裁判官の意見が分かれた{n}の事件について、あなたならどう判断するかを答えてください。最後に、同じ結論だった現職の裁判官と、事件ごとの実際の結果を表示します。
          </div>
          <button type="button" style={{ ...btn, background: "white", color: INK }} onClick={() => { setStep(0); top(); }}>はじめる（{n}問・約3分）</button>
        </div>
        <div style={{ ...note, padding: "0 4px" }}>
          ※ 設問は、反対意見が付いた実際の判決から選んでいます。背景の説明は短くまとめたもので、実際の事件にはここに書ききれない事情があります。回答はこの画面の中だけで使い、保存も送信もしません。
        </div>
      </div>
    );
  }

  // ── 設問 ──
  if (step < n) {
    const it = quiz[step];
    const pick = (v) => { setAnswers(a => ({ ...a, [it.id]: v })); setStep(step + 1); top(); };
    const cur = answers[it.id];
    const opt = (v) => ({ ...btn, display: "block", width: "100%", textAlign: "left", marginBottom: 10, background: cur === v ? "var(--navy)" : "var(--tag)", color: cur === v ? "white" : "#0f172a", border: "1px solid " + (cur === v ? "var(--navy)" : "var(--line)") });
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <div style={{ flex: 1, height: 6, borderRadius: 6, background: "var(--line)", overflow: "hidden" }}>
            <div style={{ width: `${(step / n) * 100}%`, height: "100%", background: "var(--navy)" }} />
          </div>
          <div style={{ fontSize: 12, color: "var(--sub)", fontVariantNumeric: "tabular-nums" }}>{step + 1} / {n}</div>
        </div>
        <div style={card}>
          <div style={{ display: "inline-block", fontSize: 11, fontWeight: 700, padding: "2px 10px", borderRadius: 999, background: "var(--tag)", color: "#475569", marginBottom: 12 }}>{it.tag}</div>
          <div style={{ fontSize: 14, color: "#334155", lineHeight: 1.9, marginBottom: 16 }}>{it.bg}</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#0f172a", lineHeight: 1.6, marginBottom: 18 }}>{it.q}</div>
          <button type="button" style={opt("yes")} onClick={() => pick("yes")}>{it.yes}</button>
          <button type="button" style={opt("no")} onClick={() => pick("no")}>{it.no}</button>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
            <button type="button" onClick={() => { setStep(step - 1); top(); }} style={{ background: "none", border: "none", color: "var(--sub)", fontSize: 13, cursor: "pointer", padding: "6px 0", fontFamily: "inherit" }}>← 戻る</button>
            <button type="button" onClick={() => pick("skip")} style={{ background: "none", border: "none", color: "var(--sub)", fontSize: 13, cursor: "pointer", padding: "6px 0", fontFamily: "inherit" }}>わからない・とばす →</button>
          </div>
        </div>
      </div>
    );
  }

  // ── 結果 ──
  const answered = quiz.filter(it => answers[it.id] === "yes" || answers[it.id] === "no");
  const withCourt = answered.filter(it => answers[it.id] === it.majority).length;
  // 裁判官ごとの一致：その裁判官が関与し、あなたが答えた設問のうち、同じ側だった数
  const tally = new Map();
  for (const it of answered) {
    const userMajor = answers[it.id] === it.majority;
    for (const jid of it.members) {
      const judgeMajor = !it.dis.includes(jid);
      const t = tally.get(jid) || { id: jid, n: 0, m: 0 };
      t.n++;
      if (judgeMajor === userMajor) t.m++;
      tally.set(jid, t);
    }
  }
  const all = [...tally.values()].sort((a, b) => b.m / b.n - a.m / a.n || b.n - a.n);
  const ranked = all.filter(t => t.n >= QUIZ_MIN_OVERLAP);
  const few = all.filter(t => t.n < QUIZ_MIN_OVERLAP);
  const best = ranked.length ? ranked.filter(t => t.m / t.n === ranked[0].m / ranked[0].n) : [];
  const restart = () => { setAnswers({}); setStep(-1); top(); };
  const th = { fontSize: 11.5, color: "var(--sub)", fontWeight: 600, padding: "6px 8px", textAlign: "right", borderBottom: "1px solid var(--line)" };
  const td = { fontSize: 13, color: "#0f172a", padding: "8px 8px", textAlign: "right", borderBottom: "1px solid var(--line)", fontVariantNumeric: "tabular-nums" };
  const linkBtn = { background: "none", border: "none", padding: 0, color: LINK_COLOR, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", fontWeight: 700, textDecoration: "underline" };

  return (
    <div>
      <div style={{ ...card, background: "linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%)", border: "none" }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, color: "#94a3b8", marginBottom: 10 }}>結果</div>
        {answered.length === 0 ? (
          <div style={{ fontSize: 15, color: "white", lineHeight: 1.8 }}>答えた設問がありません。もう一度お試しください。</div>
        ) : (
          <>
            <div style={{ fontSize: 13, color: "#cbd5e1", marginBottom: 4 }}>最高裁の結論と同じだったのは</div>
            <div style={{ fontSize: 30, fontWeight: 700, color: "white", lineHeight: 1.3, marginBottom: 14 }}>
              {answered.length}問中 {withCourt}問
            </div>
            {best.length > 0 && (
              <div style={{ background: "rgba(255,255,255,0.08)", borderRadius: 10, padding: "14px 16px" }}>
                <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 6 }}>あなたと同じ結論がいちばん多かった現職の裁判官</div>
                {best.slice(0, 4).map(t => (
                  <div key={t.id} style={{ fontSize: 17, fontWeight: 700, color: "white", lineHeight: 1.7 }}>
                    <span onClick={() => onJudgeId && onJudgeId(t.id)} role="button" tabIndex={0} onKeyDown={keyActivate(() => onJudgeId && onJudgeId(t.id))} style={{ cursor: "pointer", textDecoration: "underline", textDecorationColor: "var(--sub)" }}>{nameOf(t.id)}</span>
                    <span style={{ fontSize: 13, fontWeight: 400, color: "#cbd5e1", marginLeft: 10 }}>関与した{t.n}問中 {t.m}問で同じ</span>
                  </div>
                ))}
                {best.length > 4 && <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 4 }}>ほか{best.length - 4}名が同じ一致数です（下の表をご覧ください）。</div>}
              </div>
            )}
          </>
        )}
      </div>

      {all.length > 0 && (
        <div style={card}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 2 }}>現職の裁判官との一致</div>
          <div style={{ ...note, marginBottom: 10 }}>それぞれの裁判官が関与し、あなたが答えた設問のうち、同じ結論だった数です。裁判官によって関与した設問が違うため、順位ではなく目安として見てください。</div>
          <div ref={wrapRef} style={wrapStyle}>
          <table ref={tableRef} style={STICKY_TABLE}>
            <thead><tr><th style={{ ...th, ...cornerCell, textAlign: "left" }}>裁判官</th><th style={{ ...th, ...headCell }}>同じ結論</th><th style={{ ...th, ...headCell }}>関与した設問</th></tr></thead>
            <tbody>
              {ranked.map(t => (
                <tr key={t.id}>
                  <td style={{ ...td, ...nameCell, textAlign: "left" }}><button type="button" style={linkBtn} onClick={() => onJudgeId && onJudgeId(t.id)}>{nameOf(t.id)}</button></td>
                  <td style={td}>{t.m}問</td><td style={td}>{t.n}問</td>
                </tr>
              ))}
              {few.map(t => (
                <tr key={t.id}>
                  <td style={{ ...td, ...nameCell, textAlign: "left", color: "var(--sub)" }}><button type="button" style={{ ...linkBtn, color: "var(--sub)", fontWeight: 400 }} onClick={() => onJudgeId && onJudgeId(t.id)}>{nameOf(t.id)}</button></td>
                  <td style={{ ...td, color: "var(--sub)" }}>{t.m}問</td><td style={{ ...td, color: "var(--sub)" }}>{t.n}問</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {few.length > 0 && <div style={{ ...note, marginTop: 8 }}>※ 灰色の裁判官は、関与した設問が{QUIZ_MIN_OVERLAP}問未満のため、いちばん近い裁判官の判定には含めていません（就任から日が浅いなど）。</div>}
        </div>
      )}

      <div style={card}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 10 }}>事件ごとの結果</div>
        {quiz.map((it, i) => {
          const a = answers[it.id];
          const same = a === it.majority;
          const split = it.pn > it.dn ? `${it.pn - it.dn}対${it.dn}` : `反対意見 ${it.dn}人`;
          return (
            <div key={it.id} style={{ padding: "14px 0", borderTop: i ? "1px solid var(--line)" : "none" }}>
              <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 2 }}>{it.tag}　{it.dt}　{it.div}</div>
              <div style={{ fontSize: 14.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.6 }}>{it.q}</div>
              <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.8, marginTop: 6 }}>
                最高裁の結論：<b>{it[it.majority]}</b>（{split}）<br />
                {it.minorityLabel
                  ? <>{it.minorityLabel}：{it.disNames.join("、")}<br /></>
                  : <>反対意見：{it.disNames.join("、")}（{it[it.majority === "yes" ? "no" : "yes"]}）<br /></>}
                {it.also && <>あわせて：{it.also}<br /></>}
                {it.note && <span style={{ color: "var(--sub)", fontSize: 12.5 }}>{it.note}<br /></span>}
                あなたの答え：{a === "yes" || a === "no" ? <><b>{it[a]}</b>　<span style={{ color: "var(--sub)" }}>{same ? "最高裁と同じ" : "反対意見と同じ"}</span></> : <span style={{ color: "var(--sub)" }}>とばしました</span>}
              </div>
              <button type="button" style={{ ...linkBtn, fontSize: 12.5, marginTop: 6 }} onClick={() => openCase(it.id)}>判決と個別意見を読む ▶</button>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <button type="button" style={{ ...btn, background: "var(--navy)", color: "white" }} onClick={restart}>もう一度やってみる</button>
      </div>
      <div style={{ ...note, padding: "0 4px" }}>
        ※ 「反対意見」の欄は、反対意見の結論を選択肢の言葉で要約したもので、理由は裁判官ごとに異なります。結論が同じで理由が違う「意見」や補足意見を書いた裁判官は、最高裁の結論と同じ側として数えています。ただし、問いへの答えが結論と分かれる設問（夫婦の名字・一票の格差）は、問いへの答えで数えています。設問は{n}問だけで、裁判官の考え方の全体を表すものではありません。
      </div>
    </div>
  );
}

// 解説（/guide/<slug>）を固定ページとして登録する。本文は src/guides.json（手で編集）。
for (const g of GUIDES_RAW) SITE_PAGES["guide-" + g.slug] = g;

// 解説の本文中に出す「実例」。cases_index から条件に合う判例を新しい順に選ぶ。
// 条件: ids（判例IDを指定）/ sym（事件番号の符号）/ div（法廷）/ outcome（結果が一致）/ outcomePrefix（結果の先頭が一致）
// 問い（q）が付いている判例だけを対象にする。scripts/prerender-guides-seo.mjs にも同じ処理がある。
function pickGuideCases(casesIndex, query, limit) {
  const q = query || {};
  if (q.ids) {
    const by = new Map((casesIndex || []).map(c => [c.id, c]));
    return q.ids.map(id => by.get(String(id))).filter(Boolean);
  }
  const out = [];
  for (const c of casesIndex || []) {
    if (!c.q || !c.a) continue;
    if (q.sym && !(c.no || "").includes(`(${q.sym})`)) continue;
    if (q.div && c.div !== q.div) continue;
    if (q.outcome && c.outcome !== q.outcome) continue;
    if (q.outcomePrefix && !(c.outcome || "").startsWith(q.outcomePrefix)) continue;
    out.push(c);
    if (out.length >= (limit || 5)) break;
  }
  return out;
}

// 解説・読み物の日付の行（タイトルの下に1行で出す）。scripts/prerender-guides-seo.mjs にも同じ処理がある。
// 読み物（kind: "article"）は「公開：2026年11月25日」、更新していれば「　更新：2026年12月1日」を添える（guides.json の published と updated）。
// 制度の解説は公開日を持たないので「内容の確認：2026年12月17日」（updated）。
const jpDate = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[1]}年${+m[2]}月${+m[3]}日` : ""; };
function guideDates(pg) {
  if (pg.kind !== "article") return pg.updated ? `内容の確認：${jpDate(pg.updated)}` : "";
  const pub = jpDate(pg.published || pg.updated);
  if (!pub) return "";
  const upd = pg.updated && pg.published && pg.updated > pg.published ? jpDate(pg.updated) : "";
  return `公開：${pub}${upd ? `　更新：${upd}` : ""}`;
}

// 運営者の原稿の出典リンク。判決PDF（hanrei-pdf-<id>）なら当サイトの判例ページへのリンクも添える
function EditorialSources({ sources, openCase }) {
  if (!sources || !sources.length) return null;
  return (
    <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.9, marginTop: 8 }}>
      出典：{sources.map((x, i) => {
        const m = x.href.match(/hanrei-pdf-(\d+)\.pdf/);
        return (
          <span key={i}>{i > 0 && "／"}
            <a href={x.href} target="_blank" rel="noopener" style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{x.label}</a>
            {m && openCase && <>（<a href={`/case/${m[1]}`} onClick={e => { e.preventDefault(); openCase(m[1]); }} style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>判例ページ</a>）</>}
          </span>
        );
      })}
    </div>
  );
}

// 判例ページの「争点の条文と裁判官の読み分け」（運営者の原稿。src/editorial.json の cases[id].reading）
function CaseReading({ r, titleOf }) {
  const lk = { color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 };
  const go = (href) => (e) => { e.preventDefault(); goPath(href); };
  const p = { ...CS.body, margin: "0 0 8px" };
  const narrow = typeof window !== "undefined" && window.innerWidth < 640;
  return (
    <div style={{ marginBottom: 14, padding: "14px 16px", borderRadius: 10, border: "1px solid var(--line)", background: "white" }}>
      <h2 style={{ ...CS.head, margin: "0 0 6px" }}><HeadIcon name="scroll" />{r.title || "争点の条文と裁判官の読み分け"}</h2>
      <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.8, marginBottom: 8 }}>
        争点の条文：{r.articleLabel}
        {r.articles && r.articles.length > 0 && <>（{r.articles.map((a, i) => <span key={a.slug}>{i > 0 && "・"}<a href={`/guide/${a.slug}`} onClick={go(`/guide/${a.slug}`)} style={lk}>{a.label}の解説</a></span>)}）</>}
      </div>
      {r.sameAs && <p style={{ ...p, fontSize: 12.5, color: "var(--sub)" }}>同じ日に出た判決（<a href={`/case/${r.sameAs}`} onClick={go(`/case/${r.sameAs}`)} style={lk}>{r.sameAs}</a>）と同じ内容です。</p>}
      {(r.paras || []).map((t, i) => <p key={i} style={p}>{t}</p>)}
      {/* 狭い画面では表をやめ、行ごとのカードにする（3列だと裁判官名が細切れになるため） */}
      {r.table && narrow && (
        <div style={{ margin: "4px 0 10px" }}>
          {r.table.rows.map((row, i) => (
            <div key={i} style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "8px 12px", marginBottom: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a" }}>{row[0]}</div>
              {row.slice(1).map((c, j) => (
                <div key={j} style={{ fontSize: 13, lineHeight: 1.8, color: "#334155", marginTop: 2 }}><span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--sub)", marginRight: 6 }}>{r.table.head[j + 1]}</span>{c}</div>
              ))}
            </div>
          ))}
        </div>
      )}
      {r.table && !narrow && (
        <div style={{ overflowX: "auto", margin: "4px 0 10px" }}>
          <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13, lineHeight: 1.75 }}>
            <thead><tr>{r.table.head.map((h, i) => <th key={i} style={{ textAlign: "left", padding: "7px 10px", background: "var(--tag)", color: "#0f172a", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
            <tbody>{r.table.rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j} style={{ padding: "7px 10px", borderBottom: "1px solid var(--line)", verticalAlign: "top", color: "#334155", fontWeight: j === 0 ? 700 : 400, minWidth: j === 0 ? 120 : undefined }}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {(r.after || []).map((t, i) => <p key={i} style={p}>{t}</p>)}
      {r.point && <p style={{ ...p, background: "var(--panel)", borderLeft: "3px solid #94a3b8", borderRadius: "0 6px 6px 0", padding: "8px 12px" }}><b style={{ color: "#0f172a" }}>読みどころ</b>：{r.point}</p>}
      {r.related && r.related.length > 0 && (
        <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.8 }}>あわせて読む：{r.related.map((id, i) => <span key={id}>{i > 0 && "／"}<a href={`/case/${id}`} onClick={go(`/case/${id}`)} style={lk}>{(titleOf && titleOf(id)) || `判例 ${id}`}</a></span>)}</div>
      )}
      <EditorialSources sources={r.sources} />
    </div>
  );
}

// 問いごとの答えと人数を持つ判例（dist/app-data/issues.json。gen-home.mjs が書き出す）。解説の部品 votes が使う
let issuesPromise = null;
function useIssues() {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!issuesPromise) issuesPromise = fetch(`${DATA_BASE}/issues.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
    let alive = true;
    issuesPromise.then(x => { if (alive) setD(x || {}); });
    return () => { alive = false; };
  }, []);
  return d;
}
function GuideVotes({ caseId, vw }) {
  const all = useIssues();
  const rec = all && all[String(caseId)];
  if (!rec) return null;
  return (
    <div style={{ margin: "4px 0 14px" }}>
      <IssueVotes issues={rec.issues} total={rec.pn} wide={vw >= 760} />
    </div>
  );
}
// 裁判官の視点：氏名 → 意見の種類 → この問いへの立場 → 意見の要約 → 原文（v1.0.38 改善指示書06）
function GuideViewpoints({ b }) {
  return (
    <div style={{ margin: "2px 0 16px" }}>
      {b.note && <div style={{ fontSize: 13, color: "var(--sub)", lineHeight: 1.7, marginBottom: 6 }}>{b.note}</div>}
      {b.items.map((x, i) => {
        const ts = OPINION_TYPE_STYLE[x.type] || TYPE_COLOR.maj;
        return (
          <div key={i} style={{ ...opinionCard(ts), borderRadius: 10, padding: "12px 16px", marginBottom: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "2px 10px" }}>
              <span style={{ fontSize: 17, fontWeight: 800, color: "#0f172a" }}>{x.names.join("・")} 裁判官</span>
              <span style={{ fontSize: 12, fontWeight: 700, padding: "1px 8px", borderRadius: 6, ...opinionBadge(ts) }}>{x.type}</span>
              {x.stance && <span style={{ fontSize: 13, fontWeight: 700, color: "#334155" }}>／ {x.stance}</span>}
            </div>
            <p style={{ fontSize: 15.5, lineHeight: 1.8, color: "#334155", margin: "6px 0 6px" }}>{x.text}</p>
            {x.href && (
              <a href={x.href} target="_blank" rel="noopener noreferrer" style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 3 }}>
                {x.linkLabel || "原文で読む"} <ExtIcon size={11} />
              </a>
            )}
          </div>
        );
      })}
      {b.foot && (
        <div style={{ fontSize: 13.5, color: "#475569", lineHeight: 1.7, paddingTop: 4 }}>
          {b.foot}{b.footHref && <> <a href={b.footHref} onClick={spaClick(() => goPath(b.footHref))} style={{ fontWeight: 700, color: "#0f172a", textDecoration: "underline", textUnderlineOffset: 3 }}>{b.footLabel} →</a></>}
        </div>
      )}
    </div>
  );
}
// 解説の表。見出し行を上に、横に流れるときは左端の列も固定する。
// スマホ幅では余白を詰めて折り返しを増やし、なるべく横に流さずに収める（列の多い表・長文のセルは cards: true でカードにする）
function GuideTable({ b, vw }) {
  const { wrapRef, tableRef, wrapStyle, headCell, nameCell, cornerCell } = useStickyTable(`${vw}-${b.head.join("|")}-${b.rows.length}`);
  const narrow = vw < 620;
  const px = narrow ? 6 : 10;
  // 折り返さないのは、中身が短い列（12字以下。スマホ幅は8字以下）だけ。長い列まで折り返さないと、表が本文の幅からはみ出して横スクロールになる
  const shortCol = b.head.map((h, j) => Math.max(String(h).length, ...b.rows.map(r => String(r[j] ?? "").length)) <= (narrow ? 8 : 12));
  // 1列目の「見出し：中身」は、見出しを太字、中身を次の行に分けて書く（例「補足意見を付けた3人：林道晴・…」）
  const firstCell = c => {
    const k = typeof c === "string" ? c.indexOf("：") : -1;
    if (k < 1) return c;
    return <><span style={{ display: "block" }}>{c.slice(0, k)}</span><span style={{ display: "block", fontWeight: 400, fontSize: 12.5, color: "#475569", marginTop: 2 }}>{c.slice(k + 1)}</span></>;
  };
  return (
    <div ref={wrapRef} style={{ ...wrapStyle, margin: "4px 0 14px" }}>
      <table ref={tableRef} style={STICKY_TABLE}>
        <thead><tr>{b.head.map((h, i) => <th key={i} style={{ ...(i ? headCell : cornerCell), fontSize: 12, color: "var(--sub)", fontWeight: 600, textAlign: "left", padding: `7px ${px}px`, borderBottom: "1px solid var(--line-strong)", whiteSpace: shortCol[i] ? "nowrap" : "normal" }}>{h}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, i) => (
          <tr key={i}>{r.map((c, j) => <td key={j} style={{ ...(j ? {} : nameCell), fontSize: 13.5, lineHeight: 1.75, color: "#0f172a", padding: `9px ${px}px`, borderBottom: "1px solid var(--line)", verticalAlign: "top", fontWeight: j === 0 ? 700 : 400, whiteSpace: shortCol[j] ? "nowrap" : "normal", minWidth: shortCol[j] ? undefined : narrow ? "5.8em" : "7em" }}>{j === 0 ? firstCell(c) : c}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}
function GuideBlock({ b, casesIndex, openCase, vw }) {
  const para = { fontSize: 16, lineHeight: 1.85, color: "#334155", margin: "0 0 14px" };
  if (b.t === "votes") return <GuideVotes caseId={b.caseId} vw={vw} />;
  if (b.t === "viewpoints") return <GuideViewpoints b={b} />;
  if (b.t === "p") return <p style={para}>{b.text}</p>;
  if (b.t === "note") return (
    <div style={{ ...para, background: "var(--panel)", borderLeft: "3px solid #94a3b8", borderRadius: "0 6px 6px 0", padding: "10px 14px", fontSize: 13.5 }}>
      {b.title && <div style={{ fontSize: 14.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.6, marginBottom: 4 }}>{b.title}</div>}
      {b.text}
    </div>
  );
  // 条文の抜粋。{ title: "日本国憲法 第24条", items: [{ no: "1項", text }], note }。条文は出典どおりに写す（旧仮名もそのまま）
  if (b.t === "law") return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "12px 16px", margin: "6px 0 14px" }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 6 }}>{b.label ? `${b.label}：` : ""}{b.title}</div>
      {b.items.map((x, i) => (
        <p key={i} style={{ fontSize: 14, lineHeight: 1.95, color: "#0f172a", margin: "0 0 6px" }}>{x.no && <span style={{ fontWeight: 700, marginRight: 8 }}>{x.no}</span>}{x.text}</p>
      ))}
      {/* 旧仮名や「すべて国民は」が誤字と受け取られないように（憲法の条文のとき） */}
      {/憲法/.test(b.title || "") && <div style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7, marginTop: 4 }}>※ 条文は公布時（昭和21年）の原文どおりの表記です。</div>}
      {b.note && <div style={{ fontSize: 13, lineHeight: 1.85, color: "#334155", marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)" }}>{b.note}</div>}
    </div>
  );
  // 時系列。{ items: [{ date, title, text, href?, linkLabel? }] }。href があれば判例ページなどへのリンクを添える
  if (b.t === "timeline") return (
    <ol style={{ listStyle: "none", margin: "6px 0 16px", padding: 0 }}>
      {b.items.map((x, i) => (
        <li key={i} style={{ position: "relative", padding: "0 0 16px 20px", borderLeft: "1px solid var(--line-strong)", marginLeft: 5 }}>
          <span aria-hidden="true" style={{ position: "absolute", left: -5, top: 6, width: 9, height: 9, borderRadius: "50%", background: "var(--navy)" }} />
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)" }}>{x.date}</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", lineHeight: 1.6 }}>{x.title}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.9, color: "#334155", marginTop: 2 }}>{x.text}</div>
          {x.href && <a href={x.href} onClick={e => { e.preventDefault(); goPath(x.href); }} style={{ display: "inline-block", marginTop: 4, fontSize: 13, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{x.linkLabel || "判例ページを見る"}</a>}
        </li>
      ))}
    </ol>
  );
  // 小法廷→大法廷の分かれ道の図。{ start, panels: ["第一小法廷", …], per: 5, routes: [{ title, text, strong? }] }
  if (b.t === "branch") {
    const narrow = vw < 620;
    const line = "1px solid #94a3b8";
    return (
      <figure style={{ margin: "6px 0 16px", background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: narrow ? "12px 10px" : "18px 20px" }}>
        <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 6, padding: "10px 8px", maxWidth: 540, margin: "0 auto" }}>
          <div style={{ textAlign: "center", fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{b.start}</div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${b.panels.length}, minmax(0, 1fr))`, gap: narrow ? 5 : 10, marginTop: 10 }}>
            {b.panels.map((name, i) => (
              <div key={i} style={{ border: "1px solid var(--line)", borderRadius: 6, textAlign: "center", padding: "8px 2px", fontSize: narrow ? 12.5 : 13.5, fontWeight: 700, color: "#0f172a" }}>
                {name}
                <div role="img" aria-label={`裁判官${b.per || 5}人`} style={{ display: "flex", justifyContent: "center", gap: 3, marginTop: 5 }}>
                  {Array.from({ length: b.per || 5 }, (_, k) => <span key={k} aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--sub)" }} />)}
                </div>
              </div>
            ))}
          </div>
        </div>
        {/* 分岐線：中央から下へ1本、左右の箱の中央へ枝分かれ */}
        <div aria-hidden="true" style={{ position: "relative", height: 30 }}>
          <div style={{ position: "absolute", left: "50%", top: 0, height: 14, borderLeft: line }} />
          <div style={{ position: "absolute", left: "25%", right: "25%", top: 14, height: 16, borderTop: line, borderLeft: line, borderRight: line }} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: narrow ? 10 : 16 }}>
          {b.routes.map((r, i) => (
            <div key={i} style={{ background: r.strong ? "var(--navy)" : "white", color: r.strong ? "white" : "#0f172a", border: "1px solid " + (r.strong ? "var(--navy)" : "var(--line)"), borderRadius: 6, padding: narrow ? "10px" : "12px 14px" }}>
              <div style={{ fontSize: narrow ? 14.5 : 16, fontWeight: 700, lineHeight: 1.5 }}>{r.title}</div>
              <div style={{ fontSize: 13, lineHeight: 1.75, marginTop: 4, opacity: r.strong ? 0.9 : 1, color: r.strong ? "white" : "#334155" }}>{r.text}</div>
            </div>
          ))}
        </div>
      </figure>
    );
  }
  // 大きな数字を横に並べる。{ items: [{ n: "15", unit: "人", label }] }
  if (b.t === "numbers") return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${b.items.length}, minmax(0, 1fr))`, margin: "6px 0 14px", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)" }}>
      {b.items.map((x, i) => (
        <div key={i} style={{ padding: vw < 620 ? "10px 8px" : "12px 14px", borderLeft: i ? "1px solid var(--line)" : "none" }}>
          <div style={{ fontSize: vw < 620 ? 28 : 34, fontWeight: 700, lineHeight: 1.25, color: "#0f172a" }}>{x.n}<span style={{ fontSize: 14, marginLeft: 1 }}>{x.unit}</span></div>
          <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.6, color: "#334155", marginTop: 2 }}>{x.label}</div>
        </div>
      ))}
    </div>
  );
  // 開閉できる補足。{ summary, text }
  if (b.t === "details") return (
    <details style={{ margin: "0 0 12px", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", padding: "8px 0" }}>
      <summary style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", cursor: "pointer" }}>{b.summary}</summary>
      <p style={{ fontSize: 13.5, lineHeight: 1.95, color: "#334155", margin: "6px 0 0" }}>{b.text}</p>
    </details>
  );
  // 出典・原文へのリンク（縦に並べる）。{ title, items: [{ label, href }] }
  if (b.t === "refs") return (
    <div style={{ ...para, fontSize: 13 }}>
      {b.title && <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 2 }}>{b.title}</div>}
      <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9 }}>
        {b.items.map((x, i) => (
          <li key={i}><a href={x.href} {...(x.href.startsWith("/") ? { onClick: e => { e.preventDefault(); goPath(x.href); } } : { target: "_blank", rel: "noopener" })}
            style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{x.label}</a></li>
        ))}
      </ul>
    </div>
  );
  if (b.t === "list") return <ul style={{ ...para, paddingLeft: 22 }}>{b.items.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x}</li>)}</ul>;
  if (b.t === "table") {
    // cards: true の表は、スマホ幅では1行を1枚のカードにする（列の多い表・長文のセル向け）
    if (b.cards && vw < 620) return (
      <div style={{ margin: "4px 0 14px" }}>
        {b.rows.map((r, i) => (
          <div key={i} style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "8px 12px", marginBottom: 8 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a", lineHeight: 1.6 }}>{typeof r[0] === "string" && r[0].indexOf("：") > 0 ? <>{r[0].slice(0, r[0].indexOf("："))}<span style={{ display: "block", fontWeight: 400, fontSize: 12.5, color: "#475569" }}>{r[0].slice(r[0].indexOf("：") + 1)}</span></> : r[0]}</div>
            {r.slice(1).map((c, j) => (
              <div key={j} style={{ fontSize: 13.5, lineHeight: 1.8, color: "#334155", marginTop: 2 }}><span style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginRight: 6 }}>{b.head[j + 1]}</span>{c}</div>
            ))}
          </div>
        ))}
      </div>
    );
    return <GuideTable b={b} vw={vw} />;
  }
  if (b.t === "flow") {
    const narrow = vw < 620;
    return (
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "stretch", gap: 0, margin: "6px 0 16px" }}>
        {b.steps.map((st, i) => (
          <div key={i} style={{ display: "contents" }}>
            {i > 0 && (
              <div style={{ display: "flex", flexDirection: narrow ? "row" : "column", alignItems: "center", justifyContent: "center", gap: 4, padding: narrow ? "6px 0" : "0 8px", color: "var(--sub)", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap" }}>
                <span>{b.arrows && b.arrows[i - 1]}</span><span aria-hidden="true">{narrow ? "↓" : "→"}</span>
              </div>
            )}
            <div style={{ flex: 1, background: i === b.steps.length - 1 ? "var(--navy)" : "var(--panel)", color: i === b.steps.length - 1 ? "white" : "#0f172a", border: "1px solid " + (i === b.steps.length - 1 ? "var(--navy)" : "var(--line)"), borderRadius: 10, padding: "12px 14px" }}>
              <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.7, marginBottom: 2 }}>{st.label}</div>
              <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.5 }}>{st.title}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.7, marginTop: 4, opacity: 0.85 }}>{st.text}</div>
            </div>
          </div>
        ))}
      </div>
    );
  }
  // 関連ページへのリンク（裁判官ページなど）。{ items: [{ label, href }] }。他サイトの href（https://…）は新しいタブで開く
  if (b.t === "links") {
    return (
      <div style={{ ...para, display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13 }}>
        {b.items.map((x, i) => (
          <a key={i} href={x.href} onClick={e => { if (x.href.startsWith("/")) { e.preventDefault(); goPath(x.href); } }}
            {...(x.href.startsWith("/") ? {} : { target: "_blank", rel: "noopener" })}
            style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{x.label}</a>
        ))}
      </div>
    );
  }
  // 審級ごとの判断（「事件をふり返る」用）。地裁→高裁→最高裁を縦に並べ、最後（最高裁）を濃い色にする。
  // { items: [{ court, date, judge?, result, text, source?, href?, linkLabel? }], arrows: ["控訴", "上告"] }
  if (b.t === "courts") {
    const narrow = vw < 620;
    return (
      <div style={{ margin: "6px 0 16px" }}>
        {b.items.map((x, i) => {
          const last = i === b.items.length - 1;
          return (
            <Fragment key={i}>
              {i > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0 6px 18px", color: "#475569", fontSize: 12.5, fontWeight: 700 }}>
                  <span aria-hidden="true">↓</span><span>{b.arrows && b.arrows[i - 1]}</span>
                </div>
              )}
              <div style={{ background: last ? "var(--navy)" : "white", color: last ? "white" : "#0f172a", border: `1px solid ${last ? "var(--navy)" : "var(--line)"}`, borderRadius: 10, padding: narrow ? "12px 14px" : "14px 18px" }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: last ? "#cbd5e1" : "#475569", lineHeight: 1.6 }}>{x.court}　{x.date}{x.judge ? `　${x.judge}` : ""}</div>
                <div style={{ fontSize: narrow ? 17 : 19, fontWeight: 700, lineHeight: 1.5, marginTop: 2 }}>{x.result}</div>
                {x.text && <div style={{ fontSize: 13.5, lineHeight: 1.9, marginTop: 6, color: last ? "#e2e8f0" : "#334155" }}>{x.text}</div>}
                {(x.source || x.href) && (
                  <div style={{ fontSize: 12, marginTop: 6, color: last ? "#cbd5e1" : "#475569" }}>
                    {x.source}
                    {x.href && <a href={x.href} onClick={e => { if (x.href.startsWith("/")) { e.preventDefault(); goPath(x.href); } }}
                      style={{ marginLeft: x.source ? 10 : 0, color: last ? "white" : LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{x.linkLabel || "判例ページを見る"}</a>}
                  </div>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
    );
  }
  if (b.t === "cases") {
    const list = pickGuideCases(casesIndex, b.query, b.limit);
    if (!list.length) return null;
    return (
      <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "12px 14px", margin: "6px 0 14px" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 4 }}>実例：{b.title}</div>
        {list.map((c, i) => {
          const activate = () => openCase && openCase(c.id);
          return (
            <div key={c.id} onClick={activate} role="button" tabIndex={0} onKeyDown={keyActivate(activate)} style={{ padding: "9px 0", cursor: "pointer", borderTop: i ? "1px solid var(--line)" : "none" }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", lineHeight: 1.55 }}>{c.q || nameWithAlias(c.name, c.id)}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></div>
              {c.a && <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.6, marginTop: 2 }}>→ {c.a}</div>}
              {c.a && c.al && <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.6 }}>あわせて：{c.al}</div>}
              <div style={{ fontSize: 11, color: "var(--sub)", marginTop: 3 }}>{c.date}　{c.div}　{c.kind}{c.outcome ? `・${c.outcome}` : ""}　{c.no}</div>
            </div>
          );
        })}
      </div>
    );
  }
  return null;
}

// 上部ナビゲーションの項目（PCはタブ、スマホはメニュー）
// コンテナ幅（全ページ共通）。ページごとに幅を変えない（左端の位置をそろえる）
const PAGE_W = 1080;
// 1段組みで文章を読むページ（裁判官・個別意見・解説など）はページの器ごと狭める。
// 本文だけを狭く折り返すとカードや表との幅がずれるので、器（パンくず・カード・表を含む）全体で揃える（2026-12-05 外部レビュー09）
const READ_W = 840;
// グローバルメニュー（5項目）。グループ内のページは各ページ上部のタブ（SUB_NAV）で切り替える
// v1.0.38：改善指示書03の順（判例・裁判官・解説・国民審査・判決くらべ）。スマホは判例・裁判官をバーに出し、残りはメニューから
const NAV_GROUPS = [
  { key: "cases",   label: "判例",         tab: "cases" },
  { key: "judges",  label: "裁判官",       tab: "judges" },
  { key: "guide",   label: "解説",         page: "guide" },
  { key: "review",  label: "国民審査",     tab: "timeline" },
  { key: "shindan", label: "判決くらべ",   page: "shindan" },
];
const SUB_NAV = {
  cases:  [{ tab: "cases", label: "判例を探す" }, { tab: "topics", label: "テーマ別" }, { tab: "opinions", label: "注目の個別意見" }, { page: "ranking", label: "ランキング" }, { page: "hearing", label: "判決の予定" }],
  judges: [{ tab: "judges", label: "裁判官一覧" }, { tab: "matrix", label: "分野マトリクス" }, { tab: "origins", label: "出身分野で比べる" }],
};
const navGroupOf = (tab, sitePage) => {
  if (sitePage) {
    if (sitePage === "ranking" || isHearingPage(sitePage)) return "cases";
    if (sitePage === "shindan") return "shindan";
    if (sitePage === "guide" || sitePage.startsWith("guide-")) return "guide";
    return null;
  }
  if (["cases", "topics", "opinions"].includes(tab)) return "cases";
  if (["judges", "matrix", "origins"].includes(tab)) return "judges";
  if (tab === "timeline") return "review";
  return null;
};
const subNavActive = (it, tab, sitePage) => (it.page ? sitePage === it.page : !sitePage && tab === it.tab);
const SEARCH_ICON = (size, color = "#94a3b8") => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);

// 詳細ページの現在地（パンくず）。最後の項目は現在のページ
function Breadcrumb({ items }) {
  return (
    <nav aria-label="パンくずリスト" style={{ fontSize: 12.5, color: "var(--sub)", margin: "0 0 12px", lineHeight: 1.7 }}>
      {items.map((it, i) => (
        <span key={i}>
          {i > 0 && <span aria-hidden="true" style={{ margin: "0 8px", color: "#94a3b8" }}>›</span>}
          {it.onClick
            ? <a href={it.href || "/"} onClick={(e) => { e.preventDefault(); it.onClick(); }} style={{ color: "var(--sub)", textDecoration: "underline", textUnderlineOffset: 2 }}>{it.label}</a>
            : <span aria-current="page" style={{ color: "#475569" }}>{it.label}</span>}
        </span>
      ))}
    </nav>
  );
}

// 文中リンクの色。青にせず、まわりの文字色を少し薄くした色＋下線で示す
const LINK_COLOR = "color-mix(in srgb, currentColor 68%, transparent)";

// フッターの文字サイズ。2段階だけ使う（リンク ＞ 注記）。上の文字より大きい文字を下に置かない
const FOOTER_TYPE = {
  link: { fontSize: 12, lineHeight: 2 },   // リンク（読み物の行／サイト情報の行）
  note: { fontSize: 11, lineHeight: 1.9 }, // 免責・出典・版数
};

// お知らせの本文。「[見出し](/guide/…)」と書いた部分をリンクにする
// よく見られている判例・裁判官（build_ranking.py が GA4 の閲覧数から毎日生成。直近30日・閲覧2回以上）。
// 閲覧数は持たず、並び順がそのまま順位。ranking.json が無い・空のあいだは何も描画しない。
let rankingPromise = null;
function useRanking() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    rankingPromise ??= fetch(`${DATA_BASE}/ranking.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    rankingPromise.then(d => {
      if (!alive || !d) return;
      // 旧形式（week/month）にも対応
      setData({ ...d, cases: d.cases || d.month || d.week || [], judges: d.judges || [] });
    });
    return () => { alive = false; };
  }, []);
  return data;
}
const fmtGenerated = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[1]}年${+m[2]}月${+m[3]}日` : ""; };

function RankNo({ i }) {
  return <span style={{ flexShrink: 0, width: 22, fontSize: 13, fontWeight: 700, color: i < 3 ? "#0f172a" : "var(--sub)", fontVariantNumeric: "tabular-nums" }}>{i + 1}</span>;
}
function CaseRankRow({ r, i, big }) {
  // 割れ方（反対意見がある判決だけ）。build_ranking.py が dn・pn を付ける
  const split = r.vt ? (r.vt[3] ? votesResult(r.vt) : "") : r.dn ? (r.pn > r.dn ? `${r.pn - r.dn}対${r.dn}` : `反対意見 ${r.dn}人`) : "";
  // 答えの横に書く人数。問いへの人数（iv）が分かればそれ。分からなければ、結論への賛否だと分かるように書く（answerVotes と同じ）
  const onAnswer = r.iv != null ? r.iv : split && r.pn > r.dn ? `結論は${split}` : split;
  // 票数は「答え」に対するものなので、結果（破棄自判など）の横ではなく答えの横に置く
  // 人数の丸（r.vt）がある判例は、割れ方を丸の横に書く
  const meta = [r.q && nameWithAlias(r.name, r.id), r.date, r.div, r.outcome, !(big && r.a) && !r.vt && split].filter(Boolean).join("・");
  // ランキングページでは、答え（無ければ要約の最初の1文）を1行添える
  const gist = big && (r.a ? `最高裁の答え：${r.a}${onAnswer ? `（${onAnswer}）` : ""}${r.al ? `　あわせて：${r.al}` : ""}` : r.s);
  return (
    <a href={`/case/${r.id}`} onClick={e => { e.preventDefault(); goPath(`/case/${r.id}`); }}
      style={{ display: "flex", gap: 12, padding: big ? "11px 0" : "7px 0", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
      <RankNo i={i} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: big ? 14 : 13, fontWeight: 700, lineHeight: 1.55 }}>{r.q || nameWithAlias(r.name, r.id)}</span>
        {gist && <span style={{ display: "block", fontSize: 12.5, color: "#334155", lineHeight: 1.7, marginTop: 3 }}>{gist}</span>}
        <DotText style={{ display: "block", fontSize: 11, color: "var(--sub)", marginTop: 2 }} text={meta} />
        {r.vt && (
          <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "3px 8px", marginTop: 5 }}>
            <BenchDots vt={r.vt} cols={15} />
            {/* ランキングのページは答えの横に割れ方を書いているので、ここは意見の種類と人数 */}
            <DotText style={{ fontSize: 12, fontWeight: big ? 400 : 700, color: big ? "#475569" : "#334155", lineHeight: 1.3 }} text={big && r.a ? votesText(r.vt, 1) || "全員一致" : benchLabel(r)} />
          </span>
        )}
      </span>
    </a>
  );
}
function JudgeRankRow({ r, i }) {
  const meta = [r.bg && r.bg !== "—" ? `${r.bg}出身` : "", r.active ? `現職${r.role && r.role !== "判事" ? `（${r.role}）` : ""}` : "退官", r.appointed ? `${r.appointed}就任` : ""].filter(Boolean).join("・");
  return (
    <a href={`/judge/${encodeURIComponent(r.id)}`} onClick={e => { e.preventDefault(); goPath(`/judge/${encodeURIComponent(r.id)}`); }}
      style={{ display: "flex", gap: 12, padding: "11px 0", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
      <RankNo i={i} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 14, fontWeight: 700, lineHeight: 1.55 }}>{r.name}</span>
        <DotText style={{ display: "block", fontSize: 11, color: "var(--sub)", marginTop: 2 }} text={meta} />
      </span>
    </a>
  );
}


// ランキング（/ranking）。判例・裁判官をタブで切り替える（?type=judges）
// お知らせの一覧（/news）。public/news.json の全件を月ごとに並べる。予約掲載（日付が先のもの）は出さない
function NewsPage() {
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    const pre = (typeof window !== "undefined" && window.__homePre) || {};
    Promise.resolve(pre.news || fetch("/news.json").then(r => (r.ok ? r.json() : [])))
      .then(nw => { if (alive) setItems(visibleNews(nw)); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, []);
  const months = [];
  for (const n of items || []) {
    const m = String(n.date).slice(0, 7);
    let g = months.find(x => x.m === m);
    if (!g) months.push(g = { m, items: [] });
    g.items.push(n);
  }
  const ym = (m) => `${+m.slice(0, 4)}年${+m.slice(5, 7)}月`;
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px" }}>
      <h1 style={{ fontSize: 20, margin: "0 0 6px", lineHeight: 1.5 }}>お知らせ</h1>
      <p style={{ fontSize: 13.5, lineHeight: 1.9, color: "#475569", margin: "0 0 16px" }}>新しい解説・読み物や機能の追加など、サイトの更新をお知らせします。</p>
      {items === null && <div style={{ fontSize: 13, color: "#475569" }}>読み込んでいます…</div>}
      {months.map(g => (
        <section key={g.m} style={{ marginBottom: 18 }}>
          <h2 style={{ fontSize: 15, margin: "0 0 6px", paddingLeft: 10, borderLeft: "3px solid var(--navy)" }}>{ym(g.m)}</h2>
          {g.items.map((n, i) => (
            <div key={i} style={{ display: "flex", gap: 14, padding: "10px 2px", fontSize: 14, lineHeight: 1.85, borderTop: i ? "1px solid var(--line)" : "none" }}>
              <span style={{ flexShrink: 0, color: "#475569", minWidth: "4.5em" }}>{+String(n.date).slice(5, 7)}月{+String(n.date).slice(8, 10)}日</span>
              <span style={{ color: "#0f172a" }}><NewsText text={n.text} /></span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// =====================
// 判決・弁論の予定（/hearing）と、事案ごとの固定ページ（/hearing/<slug>）（v1.0.66・改善指示書12）
// データは app-data/hearing_pages.json（scripts/hearings.py publish → ビルド時に scripts/gen-hearings.mjs）。
// 状態の決め方と文言は src/hearing.js（静的HTML scripts/prerender-hearings-seo.mjs と共用）。
// URLは事件番号から決めた名前で、判決が出たあとも変わらない。弁論と判決、変更された期日も同じページにまとまる。
// =====================
const COURT_LIST_URL = "https://www.courts.go.jp/saikosai/kengaku/saikousai_kijitsu/index.html"; // 裁判所の開廷期日情報
let hearingPromise = null;
// on が true になったら読み込む（予定のページを開いたときだけ）。null=読み込み中
function useHearingPages(on) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!on || data) return;
    let alive = true;
    hearingPromise ??= fetch(`${DATA_BASE}/hearing_pages.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    hearingPromise.then(d => { if (alive) setData(d || { pages: [] }); });
    return () => { alive = false; };
  }, [on, data]);
  return data;
}
const isHearingPage = (id) => id === "hearing" || String(id || "").startsWith("hearing-");
const findHearing = (data, slug) => ((data && data.pages) || []).find(p => p.slug === slug || (p.aliases || []).includes(slug)) || null;
const hearingHref = (slug) => `/hearing/${encodeURIComponent(slug)}`;

// 日付の四角（トップの「直近の予定」・予定の一覧・テーマのページ）
function DateBox({ d, today }) {
  const isToday = d === today;
  return (
    <div style={{ flexShrink: 0, width: 58, textAlign: "center", padding: "5px 2px", borderRadius: 8, background: isToday ? INK : "var(--tag)", color: isToday ? "white" : "#334155", lineHeight: 1.3 }}>
      <div style={{ fontSize: 15, fontWeight: 700 }}>{ymdShort(d)}</div>
      <div style={{ fontSize: 11, fontWeight: 700 }}>{isToday ? "本日" : `（${weekday(d)}）`}</div>
    </div>
  );
}

// 3つの段階（予定 → 言い渡し → 原文公開）。済み＝チェック、いま＝塗り、これから＝白抜き
function HearingSteps({ steps }) {
  return (
    <ol style={{ listStyle: "none", margin: "0 0 20px", padding: 0, display: "grid", gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => {
        const on = s.mark !== "todo";
        return (
          <li key={i} aria-current={s.mark === "now" ? "step" : undefined} style={{ position: "relative", padding: "28px 4px 0", textAlign: "center" }}>
            {i > 0 && <span aria-hidden="true" style={{ position: "absolute", top: 9, left: "-50%", width: "100%", height: 2, background: on ? "var(--navy)" : "var(--line-strong)" }} />}
            <span aria-hidden="true" style={{ position: "absolute", top: 0, left: "50%", marginLeft: -10, width: 20, height: 20, boxSizing: "border-box", borderRadius: "50%", border: `2.5px solid ${on ? "var(--navy)" : "var(--line-strong)"}`, background: on ? "var(--navy)" : "white", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1 }}>
              {s.mark === "done" && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
            </span>
            <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: on ? "#0f172a" : "#475569", lineHeight: 1.5 }}>{s.label}{s.mark === "done" && <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" }}>（済み）</span>}</span>
            <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)", lineHeight: 1.6 }}>{s.sub}</span>
          </li>
        );
      })}
    </ol>
  );
}

function HearingPage({ slug, data, openCase, openPage }) {
  const wide = useMinWidth(900);
  const narrow = !useMinWidth(720);
  const plain = { background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px", fontSize: 14.5, lineHeight: 1.9, color: "#334155" };
  if (!data) return <div style={{ ...plain, minHeight: "60vh" }}>読み込んでいます…</div>;
  const p = findHearing(data, slug);
  if (!p) return (
    <div style={plain}>
      <h1 style={{ fontSize: 20, margin: "0 0 6px", color: "#0f172a" }}>この期日のページは見つかりませんでした</h1>
      <a href="/hearing" onClick={spaClick(() => openPage("hearing"))} style={{ color: LINK_COLOR }}>判決・弁論の予定の一覧を見る</a>
    </div>
  );
  const today = jstToday();
  const st = hearingState(p, today);
  const { cur, res, phase } = st;
  const title = hearingTitle(p);
  const notice = hearingNotice(p, st);
  const log = hearingLog(p, st);
  const moved = hearingMoved(p, st);
  const lowers = (p.lowers || []).map(lowerLine).filter(Boolean);
  const go = (href) => spaClick(() => goPath(href));
  const meta = { display: "inline-flex", alignItems: "center", gap: 5 };
  const main = { background: "var(--panel)", borderRadius: 10, padding: narrow ? "14px 16px" : "16px 20px", marginBottom: 14 };
  const side = { border: "1px solid var(--line)", borderRadius: 10, padding: "14px 16px", marginBottom: 14, background: "white" };
  const h2 = (icon, text) => <h2 style={{ ...CS.head, margin: "0 0 6px" }}><HeadIcon name={icon} />{text}</h2>;
  const link = { color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 };

  const band = phase === "result" ? (
    <div style={{ background: "var(--navy)", color: "white", borderRadius: 10, padding: narrow ? "16px 16px" : "18px 22px", marginBottom: 16 }}>
      <h2 style={{ fontSize: 12.5, fontWeight: 700, color: "#cbd5e1", margin: 0, lineHeight: 1.6 }}>最高裁の答え<span style={{ fontWeight: 400, marginLeft: 12 }}>{ymdLong(res.sd)}・{res.div}</span></h2>
      {res.q && res.q !== title && <div style={{ fontSize: 14, color: "#e2e8f0", lineHeight: 1.6, marginTop: 4 }}>{res.q}</div>}
      <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.5, marginTop: 2 }}>
        {res.a || "判決文が公開されました"}{res.a && res.v && <span style={{ fontSize: 14, fontWeight: 700, marginLeft: 6 }}>（{res.v}）</span>}
      </div>
      {res.al && <div style={{ fontSize: 14, color: "#e2e8f0", lineHeight: 1.6 }}>あわせて：{res.al}</div>}
      {!res.a && <div style={{ fontSize: 14, color: "#e2e8f0", lineHeight: 1.6 }}>答えの要約は準備中です。</div>}
      <a href={buildPath("case", res.id)} onClick={spaClick(() => openCase(res.id))}
        style={{ display: "inline-block", marginTop: 12, padding: "9px 16px", borderRadius: 8, background: "white", color: INK, fontSize: 14, fontWeight: 700, lineHeight: 1.5, textDecoration: "none" }}>判例ページで理由と各裁判官の意見を読む →</a>
      {p.res.length > 1 && (
        <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.7, marginTop: 10 }}>
          同じ日に出た同種の判決：{p.res.slice(1).map((r, i) => <span key={r.id}>{i > 0 && "／"}<a href={buildPath("case", r.id)} onClick={spaClick(() => openCase(r.id))} style={{ color: "white", textDecoration: "underline", textUnderlineOffset: 3 }}>{r.q || r.name}</a></span>)}
        </div>
      )}
    </div>
  ) : phase === "upcoming" ? (
    <div style={{ background: "var(--navy)", color: "white", borderRadius: 10, padding: narrow ? "14px 16px" : "16px 22px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 26px", marginBottom: 16 }}>
      <div style={{ fontSize: narrow ? 30 : 34, fontWeight: 800, lineHeight: 1.2, whiteSpace: "nowrap" }}>
        {ymdShort(cur.d)}<span style={{ fontSize: 15, fontWeight: 700, marginLeft: 4 }}>（{cur.d === today ? "本日" : weekday(cur.d)}）{cur.t}</span>
      </div>
      <div style={{ fontSize: 14, color: "#e2e8f0", lineHeight: 1.75 }}>
        <b style={{ color: "white", marginRight: 10 }}>{cur.kind}</b>{cur.div}{cur.presiding ? `（裁判長 ${cur.presiding}）` : ""}
        {cur.note && <><br />傍聴：{cur.note}</>}
        {moved && <><br /><b style={{ color: "white" }}>{moved}</b></>}
      </div>
    </div>
  ) : notice && (
    <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderLeft: "4px solid var(--navy)", borderRadius: 8, padding: "14px 18px", marginBottom: 16 }}>
      <div style={{ fontSize: 16, fontWeight: 800, color: "#0f172a", lineHeight: 1.6 }}>{notice.head}</div>
      <p style={{ fontSize: 14.5, color: "#334155", lineHeight: 1.75, margin: "2px 0 0" }}>{notice.text}</p>
    </div>
  );

  const left = (
    <>
      {band}
      {(p.sum || phase !== "result") && (
        <section style={main}>
          {h2("target", phase === "result" ? "何が争われたか" : "何が争われているか")}
          <p style={{ ...CS.body, margin: 0 }}>{p.sum || "争点は、裁判所が「事案の概要」を公表したらここに載せます。"}</p>
        </section>
      )}
      {(p.lower || lowers.length > 0) && (
        <section style={main}>
          {h2("landmark", "これまでの裁判所の判断")}
          {p.lower && <p style={{ ...CS.body, margin: 0 }}>{p.lower}</p>}
          {lowers.length > 0 && (
            <ul style={{ listStyle: "none", margin: p.lower ? "8px 0 0" : 0, padding: 0, fontSize: 13, color: "var(--sub)", lineHeight: 1.8 }}>
              {lowers.map((x, i) => <li key={i}>{x}</li>)}
            </ul>
          )}
        </section>
      )}
      {p.past && (
        <section style={main}>
          {h2("layers", "同じ争点のこれまでの判決")}
          {p.past.map(c => (
            <a key={c.id} href={buildPath("case", c.id)} onClick={spaClick(() => openCase(c.id))}
              style={{ display: "block", padding: "10px 0", borderTop: "1px solid var(--line)", textDecoration: "none", color: "#0f172a", lineHeight: 1.6 }}>
              <span style={{ display: "block", fontSize: 12.5, color: "var(--sub)" }}>{c.elec ? <><b>{c.elec}</b>　{c.date}判決</> : `${c.date}・${c.div}`}</span>
              <span style={{ display: "block", fontSize: 14, color: "#334155" }}>{c.q}</span>
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>→ {c.a}{c.v ? `（${c.v}）` : ""}<span className="go-mark" style={{ fontSize: 9, marginLeft: 6 }}>▶</span></span>
            </a>
          ))}
          {p.topic && <div style={{ paddingTop: 10, borderTop: "1px solid var(--line)" }}><a href={`/topics/${p.topic}`} onClick={go(`/topics/${p.topic}`)} style={{ ...link, fontSize: 13.5, fontWeight: 700 }}>このテーマの判例をすべて見る →</a></div>}
        </section>
      )}
      {log.length > 0 && (
        <section style={main}>
          {h2("calendarDays", "期日の経過")}
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {log.map((x, i) => (
              <li key={i} style={{ fontSize: 14, color: "#334155", lineHeight: 1.7, padding: "6px 0", borderTop: i ? "1px solid var(--line)" : "none" }}>
                <b>{x.when}</b>　{x.kind}・{x.div}
                {x.note && <span style={{ display: "block", fontSize: 13, color: "var(--sub)" }}>{x.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
  const right = (
    <>
      {p.judges && (
        <section style={side}>
          {h2("users", cur.div === "大法廷" ? `大法廷の裁判官（${p.judges.length}人）` : `${cur.div}の裁判官`)}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {p.judges.map(j => <a key={j.id} href={buildPath("judge", j.id)} onClick={go(buildPath("judge", j.id))} style={TAG_CHIP}>{j.name}</a>)}
          </div>
        </section>
      )}
      {p.links && (
        <section style={side}>
          {h2("book", "関連する解説")}
          {p.links.map(l => (
            <a key={l.href} href={l.href} onClick={go(l.href)} style={{ display: "block", padding: "8px 0", borderTop: "1px solid var(--line)", textDecoration: "none", color: "#0f172a", fontSize: 14, fontWeight: 700, lineHeight: 1.6 }}>{l.label}<span className="go-mark" style={{ fontSize: 9, marginLeft: 6 }}>▶</span></a>
          ))}
        </section>
      )}
      <section style={side}>
        {h2("fileText", "公式資料")}
        <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 14, lineHeight: 1.9 }}>
          {/* 「事案の概要」のPDFは、期日を過ぎると裁判所のサイトから消える */}
          {p.gaiyo && phase === "upcoming" && <li><a href={p.gaiyo} target="_blank" rel="noopener noreferrer" style={link}>事案の概要（PDF）</a> <ExtIcon size={11} /></li>}
          <li><a href={COURT_LIST_URL} target="_blank" rel="noopener noreferrer" style={link}>開廷期日情報</a> <ExtIcon size={11} /></li>
        </ul>
      </section>
    </>
  );
  return (
    <article style={narrow ? {} : { background: "white", borderRadius: 10, border: "2px solid var(--navy)" }}>
      <div style={{ background: "linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%)", padding: narrow ? "20px 18px" : "24px 28px", borderRadius: narrow ? 10 : "8px 8px 0 0" }}>
        <h1 style={{ fontSize: narrow ? 22 : 26, fontWeight: 700, color: "white", lineHeight: 1.45, margin: "0 0 8px" }}>
          {p.label && p.label !== title && <span style={{ display: "block", fontSize: narrow ? 14 : 15, color: "#e2e8f0", marginBottom: 4 }}>{p.label}</span>}
          {title}
        </h1>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: 12.5, color: "#cbd5e1", lineHeight: 1.6 }}>
          {hearingName(p) !== title && <span style={meta}><Icon name="fileText" size={14} />{hearingName(p)}</span>}
          <span style={meta}><Icon name="hash" size={14} />{hearingNo(p)}</span>
        </div>
      </div>
      <div style={{ padding: narrow ? "20px 0 0" : "24px 28px" }}>
        <HearingSteps steps={st.steps} />
        {wide
          ? <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 330px", gap: 24, alignItems: "start" }}><div style={{ minWidth: 0 }}>{left}</div><aside aria-label="関連する情報">{right}</aside></div>
          : <>{left}{right}</>}
        <div style={{ ...CS.note, marginTop: 6 }}>
          ※ このページのURLは判決が出たあとも変わりません。
          {p.sum && (p.hand ? "説明は判決文と公的な資料をもとにこのサイトがまとめたものです。" : "問いと説明は、裁判所が公表した「事案の概要」をもとにAIが作成したものです。")}
          {p.sum && phase === "result" && "説明は判決の前に書いたものです。"}
          {phase !== "result" && `期日は${isoLong(data.asOf)}に裁判所の一覧で確認しました。日時や傍聴の方法は変わることがあるため、傍聴に行く前に裁判所の開廷期日情報をご確認ください。`}
        </div>
      </div>
    </article>
  );
}

// 予定の一覧（/hearing）。これからの期日 → 判決や判決文の公開を待っている事件 → 判決が出た事件
function HearingList({ data, openCase, openPage }) {
  const today = jstToday();
  const lists = data ? hearingLists(data.pages, today) : null;
  const h2 = { fontSize: 16, fontWeight: 700, color: "#0f172a", margin: "22px 0 2px", paddingLeft: 10, borderLeft: "3px solid var(--navy)", lineHeight: 1.5 };
  const small = { fontSize: 12.5, color: "var(--sub)", lineHeight: 1.6 };
  const row = (key, d, i, body) => (
    <li key={key} style={{ display: "flex", gap: 14, alignItems: "flex-start", padding: "12px 0", borderTop: i ? "1px solid var(--line)" : "none" }}><DateBox d={d} today={today} /><div style={{ minWidth: 0 }}>{body}</div></li>
  );
  const titleLink = (href, onClick, text) => (
    <a href={href} onClick={spaClick(onClick)} style={{ display: "block", fontSize: 15, fontWeight: 700, color: "#0f172a", lineHeight: 1.6, textDecoration: "none" }}>{text}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></a>
  );
  const planned = ({ p, st }, i) => {
    const n = hearingNotice(p, st);
    return row(p.slug, st.cur.d, i, <>
      <div style={{ ...small, fontWeight: 700 }}>{[st.cur.kind, st.cur.div, st.phase === "upcoming" && st.cur.t, p.n > 1 && `同種${p.n}件`].filter(Boolean).join("・")}</div>
      {titleLink(hearingHref(p.slug), () => openPage(`hearing-${p.slug}`), hearingTitle(p))}
      {(n || p.lower) && <div style={{ ...small, fontSize: 13 }}>{n ? n.head : p.lower}</div>}
    </>);
  };
  const ul = { listStyle: "none", margin: 0, padding: 0 };
  return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px" }}>
      <h1 style={{ fontSize: 20, margin: "0 0 6px", lineHeight: 1.5 }}>判決・弁論の予定</h1>
      <p style={{ fontSize: 14, lineHeight: 1.9, color: "#475569", margin: 0 }}>{HEARING_LEAD}</p>
      {!lists && <div style={{ minHeight: "60vh", paddingTop: 16, fontSize: 13, color: "var(--sub)" }}>読み込んでいます…</div>}
      {lists && (
        <>
          <h2 style={h2}>これからの期日</h2>
          {lists.upcoming.length ? <ul style={ul}>{lists.upcoming.map(planned)}</ul> : <p style={{ fontSize: 14, color: "#475569", margin: "8px 0 0" }}>いま公表されている期日はありません。</p>}
          {lists.upcoming.some(x => !x.p.q) && <p style={{ ...small, margin: "4px 0 0" }}>※ 事件名だけの期日は、裁判所が「事案の概要」を公表したら争点を載せます。</p>}
          {lists.pending.length > 0 && <><h2 style={h2}>判決や判決文の公開を待っている事件</h2><ul style={ul}>{lists.pending.map(planned)}</ul></>}
          {lists.done.length > 0 && (
            <>
              <h2 style={h2}>判決が出た事件</h2>
              <ul style={ul}>
                {lists.done.map(({ p, st: { res } }, i) => row(p.slug, res.sd, i, <>
                  <div style={{ ...small, fontWeight: 700 }}>{ymdLong(res.sd)}・{res.div}{p.res.length > 1 ? `・同種の判決 ${p.res.length}件` : ""}</div>
                  {titleLink(buildPath("case", res.id), () => openCase(res.id), res.q || res.name)}
                  {res.a && <div style={{ fontSize: 13.5, color: "#334155", lineHeight: 1.6 }}>→ {res.a}{res.v ? `（${res.v}）` : ""}</div>}
                </>))}
              </ul>
            </>
          )}
          <p style={{ ...small, margin: "16px 0 0" }}>
            ※ {isoLong(data.asOf)}に<a href={COURT_LIST_URL} target="_blank" rel="noopener noreferrer" style={{ color: LINK_COLOR }}>裁判所の開廷期日情報</a>で確認しました。日時や傍聴の方法は変わることがあります。最高裁が二審の結論を変えるときは、原則として弁論を開きます（<a href="/guide/benron" onClick={spaClick(() => openPage("guide-benron"))} style={{ color: LINK_COLOR }}>くわしく</a>）。
          </p>
        </>
      )}
    </div>
  );
}

// サイト内検索の結果ページ（/search?q=）。上部の検索欄で「検索」を押すか Enter で来る（2026-12-09〜。以前は入力のたびに一覧を絞り込んでいた）。
// 裁判官・テーマ・判例・解説を1ページにまとめ、多いものは各一覧（判例を探す・裁判官一覧）へ送る。
// 複数の語は空白で区切ると「すべてを含む」。判例は 通称 → テーマ → 事件名・事件番号・問い の順に並べる
const SEARCH_CASE_MAX = 20;
const SEARCH_JUDGE_MAX = 24;
function SearchPage({ term, casesIndex, topicsData, judges, loaded, lowerMap, onSearch, openCase, openJudge, openPage, goTopic, moreCases, moreJudges }) {
  const [text, setText] = useState(term);
  useEffect(() => { setText(term); }, [term]);
  const t = String(term || "").trim();
  const res = useMemo(() => {
    if (!t) return null;
    const words = normText(t).split(/\s+/).map(normKey).filter(Boolean);
    const all = (k) => words.every(w => k.includes(w));
    const whole = normKey(t);
    const js = (judges || []).filter(j => all(normKey([j.name, j.reading, ...(j.backgrounds || [j.background])].filter(Boolean).join("|"))));
    const tps = ((topicsData && topicsData.topics) || []).filter(tp => {
      const ws = [tp.label, ...String(tp.label || "").split("・"), ...(tp.aliases || [])];
      return ws.some(w => { const k = normKey(w); return k.length >= 2 && (k.includes(whole) || whole.includes(k)); });
    });
    const topicOf = new Map();
    for (const tp of tps) for (const c of (tp.cases || [])) if (!topicOf.has(String(c.id))) topicOf.set(String(c.id), tp.label);
    const cnKey = caseNoKey(t);
    const al = [], tc = [], other = [];
    for (const c of (casesIndex || [])) {
      const id = String(c.id);
      if (whole.length >= 2 && all(ALIAS_KEYS.get(id) || "")) { al.push(c); continue; }
      if (topicOf.has(id)) { tc.push(c); continue; }
      if (all(normKey(`${c.name || ""}|${c.no || ""}|${c.q || ""}|${c.qe || ""}`)) || (cnKey && caseNoMatches(c.no, cnKey))) other.push(c);
    }
    const gterms = normText(t).split(/\s+/).filter(Boolean);
    const gs = GUIDE_SEARCH.filter(x => gterms.every(w => x.head.includes(w) || x.bodyN.includes(w)))
      .map((x, i) => ({ x, i, r: guideRank(x, gterms) })).sort((a, b) => b.r - a.r || a.i - b.i).map(({ x }) => x.g);
    return { js, tps, topicOf, cs: [...al, ...tc, ...other], gs };
  }, [t, casesIndex, topicsData, judges]);
  const card = { background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "18px 20px", marginBottom: 14 };
  const h2 = { fontSize: 15, margin: "0 0 10px", paddingLeft: 10, borderLeft: "3px solid var(--navy)", display: "flex", alignItems: "baseline", gap: 8 };
  const cnt = { fontSize: 12.5, fontWeight: 400, color: "#475569" };
  const moreLink = { display: "inline-block", marginTop: 10, fontSize: 13, fontWeight: 700, color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", background: "none", border: "none", padding: 0, fontFamily: "inherit" };
  const empty = res && !res.js.length && !res.tps.length && !res.cs.length && !res.gs.length;
  return (
    <div>
      <div style={card}>
        <h1 style={{ fontSize: 20, margin: "0 0 12px", lineHeight: 1.5 }}>{t ? `「${t}」の検索結果` : "サイト内検索"}</h1>
        <form role="search" onSubmit={e => { e.preventDefault(); onSearch(text); e.currentTarget.querySelector("input").blur(); }}>
          <div style={{ display: "flex", alignItems: "stretch", border: "2px solid var(--navy)", borderRadius: 6, overflow: "hidden", background: "white" }}>
            <span aria-hidden="true" style={{ display: "flex", alignItems: "center", padding: "0 4px 0 12px", color: "var(--sub)" }}>{SEARCH_ICON(18, "var(--sub)")}</span>
            <input type="search" value={text} onChange={e => setText(e.target.value)} placeholder="裁判官名・事件名・通称・事件番号・テーマ" aria-label="サイト内を検索" enterKeyHint="search"
              style={{ flex: 1, minWidth: 0, fontSize: 15, padding: "11px 8px", border: "none", outline: "none", fontFamily: "inherit", color: "#0f172a", background: "transparent" }} />
            <button type="submit" style={{ flex: "0 0 auto", border: "none", background: "var(--navy)", color: "white", fontSize: 14, fontWeight: 700, padding: "0 18px", cursor: "pointer", fontFamily: "inherit" }}>検索</button>
          </div>
        </form>
        {res && loaded && (
          <div style={{ fontSize: 13, color: "#334155", marginTop: 8 }} aria-live="polite">
            {empty ? "見つかりませんでした。言葉を短くするか、別の言い方で探してください。"
              : [res.js.length && `裁判官 ${res.js.length}人`, res.tps.length && `テーマ ${res.tps.length}件`, res.cs.length && `判例 ${res.cs.length.toLocaleString()}件`, res.gs.length && `解説・読み物 ${res.gs.length}本`].filter(Boolean).join("・")}
          </div>
        )}
        {res && !loaded && <div style={{ fontSize: 13, color: "#475569", marginTop: 8 }}>判例データを読み込んでいます…</div>}
        {!t && <div style={{ fontSize: 13, color: "#475569", marginTop: 8 }}>裁判官の名前、事件の通称（例：Winny事件）、事件名、事件番号、テーマ（例：夫婦別姓）で探せます。</div>}
      </div>

      {res && res.js.length > 0 && (
        <section style={card}>
          <h2 style={h2}>裁判官<span style={cnt}>{res.js.length}人</span></h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
            {res.js.slice(0, SEARCH_JUDGE_MAX).map(j => (
              <a key={j.id} href={buildPath("judge", j.id)} onClick={spaClick(() => openJudge(j))}
                style={{ display: "block", border: "1px solid var(--line)", borderRadius: 6, padding: "9px 12px", textDecoration: "none", color: "#0f172a" }}>
                <span style={{ display: "block", fontSize: 14.5, fontWeight: 700 }}>{j.name}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
                <span style={{ display: "block", fontSize: 12, color: "#475569", marginTop: 2 }}>{[j.status === "active" ? "現職" : "退任", j.background && j.background !== "—" ? `${j.background}出身` : "", j.appointed ? `${j.appointed}就任` : ""].filter(Boolean).join("・")}</span>
              </a>
            ))}
          </div>
          {res.js.length > SEARCH_JUDGE_MAX && <button type="button" onClick={() => moreJudges(t)} style={moreLink}>裁判官一覧ですべて見る（{res.js.length}人）</button>}
        </section>
      )}

      {res && res.tps.length > 0 && (
        <section style={card}>
          <h2 style={h2}>テーマ<span style={cnt}>{res.tps.length}件</span></h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {res.tps.map(tp => (
              <a key={tp.slug} href={buildPath("topic", tp.slug)} onClick={spaClick(() => goTopic(tp.slug))}
                style={{ fontSize: 13.5, fontWeight: 700, padding: "8px 14px", borderRadius: 999, border: "1px solid var(--line)", background: "var(--panel)", color: "#0f172a", textDecoration: "none" }}>{tp.label}の判例（{tp.count || (tp.cases || []).length}件）▶</a>
            ))}
          </div>
        </section>
      )}

      {res && res.cs.length > 0 && (
        <section style={card}>
          <h2 style={h2}>判例<span style={cnt}>{res.cs.length.toLocaleString()}件{res.cs.length > SEARCH_CASE_MAX ? `（上位${SEARCH_CASE_MAX}件を表示）` : ""}</span></h2>
          <div style={{ display: "grid", gap: 10 }}>
            {res.cs.slice(0, SEARCH_CASE_MAX).map(c => (
              <CaseCard key={c.id} c={c} onClick={openCase} lower={lowerMap && lowerMap[c.id]} topic={res.topicOf.get(String(c.id)) || null} />
            ))}
          </div>
          {res.cs.length > SEARCH_CASE_MAX && <button type="button" onClick={() => moreCases(t)} style={moreLink}>判例を探すですべて見る（{res.cs.length.toLocaleString()}件・分野や法廷で絞り込めます）</button>}
        </section>
      )}

      {res && res.gs.length > 0 && (
        <section style={card}>
          <h2 style={h2}>解説・読み物<span style={cnt}>{res.gs.length}本</span></h2>
          {res.gs.map((g, i) => (
            <a key={g.slug} href={`/guide/${g.slug}`} onClick={spaClick(() => openPage("guide-" + g.slug))}
              style={{ display: "block", padding: "10px 2px", borderTop: i ? "1px solid var(--line)" : "none", textDecoration: "none", color: "#0f172a" }}>
              {g.group && <span style={{ display: "block", fontSize: 11.5, color: "#475569" }}>{g.group}</span>}
              <span style={{ display: "block", fontSize: 14.5, fontWeight: 700, lineHeight: 1.55 }}>{g.title.split(" — ")[0]}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></span>
              <span style={{ display: "block", fontSize: 12.5, color: "#475569", lineHeight: 1.7, marginTop: 2 }}>{g.desc}</span>
            </a>
          ))}
        </section>
      )}
    </div>
  );
}

function RankingPage() {
  const data = useRanking();
  const [type, setType] = useState(() => (new URLSearchParams(window.location.search).get("type") === "judges" ? "judges" : "cases"));
  const pick = (t) => { setType(t); window.history.replaceState({}, "", t === "judges" ? "/ranking?type=judges" : "/ranking"); };
  const list = (data && data[type]) || [];
  return (
    <div>
      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px" }}>
        <h1 style={{ fontSize: 20, margin: "0 0 6px", lineHeight: 1.5 }}>よく見られている判例・裁判官</h1>
        <p style={{ fontSize: 13.5, lineHeight: 1.9, color: "var(--sub)", margin: "0 0 16px" }}>
          このサイトで直近{(data && data.days) || 30}日によく読まれている判例と裁判官のページです。毎日更新しています{data && data.generated ? `（${fmtGenerated(data.generated)}時点）` : ""}。
        </p>
        <div role="tablist" aria-label="ランキングの種類" style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          {[["cases", "判例"], ["judges", "裁判官"]].map(([k, t]) => (
            <button key={k} type="button" role="tab" aria-selected={type === k} onClick={() => pick(k)}
              style={{ padding: "6px 16px", borderRadius: 999, border: "none", cursor: "pointer", fontSize: 13, fontWeight: 700, fontFamily: "inherit",
                background: type === k ? "var(--navy)" : "var(--line)", color: type === k ? "white" : "#475569" }}>{t}</button>
          ))}
        </div>
        {!data ? (
          <div style={{ padding: "24px 0", fontSize: 13, color: "var(--sub)" }}>読み込んでいます…</div>
        ) : !list.length ? (
          <div style={{ padding: "24px 0", fontSize: 13, color: "var(--sub)", lineHeight: 1.8 }}>まだ集計できるだけの閲覧がありません。しばらくしてからご覧ください。</div>
        ) : (
          <div>{list.map((r, i) => type === "judges" ? <JudgeRankRow key={r.id} r={r} i={i} /> : <CaseRankRow key={r.id} r={r} i={i} big />)}</div>
        )}
        <p style={{ fontSize: 11.5, lineHeight: 1.8, color: "var(--sub)", margin: "16px 0 0" }}>
          ※ 順位はこのサイト内での閲覧の多さで、判例の重要度や裁判官の評価を表すものではありません。
        </p>
      </div>
    </div>
  );
}

function NewsText({ text }) {
  const parts = String(text).split(/(\[[^\]]+\]\([^)]+\))/);
  return parts.map((t, i) => {
    const m = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (!m) return t;
    const href = m[2];
    return <a key={i} href={href} onClick={e => { if (href.startsWith("/")) { e.preventDefault(); goPath(href); } }}
      style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{m[1]}</a>;
  });
}

// サイト内のパス（"/guide" など）へ、ページを読み込み直さずに移動する
function goPath(href) {
  window.history.pushState({}, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}

// 解説の一覧（/guide）
// 解説・読み物の検索用に、1本ぶんの文字（タイトル・説明・見出し・本文・表など）を集める。全角半角と大文字小文字はそろえる
const normText = t => String(t).normalize("NFKC").toLowerCase();
function guideText(g) {
  const out = [];
  const walk = v => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k !== "t" && k !== "href" && k !== "ids" && k !== "query" && k !== "svg") walk(x); }
  };
  walk([g.lead, g.points, g.sections]);
  return out.join("　").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}
const GUIDE_SEARCH = GUIDES.map(g => {
  const body = guideText(g);
  // 記事が扱う判例の通称（editorial.json の article から逆引き）。記事の見出しを変えても通称で探せるようにする
  const aliases = Object.entries((EDITORIAL && EDITORIAL.cases) || {}).filter(([, ed]) => ed && ed.article === g.slug)
    .map(([id]) => caseAlias(id)).filter(Boolean).flatMap(a => [a.name, ...(a.aka || [])]);
  return {
    g,
    title: normText([g.title, g.short, ...aliases].filter(Boolean).join(" ")),   // タイトル・短い名前・通称
    head: normText([g.title, g.short, ...aliases, g.desc, g.group, g.series, g.hook && g.hook.head, g.hook && g.hook.sub].filter(Boolean).join(" ")),
    body, bodyN: normText(body),
  };
});
// 解説の検索順位（v1.0.38 改善指示書07）：3＝タイトル・通称にすべての語、2＝説明文などに、1＝本文だけ。同じ順位はもとの並び
const guideRank = (x, terms) => (terms.every(t => x.title.includes(t)) ? 3 : terms.every(t => x.head.includes(t)) ? 2 : 1);
// 本文で最初に当たった語の前後を抜き出す（NFKCで文字数が変わる記号はまれなので、位置はそのまま使う）
function guideSnippet(x, terms) {
  for (const t of terms) {
    const k = x.bodyN.indexOf(t);
    if (k < 0) continue;
    const a = Math.max(0, k - 30), z = Math.min(x.body.length, k + t.length + 50);
    return { pre: (a > 0 ? "…" : "") + x.body.slice(a, k), hit: x.body.slice(k, k + t.length), post: x.body.slice(k + t.length, z) + (z < x.body.length ? "…" : "") };
  }
  return null;
}
function GuideIndex({ openPage }) {
  const [q, setQ] = useState("");
  const groups = [];
  for (const g of GUIDES) { let x = groups.find(k => k.name === g.group); if (!x) groups.push(x = { name: g.group, items: [] }); x.items.push(g); }
  const terms = normText(q).split(/\s+/).filter(Boolean);
  // すべての語を含むものだけ。タイトルや説明で当たったものを先に並べる
  const hits = terms.length === 0 ? null : GUIDE_SEARCH
    .filter(x => terms.every(t => x.head.includes(t) || x.bodyN.includes(t)))
    .map((x, i) => ({ x, i, score: guideRank(x, terms) }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ x }) => x);
  const row = (g, i, snip) => {
    const activate = () => openPage("guide-" + g.slug);
    return (
      <div key={g.slug} onClick={activate} role="button" tabIndex={0} onKeyDown={keyActivate(activate)} style={{ padding: "12px 2px", cursor: "pointer", borderTop: i ? "1px solid var(--line)" : "none" }}>
        {snip !== undefined && g.group && <div style={{ fontSize: 11.5, color: "var(--sub)", lineHeight: 1.5 }}>{g.group}</div>}
        <div style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", lineHeight: 1.5 }}>{g.title.split(" — ")[0]}<span className="go-mark" style={{ fontSize: 10, marginLeft: 6 }}>▶</span></div>
        {/* 事件名の下に、結論の意外性や比べるポイントを1文（guides.json の hook。v1.0.38 改善指示書08） */}
        {g.hook ? (
          <>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: "#334155", lineHeight: 1.6, marginTop: 2 }}>{g.hook.head}</div>
            {g.hook.sub && <div style={{ fontSize: 13.5, color: "var(--sub)", lineHeight: 1.7 }}>{g.hook.sub}</div>}
          </>
        ) : <div style={{ fontSize: 13, color: "var(--sub)", lineHeight: 1.7, marginTop: 2 }}>{g.desc}</div>}
        <GuideBench slug={g.slug} />
        {snip && <div style={{ fontSize: 12.5, color: "#334155", lineHeight: 1.7, marginTop: 4, paddingLeft: 8, borderLeft: "2px solid var(--line)" }}>{snip.pre}<mark style={{ background: "#fef08a", color: "inherit", padding: 0 }}>{snip.hit}</mark>{snip.post}</div>}
      </div>
    );
  };
  return (
    <div>
      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px" }}>
        <h1 style={{ fontSize: 20, margin: "0 0 6px", lineHeight: 1.5 }}>基礎から知る</h1>
        <p style={{ fontSize: 13.5, lineHeight: 1.9, color: "var(--sub)", margin: "0 0 14px" }}>最高裁の判例を読むときに出てくる疑問を、実際の判例とあわせて解説します。</p>
        <form role="search" onSubmit={e => { e.preventDefault(); const el = e.currentTarget.querySelector("input"); if (!q.trim()) el.focus(); else el.blur(); }} style={{ marginBottom: 18 }}>
          {/* 入力した時点で絞り込む。ボタンは「ここで探せる」ことを示すためと、スマホでキーボードを閉じるため */}
          <div style={{ display: "flex", alignItems: "stretch", border: "2px solid var(--navy)", borderRadius: 6, overflow: "hidden", background: "white" }}>
            <span aria-hidden="true" style={{ display: "flex", alignItems: "center", padding: "0 4px 0 12px", color: "var(--sub)" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg>
            </span>
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="例：違憲状態、14条" aria-label="解説・読み物を検索" enterKeyHint="search"
              style={{ flex: 1, minWidth: 0, fontSize: 15, padding: "11px 8px", border: "none", outline: "none", fontFamily: "inherit", color: "#0f172a", background: "transparent" }} />
            <button type="submit" style={{ flex: "0 0 auto", border: "none", background: "var(--navy)", color: "white", fontSize: 14, fontWeight: 700, padding: "0 18px", cursor: "pointer", fontFamily: "inherit" }}>検索</button>
          </div>
          {hits
            ? <div style={{ fontSize: 12.5, color: "var(--sub)", marginTop: 6 }} aria-live="polite">{hits.length > 0 ? `${hits.length}件見つかりました` : "見つかりませんでした。言葉を短くするか、別の言い方で探してください。"}</div>
            : <div style={{ fontSize: 12.5, color: "var(--sub)", marginTop: 6 }}>{GUIDES.length}本の解説・読み物から、本文まで探します。<VoteLegend style={{ display: "flex", marginTop: 8 }} /></div>}
        </form>
        {hits && hits.map((x, i) => row(x.g, i, terms.some(t => x.head.includes(t)) && terms.every(t => x.head.includes(t)) ? null : guideSnippet(x, terms.filter(t => !x.head.includes(t)))))}
        {!hits && groups.map(gr => (
          <div key={gr.name} style={{ marginBottom: 18 }}>
            <h2 style={{ fontSize: 15, margin: "0 0 8px", paddingLeft: 10, borderLeft: "3px solid var(--navy)" }}>{gr.name}</h2>
            {gr.items.map((g, i) => row(g, i))}
          </div>
        ))}
      </div>
    </div>
  );
}

// 解説・読み物の目次。広い画面では本文の左に固定し、スクロール位置に合わせて今いる章を強調する。
// 章（sections）が3つ以上の /guide/<slug> だけに出す。章の要素には id="sec-<番号>" を付ける。
const GUIDE_TOC_MIN = 3;
const GUIDE_TOC_SIDE_VW = 820; // これ以上の幅で左に固定する
// 上部に固定したメニュー（data-sticky-bar）の高さ＋余白。検索欄の有無や画面幅で変わるので実測する
const stickyOffset = () => { const el = document.querySelector("[data-sticky-bar]"); return Math.round((el ? el.getBoundingClientRect().height : 0) + 16); };
function useActiveSection(count, key) {
  const [active, setActive] = useState(0);
  const [offset, setOffset] = useState(80);
  useEffect(() => {
    if (!count) return;
    const update = () => {
      const off = stickyOffset();
      setOffset(off);
      const line = Math.max(off + 40, window.innerHeight * 0.3);
      let cur = 0;
      for (let i = 0; i < count; i++) {
        const el = document.getElementById("sec-" + i);
        if (el && el.getBoundingClientRect().top <= line) cur = i;
      }
      setActive(cur);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [count, key]);
  return [active, offset];
}
function GuideToc({ sections, active, side, offset = 80 }) {
  const jump = i => e => {
    e.preventDefault();
    const el = document.getElementById("sec-" + i);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyOffset(), behavior: "smooth" });
  };
  const items = sections.map((sec, i) => {
    const on = side && i === active;
    return (
      <li key={i} style={{ borderBottom: side ? "1px solid var(--line)" : "none" }}>
        <a href={"#sec-" + i} onClick={jump(i)} aria-current={on ? "location" : undefined}
          style={{ display: "block", padding: side ? "8px 8px 8px 10px" : "5px 0", fontSize: 13, lineHeight: 1.6, textDecoration: "none",
            color: on ? "#0f172a" : "#475569", fontWeight: on ? 700 : 400, background: on ? "var(--tag)" : "transparent",
            borderLeft: side ? `3px solid ${on ? "var(--navy)" : "transparent"}` : "none" }}>{sec.h}</a>
      </li>
    );
  });
  if (side) return (
    <nav aria-label="目次" style={{ position: "sticky", top: offset, maxHeight: `calc(100vh - ${offset + 16}px)`, overflowY: "auto" }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", padding: "0 0 6px 2px" }}>目次</div>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, borderTop: "1px solid var(--line)" }}>{items}</ol>
    </nav>
  );
  return (
    <nav aria-label="目次" style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 16px", marginBottom: 20 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 2 }}>目次</div>
      <ol style={{ margin: 0, paddingLeft: 20, color: "var(--sub)", fontSize: 13 }}>{items}</ol>
    </nav>
  );
}
function StaticPage({ id, openPage, casesIndex, openCase, changeTab, vw }) {
  const pg = SITE_PAGES[id];
  const hasToc = !!(pg && id.startsWith("guide-") && pg.sections && pg.sections.length >= GUIDE_TOC_MIN);
  const [activeSec, tocOffset] = useActiveSection(hasToc ? pg.sections.length : 0, id);
  // 存在しないページ（古いリンクや入力ミス）でも白紙にしない
  if (!pg) return (
    <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px", fontSize: 14, lineHeight: 1.9, color: "#334155" }}>
      お探しのページが見つかりませんでした。
      <span onClick={() => openPage("guide")} role="button" tabIndex={0} onKeyDown={keyActivate(() => openPage("guide"))} style={{ color: LINK_COLOR, cursor: "pointer", textDecoration: "underline", marginLeft: 6 }}>解説の一覧を見る</span>
    </div>
  );
  // あわせて読む：同じグループ（同じシリーズを先に）から最大6本。足りなければ他のグループで4本まで埋める
  const guides = (() => {
    if (!pg || !id.startsWith("guide-")) return [];
    const nextKey = pg && pg.next ? "guide-" + pg.next.slug : null; // 「次に読む」に出した記事は重ねない
    const all = Object.keys(SITE_PAGES).filter(k => k.startsWith("guide-") && k !== id && k !== nextKey && !SITE_PAGES[k].draft);
    const same = all.filter(k => SITE_PAGES[k].group && SITE_PAGES[k].group === pg.group);
    same.sort((a, b2) => (SITE_PAGES[b2].series === pg.series) - (SITE_PAGES[a].series === pg.series));
    const pick = same.slice(0, 6);
    for (const k of all) { if (pick.length >= 4) break; if (!pick.includes(k)) pick.push(k); }
    return pick;
  })();
  const dateLine = id.startsWith("guide-") ? guideDates(pg) : ""; // タイトル下の日付の行（公開・更新／内容の確認）
  const tocSide = hasToc && vw >= GUIDE_TOC_SIDE_VW;
  return (
    <div style={tocSide ? { display: "grid", gridTemplateColumns: "180px minmax(0, 1fr)", gap: 24, alignItems: "start" } : undefined}>
      {tocSide && <GuideToc sections={pg.sections} active={activeSec} offset={tocOffset} side />}
      <div style={{ minWidth: 0 }}>
      <div style={{ background: "white", border: "1px solid var(--line)", borderRadius: 10, padding: "24px 22px" }}>
        {id.startsWith("guide-") && (
          <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 8 }}>
            <span onClick={() => openPage("guide")} role="button" tabIndex={0} onKeyDown={keyActivate(() => openPage("guide"))} style={{ color: LINK_COLOR, cursor: "pointer", textDecoration: "underline" }}>基礎から知る</span>
            {pg.group ? `　/　${pg.group}` : ""}{pg.series ? `（${pg.series}）` : ""}
          </div>
        )}
        {pg.draft && (
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155", background: "var(--tag)", border: "1px solid var(--line-strong)", borderRadius: 6, padding: "6px 10px", marginBottom: 10 }}>
            下書き（公開前の確認用）　一覧・検索エンジンには出していません
          </div>
        )}
        <h1 style={{ fontSize: vw < 640 ? 22 : 26, margin: (pg.kind === "article" && pg.meta) || dateLine ? "0 0 6px" : "0 0 16px", lineHeight: 1.45 }}>{pg.title}</h1>
        {pg.kind === "article" && pg.meta && (
          <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.7, marginBottom: dateLine ? 2 : 16 }}>{pg.meta}</div>
        )}
        {dateLine && <div style={{ fontSize: 12.5, color: "#475569", lineHeight: 1.7, marginBottom: 16 }}>{dateLine}</div>}
        {pg.lead && <p style={{ fontSize: 16.5, lineHeight: 1.85, color: "#0f172a", margin: "0 0 18px" }}>{pg.lead}</p>}
        {pg.points && pg.points.length > 0 && (
          <div style={{ background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 10, padding: "12px 16px", marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--sub)", marginBottom: 4 }}>このページの要点</div>
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13.5, lineHeight: 1.9, color: "#0f172a" }}>{pg.points.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
        {hasToc && !tocSide && <GuideToc sections={pg.sections} />}
        {pg.sections.map((sec, i) => (
          <div key={i} id={hasToc ? "sec-" + i : undefined} style={{ marginBottom: 18, scrollMarginTop: tocOffset }}>
            <h2 style={{ fontSize: 18, margin: "0 0 10px", paddingLeft: 10, borderLeft: "3px solid var(--navy)", lineHeight: 1.5 }}>{sec.h}</h2>
            {(sec.blocks || []).map((b, j) => <GuideBlock key={j} b={b} casesIndex={casesIndex} openCase={openCase} vw={vw} />)}
            {(sec.p || []).map((t, j) => <p key={j} style={{ fontSize: 16, lineHeight: 1.85, color: "#334155", margin: "0 0 12px", overflowWrap: "anywhere" }}><NewsText text={t} /></p>)}
            {sec.svg && GUIDE_SVGS[sec.svg] && <div style={{ margin: "4px 0 8px", background: "white", border: "1px solid var(--line)", borderRadius: 6, padding: "8px 4px" }}>{GUIDE_SVGS[sec.svg]}</div>}
          </div>
        ))}
        {pg.contactForm && (
          <div>
            <iframe src={CONTACT_FORM_EMBED} title="お問い合わせ・削除依頼フォーム" loading="lazy"
              style={{ display: "block", width: "100%", height: vw < 640 ? 1250 : 1100, border: "1px solid var(--line)", borderRadius: 6, background: "white" }}>読み込んでいます…</iframe>
            <p style={{ fontSize: 12, color: "var(--sub)", margin: "8px 0 0" }}>フォームが表示されない場合は<a href={CONTACT_FORM_LINK} target="_blank" rel="noopener" style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>こちら（Googleフォーム）</a>から送信してください。</p>
          </div>
        )}
      </div>
      {/* 次に読む：続けて読む理由（疑問）が分かるリンクを1本（guides.json の next。無ければ related の最初の解説）。その他は下にまとめる（v1.0.38 改善指示書08） */}
      {(() => {
        if (!id.startsWith("guide-")) return null;
        let nx = null;
        if (pg.next && SITE_PAGES["guide-" + pg.next.slug] && !SITE_PAGES["guide-" + pg.next.slug].draft) nx = { slug: pg.next.slug, reason: pg.next.reason };
        else {
          const r = (pg.related || []).find(x => x.page && x.page.startsWith("guide-") && SITE_PAGES[x.page] && !SITE_PAGES[x.page].draft);
          if (r) { const t = SITE_PAGES[r.page]; nx = { slug: r.page.slice(6), reason: (t.hook && t.hook.head) || "" }; }
        }
        if (!nx) return null;
        const t = SITE_PAGES["guide-" + nx.slug];
        return (
          <a href={`/guide/${nx.slug}`} onClick={e => { e.preventDefault(); openPage("guide-" + nx.slug); }}
            style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 14, padding: vw < 640 ? "14px 16px" : "16px 22px", borderRadius: 10, background: INK, color: "white", textDecoration: "none" }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, color: "#cbd5e1", fontWeight: 700 }}>次に読む{nx.reason ? `　／　${nx.reason}` : ""}</span>
              <span style={{ display: "block", fontSize: vw < 640 ? 17 : 19, fontWeight: 800, lineHeight: 1.5, marginTop: 2 }}>{t.title.split(" — ")[0]}</span>
            </span>
            <span aria-hidden="true" style={{ fontSize: 22, fontWeight: 700 }}>→</span>
          </a>
        );
      })()}
      {pg.related && pg.related.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          {pg.related.map((r, i) => (
            <button key={i} type="button" onClick={() => (r.href ? goPath(r.href) : r.page ? openPage(r.page) : changeTab && changeTab(r.tab))}
              style={{ fontSize: 13, fontWeight: 700, padding: "9px 14px", borderRadius: 10, border: "1px solid var(--line)", background: "white", color: "#0f172a", cursor: "pointer", fontFamily: "inherit" }}>{r.label} ▶</button>
          ))}
        </div>
      )}
      {pg.updated && <div style={{ marginTop: 10, fontSize: 11.5, color: "var(--sub)", lineHeight: 1.7 }}>{pg.kind === "article"
        ? "判決文などをもとに運営者がまとめた読み物です。正確な内容は判決の原文で確認してください。個別の事件についての法律相談に代わるものではありません。"
        : "制度の概要を一般向けにまとめたもので、個別の事件についての法律相談に代わるものではありません。"}</div>}
      {/* アフィリエイトの枠（src/affiliate.json の guide-end。group で出し分け）。解説・読み物だけ（一覧・about・privacy には出さない） */}
      {id.startsWith("guide-") && <AffiliateSlot slot="guide-end" group={pg.group} />}
      {guides.length > 0 && (
        <nav aria-label="あわせて読む" style={{ marginTop: 22 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>あわせて読む</div>
          <div style={{ display: "grid", gridTemplateColumns: vw < 620 ? "1fr" : "1fr 1fr", columnGap: 16, borderTop: "1px solid var(--line)" }}>
            {guides.map(g => (
              <a key={g} href={`/guide/${g.slice(6)}`} onClick={e => { e.preventDefault(); openPage(g); }}
                style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 4px", borderBottom: "1px solid var(--line)", textDecoration: "none", color: "#0f172a", cursor: "pointer" }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {SITE_PAGES[g].group && <span style={{ display: "block", fontSize: 11.5, color: "var(--sub)", lineHeight: 1.5 }}>{SITE_PAGES[g].group}</span>}
                  <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, lineHeight: 1.6 }}>{SITE_PAGES[g].title.split(" — ")[0]}</span>
                </span>
                <span className="go-mark" aria-hidden="true">▶</span>
              </a>
            ))}
          </div>
          <div style={{ marginTop: 10, fontSize: 13 }}>
            <a href="/guide" onClick={e => { e.preventDefault(); openPage("guide"); }} style={{ color: LINK_COLOR, textDecoration: "underline", cursor: "pointer" }}>解説・読み物をすべて見る</a>
          </div>
        </nav>
      )}
      </div>
    </div>
  );
}
const SITE_NAME = "最高裁ウォッチ";
// ヘッダー説明文の人数。データ読込後は実データの人数に置き換わる（退官・就任を手で直さなくてよい）。
// この値は読込前の仮表示。実データとずれると一瞬だけ数字が変わるので、気づいたら合わせておく。
const JUDGE_COUNT = { active: 15, retired: 182 };
const SITE_SUFFIX = "｜" + SITE_NAME;
const HOME_TITLE = SITE_NAME + "｜最高裁判所の裁判官・判例データベース";
const TITLE_MAX = 20; // 詳細ページの個別名（事件名・氏名）の最大文字数
const QUESTION_TITLE_MAX = 32; // 問い形式タイトルをtitleに使う場合の最大文字数
const clipTitle = (s, n = TITLE_MAX) => { const t = String(s || "").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };
// 詳細ページのタイトル組み立て： 個別名｜種別｜最高裁ウォッチ
const detailTitle = (name, kind) => `${clipTitle(name)}｜${kind}${SITE_SUFFIX}`;

// description（共通枠＋固有要素）。一覧・トップは固定文、詳細はデータから生成。
const HOME_DESC = "最高裁判所の全裁判官と判例を、経歴・個別意見・判決結果から検索できる非公式データベース。";
const LIST_DESC = {
  opinions: "最高裁判所の判決に付された反対意見・補足意見・意見のうち、注目されたものを背景や意義の解説つきで紹介します。",
  judges: "現職・退任を含む最高裁判所の裁判官一覧。裁判官・弁護士・検察官・行政官・学者といった出身や就任時期から探せ、各裁判官のページでは関与した判例と個別意見を確認できます。",
  cases: "最高裁判所の判例（約29,000件）を、事件名・分野・法廷・キーワードで検索できます。判例ごとに要旨・判決結果・関与した裁判官と個別意見をまとめています。",
  origins: "最高裁判所の判事を裁判官・弁護士・検察官・行政官・学者の出身分野ごとに並べ、在任1年あたりに書いた反対意見・補足意見・意見の本数を比べます。",
  matrix: "裁判官×分野（人権・家族・労働など）で反対意見・補足意見などの個別意見の件数を一覧にし、どの裁判官がどの分野で独自の意見を書いてきたかを比べられます。",
  timeline: "現職の最高裁判所裁判官の任命から定年（70歳）までを時間軸で一覧にしました。次の衆院選で国民審査を受ける裁判官や、これまでの国民審査の結果もわかります。",
  topics: "NHK受信料・旧統一教会・一票の格差など、争点ごとに最高裁の判例をまとめています。",
};
const clipDesc = (s) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > 110 ? t.slice(0, 109) + "…" : t; };

// robotsメタの付け外し（薄い判例ページのnoindex用）
const setMetaRobots = (content) => {
  let el = document.querySelector('meta[name="robots"]');
  if (!content) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("meta"); el.setAttribute("name", "robots"); document.head.appendChild(el); }
  el.setAttribute("content", content);
};
// <head> の meta description / canonical を動的に書き換える（無ければ生成）
const setMetaDescription = (content) => {
  let el = document.querySelector('meta[name="description"]');
  if (!el) { el = document.createElement("meta"); el.setAttribute("name", "description"); document.head.appendChild(el); }
  el.setAttribute("content", content);
};
const setCanonical = (href) => {
  let el = document.querySelector('link[rel="canonical"]');
  if (!el) { el = document.createElement("link"); el.setAttribute("rel", "canonical"); document.head.appendChild(el); }
  el.setAttribute("href", href);
};

export default function App() {
  const [tab, setTab] = useState("home"); // home | opinions | judges | cases | matrix | timeline | topics
  const [topicsData, setTopicsData] = useState(null);   // app-data/topics.json
  const [activeTopic, setActiveTopic] = useState(null); // 選択中トピックのslug
  const caseFromTopic = useRef(null); // テーマ別から判例を開いたとき、閉じたら同じテーマへ戻すため
  const [selectedOpinion, setSelectedOpinion] = useState(null);
  const opinionListScrollY = useRef(0); // 詳細を開く前の一覧位置を記憶
  const [filterType, setFilterType] = useState("全て");
  const [scrollTarget, setScrollTarget] = useState(null); // マトリクスから来た時の一度きりのスクロール対象
  const [openJudges, setOpenJudges] = useState(() => new Set()); // 開いているカード（複数可）
  const [selectedJudge, setSelectedJudge] = useState(null); // 詳細ページ表示中の裁判官
  const [judgeTopicFilter, setJudgeTopicFilter] = useState(null); // 判事詳細の意見をトピックで絞る
  const [matrixMode, setMatrixMode] = useState("field"); // 分野マトリクス/対立マトリクスの切替
  const [sitePage, setSitePage] = useState(null); // 固定ページ（about/privacy/contact/guide-*）
  // 直リンク復元用：liveデータ未到着時に判事idを保留し、到着後に解決する
  const [pendingJudgeId, setPendingJudgeId] = useState(null);
  const [pendingJudgeTopic, setPendingJudgeTopic] = useState(null);

  // ページタイトルを決めるeffectは selectedCase 等の宣言後に移動（下部参照）

  // Google Tag Manager（VITE_GTM_ID が "GTM-..." のときだけ読み込む）
  useEffect(() => {
    const id = ENV.VITE_GTM_ID;
    if (!id || !/^GTM-/.test(id) || window.__gtmLoaded) return;
    window.__gtmLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtm.js?id=" + id;
    document.head.appendChild(s);
  }, []);

  // URLルーティング
  const isApplyingUrl = useRef(false);
  const didInitUrl = useRef(false);
  const [urlReady, setUrlReady] = useState(false); // 初期URL復元が「描画に反映済み」かどうか（同期effectの暴発防止）
  const pushUrl = (path) => {
    if (isApplyingUrl.current) return;
    const cur = window.location.pathname + window.location.search;
    if (cur !== path) window.history.pushState({}, "", path);
  };
  const replaceUrl = (path) => { if (!isApplyingUrl.current) window.history.replaceState({}, "", path); };
  const judgeListScrollY = useRef(0); // 裁判官詳細を開く前の一覧位置を記憶
  const [query, setQuery] = useState(""); // 一覧（判例を探す・裁判官一覧など）の絞り込み語。各一覧のページ内の検索欄と URL の ?q= で使う
  const [headerText, setHeaderText] = useState(""); // 上部の検索欄に入力中の文字。「検索」か Enter で /search へ
  const [searchTerm, setSearchTerm] = useState(""); // 検索ページ（/search?q=）の語

  // ---- v24: app-data（パイプライン実データ）----
  const [appData, setAppData] = useState({ loaded: false, error: null, meta: null, judges: [], judgeIndex: {}, casesIndex: [], casesById: new Map() });
  const shardCache = useRef(new Map());
  const [selectedCase, setSelectedCase] = useState(null); // { id, loading, data, error }
  const hearingData = useHearingPages(isHearingPage(sitePage)); // 判決・弁論の予定（/hearing）。開いたときだけ読む

  // ページタイトル・description・canonical を現在の状態から一元的に決める
  useEffect(() => {
    let title, desc, judgeNoindex = false, hearingNoindex = false, canonicalPath = null;
    if (isHearingPage(sitePage)) {
      const p = sitePage === "hearing" ? null : findHearing(hearingData, sitePage.slice(8));
      const hd = p ? hearingHead(p, hearingState(p, jstToday())) : hearingListHead(hearingLists((hearingData || {}).pages, jstToday()));
      title = hd.title + SITE_SUFFIX;
      desc = hd.desc;
      if (p) { hearingNoindex = !p.ix; canonicalPath = hearingHref(p.slug); } // 使わなくなったURL（aliases）で開いたときも、今のURLを正とする
      else if (sitePage !== "hearing") hearingNoindex = !!hearingData;
    } else if (sitePage === "shindan") {
      title = "あなたの考えに近い裁判官は？" + SITE_SUFFIX;
      desc = "最高裁で意見が分かれた実際の事件について、あなたならどう判断するかを答えると、同じ結論だった現職の裁判官と、事件ごとの結果が分かります。";
    } else if (sitePage === "news") {
      title = "お知らせ" + SITE_SUFFIX;
      desc = "最高裁ウォッチの更新のお知らせ。新しい解説・読み物、機能の追加、データの更新などをまとめています。";
    } else if (sitePage === "search") {
      title = (searchTerm ? `「${clipTitle(searchTerm)}」の検索結果` : "サイト内検索") + SITE_SUFFIX;
      desc = "最高裁ウォッチのサイト内検索。裁判官・判例・テーマ・解説をまとめて探せます。";
    } else if (sitePage === "ranking") {
      title = "よく見られている判例・裁判官" + SITE_SUFFIX;
      desc = "最高裁ウォッチで直近30日によく読まれている最高裁の判例と裁判官のランキング。いま関心を集めている判決や裁判官がひと目で分かります。毎日更新しています。";
    } else if (sitePage === "guide") {
      title = "基礎から知る（解説一覧）" + SITE_SUFFIX;
      desc = "最高裁と下級裁判所の違い、事件番号の読み方、棄却・破棄の意味、憲法の条文と判例など、最高裁の判例を読むときの疑問を実際の判例を例に基礎から解説します。";
    } else if (sitePage && SITE_PAGES[sitePage]) {
      title = SITE_PAGES[sitePage].title.split(" — ")[0] + SITE_SUFFIX;
      desc = SITE_PAGES[sitePage].desc;
    } else if (selectedOpinion) {
      title = detailTitle(selectedOpinion.caseName || "注目の個別意見", "注目の個別意見");
      desc = clipDesc(selectedOpinion.aiSummary || selectedOpinion.significance || selectedOpinion.caseName);
    } else if (selectedJudge) {
      // データの乏しい退任裁判官（ビルド時に judges.json へ noindex を付与）は検索対象外
      const jj = appData.judges.find((x) => x.judgeId === (selectedJudge.judgeId || selectedJudge.id));
      judgeNoindex = !!((jj && jj.noindex) || selectedJudge.noindex);
      title = detailTitle(selectedJudge.name || "裁判官", "裁判官");
      const bg = selectedJudge.background && selectedJudge.background !== "—" ? `${selectedJudge.background}出身の` : "";
      // 初回HTML（scripts/prerender-seo.mjs）の description に近い形にそろえる
      const sj = jj || selectedJudge;
      const ap = sj.appointedDisp || "";
      const rt = (() => {
        const t = String(sj.retired || "").replace(/\D/g, "");
        if (sj.isActive || t.length !== 8) return "";
        return /^(令和|平成|昭和)/.test(ap) ? "" : `${+t.slice(0, 4)}年${+t.slice(4, 6)}月`;
      })();
      const tenure = `${ap ? ap + "就任" : ""}${rt ? `${ap ? "、" : ""}${rt}退官` : ""}`;
      desc = clipDesc(`${selectedJudge.name}は${bg}最高裁判所${sj.role || "判事"}（${sj.isActive ? "現職" : "退任"}）。` +
        `${sj.previousPost ? `前職は${sj.previousPost}。` : ""}${tenure ? tenure + "。" : ""}経歴・関与した判例・個別意見をまとめています。`);
    } else if (selectedCase) {
      const d = selectedCase.data;
      const al = caseAlias(selectedCase.id);
      // 通称があれば先頭に（「Winny事件｜問い｜最高裁ウォッチ」）。prerender-cases-seo.mjs と同じ形
      title = al
        ? `${al.name}｜${clipTitle((d && (d.question || d.caseName)) || "判例", Math.max(12, QUESTION_TITLE_MAX - al.name.length))}${SITE_SUFFIX}`
        : (d && d.question)
        ? clipTitle(d.question, QUESTION_TITLE_MAX) + SITE_SUFFIX
        : detailTitle((d && d.caseName) || "判例", "判例");
      desc = d
        ? clipDesc(`${al ? al.name + "（" + d.caseName + "）" : d.caseName}（${d.date || ""}${d.division ? "・最高裁判所 " + d.division : ""}）の要旨・判決結果・個別意見。`)
        : "最高裁判所の判例の要旨・判決結果・個別意見。";
    } else if (tab === "opinions") { title = "注目の個別意見" + SITE_SUFFIX; desc = LIST_DESC.opinions; }
    else if (tab === "judges") { title = "裁判官一覧" + SITE_SUFFIX; desc = LIST_DESC.judges; }
    else if (tab === "cases") { title = "判例検索" + SITE_SUFFIX; desc = LIST_DESC.cases; }
    else if (tab === "matrix") { title = "分野別マトリクス" + SITE_SUFFIX; desc = LIST_DESC.matrix; }
    else if (tab === "origins") { title = "出身分野で比べる" + SITE_SUFFIX; desc = LIST_DESC.origins; }
    else if (tab === "timeline") { title = "在任タイムライン・国民審査" + SITE_SUFFIX; desc = LIST_DESC.timeline; }
    else if (tab === "topics") {
      const ct = topicsData && (topicsData.topics || []).find(t => t.slug === activeTopic);
      title = (ct ? `${ct.label}の判例` : "テーマ別") + SITE_SUFFIX;
      desc = ct ? clipDesc(`${ct.lead}最高裁の判例${ct.count}件をまとめています。`) : LIST_DESC.topics;
    }
    else { title = HOME_TITLE; desc = HOME_DESC; }
    document.title = title;
    setMetaDescription(desc);
    // canonical は現オリジン＋パス（クエリ除外）。www→非wwwリダイレクト後の正規ホストに揃う
    setCanonical(window.location.origin + (canonicalPath || window.location.pathname));
    // index対象でない判例ページはnoindex（AdSense/検索品質対策）。
    // 対象はビルド時に gen-indexable.mjs が cases_index の ix に付ける（個別意見・問い・テーマ・下級審・ランキング・直近1年）。
    // ix が無い環境（開発時）は従来どおり opi>0 で判定する。
    const thin = selectedCase && appData.casesById && appData.casesById.size > 0 && (() => {
      const m = appData.casesById.get(String(selectedCase.id));
      return m ? !(m.ix || m.opi > 0 || caseAlias(m.id)) : false;
    })();
    // 解説・読み物の下書き（guides.json の draft: true）は検索エンジンに出さない
    // 検索結果のページ（/search）も検索エンジンに出さない
    const draftPage = sitePage === "search" || !!(sitePage && SITE_PAGES[sitePage] && SITE_PAGES[sitePage].draft);
    setMetaRobots(thin || judgeNoindex || hearingNoindex || draftPage ? "noindex,follow" : null);
  }, [tab, selectedJudge, selectedCase, selectedOpinion, sitePage, appData.loaded, activeTopic, topicsData, hearingData]);
  const [caseField, setCaseField] = useState("全て");
  const [caseDiv, setCaseDiv] = useState("全て");
  const [caseMore, setCaseMore] = useState(false); // スマホ：法廷・チェック項目を「詳細条件」にまとめて開閉
  const [caseOpiOnly, setCaseOpiOnly] = useState(false);
  const [caseLowerOnly, setCaseLowerOnly] = useState(false);
  const [caseSortAsc, setCaseSortAsc] = useState(false);
  const [casePage, setCasePage] = useState(1);
  const lowerMap = useLowerCourts();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [meta, jd, ji, ci] = await Promise.all([
          fetch(`${DATA_BASE}/meta.json`).then(r => r.json()),
          fetch(`${DATA_BASE}/judges.json`).then(r => r.json()),
          fetch(`${DATA_BASE}/judge_index.json`).then(r => r.json()),
          fetch(`${DATA_BASE}/cases_index.json`).then(r => r.json()),
        ]);
        if (!alive) return;
        const byId = new Map(ci.map(c => [c.id, c]));
        setAppData({ loaded: true, error: null, meta, judges: jd, judgeIndex: ji, casesIndex: ci, casesById: byId });
      } catch (e) {
        if (alive) setAppData(d => ({ ...d, loaded: false, error: String(e) }));
      }
    })();
    return () => { alive = false; };
  }, []);

  // 実判事リスト（app-data未読込時は静的JUDGESにフォールバック）
  const liveJudges = useMemo(
    () => (appData.judges && appData.judges.length ? appData.judges.map(mapJudge) : JUDGES),
    [appData.judges]
  );
  const judgeCount = useMemo(() => {
    if (!appData.loaded || !liveJudges.length) return JUDGE_COUNT;
    const active = liveJudges.filter(j => j.status === "active").length;
    return { active, retired: liveJudges.length - active };
  }, [appData.loaded, liveJudges]);
  const liveByName = useMemo(() => {
    const m = new Map();
    liveJudges.forEach(j => m.set(j.nameNormalized || normJ(j.name), j));
    // 名簿が旧字体の人（齋藤悠輔・町田顯・濱田邦夫など12人）は、新字体にそろえた名前でも引けるようにする
    liveJudges.forEach(j => { const k = normJ(j.name); if (!m.has(k)) m.set(k, j); });
    return m;
  }, [liveJudges]);

  const pdfUrl = (id) => `${(appData.meta && appData.meta.pdfBase) || "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-"}${id}.pdf`;
  const courtsUrl = (id) => `${(appData.meta && appData.meta.detailBase) || "https://www.courts.go.jp/hanrei/"}${id}/detail2/index.html`;
  // 判例ページの関連の枠とタグ行の材料（src/related.js）。判例一覧・テーマ・解説・注目の個別意見・裁判官ごとの個別意見から作る
  const relCtx = useMemo(() => {
    if (!appData.loaded) return null;
    return buildRelatedContext({
      casesIndex: appData.casesIndex, topics: topicsData, guides: GUIDES, editorial: EDITORIAL, notable: NOTABLE_OPINIONS,
      aliases: CASE_ALIASES.cases || {}, judgeIndex: appData.judgeIndex, judges: appData.judges,
    });
  }, [appData.loaded, appData.casesIndex, appData.judgeIndex, appData.judges, topicsData]);

  // トピック（テーマ別に束ねた判例）
  useEffect(() => {
    let alive = true;
    fetch(`${DATA_BASE}/topics.json`)
      .then(r => r.json())
      .then(d => { if (alive) setTopicsData(d); })
      .catch(() => { if (alive) setTopicsData({ topics: [] }); });
    return () => { alive = false; };
  }, []);

  // テーマの選択・解除。直リンクと戻る操作が効くようURLも合わせる
  const selectTopic = (slug) => {
    setActiveTopic(slug);
    pushUrl(slug ? buildPath("topic", slug) : TAB_PATH.topics);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };

  const openCase = async (id) => {
    id = String(id);
    // テーマ別の一覧から開いた場合は、閉じたときにそのテーマへ戻す
    caseFromTopic.current = (tab === "topics" && activeTopic) ? activeTopic : null;
    pushUrl(buildPath("case", id));
    setSitePage(null);
    setSelectedJudge(null);
    setSelectedOpinion(null);
    setTab("cases");
    setSelectedCase({ id, loading: true, data: null, error: null });
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
    try {
      const shards = (appData.meta && appData.meta.shards) || 50;
      const shard = parseInt(id, 10) % shards;
      let sd = shardCache.current.get(shard);
      if (!sd) {
        sd = await fetch(`${DATA_BASE}/cases/${shard}.json`).then(r => r.json());
        shardCache.current.set(shard, sd);
      }
      const data = sd[id] || null;
      setSelectedCase({ id, loading: false, data, error: data ? null : "not_found" });
    } catch (e) {
      setSelectedCase({ id, loading: false, data: null, error: String(e) });
    }
  };
  const openJudge = (jd, topic = null) => {
    if (!jd) return;
    const live = liveByName.get(jd.nameNormalized || normJ(jd.name)) || jd;
    pushUrl(buildPath("judge", live.id, topic));
    setSitePage(null);
    setSelectedCase(null);
    setSelectedOpinion(null);
    setJudgeTopicFilter(topic);
    setSelectedJudge(live);
    setTab("judges");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  // URLのidから判事を開く（直リンク・戻る用）
  const openJudgeById = (id, topic = null) => {
    const jd = liveJudges.find(j => j.id === id) || liveByName.get(id);
    if (jd) openJudge(jd, topic);
    else { setSelectedJudge(null); setTab("judges"); }
  };
  // ヘッダーのタイトル → ホームへ
  const goHome = () => {
    setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null); setJudgeTopicFilter(null);
    setFilterType("全て");
    changeTab("home");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  // 注目の個別意見（編集記事）を開く
  const openOpinion = (op) => {
    if (!op) return;
    pushUrl(buildPath("opinion", op.id));
    setSitePage(null);
    setSelectedJudge(null);
    setSelectedCase(null);
    setSelectedOpinion(op);
    setTab("opinions");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  // 現在URLを画面状態へ反映（初期表示・戻る/進む）
  const applyLoc = () => {
    const loc = parseLoc();
    isApplyingUrl.current = true;
    try {
      setSelectedOpinion(null);
      if (loc.kind === "page") {
        setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null);
        if (loc.id === "search") { const sq = new URLSearchParams(window.location.search).get("q") || ""; setSearchTerm(sq); setHeaderText(sq); }
        setSitePage(loc.id); setTab("__page");
      }
      else if (loc.kind === "case") { openCase(loc.id); }
      else if (loc.kind === "judge") {
        // 本データ（appData.judges）到着前はフォールバック定数で解決せず、pendingのまま待つ（v74：直URLで古い仮データが表示されるバグの修正）
        const judgesReady = !!(appData.judges && appData.judges.length);
        const jd = judgesReady ? (liveJudges.find(j => j.id === loc.id) || liveByName.get(loc.id)) : null;
        if (jd) { setPendingJudgeId(null); setPendingJudgeTopic(null); openJudge(jd, loc.topic); }
        else { setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null); setTab("judges"); setPendingJudgeId(loc.id); setPendingJudgeTopic(loc.topic || null); }
      }
      else if (loc.kind === "opinion") { const op = NOTABLE_OPINIONS.find(o => o.id === loc.id); if (op) openOpinion(op); else { setSelectedJudge(null); setSelectedCase(null); setTab("opinions"); } }
      else if (loc.kind === "topic") {
        setSelectedJudge(null); setSelectedCase(null); setSitePage(null);
        setPendingJudgeId(null); setPendingJudgeTopic(null);
        setActiveTopic(loc.slug); setTab("topics");
      }
      else {
        // 戻る/進むでタブ一覧へ来たとき、前の画面の選択状態（テーマ・保留中の判事）を残さない
        setSelectedJudge(null); setSelectedCase(null); setSitePage(null);
        setPendingJudgeId(null); setPendingJudgeTopic(null); setJudgeTopicFilter(null);
        setActiveTopic(null); caseFromTopic.current = null;
        const sp = new URLSearchParams(window.location.search);
        setQuery(sp.get("q") || "");
        if (loc.tab === "opinions") {
          setFilterType(sp.get("type") || "全て");
        } else if (loc.tab === "judges") {
          setJudgeStatus(sp.get("status") || "現職");
          setSortKey(sp.get("sort") || "appointed_desc");
        } else if (loc.tab === "cases") {
          setCaseField(sp.get("field") || "全て");
          setCaseDiv(sp.get("div") || "全て");
          setCaseOpiOnly(sp.get("opi") === "1");
          setCaseLowerOnly(sp.get("lower") === "1");
          setCaseSortAsc(sp.get("sort") === "asc");
        }
        setTab(loc.tab);
      }
    } finally { isApplyingUrl.current = false; }
  };

  // 戻る/進む
  useEffect(() => {
    const onPop = () => applyLoc();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  });
  // 初期表示：起動直後に現在URLを反映（A案＝目的ページの枠を先に出す）
  // データ未到着でも、注目記事は静的・判例はシャード個別取得・判事は保留→到着後解決で開く
  useEffect(() => {
    if (didInitUrl.current) return;
    didInitUrl.current = true;
    applyLoc();
    setUrlReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 保留中の判事をliveデータ到着後に解決（直リンク復元）
  useEffect(() => {
    if (!pendingJudgeId || !(appData.judges && appData.judges.length)) return;
    const jd = liveJudges.find(j => j.id === pendingJudgeId) || liveByName.get(pendingJudgeId);
    const topic = pendingJudgeTopic;
    setPendingJudgeId(null); setPendingJudgeTopic(null);
    if (jd) { isApplyingUrl.current = true; try { openJudge(jd, topic); } finally { isApplyingUrl.current = false; } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJudgeId, liveJudges, appData.judges]);

  // 本データ到着時：フォールバックで開いていた詳細ページを本データに差し替える
  useEffect(() => {
    if (!selectedJudge || !(appData.judges && appData.judges.length)) return;
    const live = liveJudges.find(j => j.id === selectedJudge.id) || liveByName.get(selectedJudge.nameNormalized || normJ(selectedJudge.name));
    if (live && live !== selectedJudge) setSelectedJudge(live);
  }, [appData.judges, liveJudges]);

  // 検索語がテーマ名やその別名（topics.json の aliases）に当たるとき、テーマへ案内する。
  // 「夫婦別姓」は事件名にも問いにも出てこないため、判例検索だけでは0件になっていた。
  const topicHits = useMemo(() => {
    const t = query.trim().normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    if (t.length < 2 || !topicsData) return [];
    return (topicsData.topics || []).filter(tp => {
      const words = [tp.label, ...String(tp.label || "").split("・"), ...(tp.aliases || [])];
      return words.some(w => {
        const n = String(w || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
        return n.length >= 2 && (n.includes(t) || t.includes(n));
      });
    });
  }, [query, topicsData]);
  // テーマに当たった判例のID → テーマ名（検索結果に含め、先頭に並べる。2026-12-03 外部レビュー5）
  const topicCaseMap = useMemo(() => {
    const m = new Map();
    for (const tp of topicHits) for (const c of (tp.cases || [])) if (!m.has(String(c.id))) m.set(String(c.id), tp.label);
    return m;
  }, [topicHits]);
  const CASE_PAGE = 30;
  const filteredCases = useMemo(() => {
    const qq = query.trim().toLowerCase();
    const aq = normKey(query);
    const aliasHit = (c) => aq.length >= 2 && (ALIAS_KEYS.get(String(c.id)) || "").includes(aq);
    const cnKey = caseNoKey(query);
    let arr = appData.casesIndex.filter(c => {
      if (caseField !== "全て" && c.field !== caseField) return false;
      if (caseDiv !== "全て" && c.div !== caseDiv) return false;
      if (caseOpiOnly && !(c.opi > 0)) return false;
      if (caseLowerOnly && !(lowerMap && lowerMap[c.id])) return false;
      if (qq) {
        const hay = `${c.name || ""} ${c.no || ""} ${c.q || ""} ${c.qe || ""}`.toLowerCase();
        if (!hay.includes(qq) && !(cnKey && caseNoMatches(c.no, cnKey)) && !topicCaseMap.has(String(c.id)) && !aliasHit(c)) return false;
      }
      return true;
    });
    // 一覧は裁判年月日だけで並べる（v1.0.38。以前はテーマ・通称に当たった判例を先頭に寄せていたため、
    // 「新しい順」でも 2021年→2015年→2022年 のように日付が前後した）。同じ日は事件番号→判例IDで順序を固定。
    // 通称に当たった代表判例は、一覧とは別に「まず読む判例」（caseFirstRead）として上に出す。
    const noCmp = (a, b) => String(a.no || "").localeCompare(String(b.no || ""), "ja", { numeric: true }) || (Number(a.id) - Number(b.id));
    arr = arr.slice().sort((a, b) => (caseSortAsc ? (a.sd || 0) - (b.sd || 0) : (b.sd || 0) - (a.sd || 0)) || noCmp(a, b));
    return arr;
  }, [appData.casesIndex, query, caseField, caseDiv, caseOpiOnly, caseLowerOnly, lowerMap, caseSortAsc, topicCaseMap]);
  // まず読む判例：検索語が判例の通称に当たったもの（最大3件・新しい順）。日付順の一覧とは別枠
  const caseFirstRead = useMemo(() => {
    const aq = normKey(query);
    if (aq.length < 2) return [];
    return filteredCases.filter(c => (ALIAS_KEYS.get(String(c.id)) || "").includes(aq)).sort((a, b) => (b.sd || 0) - (a.sd || 0)).slice(0, 3);
  }, [filteredCases, query]);
  const topicMatchCount = useMemo(() => (query.trim() ? filteredCases.filter(c => topicCaseMap.has(String(c.id))).length : 0), [filteredCases, topicCaseMap, query]);
  useEffect(() => { setCasePage(1); }, [query, caseField, caseDiv, caseOpiOnly, caseLowerOnly, caseSortAsc, tab]);
  const goTopic = (slug) => {
    setActiveTopic(slug);
    setTab("topics");
    pushUrl(buildPath("topic", slug));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  const caseChip = (active) => ({ padding: "6px 14px", borderRadius: 999, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700, background: active ? "var(--navy)" : "var(--line)", color: active ? "white" : "#475569", fontFamily: "inherit" });
  const caseSel = { fontSize: 12, fontWeight: 600, color: "#0f172a", padding: "7px 10px", borderRadius: 6, border: "1px solid var(--line-strong)", background: "white", cursor: "pointer", fontFamily: "inherit" };

  // 画面幅を監視（タブのコンパクト表示切り替え用）
  const [vw, setVw] = useState(typeof window !== "undefined" ? window.innerWidth : 1024);
  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // これより狭い画面ではメニューをボタンにまとめ、検索欄はアイコンで開く。
  // ロゴ・5項目・検索欄が1行に収まるのは幅およそ820px以上（2026-12-02 計測）
  const compactTabs = vw < 860;
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false); // 狭い画面で検索欄を開いているか
  // ホームで検索語を入れたら「判例を探す」で結果を出す（ホーム自体には検索結果の一覧がないため）
  useEffect(() => {
    if (tab === "home" && !sitePage && query.trim()) setTab("cases");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, tab]);
  const toggleJudge = (id) => {
    setOpenJudges(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };
  const [judgeStatus, setJudgeStatus] = useState("現職"); // 現職 | 退任 | 全て
  const [sortKey, setSortKey] = useState("appointed_desc");

  // 一覧の検索・絞り込み・並び順をURLクエリに反映（共有・ブックマーク用。既定値は省略）
  const listUrl = () => {
    const sp = new URLSearchParams();
    if (query.trim()) sp.set("q", query.trim());
    if (tab === "opinions") {
      if (filterType !== "全て") sp.set("type", filterType);
      const qs = sp.toString();
      return "/opinions" + (qs ? "?" + qs : "");
    }
    if (tab === "judges") {
      if (judgeStatus !== "現職") sp.set("status", judgeStatus);
      if (sortKey !== "appointed_desc") sp.set("sort", sortKey);
      const qs = sp.toString();
      return "/judges" + (qs ? "?" + qs : "");
    }
    if (caseField !== "全て") sp.set("field", caseField);
    if (caseDiv !== "全て") sp.set("div", caseDiv);
    if (caseOpiOnly) sp.set("opi", "1");
    if (caseLowerOnly) sp.set("lower", "1");
    if (caseSortAsc) sp.set("sort", "asc");
    const qs = sp.toString();
    return "/cases" + (qs ? "?" + qs : "");
  };
  useEffect(() => {
    if (!urlReady) return; // 初期URL復元が描画に反映されるまではURLを書き換えない（直リンク保護）
    if (isApplyingUrl.current) return;
    if (selectedJudge || selectedCase || selectedOpinion || pendingJudgeId) return;
    if (tab !== "judges" && tab !== "cases" && tab !== "opinions") return;
    replaceUrl(listUrl());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlReady, tab, query, judgeStatus, sortKey, caseField, caseDiv, caseOpiOnly, caseSortAsc, filterType, selectedJudge, selectedCase, selectedOpinion, pendingJudgeId, caseLowerOnly]);

  const q = query.trim().toLowerCase();
  const opinionMatchesQuery = (o) => {
    if (!q) return true;
    return [o.judgeName, o.caseName, o.caseNumber, o.topic]
      .filter(Boolean)
      .some(v => v.toLowerCase().includes(q));
  };

  // 全員一致の判決の解説は個別意見ではないので、絞り込みから外して一覧の下に別枠で出す（外部レビュー15）
  const opinionTypes = ["全て", "反対意見", "意見", "補足意見"];
  const unanimousOnly = filterType === "多数意見（全員一致）"; // 以前のURL（?type=多数意見（全員一致））の互換
  const filteredOpinions = unanimousOnly ? [] : NOTABLE_OPINIONS
    .filter(isIndividualOpinion)
    .filter(o => filterType === "全て" || o.opinionType === filterType || (filterType === "意見" && o.opinionType === "意見（違憲寄り）"))
    .filter(opinionMatchesQuery);
  const unanimousOpinions = (filterType === "全て" || unanimousOnly)
    ? NOTABLE_OPINIONS.filter(o => !isIndividualOpinion(o)).filter(opinionMatchesQuery) : [];

  const activeCount = liveJudges.filter(j => j.status === "active").length;
  const retiredCount = liveJudges.filter(j => j.status === "retired").length;

  const ymNum = (s) => {
    if (!s) return 0;
    const m = s.match(/(\d+)年(\d+)月/);
    return m ? parseInt(m[1]) * 100 + parseInt(m[2]) : 0;
  };
  // 個別意見数：実データ（judge_index）を氏名で参照
  const indivCount = (j) => (appData.judgeIndex[j.nameNormalized || normJ(j.name)] || []).length;
  const sortNum = (j) => j.appointedSort || ymNum(j.appointed);

  const SORT_OPTIONS = [
    { key: "appointed_desc", label: "就任日（新しい順）" },
    { key: "appointed_asc",  label: "就任日（古い順）" },
    { key: "opinions_desc",  label: "個別意見数（多い順）" },
    { key: "background",     label: "出身別" },
    { key: "name",           label: "氏名順" },
  ];

  const sortJudges = (arr) => {
    const a = [...arr];
    switch (sortKey) {
      case "appointed_asc":  return a.sort((x, y) => sortNum(x) - sortNum(y));
      case "opinions_desc":  return a.sort((x, y) => indivCount(y) - indivCount(x) || sortNum(y) - sortNum(x));
      case "background":     return a.sort((x, y) => x.background.localeCompare(y.background, "ja") || sortNum(y) - sortNum(x));
      case "name":           return a.sort((x, y) => x.name.localeCompare(y.name, "ja"));
      case "appointed_desc":
      default:               return a.sort((x, y) => sortNum(y) - sortNum(x));
    }
  };

  const judgeMatchesQuery = (j) => {
    if (!q) return true;
    if (j.name.toLowerCase().includes(q)) return true;
    if ((j.backgrounds || [j.background]).some(b => (b || "").toLowerCase().includes(q))) return true;
    if ((j.reading || "").toLowerCase().includes(q)) return true;
    return false;
  };

  const judgeMatchesStatus = (j) =>
    judgeStatus === "全て" ? true : judgeStatus === "現職" ? j.status === "active" : j.status === "retired";

  const visibleJudges = sortJudges(
    liveJudges.filter(judgeMatchesStatus).filter(judgeMatchesQuery)
  );

  const hiddenMatchCount = q && judgeStatus !== "全て"
    ? liveJudges.filter(j => !judgeMatchesStatus(j) && judgeMatchesQuery(j)).length
    : 0;

  const goToJudge = (id) => {
    setSelectedJudge(null); // 開いていた詳細ページをクリアして一覧に戻す（v23修正）
    setTab("judges");
    setJudgeStatus("全て");
    setOpenJudges(prev => new Set(prev).add(id));
    setScrollTarget(id);
  };

  // タブを手動切替したとき、ヘッダーが隠れていれば「タブのみ表示」位置を保つ
  const openPage = (id) => {
    pushUrl(buildPath("page", id));
    setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null);
    setPendingJudgeId(null); setPendingJudgeTopic(null); setJudgeTopicFilter(null);
    setSitePage(id); setTab("__page");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };

  const changeTab = (key) => {
    // 詳細ページ表示中でも必ず一覧へ戻す（同一タブ内の詳細→一覧を含む）
    setSitePage(null);
    setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null);
    setPendingJudgeId(null); setPendingJudgeTopic(null); setJudgeTopicFilter(null);
    setActiveTopic(null); caseFromTopic.current = null;
    // ホームへ戻るときと、別の一覧へ移るときは絞り込み語を消す（一覧ごとの検索欄の語なので持ち越さない）。
    // 同じ一覧の詳細→一覧（パンくずの「判例」など）は残す
    if (key === "home" || key !== tab) setQuery("");
    pushUrl(buildPath("tab", key));
    const headerH = titleHeaderRef.current ? titleHeaderRef.current.getBoundingClientRect().height : 0;
    const wasPastHeader = window.pageYOffset >= headerH - 1;
    setTab(key);
    requestAnimationFrame(() => {
      if (wasPastHeader) {
        // ヘッダーは隠れたまま・タブだけ見える位置にスナップ（中身は先頭から）
        window.scrollTo({ top: headerH, behavior: "auto" });
      } else {
        window.scrollTo({ top: 0, behavior: "auto" });
      }
    });
  };

  // マトリクスから飛んだ時だけ、一度スクロールして即クリア（通常操作には干渉しない）
  const judgeRefs = useRef({});
  const tabBarRef = useRef(null);
  const titleHeaderRef = useRef(null);

  // 「上に戻る」ボタンの表示制御
  const [showTop, setShowTop] = useState(false);
  useEffect(() => {
    const onScroll = () => setShowTop(window.pageYOffset > 600);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!scrollTarget) return;
    let raf1, raf2;
    // タブ切替＋カード展開の描画が確定してから測定・スクロールする
    const t = setTimeout(() => {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          const el = judgeRefs.current[scrollTarget];
          if (el) {
            // 固定タブの実測高さぶんを scroll-margin-top に当て、容器に依存せず正確に下げる
            const barH = tabBarRef.current ? tabBarRef.current.getBoundingClientRect().height : 48;
            el.style.scrollMarginTop = (barH + 28) + "px";
            el.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          setScrollTarget(null);
        });
      });
    }, 60);
    return () => { clearTimeout(t); cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
  }, [scrollTarget]);

  // h1の割り当て：本文側に固有のh1がある画面ではヘッダーにh1を置かない
  // 広告枠を出すページか。判例ページと検索ページには出さない（scripts/limit-ads.mjs の keepAds と合わせる）
  // 直接開いた直後は、判例が選ばれる前にトップとして一瞬描かれるため、URLでも判定する
  const adsAllowed = !(tab === "cases" && selectedCase) && !(tab === "__page" && (sitePage === "search" || isHearingPage(sitePage)))
    && !(typeof window !== "undefined" && /^\/(case|search|hearing)(\/|$)/.test(window.location.pathname));
  const ownH1 = (tab === "cases" && selectedCase) || (tab === "judges" && selectedJudge) || (tab === "opinions" && selectedOpinion) || (tab === "topics" && activeTopic)
    || (tab === "__page" && sitePage && sitePage !== "shindan");
  const isHomeView = tab === "home" && !sitePage && !ownH1;
  const readingView = (tab === "judges" && !!selectedJudge) || (tab === "opinions" && !!selectedOpinion)
    // 解説記事（guide-…）は目次との2段組みなので対象外
    || (tab === "__page" && !!sitePage && sitePage !== "shindan" && sitePage !== "ranking" && sitePage !== "search" && !isHearingPage(sitePage) && !sitePage.startsWith("guide-"));
  const pageHeading = (isHomeView || ownH1) ? null : (() => {
    if (tab === "__page" && sitePage === "shindan") return "判決くらべ";
    if (tab === "topics") {
      const ct = topicsData && (topicsData.topics || []).find(t => t.slug === activeTopic);
      return ct ? `${ct.label}の判例` : "テーマ別で読む最高裁判例";
    }
    return { opinions: "注目の個別意見", judges: "裁判官一覧", cases: "判例検索", matrix: "分野別マトリクス", origins: "出身分野で比べる", timeline: "在任タイムライン・国民審査" }[tab] || null;
  })();
  // メニュー・パンくず
  const curGroup = navGroupOf(tab, sitePage);
  const navGo = (it) => { setMenuOpen(false); setSearchOpen(false); if (it.page) openPage(it.page); else changeTab(it.tab); };
  const navHref = (it) => (it.page ? buildPath("page", it.page) : (TAB_PATH[it.tab] || "/"));
  const crumbHome = { label: "ホーム", href: "/", onClick: goHome };
  const crumbs = (() => {
    if (tab === "cases" && selectedCase) {
      const from = caseFromTopic.current && topicsData && (topicsData.topics || []).find(t => t.slug === caseFromTopic.current);
      const al = caseAlias(selectedCase.id);
      const name = al ? al.name : selectedCase.data ? (selectedCase.data.caseName || "判例") : (selectedCase.loading ? "読み込み中…" : "判例");
      return [crumbHome, { label: "判例", href: "/cases", onClick: () => changeTab("cases") },
        ...(from ? [{ label: from.label, href: buildPath("topic", from.slug), onClick: () => goTopic(from.slug) }] : []),
        { label: name }];
    }
    if (tab === "topics" && activeTopic) {
      const ct = topicsData && (topicsData.topics || []).find(t => t.slug === activeTopic);
      return [crumbHome, { label: "判例", href: "/cases", onClick: () => changeTab("cases") }, { label: "テーマ別", href: "/topics", onClick: () => changeTab("topics") }, { label: ct ? ct.label : "テーマ" }];
    }
    if (tab === "judges" && selectedJudge) return [crumbHome, { label: "裁判官", href: "/judges", onClick: () => changeTab("judges") }, { label: selectedJudge.name }];
    if (tab === "__page" && sitePage !== "hearing" && isHearingPage(sitePage)) {
      const p = findHearing(hearingData, sitePage.slice(8));
      return [crumbHome, { label: "判決・弁論の予定", href: "/hearing", onClick: () => openPage("hearing") }, { label: p ? p.label || clipTitle(hearingTitle(p), 30) : "期日" }];
    }
    if (tab === "opinions" && selectedOpinion) return [crumbHome, { label: "判例", href: "/cases", onClick: () => changeTab("cases") }, { label: "注目の個別意見", href: "/opinions", onClick: () => changeTab("opinions") }, { label: selectedOpinion.caseName || "注目の個別意見" }];
    return null;
  })();
  const subItems = (!crumbs && !(tab === "judges" && pendingJudgeId) && curGroup && SUB_NAV[curGroup]) || null;
  // 上部の検索欄：「検索」か Enter で検索ページ（/search?q=）へ移る（2026-12-09〜）。
  // 以前は入力のたびに一覧を絞り込んでいたが、詳細ページを開いた後に結果へ切り替わらないなどの不具合が出たため
  const goSearch = (raw) => {
    const t = String(raw || "").trim();
    if (!t) return;
    setHeaderText(t); setSearchTerm(t); setSearchOpen(false); setMenuOpen(false);
    pushUrl(`/search?q=${encodeURIComponent(t)}`);
    setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null);
    setPendingJudgeId(null); setPendingJudgeTopic(null); setJudgeTopicFilter(null);
    setActiveTopic(null); caseFromTopic.current = null;
    setSitePage("search"); setTab("__page");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  // 検索ページ以外へ移ったら上部の検索欄を空に戻す（戻るで検索ページへ来たときは applyLoc が語を入れ直す）
  useEffect(() => { if (sitePage !== "search") setHeaderText(""); }, [sitePage, tab]);
  // 検索結果から各一覧へ（絞り込み語を引き継ぐ）
  const searchMoreCases = (t) => { changeTab("cases"); setQuery(t); };
  const searchMoreJudges = (t) => { changeTab("judges"); setJudgeStatus("全て"); setQuery(t); };
  const barIconBtn = { width: 40, height: 40, display: "flex", alignItems: "center", justifyContent: "center", border: "none", background: "transparent", color: "#fff", cursor: "pointer", fontFamily: "inherit", borderRadius: 6, padding: 0 };
  const searchBox = (w) => (
    <form role="search" onSubmit={(e) => { e.preventDefault(); goSearch(headerText); const el = e.currentTarget.querySelector("input"); if (el) el.blur(); }}
      style={{ display: "flex", alignItems: "center", gap: 8, background: "var(--navy-2)", border: "1px solid #40588a", borderRadius: 6, padding: "0 4px 0 10px", width: w, maxWidth: "100%", flex: w === "100%" ? "1 1 auto" : "0 1 auto", minWidth: 0, height: 36, boxSizing: "border-box", margin: 0 }}>
      {SEARCH_ICON(16)}
      <input type="search" enterKeyHint="search" value={headerText} onChange={(e) => setHeaderText(e.target.value)} placeholder="裁判官名・事件名・通称" aria-label="サイト内検索"
        autoFocus={w === "100%"}
        style={{ flex: 1, minWidth: 0, background: "transparent", color: "#fff", border: "none", outline: "none", fontSize: 13, fontFamily: "inherit", padding: 0, height: "100%" }} />
      {headerText && (
        <button type="button" onClick={() => setHeaderText("")} aria-label="入力を消す" style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 14, padding: "2px 4px" }}>✕</button>
      )}
      <button type="submit" style={{ flex: "0 0 auto", height: 28, padding: "0 12px", border: "none", borderRadius: 6, background: "#fff", color: INK, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>検索</button>
    </form>
  );

  return (
    <div style={{ fontFamily: "'Noto Sans JP', 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Yu Gothic', 'Meiryo', system-ui, sans-serif", background: "var(--bg)", minHeight: "100vh" }}>

      {/* 上部バー（固定）：ロゴ・メニュー5項目・検索。狭い画面は検索アイコンとメニューボタン */}
      <div ref={tabBarRef} data-sticky-bar="" style={{ position: "sticky", top: 0, zIndex: 50, background: INK, boxShadow: "0 2px 10px rgba(0,0,0,0.15)" }}>
        <div style={{ maxWidth: PAGE_W, margin: "0 auto", padding: compactTabs ? "0 6px 0 16px" : "0 16px", display: "flex", alignItems: "center", gap: compactTabs ? 2 : 24, height: compactTabs ? 52 : 56 }}>
          <a href="/" onClick={(e) => { e.preventDefault(); setMenuOpen(false); setSearchOpen(false); goHome(); }}
            style={{ color: "#fff", textDecoration: "none", fontWeight: 800, fontSize: compactTabs ? 17 : 18, letterSpacing: "0.02em", whiteSpace: "nowrap", flex: compactTabs ? 1 : "0 0 auto", padding: "4px 0" }}>最高裁ウォッチ</a>
          {!compactTabs && (
            <nav aria-label="メイン" style={{ display: "flex", gap: 2, flex: 1, alignSelf: "stretch" }}>
              {NAV_GROUPS.map(g => {
                const on = g.key === curGroup;
                return (
                  <a key={g.key} href={navHref(g)} onClick={(e) => { e.preventDefault(); navGo(g); }} aria-current={on ? "page" : undefined}
                    style={{ display: "flex", alignItems: "center", padding: "0 10px", fontSize: 13.5, fontWeight: 700, whiteSpace: "nowrap", textDecoration: "none", color: on ? "#fff" : "#94a3b8", borderTop: "2px solid transparent", borderBottom: `2px solid ${on ? "#fff" : "transparent"}`, borderRadius: 0 }}>{g.label}</a>
                );
              })}
            </nav>
          )}
          {!compactTabs ? searchBox(280) : (
            <>
              {NAV_GROUPS.slice(0, 2).map(g => (
                <a key={g.key} href={navHref(g)} onClick={(e) => { e.preventDefault(); setMenuOpen(false); setSearchOpen(false); navGo(g); }} aria-current={g.key === curGroup ? "page" : undefined}
                  style={{ padding: "6px 7px", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap", textDecoration: "none", color: g.key === curGroup ? "#fff" : "#cbd5e1" }}>{g.label}</a>
              ))}
              <button type="button" aria-label="検索" aria-expanded={searchOpen} onClick={() => { setSearchOpen(v => !v); setMenuOpen(false); }} style={barIconBtn}>{SEARCH_ICON(20, "#cbd5e1")}</button>
              <button type="button" aria-label="メニュー" aria-expanded={menuOpen} onClick={() => { setMenuOpen(v => !v); setSearchOpen(false); }} style={{ ...barIconBtn, fontSize: 20 }}>{menuOpen ? "✕" : "☰"}</button>
            </>
          )}
        </div>
        {compactTabs && searchOpen && (
          <div style={{ padding: "0 12px 10px" }}>{searchBox("100%")}</div>
        )}
        {compactTabs && menuOpen && (
          <div style={{ position: "absolute", left: 0, right: 0, top: "100%", background: "var(--navy-2)", boxShadow: "0 12px 24px rgba(0,0,0,0.3)", padding: "4px 16px 12px", zIndex: 60, maxHeight: "calc(100vh - 52px)", overflowY: "auto" }}>
            {NAV_GROUPS.map(g => (
              <div key={g.key} style={{ borderBottom: "1px solid #334155", padding: "4px 0 6px" }}>
                <button type="button" onClick={() => { setMenuOpen(false); navGo(g); }}
                  style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 4px", border: "none", background: "transparent", cursor: "pointer", fontSize: 15, fontWeight: 700, fontFamily: "inherit", color: g.key === curGroup ? "#fff" : "#e2e8f0" }}>{g.label}</button>
                {SUB_NAV[g.key] && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0 18px", padding: "0 4px 4px" }}>
                    {SUB_NAV[g.key].map(it => (
                      <button key={it.label} type="button" onClick={() => { setMenuOpen(false); navGo(it); }}
                        style={{ padding: "6px 0", border: "none", background: "transparent", cursor: "pointer", fontSize: 13, fontWeight: 600, fontFamily: "inherit", color: subNavActive(it, tab, sitePage) ? "#fff" : "#94a3b8" }}>{it.label}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ホームだけ：サイトの説明（h1）。最上段は「今週の3本」にするため、細い帯にする（v1.0.38 改善指示書03） */}
      {isHomeView && (
        <div ref={titleHeaderRef} style={{ background: "white", borderBottom: "1px solid var(--line)" }}>
          <div style={{ maxWidth: PAGE_W, margin: "0 auto", padding: compactTabs ? "10px 16px" : "10px 16px", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 12px" }}>
            <h1 style={{ fontSize: 14, fontWeight: 700, color: INK, margin: 0, lineHeight: 1.6 }}>最高裁判所の裁判官・判例データベース</h1>
            <p style={{ fontSize: 12.5, color: "var(--sub)", margin: 0, lineHeight: 1.6 }}>
              最高裁判例{appData.meta?.cases ? ` ${appData.meta.cases.toLocaleString()}件` : ""}・裁判官{judgeCount.active + judgeCount.retired}名（現職{judgeCount.active}名）を収録（<a href="/about" onClick={(e) => { e.preventDefault(); openPage("about"); }} style={{ color: "var(--sub)", textDecoration: "underline", textUnderlineOffset: 2 }}>収録の範囲</a>）
            </p>
          </div>
        </div>
      )}

      <div style={{ maxWidth: readingView ? READ_W : PAGE_W, margin: "0 auto", padding: "24px 16px" }}>

        {/* グループ内のページ切り替え（判例・裁判官） */}
        {subItems && (
          <nav aria-label="ページの切り替え" style={{ display: "flex", gap: compactTabs ? 18 : 24, borderBottom: "1px solid var(--line)", margin: "-6px 0 18px", overflowX: "auto", scrollbarWidth: "none" }}>
            {subItems.map(it => {
              const on = subNavActive(it, tab, sitePage);
              return (
                <a key={it.label} href={navHref(it)} onClick={(e) => { e.preventDefault(); navGo(it); }} aria-current={on ? "page" : undefined}
                  style={{ padding: "10px 0 9px", fontSize: 13.5, fontWeight: 700, whiteSpace: "nowrap", textDecoration: "none", color: on ? INK : "var(--sub)", borderBottom: `2px solid ${on ? INK : "transparent"}`, marginBottom: -1, borderRadius: 0 }}>{it.label}</a>
              );
            })}
          </nav>
        )}
        {/* 一覧ページの見出し（h1） */}
        {pageHeading && <h1 style={{ fontSize: compactTabs ? 19 : 22, fontWeight: 800, color: INK, margin: "0 0 14px", lineHeight: 1.4 }}>{pageHeading}</h1>}
        {/* 詳細ページの現在地 */}
        {crumbs && <Breadcrumb items={crumbs} />}


        {/* ホーム */}
        {tab === "home" && (
          <HomeFeed openCase={openCase} judges={liveJudges} onJudge={openJudge} openPage={openPage}
            onOpinion={openOpinion} onAllOpinions={() => changeTab("opinions")} onReview={() => changeTab("timeline")} />
        )}

        {/* 注目の個別意見タブ */}
        {tab === "opinions" && (
          <div>
            {selectedOpinion ? (
              <OpinionDetail opinion={selectedOpinion} onClose={() => { const y = opinionListScrollY.current; setSelectedOpinion(null); replaceUrl(listUrl()); requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" })); }} onJudgeClick={(jd) => { setSelectedOpinion(null); openJudge(jd); }} />
            ) : (
              <>
                <ListFilter value={query} onChange={setQuery} placeholder="事件名・裁判官名などで絞り込み" label="注目の個別意見を絞り込む" />
                {/* フィルター */}
                <div style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 8, letterSpacing: 1 }}>意見種別で絞り込む</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {opinionTypes.map(t => {
                      const ts = OPINION_TYPE_STYLE[t];
                      return (
                        <button key={t} onClick={() => setFilterType(t)} style={{
                          padding: "6px 14px", borderRadius: 999, cursor: "pointer",
                          fontSize: 12, fontWeight: 600, transition: "all 0.2s",
                          background: filterType === t ? (ts?.bg || "var(--navy)") : "var(--line)",
                          color: filterType === t ? (ts?.text || "white") : "#475569",
                          border: filterType === t && ts ? `1px solid ${ts.border}` : "1px solid transparent",
                          fontFamily: "inherit",
                        }}>{t === "全て" ? "すべて" : t}</button>
                      );
                    })}
                  </div>
                </div>

                {/* 説明バナー */}
                <div style={{
                  background: "white", borderRadius: 10, padding: "14px 18px",
                  marginBottom: 20, display: "flex", gap: 12, alignItems: "flex-start",
                  border: "1px solid var(--line)",
                }}>
                  
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>個別意見とは？</div>
                    <div style={{ fontSize: 12, color: "var(--sub)", lineHeight: 1.7 }}>
                      最高裁の裁判官は全員が判決書に意見を表示する義務があります。多数意見に反対する「反対意見」、結論は同じでも理由が異なる「意見」、多数意見を補足する「補足意見」があります。個別意見は裁判官の思想・価値観が最もよく現れる部分です。
                    </div>
                  </div>
                </div>

                {/* カード一覧 */}
                <div style={{ display: "grid", gap: 14 }}>
                  {filteredOpinions.map(opinion => (
                    <OpinionCard
                      key={opinion.id}
                      opinion={opinion}
                      onClick={(op) => { opinionListScrollY.current = window.pageYOffset; openOpinion(op); }}
                      isSelected={selectedOpinion?.id === opinion.id}
                    />
                  ))}
                  {filteredOpinions.length === 0 && unanimousOpinions.length === 0 && (
                    <div style={{ background: "white", borderRadius: 10, padding: "32px 20px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>
                      {query
                        ? `「${query}」に一致する意見は見つかりませんでした`
                        : `${filterType === "全て" ? "該当する" : filterType + "の"}注目記事はまだありません`}
                    </div>
                  )}
                </div>

                {/* 全員一致の重要判例（個別意見ではない） */}
                {unanimousOpinions.length > 0 && (
                  <div style={{ marginTop: 28 }}>
                    <h2 style={{ fontSize: 16, fontWeight: 800, color: INK, margin: "0 0 4px" }}>全員一致の重要判例</h2>
                    <p style={{ fontSize: 12.5, color: "#475569", lineHeight: 1.7, margin: "0 0 12px" }}>
                      裁判官全員が同じ意見だった判決の解説です。個別意見ではなく、最高裁全体の判断（多数意見）を紹介しています。
                    </p>
                    <div style={{ display: "grid", gap: 14 }}>
                      {unanimousOpinions.map(opinion => (
                        <OpinionCard
                          key={opinion.id}
                          opinion={opinion}
                          onClick={(op) => { opinionListScrollY.current = window.pageYOffset; openOpinion(op); }}
                          isSelected={selectedOpinion?.id === opinion.id}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* 編集記事レイヤーの説明 */}
                <div style={{
                  marginTop: 24, padding: "14px 18px", borderRadius: 10,
                  background: "var(--panel)", border: "1px solid var(--line)",
                  fontSize: 12, color: "#475569", lineHeight: 1.7,
                }}>
                  ここは背景や意義の解説をつけた「注目の個別意見」です（編集記事）。このサイトに収録しているすべての判例と個別意見は「判例を探す」「裁判官一覧」から確認できます。
                </div>
              </>
            )}
          </div>
        )}

        {/* 裁判官一覧タブ */}
        {tab === "judges" && selectedJudge && (
          <JudgeDetail
            judge={selectedJudge}
            appData={appData}
            openCase={openCase}
            onJudgeId={openJudgeById}
            onOrigins={() => changeTab("origins")}
            topicFilter={judgeTopicFilter}
            onClearTopic={() => setJudgeTopicFilter(null)}
            onBack={() => { const y = judgeListScrollY.current; setSelectedJudge(null); setJudgeTopicFilter(null); replaceUrl("/judges"); requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" })); }}
            onOpinionClick={(c) => {
              const op = NOTABLE_OPINIONS.find(o => o.id === c.id) || c;
              opinionListScrollY.current = 0;
              openOpinion(op);
            }}
          />
        )}
        {tab === "judges" && !selectedJudge && pendingJudgeId && (
          <div style={{ background: "white", borderRadius: 10, border: "1px solid var(--line)", padding: "48px 24px", textAlign: "center", color: "var(--sub)", fontSize: 14 }}>
            裁判官情報を読み込み中…
          </div>
        )}
        {tab === "judges" && !selectedJudge && !pendingJudgeId && (
          <div>
            <ListFilter value={query} onChange={setQuery} placeholder="氏名・よみ・出身で絞り込み（例：弁護士）" label="裁判官を絞り込む" />
            {/* フィルター + ソート */}
            <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  { key: "現職", label: `現職 ${activeCount}名` },
                  { key: "退任", label: `退任 ${retiredCount}名` },
                  { key: "全て", label: "すべて" },
                ].map(s => (
                  <button key={s.key} onClick={() => setJudgeStatus(s.key)} style={{
                    padding: "6px 16px", borderRadius: 999, border: "none", cursor: "pointer",
                    fontSize: 12, fontWeight: 700, transition: "all 0.2s",
                    background: judgeStatus === s.key ? "var(--navy)" : "var(--line)",
                    color: judgeStatus === s.key ? "white" : "#475569",
                    fontFamily: "inherit",
                  }}>{s.label}</button>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {openJudges.size > 0 && (
                  <button onClick={() => setOpenJudges(new Set())} style={{
                    fontSize: 11, fontWeight: 600, color: "var(--sub)",
                    padding: "7px 12px", borderRadius: 6,
                    border: "1px solid var(--line-strong)", background: "white", cursor: "pointer",
                    fontFamily: "inherit",
                  }}>すべて閉じる</button>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--sub)" }}>並び替え</span>
                  <select
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value)}
                    style={{
                      fontSize: 12, fontWeight: 600, color: "#0f172a",
                      padding: "7px 10px", borderRadius: 6,
                      border: "1px solid var(--line-strong)", background: "white", cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {SORT_OPTIONS.map(o => (
                      <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* 検索ヒットがステータスフィルターで隠れている場合のヒント */}
            {hiddenMatchCount > 0 && (
              <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                marginBottom: 12, padding: "10px 14px", borderRadius: 10,
                background: "var(--panel)", border: "1px solid var(--line-strong)",
                fontSize: 12, color: "#334155",
              }}>
                <span>
                  {judgeStatus === "現職" ? "退任" : "現職"}の裁判官にも「{query}」のヒットが{hiddenMatchCount}名あります
                </span>
                <button onClick={() => setJudgeStatus("全て")} style={{
                  flexShrink: 0, padding: "6px 12px", borderRadius: 6,
                  border: "1px solid var(--line-strong)", background: "white", color: INK,
                  fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
                }}>すべて表示</button>
              </div>
            )}

            <div style={{ display: "grid", gap: 10, alignItems: "start", gridTemplateColumns: vw >= 900 ? "repeat(3, minmax(0, 1fr))" : "1fr" }}>
            {visibleJudges.length === 0 && (
              <div style={{ background: "white", borderRadius: 10, padding: "32px 20px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>
                {query ? `「${query}」に一致する裁判官は見つかりませんでした` : "該当する裁判官がいません"}
              </div>
            )}
            {visibleJudges.map(judge => {
              const bs = BG_STYLE[judge.background] || BG_STYLE["裁判官"];
              const bgs = judge.backgrounds && judge.backgrounds.length ? judge.backgrounds : [judge.background];
              const nn = judge.nameNormalized || normJ(judge.name);
              const realList = appData.judgeIndex[nn] || [];
              const individualCount = realList.length;
              const hasCareer = Array.isArray(judge.career) && judge.career.length > 0 && typeof judge.career[0] === "object";
              const isOpen = openJudges.has(judge.id);
              return (
                <div key={judge.id}
                  ref={(el) => { judgeRefs.current[judge.id] = el; }}
                  onClick={() => toggleJudge(judge.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={keyActivate(() => toggleJudge(judge.id))}
                  aria-expanded={isOpen}
                  style={{
                    background: "white", borderRadius: 10, padding: "16px 18px",
                    cursor: "pointer",
                    border: isOpen ? "2px solid var(--navy)" : "2px solid transparent",
                    boxShadow: isOpen ? "0 4px 20px rgba(0,0,0,0.1)" : "0 1px 4px rgba(0,0,0,0.05)",
                    transition: "all 0.2s", position: "relative", overflow: "hidden",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 14, paddingLeft: 8 }}>
                    <div style={{
                      width: 44, height: 44, borderRadius: "50%", flexShrink: 0,
                      background: "#475569",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      color: "white", fontSize: 16, fontWeight: 700,
                    }}>{judge.name[0]}</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>{judge.name}</span>
                        {judge.court === "長官" && (
                          <span style={{ fontSize: 10, background: "var(--navy)", color: "white", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>長官</span>
                        )}
                        {judge.status === "retired" && (
                          <span style={{ fontSize: 10, background: "var(--line)", color: "#475569", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>退任</span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                        {bgs.filter(Boolean).map((b) => { const st = BG_STYLE[b] || { bg: "var(--tag)", text: "#475569" }; return <span key={b} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text, fontWeight: 600 }}>{b}</span>; })}
                        <span style={{ fontSize: 11, color: "var(--sub)" }}>{judge.court}</span>
                        <span style={{ fontSize: 11, color: "var(--sub)" }}>
                          {tenureText(judge)}
                        </span>
                      </div>
                      {/* 書いた個別意見の内訳。読み込み中は同じ高さを空けておく（あとから下にずれないように） */}
                      {individualCount > 0 ? <OpinionTicks list={realList} /> : !appData.loaded && <span aria-hidden="true" style={{ display: "block", height: 26, marginTop: 8 }} />}
                    </div>
                    <div style={{ color: "var(--sub)", fontSize: 14 }}>{isOpen ? "▲" : "▼"}</div>
                  </div>

                  {isOpen && (
                    <div style={{ marginTop: 16, paddingLeft: 8 }}>
                      <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 10, letterSpacing: 1 }}>経歴</div>
                      <div style={{ background: "var(--panel)", borderRadius: 6, padding: "12px 14px", border: "1px solid var(--line)", marginBottom: 16 }}>
                        {judge.birthYear && <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 6 }}>{judge.birthYear}年生</div>}
                        {hasCareer && <div style={{ fontSize: 12, color: "#334155", marginBottom: 6 }}>{judge.career[0].event}</div>}
                        {judge.previousPost && <div style={{ fontSize: 12, color: "#334155", marginBottom: 6 }}>前職: {judge.previousPost}</div>}
                        {judge.note && <div style={{ fontSize: 12, color: "var(--sub)" }}>{judge.note}</div>}
                        {!hasCareer && !judge.previousPost && !judge.note && !judge.birthYear && <div style={{ fontSize: 12, color: "var(--sub)" }}>経歴データなし</div>}
                        {hasCareer && <div style={{ fontSize: 11, color: "var(--sub)", marginTop: 6 }}>全経歴は「この裁判官の詳細を見る」から</div>}
                      </div>
                    </div>
                  )}

                  {isOpen && individualCount > 0 && (
                    <div style={{ paddingLeft: 8 }}>
                      <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 10, letterSpacing: 1 }}>個別意見（全データ・新しい順）</div>
                      {realList.slice(0, 5).map(o => {
                        const c = appData.casesById ? appData.casesById.get(o.id) : null;
                        const st = pipeOpStyle(o.type);
                        const go = (e) => { e.stopPropagation(); openCase(o.id); };
                        return (
                          <div key={o.id} onClick={go} role="button" tabIndex={0} onKeyDown={keyActivate(go)}
                            style={{ padding: "10px 14px", borderRadius: 6, marginBottom: 8, background: "var(--panel)", border: "1px solid var(--line)", cursor: "pointer" }}>
                            <div style={{ display: "flex", gap: 6, marginBottom: 4 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text }}>{o.type}</span>
                            </div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "#0f172a" }}>{c ? nameWithAlias(c.name, o.id) : `判例 ${o.id}`}</div>
                            <div style={{ fontSize: 11, color: "var(--sub)", marginTop: 2 }}>{c ? c.date : ""} — 詳細を読む →</div>
                          </div>
                        );
                      })}
                      {individualCount > 5 && <div style={{ fontSize: 11, color: "var(--sub)", marginBottom: 4 }}>ほか {individualCount - 5} 件（詳細ページで全件）</div>}
                    </div>
                  )}
                  {isOpen && individualCount === 0 && (
                    <div style={{ marginTop: 0, paddingLeft: 8, fontSize: 12, color: "var(--sub)" }}>
                      {appData.loaded ? "この裁判官の個別意見は記録にありません" : "実データを読み込み中…"}
                    </div>
                  )}
                  {isOpen && (
                    <div style={{ marginTop: 16, paddingLeft: 8 }}>
                      <button
                        onClick={(e) => { e.stopPropagation(); judgeListScrollY.current = window.pageYOffset; openJudge(judge); }}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 6,
                          background: "var(--navy)", color: "white", border: "none",
                          fontSize: 13, fontWeight: 700, cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        この裁判官の詳細を見る <span style={{ fontSize: 9 }}>▶</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>
        )}

        {/* 判例検索タブ */}
        {tab === "cases" && (
          <div>
            {selectedCase ? (
              <CaseDetail
                id={selectedCase.id}
                data={selectedCase.data}
                loading={selectedCase.loading}
                error={selectedCase.error}
                onClose={() => {
                  const from = caseFromTopic.current;
                  caseFromTopic.current = null;
                  setSelectedCase(null);
                  if (from) { setActiveTopic(from); setTab("topics"); replaceUrl(buildPath("topic", from)); }
                  else { replaceUrl("/cases"); }
                  requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
                }}
                onOpenJudge={openJudge}
                resolveJudge={(name) => liveByName.get(normJ(name))}
                pdfUrl={pdfUrl}
                courtsUrl={courtsUrl}
                openPage={openPage}
                relCtx={relCtx}
              />
            ) : !appData.loaded ? (
              <div style={{ background: "white", borderRadius: 10, padding: "40px 24px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>
                {appData.error ? "判例データを読み込めませんでした。ページを再読み込みしてください。" : "判例データベースを読み込んでいます…"}
              </div>
            ) : (
              <>
                {/* ページ内の検索欄（入力した時点で一覧を絞り込む。上部バーの検索欄は検索ページへ移る） */}
                <ListFilter value={query} onChange={setQuery} placeholder="事件名・通称・事件番号・テーマ（例：夫婦別姓、一票の格差）" label="判例を絞り込む" />
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {["全て", "刑事", "民事", "行政"].map(f => (
                      <button key={f} onClick={() => setCaseField(f)} style={caseChip(caseField === f)}>{f === "全て" ? "すべて" : f}</button>
                    ))}
                  </div>
                  {/* スマホは分野・並び順を常時表示し、法廷と下級審などは「詳細条件」にまとめる（2026-12-05 外部レビュー07） */}
                  {compactTabs && (() => {
                    const n = (caseDiv !== "全て") + caseOpiOnly + caseLowerOnly;
                    return (
                      <button type="button" onClick={() => setCaseMore(v => !v)} aria-expanded={caseMore}
                        style={{ ...caseSel, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
                        詳細条件{n > 0 ? `（${n}）` : ""} {caseMore ? "▲" : "▼"}
                      </button>
                    );
                  })()}
                  {compactTabs && <select value={caseSortAsc ? "asc" : "desc"} onChange={e => setCaseSortAsc(e.target.value === "asc")} style={caseSel} aria-label="並び順">
                    <option value="desc">新しい順</option>
                    <option value="asc">古い順</option>
                  </select>}
                  {(!compactTabs || caseMore) && (
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", ...(compactTabs ? { width: "100%", padding: "10px 12px", background: "white", border: "1px solid var(--line)", borderRadius: 8 } : null) }}>
                  <select value={caseDiv} onChange={e => setCaseDiv(e.target.value)} style={caseSel} aria-label="法廷">
                    {["全て", "大法廷", "第一小法廷", "第二小法廷", "第三小法廷"].map(d => <option key={d} value={d}>{d === "全て" ? "すべての法廷" : d}</option>)}
                  </select>
                  {!compactTabs && <select value={caseSortAsc ? "asc" : "desc"} onChange={e => setCaseSortAsc(e.target.value === "asc")} style={caseSel} aria-label="並び順">
                    <option value="desc">新しい順</option>
                    <option value="asc">古い順</option>
                  </select>}
                  <label style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={caseOpiOnly} onChange={e => setCaseOpiOnly(e.target.checked)} /> 個別意見あり
                  </label>
                  <label style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={caseLowerOnly} onChange={e => setCaseLowerOnly(e.target.checked)} /> 下級審掲載あり
                  </label>
                  </div>
                  )}
                </div>

                {topicHits.length > 0 && (
                  <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
                    {topicHits.map(tp => (
                      <button key={tp.slug} type="button" onClick={() => goTopic(tp.slug)}
                        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, textAlign: "left", padding: "12px 16px", borderRadius: 10, border: "1px solid var(--line-strong)", background: "white", color: INK, cursor: "pointer", fontFamily: "inherit" }}>
                        <span>
                          <span style={{ display: "block", fontSize: 14, fontWeight: 700 }}>{tp.label}の判例を読む（{tp.count}件）</span>
                          {tp.lead && <span style={{ display: "block", fontSize: 12, color: "#475569", marginTop: 2, lineHeight: 1.6 }}>{tp.lead}</span>}
                        </span>
                        <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 700 }}>テーマ別へ ▶</span>
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ fontSize: 12, color: "var(--sub)", marginBottom: 12 }}>
                  {filteredCases.length.toLocaleString()} 件{query ? `（「${query}」で絞り込み）` : ""} ／ 全{(appData.meta?.cases || 0).toLocaleString()}件から検索
                  {/* 適用中の条件と解除（2026-12-05 外部レビュー07） */}
                  {(() => {
                    const on = [
                      caseField !== "全て" && { k: "field", t: `分野：${caseField}`, off: () => setCaseField("全て") },
                      caseDiv !== "全て" && { k: "div", t: `法廷：${caseDiv}`, off: () => setCaseDiv("全て") },
                      caseOpiOnly && { k: "opi", t: "個別意見あり", off: () => setCaseOpiOnly(false) },
                      caseLowerOnly && { k: "lower", t: "下級審掲載あり", off: () => setCaseLowerOnly(false) },
                    ].filter(Boolean);
                    if (!on.length) return null;
                    return (
                      <span style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 6 }}>
                        <span>絞り込み中：</span>
                        {on.map(x => (
                          <button key={x.k} type="button" onClick={x.off} aria-label={`${x.t}を解除`}
                            style={{ fontSize: 12, padding: "2px 8px", borderRadius: 999, border: "1px solid var(--line-strong)", background: "var(--tag)", color: "#0f172a", cursor: "pointer", fontFamily: "inherit" }}>
                            {x.t} ✕
                          </button>
                        ))}
                        {on.length > 1 && (
                          <button type="button" onClick={() => on.forEach(x => x.off())}
                            style={{ fontSize: 12, padding: 0, border: "none", background: "transparent", color: LINK_COLOR, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>
                            すべて解除
                          </button>
                        )}
                      </span>
                    );
                  })()}
                  {query.trim() && topicMatchCount > 0 && (
                    <span style={{ display: "block", marginTop: 2 }}>
                      内訳：テーマ「{[...new Set(topicHits.map(t => t.label))].join("・")}」の判例 {topicMatchCount}件 ／ 事件名・事件番号・問いの一致 {(filteredCases.length - topicMatchCount).toLocaleString()}件
                    </span>
                  )}
                </div>

                {caseFirstRead.length > 0 && (
                  <section aria-labelledby="first-read-head" style={{ marginBottom: 18, padding: "14px 16px", background: "white", border: "1px solid var(--line)", borderRadius: 10 }}>
                    <h2 id="first-read-head" style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", margin: "0 0 2px" }}><Icon name="book" size={15} color={ICON_GRAY} style={{ marginRight: 6 }} />まず読む判例</h2>
                    <p style={{ fontSize: 12, color: "var(--sub)", margin: "0 0 6px" }}>「{query.trim()}」の通称で知られる判例です。下の一覧は裁判年月日の順です</p>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                      {caseFirstRead.map(c => (
                        <li key={c.id} style={{ borderTop: "1px solid var(--line)" }}>
                          <a href={`/case/${c.id}`} onClick={spaClick(() => openCase(c.id))} style={{ display: "block", padding: "8px 0", textDecoration: "none", color: "#0f172a" }}>
                            <span style={{ fontSize: 14, fontWeight: 700 }}>{(CASE_ALIASES.cases[String(c.id)] || {}).name || c.q || c.name}<span className="go-mark" style={{ fontSize: 9, marginLeft: 6 }}>▶</span></span>
                            <span style={{ display: "block", fontSize: 12, color: "var(--sub)" }}>{c.date}・{c.div}{c.q ? `　${c.q}` : ""}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <div style={{ display: "grid", gap: 10 }}>
                  {filteredCases.slice(0, casePage * CASE_PAGE).map(c => (
                    <CaseCard key={c.id} c={c} onClick={openCase} lower={lowerMap && lowerMap[c.id]} topic={query.trim() ? topicCaseMap.get(String(c.id)) : null} />
                  ))}
                </div>
                {filteredCases.length === 0 && (
                  <div style={{ background: "white", borderRadius: 10, padding: "32px 20px", textAlign: "center", color: "var(--sub)", fontSize: 13, border: "1px solid var(--line)" }}>
                    条件に一致する判例は見つかりませんでした
                  </div>
                )}
                {filteredCases.length > casePage * CASE_PAGE && (
                  <button onClick={() => setCasePage(p => p + 1)} style={{ marginTop: 14, width: "100%", padding: "12px", borderRadius: 10, border: "1px solid var(--line-strong)", background: "white", color: "#0f172a", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                    さらに表示（残り {(filteredCases.length - casePage * CASE_PAGE).toLocaleString()} 件）
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* 分野マトリクスタブ */}
        {/* テーマ別タブ */}
        {tab === "topics" && (
          <TopicsView
            data={topicsData}
            active={activeTopic}
            setActive={selectTopic}
            onOpenCase={openCase}
          />
        )}

        {tab === "matrix" && (
          <div>
            <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {[["field", "分野別"], ["pair", "対立関係"]].map(([k, label]) => (
                <button key={k} onClick={() => setMatrixMode(k)}
                  style={{ padding: "6px 14px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", border: matrixMode === k ? "1.5px solid var(--navy)" : "1px solid var(--line-strong)", background: matrixMode === k ? "var(--navy)" : "white", color: matrixMode === k ? "white" : "#475569" }}>
                  {label}
                </button>
              ))}
            </div>
            {matrixMode === "field"
              ? <DissentMatrix onJudge={openJudge} appData={appData} judges={liveJudges} />
              : <PairMatrix judges={liveJudges} onJudge={openJudge} openCase={openCase} />}
          </div>
        )}

        {/* 出身分野で比べるタブ */}
        {tab === "origins" && <OriginsView appData={appData} onJudge={openJudgeById} />}

        {/* 在任タイムライン・国民審査タブ */}
        {tab === "timeline" && (
          <TenureTimeline judges={liveJudges} onJudge={openJudge} appData={appData} openCase={openCase} />
        )}

        {/* 固定ページ（サイト情報・解説） */}
        {tab === "__page" && sitePage === "shindan" && (
          <QuizPage judges={liveJudges} openCase={openCase} onJudgeId={openJudgeById} />
        )}
        {tab === "__page" && sitePage === "guide" && (
          <GuideIndex openPage={openPage} />
        )}
        {tab === "__page" && sitePage === "ranking" && <RankingPage />}
        {tab === "__page" && sitePage === "news" && <NewsPage />}
        {tab === "__page" && sitePage === "hearing" && <HearingList data={hearingData} openCase={openCase} openPage={openPage} />}
        {tab === "__page" && sitePage !== "hearing" && isHearingPage(sitePage) && <HearingPage slug={sitePage.slice(8)} data={hearingData} openCase={openCase} openPage={openPage} />}
        {tab === "__page" && sitePage === "search" && (
          <SearchPage term={searchTerm} casesIndex={appData.casesIndex} topicsData={topicsData} judges={liveJudges} loaded={appData.loaded} lowerMap={lowerMap}
            onSearch={goSearch} openCase={openCase} openJudge={openJudge} openPage={openPage} goTopic={goTopic} moreCases={searchMoreCases} moreJudges={searchMoreJudges} />
        )}
        {tab === "__page" && sitePage && sitePage !== "shindan" && sitePage !== "guide" && sitePage !== "ranking" && sitePage !== "search" && sitePage !== "news" && !isHearingPage(sitePage) && (
          <StaticPage id={sitePage} openPage={openPage} casesIndex={appData.casesIndex} openCase={openCase} changeTab={changeTab} vw={vw} />
        )}

        {adsAllowed && <AdSlot slot={ENV.VITE_ADSENSE_SLOT_BOTTOM || ""} />}

        {/* フッター。文字サイズは FOOTER_TYPE の2段階だけを使う（見出し・リンク＞注記） */}
        <footer style={{ marginTop: 40, padding: "20px 0 16px", borderTop: "1px solid var(--line)", color: "var(--sub)" }}>
          <nav aria-label="フッター" style={{ display: "flex", flexDirection: "column", gap: 8, color: "#475569" }}>
            {[
              [["guide", "基礎から知る（解説一覧）"], ["guide-saibansho-5shurui", "日本の裁判所は5種類"], ["guide-saikosai", "最高裁判所のしくみ"], ["guide-kokumin-shinsa", "国民審査とは"], ["guide-kobetsu-iken", "個別意見の読み方"], ["shindan", "あなたの考えに近い裁判官は？"], ["ranking", "よく見られている判例・裁判官"]],
              [["news", "お知らせ"], ["about", "このサイトについて"], ["privacy", "プライバシーポリシー"]],
            ].map((links, gi) => (
              <ul key={gi} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "2px 18px" }}>
                {links.map(([id, label]) => (
                  <li key={id} style={FOOTER_TYPE.link}><a href={buildPath("page", id)} onClick={(e) => { e.preventDefault(); openPage(id); }} style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{label}</a></li>
                ))}
              </ul>
            ))}
            <p style={{ ...FOOTER_TYPE.link, margin: 0 }}>
              関連サイト：{RELATED_SITES.map((s, i) => (
                <span key={s.url}>{i > 0 && "／"}<a href={s.url} target="_blank" rel="noopener" style={{ color: LINK_COLOR, textDecoration: "underline", textUnderlineOffset: 3 }}>{s.name}</a>（{s.note}）</span>
              ))}
            </p>
          </nav>
          <div style={{ ...FOOTER_TYPE.note, marginTop: 20, color: "#475569" }}>
            <p style={{ margin: 0, color: "#475569" }}>本サイトは非公式の個人開発サービスで、裁判所・最高裁判所とは一切関係ありません。</p>
            <p style={{ margin: 0 }}>掲載情報・AI要約の正確性・網羅性は保証しません（法的助言ではありません）。正確な内容は判決全文をご確認ください。</p>
            <p style={{ margin: 0 }}>データ出典: 最高裁判所ウェブサイト (courts.go.jp)。判決・決定等は著作権の対象外（著作権法13条）。全文は出典元へのリンクで参照しています。</p>
            <p style={{ margin: "8px 0 0" }}>※ 掲載情報は {new Date().getFullYear()}年時点のものです ・ {APP_VERSION}</p>
          </div>
        </footer>
      </div>

      {/* 上に戻るボタン */}
      {showTop && (
        <button
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="上に戻る"
          style={{
            position: "fixed", right: 20, bottom: 24, zIndex: 60,
            width: 48, height: 48, borderRadius: "50%",
            border: "none", cursor: "pointer",
            background: "var(--navy)", color: "white",
            boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
            fontSize: 20, display: "flex", alignItems: "center", justifyContent: "center",
            transition: "opacity 0.2s",
          }}
        >↑</button>
      )}
    </div>
  );
}
