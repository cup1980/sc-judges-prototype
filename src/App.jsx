import { useState, useRef, useEffect, useMemo } from "react";

// =====================
// UI v23 変更履歴
// =====================
// [Fix] マトリクス→裁判官ジャンプ時に前回の詳細ページが残る不具合を修正（goToJudgeでselectedJudgeをクリア）
// [Fix] 判例ページ以外のURLに「判例全文を読む」ボタンが出る問題を修正（hanreiUrlが空なら非表示・準備中表示）
// [Fix] JudgeDetailの絞り込みを isIndividualOpinion に統一（ロジック単一ソース化）
// [UX]  検索時、現職/退任フィルターで隠れているヒットがあれば件数ヒント＋「全て表示」ボタンを表示
// [UX]  マトリクスのセルをタップでハイライト切替（モバイル対応。ホバーも併用）
// [Data] dateISO フィールドを追加（時系列ソート用。スクレイパー出力にも追加推奨）
// [A11y] 主要なクリック可能要素に role="button" / tabIndex / Enter・Spaceキー対応を追加

const APP_VERSION = "v40";

// =====================
// 広告・運営の設定（Vercelの環境変数で上書き可。未設定なら広告は一切表示されません）
// =====================
const ENV = (typeof import.meta !== "undefined" && import.meta.env) ? import.meta.env : {};
const ADS_ENABLED = String(ENV.VITE_ADS_ENABLED || "false") === "true";
const ADSENSE_CLIENT = ENV.VITE_ADSENSE_CLIENT || ""; // 例: ca-pub-XXXXXXXXXXXXXXXX
const CONTACT_EMAIL = ENV.VITE_CONTACT_EMAIL || "your-email@example.com"; // 問い合わせ・削除依頼先（メール）
const CONTACT_URL = ENV.VITE_CONTACT_URL || ""; // 問い合わせフォーム（Googleフォーム等）。設定すればこちらが優先
const CONTACT_HREF = CONTACT_URL || `mailto:${CONTACT_EMAIL}`;
const CONTACT_IS_FORM = !!CONTACT_URL;
const SITE_OPERATOR = ENV.VITE_SITE_OPERATOR || "個人運営者"; // 運営者表示（ハンドル名でも可）
const PRIVACY_URL = ENV.VITE_PRIVACY_URL || "/privacy.html"; // プライバシーポリシーの場所

// AdSense 広告枠。ADS_ENABLED かつ client/slot が揃ったときだけ描画（揃わなければ null＝レイアウトに影響なし）
function AdSlot({ slot, style }) {
  useEffect(() => {
    if (!ADS_ENABLED || !ADSENSE_CLIENT || !slot) return;
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* noop */ }
  }, [slot]);
  if (!ADS_ENABLED || !ADSENSE_CLIENT || !slot) return null;
  return (
    <div style={{ margin: "20px 0", ...style }}>
      <div style={{ fontSize: 10, color: "#cbd5e1", marginBottom: 4 }}>広告</div>
      <ins className="adsbygoogle"
        style={{ display: "block" }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true" />
    </div>
  );
}

// 「このサイトについて」モーダル（非公式・免責・出典）
function InfoModal({ onClose }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "white", borderRadius: 14, maxWidth: 520, width: "100%", maxHeight: "80vh", overflowY: "auto", padding: "22px 22px 26px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <span style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>このサイトについて</span>
          <span onClick={onClose} role="button" tabIndex={0} onKeyDown={keyActivate(onClose)} style={{ fontSize: 20, color: "#94a3b8", cursor: "pointer", lineHeight: 1 }}>×</span>
        </div>
        <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.85 }}>
          <p style={{ margin: "0 0 12px" }}><b>非公式サービスです。</b>本サイトは個人が開発・運営する非公式の情報サービスであり、裁判所・最高裁判所その他の公的機関とは一切関係ありません。</p>
          <p style={{ margin: "0 0 12px" }}><b>免責。</b>掲載情報およびAI要約の正確性・完全性・網羅性は保証しません。本サイトは法的助言を提供するものではありません。正確な内容は必ず判決全文（出典元）をご確認ください。掲載は全判例を網羅するものではありません。</p>
          <p style={{ margin: "0 0 12px" }}><b>出典。</b>判決等のデータは最高裁判所ウェブサイト（courts.go.jp）に基づきます。判決・決定等は著作権の対象外です（著作権法13条）。判決全文は出典元へのリンクで参照し、本サイトはこれを改変して掲載していません。AI要約は本サイトが生成した二次的な解説です。</p>
          <p style={{ margin: "0 0 12px" }}><b>裁判官について。</b>裁判官は公人であり、その職務に関する情報を公益目的で掲載しています。</p>
          <p style={{ margin: 0 }}><b>お問い合わせ・掲載削除のご依頼。</b><a href={CONTACT_HREF} {...(CONTACT_IS_FORM ? { target: "_blank", rel: "noopener" } : {})} style={{ color: "#0891b2" }}>{CONTACT_IS_FORM ? "お問い合わせフォーム" : CONTACT_EMAIL}</a>（私人の個人情報に関するご依頼に対応します）／ <a href={PRIVACY_URL} style={{ color: "#0891b2" }}>プライバシーポリシー</a></p>
        </div>
      </div>
    </div>
  );
}

