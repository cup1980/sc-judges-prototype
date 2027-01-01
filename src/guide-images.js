// 挿絵を用意した解説だけを登録。初回HTMLとアプリで共用する。
const illustrations = new Map([
  ["furikaeri-bbs", "アルミホイールを積んで海を渡る貨物船"],
  ["furikaeri-ink-cartridge", "上の穴からインクのしずくを入れ直すカートリッジと、それを囲む2本の矢印"],
  ["furikaeri-chuko-game", "値札の下がった棚に並ぶゲームソフトとディスク、手前に置かれたコントローラー"],
  ["furikaeri-dwango-fc2", "コメントが流れる動画の画面と、海の向こうに並ぶサーバー"],
  ["furikaeri-kilby", "半導体のチップの上で左右に裂けた特許の証書"],
  ["furikaeri-shokumu-hatsumei", "光る電球をはさんで、会社のビルと積み上がった硬貨、小さな封筒と3枚の硬貨"],
  ["furikaeri-parody-montage", "湖の写真に大きな金魚の切り抜きを重ねたコラージュと、はさみ"],
  ["furikaeri-hinocho", "写真のフィルムが山道に変わり、脇に手提げ金庫が置かれている"],
  ["furikaeri-nhk-jushinryo", "テレビの前に置かれた未署名の契約書とペン"],
  ["furikaeri-sonzokusatsu", "左右の皿に厚さの違う本が載って傾いた天秤"],
  ["furikaeri-winny", "パソコンの間を行き交うファイル"],
  ["furikaeri-horikoshi-setagaya", "二つの郵便受けに似た紙面のビラが入っている"],
  ["furikaeri-toden-kyosei-kiso", "海岸沿いの発電所と重なる波"],
  ["furikaeri-sunagawa", "フェンス越しに見える飛行場と管制塔"],
  ["furikaeri-hakamada", "折り畳んだ衣類とひもで束ねた記録"],
  ["furikaeri-coinhive", "ウェブページの裏にのぞく半導体とコイン"],
  ["furikaeri-wakayama-curry", "ふたをした大鍋と夏祭りの提灯"],
  ["furikaeri-manin-densha", "通勤電車の車内に並ぶつり革"],
  ["furikaeri-hikari", "卓上カレンダーと法令集"],
  ["furikaeri-toden-ol", "扉の向こうに広がる街と手前の書類"],
  ["furikaeri-dna-fushi", "DNAの二重らせんと親子関係を表す書類"],
  ["furikaeri-nabari", "ぶどう酒の瓶と外れた王冠、空のグラス"],
  ["yomu-fufu-bessei-2021", "二人の名札が並び、両方の四角に印が付いた届出用紙と、2本の判子、重なる二つの指輪"],
  ["yomu-taihoreki-sakujo", "検索画面を拡大する虫眼鏡と紙片に変わる投稿"],
]);

export function guideImage(slug) {
  const alt = illustrations.get(slug);
  if (!alt) return null;
  const base = `/images/guide/${slug}`;
  const thumb = base + "-640.jpg";
  const src = base + "-1440.jpg";
  return { alt, thumb, src, srcSet: `${thumb} 640w, ${src} 1440w`, sizes: "(max-width: 680px) 92vw, 640px" };
}