// =====================
// データ
// =====================
// field … 集計用の正規化分野（マトリクスはこれを使う）
// topic … 表示用の自由記述（カード等で使う）
// dateISO … ソート用ISO日付（日が不明な場合は1日で代用）
const NOTABLE_OPINIONS = [
  {
    id: "miura-genpatsu",
    judgeId: "miura",
    judgeName: "三浦 守",
    judgeBackground: "検察官",
    date: "2022年6月17日",
    dateISO: "2022-06-17",
    court: "最高裁判所 第二小法廷",
    caseName: "原発賠償訴訟（国の規制権限不行使）",
    caseNumber: "",
    opinionType: "反対意見",
    topic: "原発・国家賠償",
    field: "行政",
    topicColor: "#dc4a26",
    hanreiUrl: "https://www.courts.go.jp/hanrei/91243/detail2/index.html",
    outcome: "国の賠償責任を否定（上告棄却）",
    outcomeKind: "棄却",
    aiSummary: "津波による福島原発事故をめぐり、国の規制権限不行使に国家賠償責任はないとした多数意見に対して、三浦判事は単独で反対した。検察官出身の三浦判事が被害者側を支持するという構図が注目を集めた。",
    background: "2011年東日本大震災による福島第一原発事故。避難を余儀なくされた住民らが「国は津波の危険性を予見できたのに規制権限を行使しなかった」として国に損害賠償を求めた。",
    majority: "多数意見（3名）は「仮に規制権限を行使して防潮堤を造っていたとしても、実際の津波規模が試算を大幅に超えていたため事故は防げなかった（結果回避可能性なし）」として国の賠償責任を否定した。",
    dissent: "三浦判事は、津波の予見可能性と回避可能性を詳細に検討し、国が適切な規制権限を行使すれば事故を防げた可能性があると判断。「津波高の試算の合理性」「防潮堤以外の対策の可能性」などを丁寧に論じ、国の責任を認めるべきと主張した。",
    significance: "最高裁が同日に4件の原発賠償訴訟を判決し、いずれも国の責任を否定した中で、三浦判事の反対意見だけが国の責任を認めた。法曹界では「珠玉の意見」と評価する声もあった。",
    quote: "経済産業大臣が規制権限を行使して…適切な措置を講ずることを義務付けていれば、本件原子力事故…が発生しなかったであろうという関係を認めることができる",
  },
  {
    id: "miura-fuufu",
    judgeId: "miura",
    judgeName: "三浦 守",
    judgeBackground: "検察官",
    date: "2021年6月23日",
    dateISO: "2021-06-23",
    court: "最高裁判所 大法廷",
    caseName: "夫婦別姓訴訟（夫婦同氏制の合憲性）",
    caseNumber: "令和2(ク)102",
    opinionType: "意見（違憲寄り）",
    topic: "ジェンダー・家族法",
    field: "家族法",
    topicColor: "#7c3aed",
    hanreiUrl: "https://www.courts.go.jp/hanrei/90039/detail2/index.html",
    outcome: "夫婦同氏制は合憲",
    outcomeKind: "合憲",
    aiSummary: "夫婦同姓を義務付ける民法規定を合憲とした大法廷決定で、三浦判事は多数意見に加わらず独自の「意見」を付した。婚姻の自由が憲法24条1項で保障されると解し、現行制度は実質的に婚姻の自由を侵害するという違憲寄りの立場をとった。",
    background: "民法750条は「夫婦は、婚姻の際に定めるところに従い、夫又は妻の氏を称する」と規定。実態として96%の夫婦が夫の姓を選んでおり、選択的夫婦別姓の法制化を求める声が根強い。",
    majority: "多数意見（11名）は夫婦同氏制を合憲と判断。「どちらの姓を選ぶかは夫婦の協議で決められる」「旧姓の通称使用により一定の緩和ができる」として合憲とし、制度変更は国会の判断に委ねるとした。",
    dissent: "三浦判事は「婚姻をするについての意思決定と同時に、人格的利益の喪失を受け入れる意思決定を求めることであるから、婚姻についての意思決定が自由かつ平等であるとは到底いえない」と述べ、夫婦同氏強制は婚姻の自由を侵害すると主張。女性3判事の反対意見とは異なる独自の論理構成で違憲に近い立場をとった。",
    significance: "大法廷15名中、宮崎裕子・宇賀克也の2名が「反対意見」（違憲）、三浦守が「意見」（違憲寄り）、計3名が現行制度に否定的な見解を示した。検察官出身の三浦判事が人格権・ジェンダー平等の観点から論じた点が注目された。",
    quote: "婚姻の際に氏の変更を望まない当事者にとって、その氏の維持に係る人格的利益は、婚姻という選択と引き換えにその喪失を甘受しなければならないものではない",
  },
  {
    id: "miura-sei",
    judgeId: "miura",
    judgeName: "三浦 守",
    judgeBackground: "検察官",
    date: "2023年10月25日",
    dateISO: "2023-10-25",
    court: "最高裁判所 大法廷",
    caseName: "性同一性障害特例法・生殖不能要件違憲決定",
    caseNumber: "",
    opinionType: "反対意見",
    topic: "性的少数者の権利",
    field: "憲法・人権",
    topicColor: "#0891b2",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92527/detail2/index.html",
    outcome: "生殖不能要件は違憲・無効",
    outcomeKind: "違憲",
    aiSummary: "性別変更に「生殖不能手術」を要件とする性同一性障害特例法の規定を、大法廷が全員一致で違憲・無効とした。三浦判事は結論（違憲）には賛成しつつ、多数意見の判断手法に異議を唱える反対意見を付した。",
    background: "性同一性障害特例法3条1項4号は、性別変更の要件として「生殖腺がないこと又は生殖腺の機能を永続的に欠く状態にあること」を定めていた。不妊手術の強制を伴うこの要件は国際的にも問題視されていた。",
    majority: "大法廷は全員一致で当該要件を憲法13条（幸福追求権）に違反すると判断。身体への侵襲を強制することは「意思に反して身体への侵襲を受けない自由」を侵害するとした。",
    dissent: "三浦判事は違憲の結論自体には賛同しつつ、「多数意見は当該要件の趣旨・目的の検討が不十分」と批判。要件の立法目的を十分に吟味した上で違憲と判断すべきという、異なる理由付けを主張した。判断の丁寧さに関する方法論的な異議といえる。",
    significance: "全員一致の画期的な違憲判断の中で、三浦判事だけが「なぜ違憲か」の論理に異議を唱えた。少数意見が「方向性は同じだが理由が違う」という珍しい形の個別意見で、裁判官が判断手法にも強いこだわりを持つことを示した。",
    quote: "当該要件が設けられた趣旨・目的を十分に検討した上で、その目的の重要性と手段の相当性について判断すべきである",
  },
  {
    id: "hayashi-ikka",
    judgeId: "hayashi",
    judgeName: "林 道晴",
    judgeBackground: "裁判官",
    date: "2022年5月25日",
    dateISO: "2022-05-25",
    court: "最高裁判所 大法廷",
    caseName: "在外国民国民審査権確認訴訟",
    caseNumber: "",
    opinionType: "多数意見（全員一致）",
    topic: "選挙・民主主義",
    field: "選挙・民主主義",
    topicColor: "#16a34a",
    hanreiUrl: "https://www.courts.go.jp/hanrei/91190/detail2/index.html",
    outcome: "在外国民の審査権制限は違憲",
    outcomeKind: "違憲",
    aiSummary: "海外に住む日本人が最高裁裁判官の国民審査に投票できない制度を、大法廷が全員一致で違憲と判断した画期的な判決。林判事も多数意見に加わった。この判決を受けて法改正が行われ、2024年の国民審査から在外投票が実現した。",
    background: "在外邦人は衆議院・参議院選挙への投票は認められていたが、最高裁裁判官の国民審査の投票権は認められていなかった。この不均衡に対して在外邦人が訴訟を提起した。",
    majority: "大法廷は全員一致で、在外国民に国民審査権の行使を認めない現行法は憲法15条1項・79条2項・3項に違反すると判断。審査権は選挙権と並ぶ重要な民主的コントロール手段であり、合理的理由なく制限できないとした。",
    dissent: "全員一致のため個別意見なし。",
    significance: "この判決を受けて国民審査法が改正され、2024年10月の衆院選と同時の国民審査から在外投票・洋上投票が実現した。まさに司法が民主主義を前進させた事例といえる。",
    quote: "在外国民は、衆議院議員の選挙については投票をすることが認められているにもかかわらず、審査については投票をすることが認められていない合理的な理由は見当たらない",
  },
  {
    id: "uga-fuufu",
    judgeId: "uga",
    judgeName: "宇賀 克也",
    judgeBackground: "学者",
    date: "2021年6月23日",
    dateISO: "2021-06-23",
    court: "最高裁判所 大法廷",
    caseName: "夫婦別姓訴訟（夫婦同氏制の合憲性）",
    caseNumber: "令和2(ク)102",
    opinionType: "反対意見",
    topic: "ジェンダー・家族法",
    field: "家族法",
    topicColor: "#7c3aed",
    hanreiUrl: "https://www.courts.go.jp/hanrei/90039/detail2/index.html",
    outcome: "夫婦同氏制は合憲",
    outcomeKind: "合憲",
    aiSummary: "夫婦同姓を合憲とした大法廷決定で、宇賀判事は宮崎裕子判事とともに「違憲」とする反対意見を付した。行政法学者出身の宇賀判事は、夫婦同姓の強制が自由かつ平等な意思決定を妨げ、憲法24条の趣旨に反すると論じた。",
    background: "夫婦別姓を記載した婚姻届が不受理とされたことを不服として起こされた裁判の抗告審。民法750条が憲法に違反するかが争われた。",
    majority: "大法廷は15名中11名の多数意見で、夫婦同氏制を合憲と判断し抗告を棄却した。制度の在り方は国会で論じられるべきとした。",
    dissent: "宇賀判事は、夫婦同姓を婚姻の要件とすることは当事者の自由かつ平等な意思決定を妨げるものであり、憲法24条の趣旨に反して違憲であると判断。同種の他の裁判でも一貫して同様の立場を示している。",
    significance: "宇賀・宮崎の2名が違憲の反対意見、三浦守が違憲寄りの「意見」を付し、計3名が現行制度に否定的な見解を示した。行政法学者として行政事件以外でも積極的に個別意見を述べる姿勢が表れている。",
    quote: "",
  },
  {
    id: "uga-sei",
    judgeId: "uga",
    judgeName: "宇賀 克也",
    judgeBackground: "学者",
    date: "2023年10月25日",
    dateISO: "2023-10-25",
    court: "最高裁判所 大法廷",
    caseName: "性同一性障害特例法・生殖不能要件違憲決定",
    caseNumber: "",
    opinionType: "反対意見",
    topic: "性的少数者の権利",
    field: "憲法・人権",
    topicColor: "#0891b2",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92527/detail2/index.html",
    outcome: "生殖不能要件は違憲・無効",
    outcomeKind: "違憲",
    aiSummary: "性別変更に生殖不能手術を求める規定を大法廷が全員一致で違憲とした決定で、宇賀判事はさらに踏み込み、申立人の性別変更を認めるべきだとする反対意見を述べた。外観要件についても違憲の立場を示した。",
    background: "戸籍上の性別変更に「生殖腺がないこと等」を求める性同一性障害特例法3条1項4号の合憲性が争われた。",
    majority: "大法廷は全員一致で生殖不能要件を憲法13条違反と判断。ただし外観要件については高裁に審理を差し戻した。",
    dissent: "宇賀判事は、生殖不能要件は身体の自由を含む個人の尊重を定めた憲法13条に違反すると指摘。さらに外観要件についても、手術を受けるか性別変更を諦めるかの過酷な二者択一を迫るもので違憲とし、申立人の性別変更を認めるべきだと述べた。",
    significance: "多数意見が外観要件の判断を留保する中、宇賀判事は外観要件まで踏み込んで違憲と論じた。当事者の救済に最も踏み込んだ意見として注目された。",
    quote: "",
  },
  {
    id: "uga-osaki",
    judgeId: "uga",
    judgeName: "宇賀 克也",
    judgeBackground: "学者",
    date: "2025年2月",
    dateISO: "2025-02-01", // 日不明のため1日で代用
    court: "最高裁判所 第一小法廷",
    caseName: "大崎事件 第4次再審請求（特別抗告棄却）",
    caseNumber: "",
    opinionType: "反対意見",
    topic: "再審・刑事手続",
    field: "刑事",
    topicColor: "#dc2626",
    hanreiUrl: "https://www.courts.go.jp/hanrei/88758/detail2/index.html", // 平成30(し)146 令和元年6月25日 第一小法廷決定
    outcome: "再審請求を退け（特別抗告棄却）",
    outcomeKind: "棄却",
    aiSummary: "一貫して無実を訴える原口アヤ子さんの第4次再審請求を最高裁が退けた決定で、宇賀判事は単独で再審を開始すべきとする反対意見を付した。確定判決の有罪の根拠となった証拠の証明力を厳しく問い直した。",
    background: "1979年の大崎事件。親族殺害で有罪が確定した原口アヤ子さんが一貫して無実を主張し、再審請求を重ねてきた。本件は4度目の請求。",
    majority: "多数意見は再審を認めない判断を示し、特別抗告を棄却。再審開始のハードルを維持した。",
    dissent: "宇賀判事は、救命救急医の鑑定の信用性を認めた上で、複数回の再審請求事件は過去の審理の証拠も含めて総合評価すべきと指摘。確定判決で有罪の根拠となった証拠は証明力がもはや無きに等しく、殺人事件であることの直接証拠は皆無だとして、再審を開始すべきと述べた。",
    significance: "宇賀判事は名張毒ぶどう酒事件でも再審開始の反対意見を付しており、再審の門戸をめぐり一貫した姿勢を示している。刑事手続でも積極的に個別意見を述べる代表例。",
    quote: "",
  },
  {
    id: "miura-yusei",
    judgeId: "miura",
    judgeName: "三浦 守",
    judgeBackground: "検察官",
    date: "2024年7月3日",
    dateISO: "2024-07-03",
    court: "最高裁判所 大法廷",
    caseName: "旧優生保護法 国家賠償訴訟（強制不妊手術）",
    caseNumber: "令和5(受)1319",
    opinionType: "補足意見",
    topic: "優生保護法・国家賠償",
    field: "民事",
    topicColor: "#0e7490",
    hanreiUrl: "https://www.courts.go.jp/hanrei/93159/detail2/index.html",
    outcome: "国の上告を棄却（被害者側を救済する原審を維持）",
    outcomeKind: "棄却",
    aiSummary: "旧優生保護法による強制不妊手術の被害者が国に損害賠償を求めた大法廷判決。最高裁は、賠償請求権が除斥期間で消滅したとはいえないとして国の上告を退け、被害者側を救済する原審の判断を維持した。三浦守判事は多数意見に賛成した上で補足意見を付した。",
    background: "旧優生保護法（1948〜1996年）の下で、障害などを理由に多数の人が本人の同意なく強制的に不妊手術を受けさせられた。被害者らが、同法の規定は憲法13条・14条1項等に違反するとして国に国家賠償を求めた。",
    majority: "大法廷は、除斥期間（改正前民法724条後段）の経過によって賠償請求権が消滅したとはいえないとした原審の判断を是認し、国の上告を棄却した。",
    dissent: "三浦守判事は、多数意見に賛成した上で補足意見を付した。補足意見の全文は判例ページで確認できます。",
    significance: "強制不妊手術をめぐる国の賠償責任を認める方向を最高裁大法廷が示した重要判決で、複数の裁判官が個別意見を付した。",
    quote: "",
  },
  {
    id: "uga-yusei",
    judgeId: "uga",
    judgeName: "宇賀 克也",
    judgeBackground: "学者",
    date: "2024年7月3日",
    dateISO: "2024-07-03",
    court: "最高裁判所 大法廷",
    caseName: "旧優生保護法 国家賠償訴訟（強制不妊手術）",
    caseNumber: "令和5(受)1319",
    opinionType: "意見",
    topic: "優生保護法・国家賠償",
    field: "民事",
    topicColor: "#0e7490",
    hanreiUrl: "https://www.courts.go.jp/hanrei/93159/detail2/index.html",
    outcome: "国の上告を棄却（被害者側を救済する原審を維持）",
    outcomeKind: "棄却",
    aiSummary: "旧優生保護法による強制不妊手術の被害者が国に損害賠償を求めた大法廷判決。最高裁は国の上告を退け、被害者側を救済する原審の判断を維持した。宇賀克也判事は、結論に同調しつつ理由づけの異なる『意見』を付した。",
    background: "旧優生保護法の下で行われた強制不妊手術の被害者らが、同法は憲法13条・14条1項等に違反するとして国に国家賠償を求めた事件。除斥期間の経過で請求権が消滅するかが大きな争点となった。",
    majority: "大法廷は、除斥期間の経過によって賠償請求権が消滅したとはいえないとした原審の判断を是認し、国の上告を棄却した。",
    dissent: "宇賀克也判事は、多数意見と結論を同じくしつつ、理由づけの異なる『意見』を付した。意見の全文は判例ページで確認できます。",
    significance: "同一事件で三浦守・草野耕一両判事が補足意見、宇賀判事が意見を付すなど、複数の裁判官が個別意見を述べた点でも注目された。",
    quote: "",
  },
  {
    id: "oka-seidoitsu",
    judgeId: "oka",
    judgeName: "岡 正晶",
    judgeBackground: "弁護士",
    date: "2023年10月25日",
    dateISO: "2023-10-25",
    court: "最高裁判所 大法廷",
    caseName: "性同一性障害特例法 違憲決定（生殖不能要件）",
    caseNumber: "令和2(ク)993",
    opinionType: "補足意見",
    topic: "性同一性・憲法13条",
    field: "民事",
    topicColor: "#7c3aed",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92527/detail2/index.html",
    outcome: "原決定を破棄し高裁へ差戻し",
    outcomeKind: "破棄差戻",
    aiSummary: "戸籍上の性別変更に事実上の生殖能力喪失を求める性同一性障害特例法の要件を、大法廷が憲法13条違反で違憲・無効とした決定。合憲とした2019年の小法廷決定を変更した。岡正晶判事は多数意見に賛同した上で補足意見を付した。",
    background: "性同一性障害特例法は、戸籍上の性別変更の要件として生殖腺の除去等を求める『生殖不能要件』を定めていた。当事者がこの要件は憲法13条に反すると訴えた。",
    majority: "大法廷は、生殖不能要件は身体への侵襲を受けない自由などにかかわる重要な権利を制約し憲法13条に違反して無効と判断。合憲とした2019年の小法廷決定を変更し、申立てを却下した原決定を破棄して広島高裁に差し戻した。",
    dissent: "岡正晶判事は多数意見に賛同した上で補足意見を付した。本件では三浦守・草野耕一・宇賀克也の各判事が反対意見を述べている。各意見の全文は判例ページで確認できます。",
    significance: "性別変更の生殖不能要件を違憲とした画期的な決定で、2019年の合憲判断を大法廷が変更した。",
    quote: "",
  },
  {
    id: "uga-ippyo-2022",
    judgeId: "uga",
    judgeName: "宇賀 克也",
    judgeBackground: "学者",
    date: "2023年10月18日",
    dateISO: "2023-10-18",
    court: "最高裁判所 大法廷",
    caseName: "一票の格差訴訟（2022年参院選）",
    caseNumber: "令和5(行ツ)54",
    opinionType: "反対意見",
    topic: "一票の格差",
    field: "行政",
    topicColor: "#b45309",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92430/detail2/index.html",
    outcome: "上告を棄却（定数配分規定は合憲）",
    outcomeKind: "棄却",
    aiSummary: "2022年7月の参議院選挙の『一票の格差』をめぐり、大法廷は定数配分規定を合憲として選挙無効請求を退けた。宇賀克也判事は、定数配分規定は憲法に違反するとして反対意見を述べた。",
    background: "2022年の参院選について、東京都・神奈川県の有権者が、選挙区間の一票の価値の格差は憲法の平等原則に反するとして選挙の無効を求めた。",
    majority: "大法廷は、定数配分規定は憲法14条の投票価値の平等に反しないとして合憲と判断し、上告を棄却した。",
    dissent: "宇賀克也判事は反対意見を述べ、定数配分規定は憲法に違反するとの立場を示した。なお三浦守・草野耕一・尾島明の各判事も個別意見を付している。各意見の全文は判例ページで確認できます。",
    significance: "投票価値の平等をめぐり判断が分かれ、複数の裁判官が個別意見を付した。宇賀判事は違憲の立場を明確にした。",
    quote: "",
  },
  {
    id: "miura-ippyo-2022",
    judgeId: "miura",
    judgeName: "三浦 守",
    judgeBackground: "検察官",
    date: "2023年10月18日",
    dateISO: "2023-10-18",
    court: "最高裁判所 大法廷",
    caseName: "一票の格差訴訟（2022年参院選）",
    caseNumber: "令和5(行ツ)54",
    opinionType: "意見",
    topic: "一票の格差",
    field: "行政",
    topicColor: "#b45309",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92430/detail2/index.html",
    outcome: "上告を棄却（定数配分規定は合憲）",
    outcomeKind: "棄却",
    aiSummary: "2022年参院選の一票の格差訴訟で、大法廷は定数配分規定を合憲とした。三浦守判事は結論に同調しつつ、理由づけの異なる『意見』を付した。",
    background: "2022年の参院選について、選挙区間の一票の価値の格差が憲法の平等原則に反するかが争われた。",
    majority: "大法廷は、定数配分規定は憲法14条の投票価値の平等に反しないとして合憲と判断し、上告を棄却した。",
    dissent: "三浦守判事は、多数意見と結論を同じくしつつ理由づけの異なる『意見』を付した。意見の全文は判例ページで確認できます。なお宇賀克也判事は反対意見を述べている。",
    significance: "同一事件で宇賀判事が反対意見、三浦・草野・尾島の各判事が意見を付すなど、投票価値の平等をめぐり活発に個別意見が述べられた。",
    quote: "",
  },
  {
    id: "kanno-nhk",
    judgeId: "ret_菅野博之",
    judgeName: "菅野 博之",
    judgeBackground: "裁判官",
    date: "2017年12月6日",
    dateISO: "2017-12-06",
    court: "最高裁判所 大法廷",
    caseName: "NHK受信料訴訟（受信契約の強制）",
    caseNumber: "平成26(オ)1130",
    opinionType: "補足意見",
    topic: "放送法・受信契約",
    field: "民事",
    topicColor: "#0e7490",
    hanreiUrl: "https://www.courts.go.jp/hanrei/87281/detail2/index.html",
    outcome: "放送法64条1項を合憲と判断",
    outcomeKind: "棄却",
    aiSummary: "テレビなどの受信設備を設置しながらNHKと受信契約を結んでいない人に、NHKが契約締結と受信料の支払いを求めた事件。最高裁大法廷は、受信契約の締結を求める放送法64条1項は憲法に違反しないと判断した。菅野博之判事は多数意見に補足意見を付した。",
    background: "放送法64条1項は、受信設備を設置した者にNHKとの受信契約を義務づけている。この規定が契約の自由などとの関係で憲法に反しないかが争われた。",
    majority: "大法廷は、放送法64条1項は受信料制度を支える合理的なもので憲法に違反せず、受信契約は承諾を命じる判決の確定によって成立すると判断した。",
    dissent: "菅野博之判事は多数意見に補足意見を付した。補足意見の全文は判例ページで確認できます。なお木内道祥判事は反対意見を述べている。",
    significance: "公共放送の受信料制度の合憲性を最高裁大法廷が示した判決で、複数の裁判官が個別意見を付した。",
    quote: "",
  },
  {
    id: "fukayama-fuufu2021",
    judgeId: "ret_深山卓也",
    judgeName: "深山 卓也",
    judgeBackground: "裁判官",
    date: "2021年6月23日",
    dateISO: "2021-06-23",
    court: "最高裁判所 大法廷",
    caseName: "夫婦別姓訴訟（2021年大法廷決定）",
    caseNumber: "令和2(ク)102",
    opinionType: "補足意見",
    topic: "家族法・夫婦同氏",
    field: "民事",
    topicColor: "#be185d",
    hanreiUrl: "https://www.courts.go.jp/hanrei/90412/detail2/index.html",
    outcome: "抗告を棄却（夫婦同氏制を合憲と再確認）",
    outcomeKind: "棄却",
    aiSummary: "夫婦が別々の姓のまま婚姻することを認めない現行制度のもと、別姓での婚姻届を受理されなかった人が受理を求めた事件。最高裁大法廷は2015年判決に続いて夫婦同氏制を合憲と判断し、抗告を棄却した。深山卓也判事は多数意見に補足意見を付した。",
    background: "民法・戸籍法は夫婦が同じ姓を名乗ることを婚姻の要件としている。別姓での婚姻届が受理されなかった当事者が、この扱いは憲法24条等に反すると主張した。",
    majority: "大法廷は、夫婦同氏制は憲法に違反しないとした2015年大法廷判決の判断を変更する必要はないとして、抗告を棄却した。制度の在り方は国会で論じられるべきとした。",
    dissent: "深山卓也判事は多数意見に補足意見を付した。補足意見の全文は判例ページで確認できます。なお宮崎裕子・宇賀克也・草野耕一の各判事は、夫婦同氏の強制は違憲だとする反対意見を述べている。",
    significance: "夫婦同氏制をめぐり2015年に続いて合憲判断が示された一方、複数の裁判官が違憲の反対意見を述べた点で注目された。",
    quote: "",
  },
  {
    id: "terada-saikon",
    judgeId: "ret_寺田逸郎",
    judgeName: "寺田 逸郎",
    judgeBackground: "裁判官",
    date: "2015年12月16日",
    dateISO: "2015-12-16",
    court: "最高裁判所 大法廷",
    caseName: "再婚禁止期間訴訟（女性の再婚禁止）",
    caseNumber: "平成26(オ)1023",
    opinionType: "補足意見",
    topic: "家族法・再婚禁止期間",
    field: "民事",
    topicColor: "#be185d",
    hanreiUrl: "https://www.courts.go.jp/hanrei/85546/detail2/index.html",
    outcome: "上告を棄却（100日超の部分は違憲・国家賠償は否定）",
    outcomeKind: "棄却",
    aiSummary: "女性にのみ離婚後の一定期間の再婚を禁じる民法の規定について、国家賠償を求めた事件。最高裁大法廷は、再婚禁止期間のうち100日を超える部分は違憲としつつ、国家賠償請求は退けた。寺田逸郎判事は多数意見に補足意見を付した。",
    background: "民法733条は、女性についてのみ離婚後の一定期間の再婚を禁じていた。この規定が憲法14条・24条に反するとして国家賠償が求められた。",
    majority: "大法廷は、再婚禁止期間のうち100日を超える部分は憲法に違反すると判断した。一方で、立法不作為が国家賠償法上違法とまではいえないとして、賠償請求は棄却した。",
    dissent: "寺田逸郎判事は多数意見に補足意見を付した。補足意見の全文は判例ページで確認できます。なお岡部喜代子・木内道祥の各判事が意見を、山浦善樹判事が反対意見を述べている。",
    significance: "女性の再婚禁止期間の一部を違憲とした重要判決で、その後の民法改正につながった。",
    quote: "",
  },
  {
    id: "okabe-saikon",
    judgeId: "ret_岡部喜代子",
    judgeName: "岡部 喜代子",
    judgeBackground: "学者",
    date: "2015年12月16日",
    dateISO: "2015-12-16",
    court: "最高裁判所 大法廷",
    caseName: "再婚禁止期間訴訟（女性の再婚禁止）",
    caseNumber: "平成26(オ)1023",
    opinionType: "意見",
    topic: "家族法・再婚禁止期間",
    field: "民事",
    topicColor: "#be185d",
    hanreiUrl: "https://www.courts.go.jp/hanrei/85546/detail2/index.html",
    outcome: "上告を棄却（100日超の部分は違憲・国家賠償は否定）",
    outcomeKind: "棄却",
    aiSummary: "女性のみに離婚後の再婚禁止期間を定める民法規定について、最高裁大法廷は100日を超える部分を違憲としつつ国家賠償は退けた。岡部喜代子判事は、結論に同調しつつ理由づけの異なる『意見』を付した。",
    background: "民法733条は、女性についてのみ離婚後の一定期間の再婚を禁じていた。この規定が憲法に反するとして国家賠償が求められた。",
    majority: "大法廷は、再婚禁止期間のうち100日を超える部分は憲法に違反すると判断したが、立法不作為が国家賠償法上違法とまではいえないとして賠償請求は棄却した。",
    dissent: "岡部喜代子判事は、多数意見と結論を同じくしつつ理由づけの異なる『意見』を付した。意見の全文は判例ページで確認できます。",
    significance: "再婚禁止期間の一部違憲をめぐり、補足意見・意見・反対意見が付され、活発な議論が行われた。",
    quote: "",
  },
  {
    id: "ojima-ippyo-2022",
    judgeId: "ojima",
    judgeName: "尾島 明",
    judgeBackground: "裁判官",
    date: "2023年10月18日",
    dateISO: "2023-10-18",
    court: "最高裁判所 大法廷",
    caseName: "一票の格差訴訟（2022年参院選・東北各県）",
    caseNumber: "令和5(行ツ)52",
    opinionType: "意見",
    topic: "一票の格差",
    field: "行政",
    topicColor: "#b45309",
    hanreiUrl: "https://www.courts.go.jp/hanrei/92431/detail2/index.html",
    outcome: "上告を棄却（定数配分規定は合憲）",
    outcomeKind: "棄却",
    aiSummary: "2022年参院選の一票の格差をめぐる訴訟（東北各県の選挙区）で、大法廷は定数配分規定を合憲として選挙無効請求を退けた。尾島明判事は、結論に同調しつつ理由づけの異なる『意見』を付した。",
    background: "2022年の参院選について、青森・岩手・宮城・福島・山形の選挙人が、選挙区間の一票の価値の格差は違憲だとして選挙の無効を求めた。",
    majority: "大法廷は、定数配分規定は憲法の投票価値の平等に反しないとして合憲と判断し、上告を棄却した。",
    dissent: "尾島明判事は『意見』を付した（結論は多数意見と同じだが理由づけが異なる）。意見の全文は判例ページで確認できます。なお宇賀克也判事は反対意見を述べている。",
    significance: "一票の格差をめぐり、複数の裁判官が意見・反対意見を付した。",
    quote: "",
  },
  {
    id: "konketsushi-souzoku",
    judgeId: "",
    judgeName: "",
    judgeBackground: "",
    date: "2013年9月4日",
    dateISO: "2013-09-04",
    court: "最高裁判所 大法廷",
    caseName: "婚外子相続分差別 違憲決定",
    caseNumber: "平成24(ク)984",
    opinionType: "多数意見（全員一致）",
    topic: "相続・法の下の平等",
    field: "民事",
    topicColor: "#7c3aed",
    hanreiUrl: "https://www.courts.go.jp/hanrei/83520/detail2/index.html",
    outcome: "規定を違憲・無効と判断（破棄差戻）",
    outcomeKind: "違憲",
    aiSummary: "結婚していない男女の間に生まれた子（婚外子）の相続分を、結婚した夫婦の子の半分とする民法の規定について、最高裁大法廷が裁判官全員一致で憲法14条1項（法の下の平等）に違反し無効と判断した決定。",
    background: "改正前の民法900条4号は、婚外子の法定相続分を嫡出子の2分の1と定めていた。遺産分割をめぐり、この規定が法の下の平等に反するかが争われた。",
    majority: "大法廷は、家族をめぐる社会の変化などを踏まえ、生まれによって相続分に差を設けることはもはや合理的な根拠を欠くとして、当該規定を憲法14条1項に違反し無効と判断。原決定を破棄して差し戻した。本決定は裁判官全員一致による。",
    dissent: "",
    significance: "婚外子への相続差別を違憲とした画期的な決定で、その後の民法改正（相続分の同等化）につながった。",
    quote: "",
  },
  {
    id: "shusseki-teishi",
    judgeId: "",
    judgeName: "",
    judgeBackground: "",
    date: "2020年11月25日",
    dateISO: "2020-11-25",
    court: "最高裁判所 大法廷",
    caseName: "地方議員の出席停止 司法審査判決",
    caseNumber: "平成30(行ヒ)417",
    opinionType: "多数意見（全員一致）",
    topic: "統治・司法審査",
    field: "行政",
    topicColor: "#0e7490",
    hanreiUrl: "https://www.courts.go.jp/hanrei/89851/detail2/index.html",
    outcome: "司法審査の対象になると判断（判例変更）",
    outcomeKind: "棄却",
    aiSummary: "市議会が議員に科した『出席停止』の懲罰について、その適否を裁判所が審査できるかが争われた事件。最高裁大法廷は全員一致で、出席停止処分も司法審査の対象になると判断し、これと異なる過去の判例を変更した。",
    background: "地方議会の議員が出席停止の懲罰処分を受け、その取消しと議員報酬の支払いを求めて訴えた。従来は、議会内部の問題として司法審査が及ばないとされてきた。",
    majority: "大法廷は、出席停止の懲罰は議員の権利行使を制約するものであり、その適否は司法審査の対象になると判断。司法審査が及ばないとしていた従来の判例を変更した。本決定は裁判官全員一致による。",
    dissent: "",
    significance: "地方議会の自律と司法審査の範囲をめぐる重要な判例変更で、議会の懲罰に対する救済の道を広げた。",
    quote: "",
  },
  {
    id: "jido-porno",
    judgeId: "",
    judgeName: "",
    judgeBackground: "",
    date: "2017年11月29日",
    dateISO: "2017-11-29",
    court: "最高裁判所 大法廷",
    caseName: "児童ポルノ規制 大法廷判決",
    caseNumber: "平成28(あ)1731",
    opinionType: "多数意見（全員一致）",
    topic: "刑事・児童保護",
    field: "刑事",
    topicColor: "#b45309",
    hanreiUrl: "https://www.courts.go.jp/hanrei/87256/detail2/index.html",
    outcome: "上告を棄却（原判決を維持）",
    outcomeKind: "棄却",
    aiSummary: "児童買春・児童ポルノ禁止法に関する刑事事件で、被告人が過去の判例違反を主張して上告した。最高裁大法廷は全員一致で上告を棄却し、昭和45年の判例を一部変更しつつ原判決を維持した。",
    background: "児童ポルノ等に関する罪に問われた被告人が、判例違反などを理由に上告した事件。",
    majority: "大法廷は、関連する規制の解釈を示した上で、昭和45年の判例を一部変更しつつ、原判決を維持するのが相当として上告を棄却した。本判決は裁判官全員一致による。",
    dissent: "",
    significance: "児童の保護をめぐる刑事規制の解釈について、大法廷が過去の判例を整理した事案。",
    quote: "",
  },
  {
    id: "saibankan-bungen",
    judgeId: "",
    judgeName: "",
    judgeBackground: "",
    date: "2018年10月17日",
    dateISO: "2018-10-17",
    court: "最高裁判所 大法廷",
    caseName: "裁判官の分限裁判（SNS投稿をめぐる戒告）",
    caseNumber: "平成30(分)1",
    opinionType: "多数意見（全員一致）",
    topic: "司法・裁判官倫理",
    field: "",
    topicColor: "#475569",
    hanreiUrl: "https://www.courts.go.jp/hanrei/88055/detail2/index.html",
    outcome: "戒告の懲戒処分",
    outcomeKind: "",
    aiSummary: "裁判官の言動が問題とされた分限裁判で、最高裁大法廷は全員一致で、対象の裁判官を戒告とする決定をした。裁判官の表現行為と職務上の規律のあり方が問われた事案。",
    background: "裁判官分限法に基づき、ある裁判官の言動が職務上の規律に反するかどうかが、最高裁大法廷で審理された。",
    majority: "大法廷は、裁判官分限法に基づく手続により、全員一致で戒告の懲戒処分が相当と判断した。",
    dissent: "",
    significance: "裁判官の表現行為と職務上の規律の関係が問われた事案として注目された。",
    quote: "",
  },
];

const OPINION_TYPE_STYLE = {
  "反対意見":       { bg: "#fee2e2", text: "#991b1b", border: "#fca5a5" },
  "意見":           { bg: "#fef3c7", text: "#92400e", border: "#fcd34d" },
  "意見（違憲寄り）": { bg: "#fef3c7", text: "#92400e", border: "#fcd34d" },
  "補足意見":       { bg: "#dbeafe", text: "#1e40af", border: "#93c5fd" },
  "多数意見（全員一致）": { bg: "#d1fae5", text: "#065f46", border: "#6ee7b7" },
};

// 訴訟結果のスタイル（ぱっと見で結論が分かるように）
const OUTCOME_STYLE = {
  "違憲": { bg: "#fef2f2", text: "#b91c1c", border: "#fca5a5", icon: "⚠️", label: "違憲判断" },
  "合憲": { bg: "#f1f5f9", text: "#475569", border: "#cbd5e1", icon: "⚖️", label: "合憲判断" },
  "棄却": { bg: "#f8fafc", text: "#64748b", border: "#e2e8f0", icon: "✕", label: "請求退け" },
  "認容": { bg: "#f0fdf4", text: "#15803d", border: "#86efac", icon: "✓", label: "請求認容" },
  "破棄": { bg: "#fffbeb", text: "#b45309", border: "#fcd34d", icon: "↺", label: "原判決破棄" },
};
const getOutcomeStyle = (k) => OUTCOME_STYLE[k] || OUTCOME_STYLE["棄却"];

const JUDGES = [
  { id: "miura",    name: "三浦 守",    background: "検察官", court: "第二小法廷", appointed: "2020年2月",  color: "#166534", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "hayashi",  name: "林 道晴",    background: "裁判官", court: "第三小法廷", appointed: "2020年9月",  color: "#1e3a8a", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "okamura",  name: "岡村 和美",  background: "行政官", court: "第二小法廷", appointed: "2021年2月",  color: "#7f1d1d", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "yasunami", name: "安浪 亮介",  background: "裁判官", court: "第一小法廷", appointed: "2022年2月",  color: "#1e3a8a", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "watanabe", name: "渡邉 惠理子",background: "弁護士", court: "第三小法廷", appointed: "2022年2月",  color: "#4c1d95", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "sakai",    name: "堺 徹",      background: "検察官", court: "第一小法廷", appointed: "2022年9月",  color: "#166534", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ojima",    name: "尾島 明",    background: "裁判官", court: "第二小法廷", appointed: "2023年1月",  color: "#1e3a8a", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "miyagawa", name: "宮川 美津子",background: "弁護士", court: "第一小法廷", appointed: "2023年2月",  color: "#4c1d95", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ishikane", name: "石兼 公博",  background: "行政官", court: "第三小法廷", appointed: "2023年9月",  color: "#7f1d1d", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "hiraki",   name: "平木 正洋",  background: "裁判官", court: "第三小法廷", appointed: "2024年2月",  color: "#1e3a8a", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "nakamura", name: "中村 愼",    background: "弁護士", court: "第一小法廷", appointed: "2024年2月",  color: "#4c1d95", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "takasu",   name: "高須 順一",  background: "弁護士", court: "第二小法廷", appointed: "2025年3月",  color: "#4c1d95", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "okino",    name: "沖野 眞已",  background: "学者",   court: "第三小法廷", appointed: "2025年7月",  color: "#78350f", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "ata",      name: "阿多 博文",  background: "裁判官", court: "第一小法廷", appointed: "2025年10月", color: "#1e3a8a", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  { id: "imasaki",  name: "今崎 幸彦",  background: "裁判官", court: "長官",       appointed: "2024年8月",  color: "#0c1a2e", status: "active", termEnd: null, endReason: null, birthYear: null, education: [], career: [] },
  // 退任者（記録として保持。動作確認用サンプル）
  { id: "miyazaki", name: "宮崎 裕子",  background: "弁護士", court: "—",          appointed: "2018年1月",  color: "#4c1d95", status: "retired", termEnd: "2022年6月", endReason: "定年退官", birthYear: null, education: [], career: [] },
  { id: "uga",      name: "宇賀 克也",  background: "学者",   court: "—",          appointed: "2019年3月",  color: "#78350f", status: "retired", termEnd: "2024年3月", endReason: "定年退官", birthYear: null, education: [], career: [] },
];

const BG_STYLE = {
  裁判官: { bg: "#eff6ff", text: "#1d4ed8", dot: "#3b82f6" },
  弁護士: { bg: "#f5f3ff", text: "#6d28d9", dot: "#7c3aed" },
  検察官: { bg: "#f0fdf4", text: "#15803d", dot: "#16a34a" },
  行政官: { bg: "#fef2f2", text: "#b91c1c", dot: "#dc2626" },
  学者:   { bg: "#fffbeb", text: "#b45309", dot: "#d97706" },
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

// キーボード操作対応：EnterまたはSpaceでクリック相当を発火
const keyActivate = (fn) => (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn(e);
  }
};

// マトリクスのセル濃淡（赤＝反対。件数が増えるほど濃く）
function matrixCellStyle(v) {
  if (v === 0) return { bg: "#fafafa", color: "#cbd5e1" };
  if (v === 1) return { bg: "#fee2e2", color: "#991b1b" };
  if (v === 2) return { bg: "#fca5a5", color: "#7f1d1d" };
  if (v === 3) return { bg: "#f87171", color: "#ffffff" };
  if (v === 4) return { bg: "#ef4444", color: "#ffffff" };
  return { bg: "#dc2626", color: "#ffffff" };
}

// =====================
// コンポーネント
// =====================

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
        background: "white",
        borderRadius: 16,
        padding: "20px 22px",
        cursor: "pointer",
        border: isSelected ? "2px solid #0f172a" : "2px solid #f1f5f9",
        boxShadow: isSelected ? "0 8px 30px rgba(0,0,0,0.12)" : "0 2px 8px rgba(0,0,0,0.05)",
        transition: "all 0.2s",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* 左アクセントライン */}
      <div style={{
        position: "absolute", left: 0, top: 0, bottom: 0, width: 4,
        background: opinion.topicColor,
      }} />
      <div style={{ paddingLeft: 8 }}>
        {/* ヘッダー */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 20,
            background: ts.bg, color: ts.text, border: `1px solid ${ts.border}`,
          }}>{opinion.opinionType}</span>
          <span style={{
            fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20,
            background: `${opinion.topicColor}15`, color: opinion.topicColor,
          }}>{opinion.topic}</span>
        </div>
        {/* 訴訟結果 */}
        {opinion.outcome && (() => {
          const os = getOutcomeStyle(opinion.outcomeKind);
          return (
            <div style={{
              display: "flex", alignItems: "center", gap: 8, marginBottom: 12,
              padding: "8px 12px", borderRadius: 8,
              background: os.bg, border: `1px solid ${os.border}`,
            }}>
              <span style={{ fontSize: 13 }}>{os.icon}</span>
              <span style={{ fontSize: 10, fontWeight: 700, color: os.text, letterSpacing: 0.5 }}>結果</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: os.text }}>{opinion.outcome}</span>
            </div>
          );
        })()}
        <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", marginBottom: 6, lineHeight: 1.4 }}>
          {opinion.caseName}
        </div>
        <div style={{ fontSize: 12, color: "#64748b", marginBottom: 10 }}>
          {opinion.date}　{opinion.court}
          {opinion.caseNumber && (
            <span style={{ display: "inline-block", marginLeft: 8, padding: "1px 7px", borderRadius: 6, background: "#f1f5f9", color: "#475569", fontSize: 11 }}>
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
                background: `linear-gradient(135deg, ${JUDGES.find(j=>j.id===opinion.judgeId)?.color || "#475569"}, #00000066)`,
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
              background: "#d1fae5", color: "#065f46",
            }}>⚖️ 裁判官全員一致</span>
          )}
        </div>
      </div>
    </div>
  );
}

function OpinionDetail({ opinion, onClose, onJudgeClick }) {
  const ts = OPINION_TYPE_STYLE[opinion.opinionType] || OPINION_TYPE_STYLE["反対意見"];
  const judge = JUDGES.find(j => j.id === opinion.judgeId);
  const judgeLink = opinion.judgeName ? (judge || { name: opinion.judgeName, nameNormalized: normJ(opinion.judgeName) }) : null;
  const goJudge = () => { if (judgeLink && onJudgeClick) onJudgeClick(judgeLink); };
  return (
    <div style={{
      background: "white", borderRadius: 20,
      border: "2px solid #0f172a",
      overflow: "hidden",
    }}>
      {/* ヘッダー */}
      <div style={{
        background: `linear-gradient(135deg, #0f172a 0%, #1e293b 100%)`,
        padding: "28px 28px 24px",
        position: "relative",
      }}>
        <button onClick={onClose} aria-label="閉じる" style={{
          position: "absolute", top: 16, right: 16,
          background: "rgba(255,255,255,0.1)", border: "none",
          color: "white", borderRadius: "50%", width: 32, height: 32,
          cursor: "pointer", fontSize: 16, display: "flex", alignItems: "center", justifyContent: "center",
        }}>✕</button>
        <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <span style={{
            fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 20,
            background: ts.bg, color: ts.text,
          }}>{opinion.opinionType}</span>
          <span style={{
            fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20,
            background: `${opinion.topicColor}30`, color: opinion.topicColor,
          }}>{opinion.topic}</span>
        </div>
        <div style={{ fontSize: 18, fontWeight: 700, color: "white", lineHeight: 1.4, marginBottom: 8 }}>
          {opinion.caseName}
        </div>
        <div style={{ fontSize: 12, color: "#94a3b8" }}>
          {opinion.date}　{opinion.court}
          {opinion.caseNumber && <>　事件番号: {opinion.caseNumber}</>}
        </div>
      </div>

      <div style={{ padding: "24px 28px" }}>
        {/* 訴訟結果バナー */}
        {opinion.outcome && (() => {
          const os = getOutcomeStyle(opinion.outcomeKind);
          return (
            <div style={{
              display: "flex", alignItems: "center", gap: 14, marginBottom: 20,
              padding: "16px 18px", borderRadius: 12,
              background: os.bg, border: `1.5px solid ${os.border}`,
            }}>
              <div style={{
                width: 40, height: 40, borderRadius: 10, flexShrink: 0,
                display: "flex", alignItems: "center", justifyContent: "center",
                background: "white", fontSize: 20,
              }}>{os.icon}</div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: os.text, letterSpacing: 1, marginBottom: 2, opacity: 0.8 }}>
                  判決の結果 ・ {os.label}
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, color: os.text }}>{opinion.outcome}</div>
              </div>
            </div>
          );
        })()}
        {/* 担当判事 / 全員一致バナー */}
        {opinion.judgeName ? (
          <div style={{
            display: "flex", alignItems: "center", gap: 12, marginBottom: 24,
            padding: "14px 16px", background: "#f8fafc", borderRadius: 12,
          }}>
            <div style={{
              width: 44, height: 44, borderRadius: "50%",
              background: `linear-gradient(135deg, ${judge?.color || "#475569"}, #00000066)`,
              display: "flex", alignItems: "center", justifyContent: "center",
              color: "white", fontSize: 16, fontWeight: 700, flexShrink: 0,
            }}>{opinion.judgeName[0]}</div>
            <div
              onClick={goJudge}
              role={judgeLink && onJudgeClick ? "button" : undefined}
              tabIndex={judgeLink && onJudgeClick ? 0 : undefined}
              onKeyDown={judgeLink && onJudgeClick ? keyActivate(goJudge) : undefined}
              style={{ cursor: judgeLink && onJudgeClick ? "pointer" : "default" }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a" }}>{opinion.judgeName}{judgeLink && onJudgeClick ? <span style={{ fontSize: 9, color: "#94a3b8", marginLeft: 6, verticalAlign: "middle" }}>▶</span> : ""}</div>
              <div style={{ fontSize: 12, color: "#64748b" }}>{opinion.judgeBackground}出身{judge?.court ? ` / ${judge.court}` : ""}{judge?.appointed ? ` / ${judge.appointed}就任` : ""}</div>
            </div>
          </div>
        ) : (
          <div style={{
            display: "flex", alignItems: "center", gap: 10, marginBottom: 24,
            padding: "14px 16px", background: "#ecfdf5", border: "1px solid #6ee7b7", borderRadius: 12,
          }}>
            <span style={{ fontSize: 20 }}>⚖️</span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#065f46" }}>裁判官全員一致の判断</div>
              <div style={{ fontSize: 12, color: "#047857" }}>{opinion.court}（個別意見なし）</div>
            </div>
          </div>
        )}

        {/* 法廷の構成と賛否（panelデータがある場合のみ表示） */}
        {Array.isArray(opinion.panel) && opinion.panel.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 8, letterSpacing: 1 }}>この事件の法廷構成と立場</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {opinion.panel.map((p, i) => {
                const op = (opinion.opinionsByJudge || {})[p.judgeId];
                const lbl = op ? (op.includes("反対") ? "反対意見" : op.includes("補足") ? "補足意見" : op.includes("意見") ? "意見" : "多数意見") : "多数意見";
                const st = OPINION_TYPE_STYLE[lbl] || { bg: "#f1f5f9", text: "#475569", border: "#cbd5e1" };
                const goPanelJudge = () => { const jd = JUDGES.find(j => j.id === p.judgeId); if (jd && onJudgeClick) onJudgeClick(jd); };
                return (
                  <div key={i} onClick={goPanelJudge}
                    role={onJudgeClick ? "button" : undefined}
                    tabIndex={onJudgeClick ? 0 : undefined}
                    onKeyDown={onJudgeClick ? keyActivate(goPanelJudge) : undefined}
                    style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, background: st.bg, border: `1px solid ${st.border}`, cursor: onJudgeClick ? "pointer" : "default" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: st.text }}>{p.name}{p.presiding ? "（裁判長）" : ""}</span>
                    <span style={{ fontSize: 10, color: st.text }}>{lbl}</span>
                    {onJudgeClick && JUDGES.find(j => j.id === p.judgeId) && <span style={{ fontSize: 8, color: st.text, opacity: 0.7 }}>▶</span>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* AI要約 */}
        <Section title="🤖 ひとことで言うと" color="#eff6ff" textColor="#1d4ed8">
          {opinion.aiSummary}
        </Section>

        {/* 背景 */}
        <Section title="📋 事件の背景" color="#f8fafc" textColor="#334155">
          {opinion.background}
        </Section>

        {/* 多数意見 */}
        <Section title="⚖️ 多数意見（裁判所の判断）" color="#f0fdf4" textColor="#166534">
          {opinion.majority}
        </Section>

        {/* 個別意見（全員一致の注目判決では非表示） */}
        {opinion.judgeName && (
          <Section
            title={`✍️ ${opinion.judgeName}判事の${opinion.opinionType}`}
            color={ts.bg} textColor={ts.text}
            highlight
          >
            {opinion.dissent}
          </Section>
        )}

        {/* 引用 */}
        {opinion.quote && (
          <div style={{
            margin: "16px 0",
            padding: "16px 20px",
            background: "#fafafa",
            borderLeft: `4px solid ${opinion.topicColor}`,
            borderRadius: "0 8px 8px 0",
          }}>
            <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 6, letterSpacing: 1 }}>判決文より抜粋</div>
            <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.8, fontStyle: "italic" }}>
              「{opinion.quote}」
            </div>
          </div>
        )}

        {/* 意義 */}
        <Section title="💡 この判決の意義" color="#fffbeb" textColor="#92400e">
          {opinion.significance}
        </Section>

        {/* リンク（判例ページURLがある場合のみ。URL未確認のデータでは準備中表示） */}
        {opinion.hanreiUrl ? (
          <a
            href={opinion.hanreiUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "flex", alignItems: "center", gap: 8, justifyContent: "center",
              marginTop: 20, padding: "12px",
              background: "#0f172a", color: "white", borderRadius: 10,
              textDecoration: "none", fontSize: 13, fontWeight: 600,
            }}
          >
            📄 最高裁判所 判例全文を読む →
          </a>
        ) : (
          <div style={{
            display: "flex", alignItems: "center", gap: 8, justifyContent: "center",
            marginTop: 20, padding: "12px",
            background: "#f1f5f9", color: "#94a3b8", borderRadius: 10,
            fontSize: 13, fontWeight: 600,
          }}>
            📄 判例ページへのリンクは準備中です
          </div>
        )}
      </div>
    </div>
  );
}

function Section({ title, color, textColor, children, highlight }) {
  return (
    <div style={{
      marginBottom: 14,
      background: color,
      borderRadius: 10,
      padding: "14px 16px",
      border: highlight ? `1px solid ${textColor}40` : "none",
    }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: textColor, marginBottom: 8, letterSpacing: 0.5 }}>
        {title}
      </div>
      <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.8 }}>{children}</div>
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

  const headBase = {
    display: "flex", alignItems: "flex-end", justifyContent: "center",
    padding: "4px 2px", fontSize: 11, transition: "color 0.1s",
  };

  return (
    <div>
      {/* 説明バナー */}
      <div style={{
        background: "white", borderRadius: 12, padding: "14px 18px",
        marginBottom: 18, display: "flex", gap: 12, alignItems: "flex-start",
        border: "1px solid #e2e8f0",
      }}>
        <span style={{ fontSize: 20 }}>📊</span>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>分野マトリクスとは？</div>
          <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7 }}>
            どの判事がどのトピックで個別意見（反対意見・意見・補足意見）を述べているかを集計したものです。色が濃い（赤い）ほど件数が多く、判事ごとの関心の所在が読み取れます。判事名をタップすると詳細、セルの数字をタップするとその判事のそのトピックの意見一覧へ移動します。
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div style={{
          background: "white", borderRadius: 12, padding: "40px 24px",
          textAlign: "center", color: "#94a3b8", fontSize: 13, border: "1px solid #e2e8f0",
        }}>
          現職裁判官の個別意見データを読み込み中です（全判決から集計します）。
        </div>
      ) : (
        <div style={{
          background: "white", borderRadius: 12, padding: "18px 16px",
          border: "1px solid #e2e8f0", overflowX: "auto",
        }}>
          <div style={{
            display: "grid",
            gridTemplateColumns: `92px repeat(${topics.length}, minmax(44px, 1fr)) 40px`,
            gap: 3, alignItems: "stretch", minWidth: Math.max(520, 132 + topics.length * 48),
          }}>
            {/* ヘッダー行 */}
            <div />
            {topics.map((t, ci) => (
              <div key={t} style={{
                ...headBase,
                color: hover.col === ci ? "#0f172a" : "#94a3b8",
                fontWeight: hover.col === ci ? 700 : 400,
              }}>{TOPIC_SHORT[t] || t}</div>
            ))}
            <div style={{ ...headBase, color: "#94a3b8" }}>計</div>

            {/* 判事行 */}
            {rows.map((r) => (
              <RowFragment
                key={r.judge.id}
                r={r}
                topics={topics}
                hover={hover}
                setHover={setHover}
                onJudge={onJudge}
              />
            ))}

            {/* トピック計 */}
            <div style={{ display: "flex", alignItems: "center", fontSize: 11, color: "#94a3b8", paddingTop: 6 }}>計</div>
            {topics.map((t) => (
              <div key={t} style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 12, fontWeight: 700, color: "#64748b", paddingTop: 6,
              }}>{fieldTotals[t]}</div>
            ))}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 12, fontWeight: 700, color: "#94a3b8", paddingTop: 6,
            }}>{grand}</div>
          </div>
        </div>
      )}

      {/* 凡例 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, fontSize: 11, color: "#94a3b8" }}>
        <span>少</span>
        {["#fee2e2", "#fca5a5", "#f87171", "#ef4444", "#dc2626"].map((c) => (
          <span key={c} style={{ width: 18, height: 12, background: c, borderRadius: 3 }} />
        ))}
        <span>多</span>
      </div>

      <div style={{
        marginTop: 14, padding: "12px 16px", borderRadius: 10,
        background: "#fffbeb", border: "1px solid #fcd34d",
        fontSize: 11, color: "#92400e", lineHeight: 1.7,
      }}>
        ⚠️ 空欄はそのトピックで個別意見がないことを示し、賛成を意味しません。トピックはAI要約の分類（12種）で、未分類は刑事・その他に振り分けています。1件の判例は主たるトピック1つに集計。現職裁判官の全個別意見（全判決データ）から集計しています。
      </div>
    </div>
  );
}

function RowFragment({ r, topics, hover, setHover, onJudge }) {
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
          display: "flex", flexDirection: "column", justifyContent: "center",
          cursor: "pointer", paddingRight: 6,
        }}
      >
        <span style={{
          fontSize: 13, fontWeight: 700,
          color: hover.row === judge.id ? "#0891b2" : "#0f172a",
        }}>{judge.name}<span style={{ fontSize: 8, color: "#94a3b8", marginLeft: 4 }}>▶</span></span>
        <span style={{ fontSize: 10, color: "#94a3b8" }}>{judge.appointed}就任</span>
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
              height: 34, borderRadius: 4, fontSize: 13,
              background: s.bg, color: s.color,
              outline: isActive ? "2px solid #0891b2" : "none",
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
function JudgeDetail({ judge, onBack, onOpinionClick, appData, openCase, topicFilter, onClearTopic }) {
  const [showOnlyOpinions, setShowOnlyOpinions] = useState(false);
  const [careerOpen, setCareerOpen] = useState(false);
  const careerRef = useRef(null);
  const opinionsRef = useRef(null);
  const scrollToRef = (r) => r.current && r.current.scrollIntoView({ behavior: "smooth", block: "start" });
  const chipBase = { fontSize: 12, fontWeight: 700, padding: "6px 12px", borderRadius: 16, border: "1px solid #e2e8f0", background: "white", color: "#475569", cursor: "pointer", fontFamily: "inherit" };
  const chipAccent = { ...chipBase, background: "#0f172a", color: "white", border: "none" };
  const bs = BG_STYLE[judge.background] || BG_STYLE["裁判官"];
  const nn = judge.nameNormalized || normJ(judge.name);
  const backgrounds = judge.backgrounds && judge.backgrounds.length ? judge.backgrounds : [judge.background];

  // 注目意見（解説記事）は氏名で名寄せ
  const myOpinions = NOTABLE_OPINIONS.filter(o => normJ(o.judgeName) === nn);
  // 実データ（全判決から）の個別意見
  const realOps = (appData && appData.judgeIndex && appData.judgeIndex[nn]) || [];
  const hasReal = realOps.length > 0;
  const totalIndiv = hasReal ? realOps.length : myOpinions.filter(isIndividualOpinion).length;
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
    <div style={{ maxWidth: 760, margin: "0 auto" }}>
      <button onClick={onBack} style={{ background: "none", border: "none", color: "#64748b", fontSize: 13, cursor: "pointer", padding: "8px 0", marginBottom: 8, fontFamily: "inherit" }}>
        ← 裁判官一覧へ戻る
      </button>

      <div style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: "20px 22px", marginBottom: 16, position: "relative", overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, background: judge.color }} />
        <div style={{ display: "flex", alignItems: "center", gap: 16, paddingLeft: 8 }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", flexShrink: 0, background: `linear-gradient(135deg, ${judge.color}, #00000066)`, display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 22, fontWeight: 700 }}>{judge.name[0]}</div>
          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 22, fontWeight: 700, color: "#0f172a" }}>{judge.name}</span>
              {judge.court === "長官" && <span style={{ fontSize: 10, background: "#0f172a", color: "white", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>長官</span>}
              {backgrounds.filter(Boolean).map((b) => {
                const st = BG_STYLE[b] || { bg: "#f1f5f9", text: "#475569" };
                return <span key={b} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text, fontWeight: 600 }}>{b}</span>;
              })}
              {judge.status === "retired" && <span style={{ fontSize: 10, background: "#e2e8f0", color: "#475569", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>退任</span>}
            </div>
            <div style={{ fontSize: 13, color: "#64748b", marginTop: 4 }}>{judge.reading ? judge.reading + "　" : ""}{judge.court}</div>
            <div style={{ fontSize: 13, color: "#64748b", marginTop: 2 }}>
              {judge.appointed}就任{judge.termEnd ? ` 〜 ${judge.termEnd}退任` : ""}{judge.birthYear ? `　/　${judge.birthYear}年生` : ""}
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        <div style={{ flex: 1, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>{hasReal ? "個別意見（全データ）" : "掲載中の意見"}</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#0f172a" }}>{totalIndiv}</div>
        </div>
        <div style={{ flex: 1, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>反対意見</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#991b1b" }}>{dissentCount}</div>
        </div>
        <div style={{ flex: 1, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px" }}>
          <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>補足意見</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#1e40af" }}>{supplementCount}</div>
        </div>
      </div>

      {(hasCareer || totalIndiv > 0) && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          {hasCareer && <button onClick={() => scrollToRef(careerRef)} style={chipBase}>経歴</button>}
          {totalIndiv > 0 && <button onClick={() => scrollToRef(opinionsRef)} style={chipAccent}>個別意見 {totalIndiv}件 ↓</button>}
        </div>
      )}

      {Object.keys(fieldTally).length > 0 && (
        <div style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: "16px 18px", marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 12 }}>分野の傾向</div>
          {Object.entries(fieldTally).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 7 }}>
              <span style={{ fontSize: 13, color: "#475569", width: 84, flexShrink: 0 }}>{k}</span>
              <div style={{ flex: 1, background: "#f1f5f9", borderRadius: 4, height: 18 }}>
                <div style={{ width: `${Math.round(v / maxField * 100)}%`, height: "100%", background: "#1e3a8a", borderRadius: 4 }} />
              </div>
              <span style={{ fontSize: 12, color: "#64748b", width: 28, textAlign: "right" }}>{v}</span>
            </div>
          ))}
        </div>
      )}

      {(hasCareer || judge.previousPost || judge.note) && (
        <div ref={careerRef} style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 12, padding: "16px 18px", marginBottom: 16, scrollMarginTop: 80 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 12 }}>経歴</div>
          {judge.note && <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8 }}>{judge.note}</div>}
          {judge.previousPost && <div style={{ fontSize: 12, color: "#334155", marginBottom: 8 }}>前職: {judge.previousPost}</div>}
          {hasCareer && (
            <div style={{ borderLeft: "2px solid #e2e8f0", paddingLeft: 14 }}>
              {(careerOpen ? judge.career : judge.career.slice(0, 4)).map((c, i) => (
                <div key={i} style={{ position: "relative", marginBottom: 8 }}>
                  <span style={{ position: "absolute", left: -19, top: 4, width: 7, height: 7, borderRadius: "50%", background: judge.color }} />
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{c.date}</div>
                  <div style={{ fontSize: 12, color: "#334155", lineHeight: 1.6 }}>{c.event}</div>
                </div>
              ))}
            </div>
          )}
          {hasCareer && judge.career.length > 4 && (
            <button onClick={() => setCareerOpen(o => !o)} style={{ marginTop: 6, fontSize: 12, fontWeight: 700, color: "#0891b2", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 }}>
              {careerOpen ? "経歴を閉じる ▲" : `経歴をすべて表示（全${judge.career.length}件）▼`}
            </button>
          )}
        </div>
      )}

      {myOpinions.length > 0 && (<>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>注目の判例（解説つき）</div>
        <label style={{ fontSize: 12, color: "#64748b", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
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
            style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 10, padding: "14px 16px", marginBottom: 10, cursor: onOpinionClick ? "pointer" : "default" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a" }}>{c.caseName}{onOpinionClick ? <span style={{ fontSize: 9, color: "#94a3b8", marginLeft: 6, verticalAlign: "middle" }}>▶</span> : ""}</span>
              <span style={{ fontSize: 11, background: os.bg, color: os.text, border: `1px solid ${os.border}`, padding: "2px 8px", borderRadius: 4, whiteSpace: "nowrap", height: "fit-content" }}>{c.opinionType}</span>
            </div>
            <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 8 }}>{c.date}{c.field ? ` ・ ${c.field}` : ""}</div>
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
              style={{ fontSize: 11, fontWeight: 700, color: "#1e40af", background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 14, padding: "3px 10px", cursor: "pointer" }}>
              絞り込み: {topicFilter} ✕
            </span>
          )}
        </div>
        {(() => {
          const filtered = topicFilter
            ? realOps.filter(o => topicOf(appData.casesById && appData.casesById.get(o.id)) === topicFilter)
            : realOps;
          return (<>
            <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 10 }}>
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
                  style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px", marginBottom: 8, cursor: "pointer" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", lineHeight: 1.45 }}>{c ? c.name : `判例 ${o.id}`}<span style={{ fontSize: 9, color: "#94a3b8", marginLeft: 6 }}>▶</span></span>
                    <span style={{ fontSize: 11, background: st.bg, color: st.text, border: `1px solid ${st.border}`, padding: "2px 8px", borderRadius: 4, whiteSpace: "nowrap", height: "fit-content" }}>{o.type}</span>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{c ? `${c.date} ・ ${c.div}${c.tags && c.tags.length ? " ・ " + c.tags[0] : ""}` : ""}</div>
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
  if (t && t.includes("反対")) return { bg: "#fee2e2", text: "#991b1b", border: "#fca5a5" };
  if (t && t.includes("補足")) return { bg: "#dbeafe", text: "#1e40af", border: "#93c5fd" };
  return { bg: "#fef3c7", text: "#92400e", border: "#fcd34d" };
};
// 結果文字列 → OUTCOME_STYLE のキー
const outcomeKindOf = (o) => {
  if (!o) return "棄却";
  if (o.includes("違憲")) return "違憲";
  if (o.includes("破棄")) return "破棄";
  if (o.includes("認容")) return "認容";
  return "棄却"; // 棄却・却下など
};
const judgeBySlug = (id) => JUDGES.find((j) => j.id === id);

// app判事 ↔ パイプラインの突合は「氏名」で行う（idは食い違う場合があるため）。
// パイプラインの individualOpinions[].judge / judge_index のキーは正規化済み氏名。
const NAME_ITAIJI = { "邉": "辺", "邊": "辺", "惠": "恵", "眞": "真", "槇": "槙", "德": "徳", "奧": "奥", "郞": "郎", "顯": "顕", "﨑": "崎", "濱": "浜", "澤": "沢", "齋": "斎", "齊": "斉", "廣": "広", "髙": "高", "圓": "円", "國": "国", "莊": "荘", "黑": "黒", "對": "対", "萬": "万", "與": "与", "縣": "県", "來": "来", "瀨": "瀬", "瀧": "滝", "龜": "亀", "寶": "宝", "鐵": "鉄", "學": "学", "廳": "庁", "樂": "楽", "拔": "抜", "盜": "盗", "顏": "顔", "臺": "台", "禮": "礼" };
const normJ = (s) => (s || "").replace(/\s+/g, "").replace(/[邉邊惠眞槇德奧郞顯﨑濱澤齋齊廣髙圓國莊黑對萬與縣來瀨瀧龜寶鐵學廳樂拔盜顏臺禮]/g, (c) => NAME_ITAIJI[c] || c);
const APP_JUDGE_BY_NAME = new Map(JUDGES.map((j) => [normJ(j.name), j]));
const resolveAppJudge = (name) => APP_JUDGE_BY_NAME.get(normJ(name));

// 出身（枠）→ アバター色
const BG_COLOR = { 裁判官: "#1e3a8a", 弁護士: "#4c1d95", 検察官: "#166534", 行政官: "#7f1d1d", 学者: "#78350f" };
const bgColorOf = (b) => BG_COLOR[b] || "#334155";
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
  status: j.isActive ? "active" : "retired",
  termEnd: fmtSlashDate(j.retired),
  birthYear: j.birthYear || null,
  reading: j.reading || "",
  career: j.career || [],
  previousPost: j.previousPost || null,
  note: j.note || null,
  color: bgColorOf(j.background),
});

// 判例検索の結果カード（cases_index の軽い項目だけで描画）
function CaseCard({ c, onClick }) {
  const os = OUTCOME_STYLE[outcomeKindOf(c.outcome)] || OUTCOME_STYLE["棄却"];
  const activate = () => onClick(c.id);
  return (
    <div onClick={activate} role="button" tabIndex={0} onKeyDown={keyActivate(activate)}
      style={{ background: "white", border: "1px solid #e2e8f0", borderRadius: 10, padding: "14px 16px", cursor: "pointer" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", lineHeight: 1.45 }}>
          {c.name || "（事件名なし）"}<span style={{ fontSize: 9, color: "#94a3b8", marginLeft: 6 }}>▶</span>
        </span>
      </div>
      <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 8, display: "flex", gap: 8, flexWrap: "wrap" }}>
        <span>{c.date}</span>
        <span>・{c.div}</span>
        {c.field && <span>・{c.field}</span>}
        {c.no && <span style={{ padding: "0 6px", borderRadius: 5, background: "#f1f5f9", color: "#475569" }}>{c.no}</span>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: os.bg, color: os.text, border: `1px solid ${os.border}` }}>{os.icon} {c.outcome || "—"}</span>
        {c.opi > 0 && <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: "#eef2ff", color: "#3730a3" }}>個別意見 {c.opi}</span>}
        {c.dis && <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 6, background: "#fee2e2", color: "#991b1b" }}>反対意見あり</span>}
      </div>
    </div>
  );
}

// 判例詳細（シャードから取得した本文を表示）
function CaseDetail({ id, data, loading, error, onClose, onOpenJudge, resolveJudge, pdfUrl, courtsUrl }) {
  const resolve = resolveJudge || resolveAppJudge;
  return (
    <div style={{ background: "white", borderRadius: 20, border: "2px solid #0f172a", overflow: "hidden" }}>
      <div style={{ background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)", padding: "24px 28px", position: "relative" }}>
        <button onClick={onClose} aria-label="閉じる" style={{ position: "absolute", top: 16, right: 16, background: "rgba(255,255,255,0.1)", border: "none", color: "white", borderRadius: "50%", width: 32, height: 32, cursor: "pointer", fontSize: 16 }}>✕</button>
        <div style={{ fontSize: 18, fontWeight: 700, color: "white", lineHeight: 1.4, marginBottom: 8, paddingRight: 36 }}>
          {data?.caseName || (loading ? "読み込み中…" : "判例")}
        </div>
        {data && (
          <div style={{ fontSize: 12, color: "#94a3b8" }}>
            {data.date}　最高裁判所 {data.division}　{data.judgeKind}
            {data.caseNumber ? `　事件番号: ${data.caseNumber}` : ""}
          </div>
        )}
      </div>

      <div style={{ padding: "24px 28px" }}>
        {loading && <div style={{ padding: "40px 0", textAlign: "center", color: "#94a3b8", fontSize: 13 }}>本文を読み込んでいます…</div>}
        {error && !loading && <div style={{ padding: "20px", borderRadius: 10, background: "#fef2f2", color: "#b91c1c", fontSize: 13 }}>本文を取得できませんでした。時間をおいて開き直してください。</div>}
        {data && !loading && (
          <>
            {/* 結果バナー */}
            {data.outcome && (() => {
              const os = OUTCOME_STYLE[outcomeKindOf(data.outcome)] || OUTCOME_STYLE["棄却"];
              return (
                <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20, padding: "16px 18px", borderRadius: 12, background: os.bg, border: `1.5px solid ${os.border}` }}>
                  <div style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "white", fontSize: 20 }}>{os.icon}</div>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: os.text, letterSpacing: 1, marginBottom: 2, opacity: 0.8 }}>判決の結果 ・ {os.label}</div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: os.text }}>{data.outcome}</div>
                  </div>
                </div>
              );
            })()}

            {data.noText ? (
              <div style={{ padding: "16px 18px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", color: "#64748b", fontSize: 13, lineHeight: 1.8 }}>
                この判例は原文PDFが画像のみで本文テキストを抽出できないため、自動要約はありません。原文PDFをご参照ください。
              </div>
            ) : (
              <>
                {data.summary && <Section title="🤖 ひとことで言うと" color="#eff6ff" textColor="#1d4ed8">{data.summary}</Section>}
                {data.summaryEasy && <Section title="🟢 やさしい要約" color="#f0fdf4" textColor="#166534">{data.summaryEasy}</Section>}
                {data.legalPoint && <Section title="📌 法的なポイント" color="#f8fafc" textColor="#334155">{data.legalPoint}</Section>}
                {data.dissent && <Section title="✍️ 個別意見の要約" color="#fff7ed" textColor="#9a3412" highlight>{data.dissent}</Section>}
              </>
            )}

            {/* 個別意見一覧 */}
            {(data.individualOpinions || []).length > 0 && (
              <div style={{ marginTop: 16, marginBottom: 8 }}>
                <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 8, letterSpacing: 1 }}>個別意見を書いた裁判官</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {data.individualOpinions.map((o, i) => {
                    const st = pipeOpStyle(o.opinionType);
                    const jd = resolve(o.judge);
                    const go = () => { if (jd && onOpenJudge) onOpenJudge(jd); };
                    return (
                      <div key={i} onClick={go}
                        role={jd && onOpenJudge ? "button" : undefined} tabIndex={jd && onOpenJudge ? 0 : undefined}
                        onKeyDown={jd && onOpenJudge ? keyActivate(go) : undefined}
                        style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, background: st.bg, border: `1px solid ${st.border}`, cursor: jd && onOpenJudge ? "pointer" : "default" }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: st.text }}>{o.judge}</span>
                        <span style={{ fontSize: 10, color: st.text }}>{o.opinionType}</span>
                        {jd && onOpenJudge && <span style={{ fontSize: 8, color: st.text, opacity: 0.7 }}>▶</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 同調 */}
            {(data.concurrences || []).length > 0 && (
              <div style={{ marginBottom: 8, fontSize: 12, color: "#475569", lineHeight: 1.9 }}>
                {data.concurrences.map((c, i) => (
                  <div key={i}>↳ {c.judge}判事は {c.withJudge}判事の{c.opinionType}に同調</div>
                ))}
              </div>
            )}

            {/* 法廷構成 */}
            {(data.panel || []).length > 0 && (
              <div style={{ marginTop: 12, marginBottom: 8 }}>
                <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 8, letterSpacing: 1 }}>裁判体</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {data.panel.map((p, i) => {
                    const jd = resolve(p.name);
                    const go = () => { if (jd && onOpenJudge) onOpenJudge(jd); };
                    return (
                      <span key={i} onClick={go}
                        role={jd && onOpenJudge ? "button" : undefined} tabIndex={jd && onOpenJudge ? 0 : undefined}
                        onKeyDown={jd && onOpenJudge ? keyActivate(go) : undefined}
                        style={{ fontSize: 12, padding: "4px 9px", borderRadius: 8, background: "#f1f5f9", color: "#475569", cursor: jd && onOpenJudge ? "pointer" : "default" }}>
                        {p.name}{p.presiding ? "（裁判長）" : ""}{jd && onOpenJudge ? " ▶" : ""}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* リンク */}
            <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
              <a href={pdfUrl(id)} target="_blank" rel="noopener noreferrer" style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 8, justifyContent: "center", padding: "12px", background: "#0f172a", color: "white", borderRadius: 10, textDecoration: "none", fontSize: 13, fontWeight: 600 }}>📄 判例全文（PDF）→</a>
              <a href={courtsUrl(id)} target="_blank" rel="noopener noreferrer" style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 8, justifyContent: "center", padding: "12px", background: "#f1f5f9", color: "#334155", borderRadius: 10, textDecoration: "none", fontSize: 13, fontWeight: 600 }}>⚖️ 裁判所サイトで見る →</a>
            </div>
            <div style={{ marginTop: 12, fontSize: 11, color: "#94a3b8", lineHeight: 1.7 }}>AI要約はClaudeによる要約です。正確な内容は判決全文でご確認ください。</div>
          </>
        )}
      </div>
    </div>
  );
}

// ===== URLルーティング（History API・依存ライブラリなし）=====
const TAB_PATH = { opinions: "/", judges: "/judges", cases: "/cases", matrix: "/matrix" };
const PATH_TAB = { "": "opinions", opinions: "opinions", judges: "judges", cases: "cases", matrix: "matrix" };
function parseLoc() {
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/");
  const topic = new URLSearchParams(window.location.search).get("topic") || null;
  if (seg[0] === "judge" && seg[1]) return { kind: "judge", id: decodeURIComponent(seg[1]), topic };
  if (seg[0] === "case" && seg[1]) return { kind: "case", id: decodeURIComponent(seg[1]) };
  if (seg[0] === "opinion" && seg[1]) return { kind: "opinion", id: decodeURIComponent(seg[1]) };
  return { kind: "tab", tab: PATH_TAB[seg[0]] || "opinions" };
}
function buildPath(kind, arg, topic) {
  if (kind === "judge") return `/judge/${encodeURIComponent(arg)}` + (topic ? `?topic=${encodeURIComponent(topic)}` : "");
  if (kind === "case") return `/case/${encodeURIComponent(arg)}`;
  if (kind === "opinion") return `/opinion/${encodeURIComponent(arg)}`;
  return TAB_PATH[arg] || "/";
}
const SITE_SUFFIX = "｜最高裁ウォッチ";

export default function App() {
  const [tab, setTab] = useState("opinions"); // opinions | judges | matrix
  const [selectedOpinion, setSelectedOpinion] = useState(null);
  const opinionListScrollY = useRef(0); // 詳細を開く前の一覧位置を記憶
  const [filterType, setFilterType] = useState("全て");
  const [scrollTarget, setScrollTarget] = useState(null); // マトリクスから来た時の一度きりのスクロール対象
  const [openJudges, setOpenJudges] = useState(() => new Set()); // 開いているカード（複数可）
  const [selectedJudge, setSelectedJudge] = useState(null); // 詳細ページ表示中の裁判官
  const [judgeTopicFilter, setJudgeTopicFilter] = useState(null); // 判事詳細の意見をトピックで絞る
  const [infoOpen, setInfoOpen] = useState(false); // 「このサイトについて」モーダル

  useEffect(() => { document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）"; }, []);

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
  const pushUrl = (path) => {
    if (isApplyingUrl.current) return;
    const cur = window.location.pathname + window.location.search;
    if (cur !== path) window.history.pushState({}, "", path);
  };
  const replaceUrl = (path) => { if (!isApplyingUrl.current) window.history.replaceState({}, "", path); };
  const judgeListScrollY = useRef(0); // 裁判官詳細を開く前の一覧位置を記憶
  const [query, setQuery] = useState(""); // 全体横断検索（裁判官名・事件名・事件番号）

  // ---- v24: app-data（パイプライン実データ）----
  const [appData, setAppData] = useState({ loaded: false, error: null, meta: null, judges: [], judgeIndex: {}, casesIndex: [], casesById: new Map() });
  const shardCache = useRef(new Map());
  const [selectedCase, setSelectedCase] = useState(null); // { id, loading, data, error }
  const [caseField, setCaseField] = useState("全て");
  const [caseDiv, setCaseDiv] = useState("全て");
  const [caseOpiOnly, setCaseOpiOnly] = useState(false);
  const [caseSortAsc, setCaseSortAsc] = useState(false);
  const [casePage, setCasePage] = useState(1);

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
  const liveByName = useMemo(() => {
    const m = new Map();
    liveJudges.forEach(j => m.set(j.nameNormalized || normJ(j.name), j));
    return m;
  }, [liveJudges]);

  const pdfUrl = (id) => `${(appData.meta && appData.meta.pdfBase) || "https://www.courts.go.jp/assets/hanrei/hanrei-pdf-"}${id}.pdf`;
  const courtsUrl = (id) => `${(appData.meta && appData.meta.detailBase) || "https://www.courts.go.jp/hanrei/"}${id}/detail2/index.html`;

  const openCase = async (id) => {
    id = String(id);
    pushUrl(buildPath("case", id));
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
      if (data && data.name) document.title = data.name + SITE_SUFFIX;
    } catch (e) {
      setSelectedCase({ id, loading: false, data: null, error: String(e) });
    }
  };
  const openJudge = (jd, topic = null) => {
    if (!jd) return;
    const live = liveByName.get(jd.nameNormalized || normJ(jd.name)) || jd;
    pushUrl(buildPath("judge", live.id, topic));
    document.title = live.name + SITE_SUFFIX;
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
  // ヘッダーのタイトル → トップ（注目の個別意見）へ
  const goHome = () => {
    setSelectedJudge(null); setSelectedCase(null); setSelectedOpinion(null); setJudgeTopicFilter(null);
    setFilterType("全て");
    changeTab("opinions");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" }));
  };
  // 注目の個別意見（編集記事）を開く
  const openOpinion = (op) => {
    if (!op) return;
    pushUrl(buildPath("opinion", op.id));
    document.title = (op.caseName || "注目の個別意見") + SITE_SUFFIX;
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
      if (loc.kind === "case") { openCase(loc.id); }
      else if (loc.kind === "judge") { openJudgeById(loc.id, loc.topic); }
      else if (loc.kind === "opinion") { const op = NOTABLE_OPINIONS.find(o => o.id === loc.id); if (op) openOpinion(op); else { setSelectedJudge(null); setSelectedCase(null); setTab("opinions"); } }
      else {
        setSelectedJudge(null); setSelectedCase(null);
        const sp = new URLSearchParams(window.location.search);
        setQuery(sp.get("q") || "");
        if (loc.tab === "judges") {
          setJudgeStatus(sp.get("status") || "現職");
          setSortKey(sp.get("sort") || "appointed_desc");
        } else if (loc.tab === "cases") {
          setCaseField(sp.get("field") || "全て");
          setCaseDiv(sp.get("div") || "全て");
          setCaseOpiOnly(sp.get("opi") === "1");
          setCaseSortAsc(sp.get("sort") === "asc");
        }
        setTab(loc.tab);
        document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）";
      }
    } finally { isApplyingUrl.current = false; }
  };

  // 戻る/進む
  useEffect(() => {
    const onPop = () => applyLoc();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  });
  // 初期表示：データ準備後に現在URLを反映（直リンク復元）
  useEffect(() => {
    if (didInitUrl.current || !appData.loaded) return;
    didInitUrl.current = true;
    applyLoc();
  }, [appData.loaded, liveJudges]);

  const CASE_PAGE = 30;
  const filteredCases = useMemo(() => {
    const qq = query.trim().toLowerCase();
    let arr = appData.casesIndex.filter(c => {
      if (caseField !== "全て" && c.field !== caseField) return false;
      if (caseDiv !== "全て" && c.div !== caseDiv) return false;
      if (caseOpiOnly && !(c.opi > 0)) return false;
      if (qq) {
        const hay = `${c.name || ""} ${c.no || ""}`.toLowerCase();
        if (!hay.includes(qq)) return false;
      }
      return true;
    });
    if (caseSortAsc) arr = arr.slice().reverse(); // casesIndexは新しい順 → 逆順で古い順
    return arr;
  }, [appData.casesIndex, query, caseField, caseDiv, caseOpiOnly, caseSortAsc]);
  useEffect(() => { setCasePage(1); }, [query, caseField, caseDiv, caseOpiOnly, caseSortAsc, tab]);
  const caseChip = (active) => ({ padding: "6px 14px", borderRadius: 20, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 700, background: active ? "#0f172a" : "#e2e8f0", color: active ? "white" : "#64748b", fontFamily: "inherit" });
  const caseSel = { fontSize: 12, fontWeight: 600, color: "#0f172a", padding: "7px 10px", borderRadius: 8, border: "1px solid #cbd5e1", background: "white", cursor: "pointer", fontFamily: "inherit" };

  // 画面幅を監視（タブのコンパクト表示切り替え用）
  const [vw, setVw] = useState(typeof window !== "undefined" ? window.innerWidth : 1024);
  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const compactTabs = vw < 480;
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
    if (tab === "judges") {
      if (judgeStatus !== "現職") sp.set("status", judgeStatus);
      if (sortKey !== "appointed_desc") sp.set("sort", sortKey);
      const qs = sp.toString();
      return "/judges" + (qs ? "?" + qs : "");
    }
    if (caseField !== "全て") sp.set("field", caseField);
    if (caseDiv !== "全て") sp.set("div", caseDiv);
    if (caseOpiOnly) sp.set("opi", "1");
    if (caseSortAsc) sp.set("sort", "asc");
    const qs = sp.toString();
    return "/cases" + (qs ? "?" + qs : "");
  };
  useEffect(() => {
    if (isApplyingUrl.current) return;
    if (selectedJudge || selectedCase || selectedOpinion) return;
    if (tab !== "judges" && tab !== "cases") return;
    replaceUrl(listUrl());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, judgeStatus, sortKey, caseField, caseDiv, caseOpiOnly, caseSortAsc, selectedJudge, selectedCase, selectedOpinion]);

  const q = query.trim().toLowerCase();
  const opinionMatchesQuery = (o) => {
    if (!q) return true;
    return [o.judgeName, o.caseName, o.caseNumber, o.topic]
      .filter(Boolean)
      .some(v => v.toLowerCase().includes(q));
  };

  const opinionTypes = ["全て", "反対意見", "意見", "補足意見", "多数意見（全員一致）"];
  const filteredOpinions = NOTABLE_OPINIONS
    .filter(o => filterType === "全て" || o.opinionType === filterType || (filterType === "意見" && o.opinionType === "意見（違憲寄り）"))
    .filter(opinionMatchesQuery);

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
  const changeTab = (key) => {
    pushUrl(buildPath("tab", key));
    document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）";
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

  return (
    <div style={{ fontFamily: "'Noto Serif JP', Georgia, serif", background: "#f1f5f9", minHeight: "100vh" }}>

      {/* ヘッダー */}
      <div ref={titleHeaderRef} style={{
        background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)",
        color: "white", padding: "36px 20px 28px",
      }}>
        <div style={{ maxWidth: 860, margin: "0 auto" }}>
          <div style={{ fontSize: 10, letterSpacing: 5, color: "#7dd3fc", fontWeight: 600, textTransform: "uppercase", marginBottom: 10 }}>Supreme Court Watch</div>
          <h1 onClick={goHome} role="link" tabIndex={0} onKeyDown={keyActivate(goHome)} style={{ fontSize: 26, fontWeight: 800, margin: "0 0 8px", lineHeight: 1.3, cursor: "pointer" }}>
            最高裁ウォッチ<br/>
            <span style={{ fontSize: 14, fontWeight: 400, color: "#cbd5e1" }}>最高裁判所の裁判官・判例データベース</span>
          </h1>
          <p style={{ fontSize: 12, color: "#cbd5e1", margin: "10px 0 24px", lineHeight: 1.8 }}>
            現職{activeCount}名・退官{retiredCount}名の裁判官と、最高裁の全判例を公開情報から整理しています
          </p>
        </div>
      </div>

      {/* タブ（上部固定） */}
      <div ref={tabBarRef} style={{
        position: "sticky", top: 0, zIndex: 50,
        background: "#1e293b",
        boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
      }}>
        <div style={{
          maxWidth: 860, margin: "0 auto", padding: "0 12px",
          display: "flex", gap: 2,
          flexWrap: "nowrap", overflowX: "auto",
          WebkitOverflowScrolling: "touch", scrollbarWidth: "none",
        }}>
          {[
            { key: "opinions", long: "📝 注目の個別意見", short: "📝 意見" },
            { key: "judges",   long: "👤 裁判官一覧",     short: "👤 一覧" },
            { key: "cases",    long: "🔎 判例を探す",     short: "🔎 判例" },
            { key: "matrix",   long: "📊 分野マトリクス", short: "📊 分野" },
          ].map(t => (
            <button key={t.key} onClick={() => changeTab(t.key)} style={{
              flex: compactTabs ? "1 1 0" : "0 0 auto",
              whiteSpace: "nowrap",
              padding: compactTabs ? "12px 8px" : "12px 18px",
              border: "none", cursor: "pointer",
              fontSize: compactTabs ? 12 : 13, fontWeight: 700,
              background: "transparent",
              color: tab === t.key ? "#fff" : "#94a3b8",
              borderBottom: tab === t.key ? "3px solid #f87171" : "3px solid transparent",
              transition: "color 0.2s",
            }}>{compactTabs ? t.short : t.long}</button>
          ))}
        </div>
        {/* 全体横断検索 */}
        <div style={{ background: "#0f172a" }}>
          <div style={{ maxWidth: 860, margin: "0 auto", padding: "8px 12px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "#64748b", fontSize: 14 }}>🔍</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="裁判官名・事件名・事件番号で検索"
              style={{
                flex: 1, minWidth: 0,
                background: "#1e293b", color: "#fff",
                border: "1px solid #334155", borderRadius: 8,
                padding: "8px 12px", fontSize: 13, fontFamily: "inherit",
                outline: "none",
              }}
            />
            {query && (
              <button onClick={() => setQuery("")} aria-label="検索クリア" style={{
                background: "transparent", border: "none", color: "#94a3b8",
                cursor: "pointer", fontSize: 16, padding: "4px 6px",
              }}>✕</button>
            )}
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 860, margin: "0 auto", padding: "24px 16px" }}>

        {/* 個別意見タブ */}
        {tab === "opinions" && (
          <div>
            {selectedOpinion ? (
              <OpinionDetail opinion={selectedOpinion} onClose={() => { const y = opinionListScrollY.current; setSelectedOpinion(null); replaceUrl("/"); document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）"; requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" })); }} onJudgeClick={(jd) => { setSelectedOpinion(null); openJudge(jd); }} />
            ) : (
              <>
                {/* フィルター */}
                <div style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 8, letterSpacing: 1 }}>意見種別で絞り込む</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {opinionTypes.map(t => {
                      const ts = OPINION_TYPE_STYLE[t];
                      return (
                        <button key={t} onClick={() => setFilterType(t)} style={{
                          padding: "6px 14px", borderRadius: 20, cursor: "pointer",
                          fontSize: 12, fontWeight: 600, transition: "all 0.2s",
                          background: filterType === t ? (ts?.bg || "#0f172a") : "#e2e8f0",
                          color: filterType === t ? (ts?.text || "white") : "#64748b",
                          border: filterType === t && ts ? `1px solid ${ts.border}` : "1px solid transparent",
                          fontFamily: "inherit",
                        }}>{t === "全て" ? "すべて" : t}</button>
                      );
                    })}
                  </div>
                </div>

                {/* 説明バナー */}
                <div style={{
                  background: "white", borderRadius: 12, padding: "14px 18px",
                  marginBottom: 20, display: "flex", gap: 12, alignItems: "flex-start",
                  border: "1px solid #e2e8f0",
                }}>
                  <span style={{ fontSize: 20 }}>ℹ️</span>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#0f172a", marginBottom: 4 }}>個別意見とは？</div>
                    <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7 }}>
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
                  {filteredOpinions.length === 0 && (
                    <div style={{ background: "white", borderRadius: 12, padding: "32px 20px", textAlign: "center", color: "#94a3b8", fontSize: 13, border: "1px solid #e2e8f0" }}>
                      {query
                        ? `「${query}」に一致する意見は見つかりませんでした`
                        : `${filterType === "全て" ? "該当する" : filterType + "の"}注目記事はまだありません`}
                    </div>
                  )}
                </div>

                {/* 編集記事レイヤーの説明 */}
                <div style={{
                  marginTop: 24, padding: "14px 18px", borderRadius: 12,
                  background: "#eff6ff", border: "1px solid #bfdbfe",
                  fontSize: 12, color: "#1e40af", lineHeight: 1.7,
                }}>
                  📝 ここは背景や意義の解説をつけた「注目の個別意見」です（編集記事）。最高裁の全判例と全裁判官の個別意見は「🔎 判例を探す」「👤 裁判官一覧」から確認できます。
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
            topicFilter={judgeTopicFilter}
            onClearTopic={() => setJudgeTopicFilter(null)}
            onBack={() => { const y = judgeListScrollY.current; setSelectedJudge(null); setJudgeTopicFilter(null); replaceUrl("/judges"); document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）"; requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" })); }}
            onOpinionClick={(c) => {
              const op = NOTABLE_OPINIONS.find(o => o.id === c.id) || c;
              opinionListScrollY.current = 0;
              openOpinion(op);
            }}
          />
        )}
        {tab === "judges" && !selectedJudge && (
          <div>
            {/* フィルター + ソート */}
            <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  { key: "現職", label: `現職 ${activeCount}名` },
                  { key: "退任", label: `退任 ${retiredCount}名` },
                  { key: "全て", label: "すべて" },
                ].map(s => (
                  <button key={s.key} onClick={() => setJudgeStatus(s.key)} style={{
                    padding: "6px 16px", borderRadius: 20, border: "none", cursor: "pointer",
                    fontSize: 12, fontWeight: 700, transition: "all 0.2s",
                    background: judgeStatus === s.key ? "#0f172a" : "#e2e8f0",
                    color: judgeStatus === s.key ? "white" : "#64748b",
                    fontFamily: "inherit",
                  }}>{s.label}</button>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {openJudges.size > 0 && (
                  <button onClick={() => setOpenJudges(new Set())} style={{
                    fontSize: 11, fontWeight: 600, color: "#64748b",
                    padding: "7px 12px", borderRadius: 8,
                    border: "1px solid #cbd5e1", background: "white", cursor: "pointer",
                    fontFamily: "inherit",
                  }}>すべて閉じる</button>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11, color: "#94a3b8" }}>並び替え</span>
                  <select
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value)}
                    style={{
                      fontSize: 12, fontWeight: 600, color: "#0f172a",
                      padding: "7px 10px", borderRadius: 8,
                      border: "1px solid #cbd5e1", background: "white", cursor: "pointer",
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
                background: "#eff6ff", border: "1px solid #93c5fd",
                fontSize: 12, color: "#1e40af",
              }}>
                <span>
                  {judgeStatus === "現職" ? "退任" : "現職"}の裁判官にも「{query}」のヒットが{hiddenMatchCount}名あります
                </span>
                <button onClick={() => setJudgeStatus("全て")} style={{
                  flexShrink: 0, padding: "6px 12px", borderRadius: 8,
                  border: "1px solid #93c5fd", background: "white", color: "#1e40af",
                  fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
                }}>すべて表示</button>
              </div>
            )}

            <div style={{ display: "grid", gap: 10 }}>
            {visibleJudges.length === 0 && (
              <div style={{ background: "white", borderRadius: 12, padding: "32px 20px", textAlign: "center", color: "#94a3b8", fontSize: 13, border: "1px solid #e2e8f0" }}>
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
                    background: "white", borderRadius: 12, padding: "16px 18px",
                    cursor: "pointer",
                    border: isOpen ? "2px solid #0f172a" : "2px solid transparent",
                    boxShadow: isOpen ? "0 4px 20px rgba(0,0,0,0.1)" : "0 1px 4px rgba(0,0,0,0.05)",
                    transition: "all 0.2s", position: "relative", overflow: "hidden",
                  }}
                >
                  <div style={{
                    position: "absolute", left: 0, top: 0, bottom: 0, width: 4,
                    background: judge.color,
                  }} />
                  <div style={{ display: "flex", alignItems: "center", gap: 14, paddingLeft: 8 }}>
                    <div style={{
                      width: 44, height: 44, borderRadius: "50%", flexShrink: 0,
                      background: `linear-gradient(135deg, ${judge.color}, #00000066)`,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      color: "white", fontSize: 16, fontWeight: 700,
                    }}>{judge.name[0]}</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 16, fontWeight: 700, color: "#0f172a" }}>{judge.name}</span>
                        {judge.court === "長官" && (
                          <span style={{ fontSize: 10, background: "#0f172a", color: "white", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>長官</span>
                        )}
                        {judge.status === "retired" && (
                          <span style={{ fontSize: 10, background: "#e2e8f0", color: "#475569", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>退任</span>
                        )}
                        {individualCount > 0 && (
                          <span style={{ fontSize: 10, background: "#fee2e2", color: "#991b1b", padding: "2px 8px", borderRadius: 10, fontWeight: 700 }}>
                            個別意見 {individualCount}件
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                        {bgs.filter(Boolean).map((b) => { const st = BG_STYLE[b] || { bg: "#f1f5f9", text: "#475569" }; return <span key={b} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text, fontWeight: 600 }}>{b}</span>; })}
                        <span style={{ fontSize: 11, color: "#94a3b8" }}>{judge.court}</span>
                        <span style={{ fontSize: 11, color: "#94a3b8" }}>
                          {judge.appointed}就任{judge.termEnd ? ` 〜 ${judge.termEnd}退任` : ""}
                        </span>
                      </div>
                    </div>
                    <div style={{ color: "#cbd5e1", fontSize: 14 }}>{isOpen ? "▲" : "▼"}</div>
                  </div>

                  {isOpen && (
                    <div style={{ marginTop: 16, paddingLeft: 8 }}>
                      <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 10, letterSpacing: 1 }}>📚 経歴</div>
                      <div style={{ background: "#f8fafc", borderRadius: 8, padding: "12px 14px", border: "1px solid #e2e8f0", marginBottom: 16 }}>
                        {judge.birthYear && <div style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>{judge.birthYear}年生</div>}
                        {hasCareer && <div style={{ fontSize: 12, color: "#334155", marginBottom: 6 }}>{judge.career[0].event}</div>}
                        {judge.previousPost && <div style={{ fontSize: 12, color: "#334155", marginBottom: 6 }}>前職: {judge.previousPost}</div>}
                        {judge.note && <div style={{ fontSize: 12, color: "#64748b" }}>{judge.note}</div>}
                        {!hasCareer && !judge.previousPost && !judge.note && !judge.birthYear && <div style={{ fontSize: 12, color: "#94a3b8" }}>経歴データなし</div>}
                        {hasCareer && <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 6 }}>全経歴は「この裁判官の詳細を見る」から</div>}
                      </div>
                    </div>
                  )}

                  {isOpen && individualCount > 0 && (
                    <div style={{ paddingLeft: 8 }}>
                      <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 10, letterSpacing: 1 }}>個別意見（全データ・新しい順）</div>
                      {realList.slice(0, 5).map(o => {
                        const c = appData.casesById ? appData.casesById.get(o.id) : null;
                        const st = pipeOpStyle(o.type);
                        const go = (e) => { e.stopPropagation(); openCase(o.id); };
                        return (
                          <div key={o.id} onClick={go} role="button" tabIndex={0} onKeyDown={keyActivate(go)}
                            style={{ padding: "10px 14px", borderRadius: 8, marginBottom: 8, background: "#f8fafc", border: "1px solid #e2e8f0", cursor: "pointer" }}>
                            <div style={{ display: "flex", gap: 6, marginBottom: 4 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 10, background: st.bg, color: st.text }}>{o.type}</span>
                            </div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "#0f172a" }}>{c ? c.name : `判例 ${o.id}`}</div>
                            <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{c ? c.date : ""} — 詳細を読む →</div>
                          </div>
                        );
                      })}
                      {individualCount > 5 && <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 4 }}>ほか {individualCount - 5} 件（詳細ページで全件）</div>}
                    </div>
                  )}
                  {isOpen && individualCount === 0 && (
                    <div style={{ marginTop: 0, paddingLeft: 8, fontSize: 12, color: "#94a3b8" }}>
                      {appData.loaded ? "この裁判官の個別意見は記録にありません" : "実データを読み込み中…"}
                    </div>
                  )}
                  {isOpen && (
                    <div style={{ marginTop: 16, paddingLeft: 8 }}>
                      <button
                        onClick={(e) => { e.stopPropagation(); judgeListScrollY.current = window.pageYOffset; openJudge(judge); }}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 8,
                          background: "#0f172a", color: "white", border: "none",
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
                onClose={() => { setSelectedCase(null); replaceUrl("/cases"); document.title = "最高裁ウォッチ｜最高裁判所の裁判官・判例データベース（非公式）"; requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "auto" })); }}
                onOpenJudge={openJudge}
                resolveJudge={(name) => liveByName.get(normJ(name))}
                pdfUrl={pdfUrl}
                courtsUrl={courtsUrl}
              />
            ) : !appData.loaded ? (
              <div style={{ background: "white", borderRadius: 12, padding: "40px 24px", textAlign: "center", color: "#94a3b8", fontSize: 13, border: "1px solid #e2e8f0" }}>
                {appData.error ? "判例データを読み込めませんでした。ページを再読み込みしてください。" : "判例データベースを読み込んでいます…"}
              </div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {["全て", "刑事", "民事", "行政"].map(f => (
                      <button key={f} onClick={() => setCaseField(f)} style={caseChip(caseField === f)}>{f === "全て" ? "すべて" : f}</button>
                    ))}
                  </div>
                  <select value={caseDiv} onChange={e => setCaseDiv(e.target.value)} style={caseSel}>
                    {["全て", "大法廷", "第一小法廷", "第二小法廷", "第三小法廷"].map(d => <option key={d} value={d}>{d === "全て" ? "すべて" : d}</option>)}
                  </select>
                  <select value={caseSortAsc ? "asc" : "desc"} onChange={e => setCaseSortAsc(e.target.value === "asc")} style={caseSel}>
                    <option value="desc">新しい順</option>
                    <option value="asc">古い順</option>
                  </select>
                  <label style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={caseOpiOnly} onChange={e => setCaseOpiOnly(e.target.checked)} /> 個別意見あり
                  </label>
                </div>

                <div style={{ fontSize: 12, color: "#64748b", marginBottom: 12 }}>
                  {filteredCases.length.toLocaleString()} 件{query ? `（「${query}」で絞り込み）` : ""} ／ 全{(appData.meta?.cases || 0).toLocaleString()}件から検索
                  <span style={{ marginLeft: 8, color: "#94a3b8" }}>上部の検索窓に事件名・事件番号を入力できます</span>
                </div>

                <div style={{ display: "grid", gap: 10 }}>
                  {filteredCases.slice(0, casePage * CASE_PAGE).map(c => (
                    <CaseCard key={c.id} c={c} onClick={openCase} />
                  ))}
                </div>
                {filteredCases.length === 0 && (
                  <div style={{ background: "white", borderRadius: 12, padding: "32px 20px", textAlign: "center", color: "#94a3b8", fontSize: 13, border: "1px solid #e2e8f0" }}>
                    条件に一致する判例は見つかりませんでした
                  </div>
                )}
                {filteredCases.length > casePage * CASE_PAGE && (
                  <button onClick={() => setCasePage(p => p + 1)} style={{ marginTop: 14, width: "100%", padding: "12px", borderRadius: 10, border: "1px solid #cbd5e1", background: "white", color: "#0f172a", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                    さらに表示（残り {(filteredCases.length - casePage * CASE_PAGE).toLocaleString()} 件）
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* 分野マトリクスタブ */}
        {tab === "matrix" && (
          <DissentMatrix onJudge={openJudge} appData={appData} judges={liveJudges} />
        )}

        <AdSlot slot={ENV.VITE_ADSENSE_SLOT_BOTTOM || ""} />

        <div style={{ marginTop: 40, padding: "16px 0", borderTop: "1px solid #e2e8f0", fontSize: 11, color: "#94a3b8", lineHeight: 1.9 }}>
          <p style={{ margin: 0, color: "#64748b" }}>本サイトは非公式の個人開発サービスで、裁判所・最高裁判所とは一切関係ありません。</p>
          <p style={{ margin: 0 }}>掲載情報・AI要約の正確性・網羅性は保証しません（法的助言ではありません）。正確な内容は判決全文をご確認ください。</p>
          <p style={{ margin: 0 }}>データ出典: 最高裁判所ウェブサイト (courts.go.jp)。判決・決定等は著作権の対象外（著作権法13条）。全文は出典元へのリンクで参照しています。</p>
          <p style={{ margin: "8px 0 0", display: "flex", gap: 14, flexWrap: "wrap" }}>
            <span onClick={() => setInfoOpen(true)} role="button" tabIndex={0} onKeyDown={keyActivate(() => setInfoOpen(true))} style={{ color: "#0891b2", cursor: "pointer" }}>このサイトについて</span>
            <a href={PRIVACY_URL} style={{ color: "#0891b2", textDecoration: "none" }}>プライバシーポリシー</a>
            <a href={CONTACT_HREF} {...(CONTACT_IS_FORM ? { target: "_blank", rel: "noopener" } : {})} style={{ color: "#0891b2", textDecoration: "none" }}>お問い合わせ・削除依頼</a>
          </p>
          <p style={{ margin: "8px 0 0" }}>※ 掲載情報は {new Date().getFullYear()}年時点のものです ・ UI {APP_VERSION}</p>
        </div>
      </div>

      {infoOpen && <InfoModal onClose={() => setInfoOpen(false)} />}

      {/* 上に戻るボタン */}
      {showTop && (
        <button
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="上に戻る"
          style={{
            position: "fixed", right: 20, bottom: 24, zIndex: 60,
            width: 48, height: 48, borderRadius: "50%",
            border: "none", cursor: "pointer",
            background: "#0f172a", color: "white",
            boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
            fontSize: 20, display: "flex", alignItems: "center", justifyContent: "center",
            transition: "opacity 0.2s",
          }}
        >↑</button>
      )}
    </div>
  );
}
