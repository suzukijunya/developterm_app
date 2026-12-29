// デュエルのモンスターの姿(3Dモデル)。
// ガレージで GLB(meshy.ai などで作った3Dモデル)を読み込むと、その場で1枚の絵(透明な背景のPNG)に焼いて端末に保存する。
// デュエルの盤面・カードはその絵を使うだけなので、three.js も3D描画もいらない(電池と速さのため)。
// GLB と絵は IndexedDB(cycling_garage / photos)に置き、同期しない。向きの設定(Store.garage.monsters)だけ同期する。

const MonsterArt = (() => {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // モデルを割り当てられるモンスター(レースデュエルの相棒・共通)。prompt は meshy.ai などで作るときの例
  // por: ガレージのカードに出す3Dの姿の絵(assets/mons/<por>.webp)。レース・シティデュエルが組み立てる3Dのモンスターを撮ったもの
  //   (姿を変えたら撮り直す。street.html で window.MonPortrait({ name, icon, lv, attr }, "you") が同じ絵を返す。名前が変わった2体は old の名前で撮る)
  // old: 前の名前(シティデュエルのカードは、まだこの名前)。ほかのゲームの言葉を名前から外した
  const SLOTS = [
    { id: "ゼニス・ヴェロ・フェニックス", icon: "☄️", note: "伝説 Lv12", por: "zenith-phoenix", prompt: "a colossal legendary phoenix of white-hot flame and carbon armor plates, four layered wings with glowing spoke-like ribs, spinning fiery wheel halo, long streamer tail feathers, game monster, full body" },
    { id: "ヘリオス・サミット・ドラゴン", icon: "🌄", note: "伝説 Lv12", por: "helios-dragon", prompt: "a colossal legendary golden sun dragon with mountain-peak crystal crown, layered gold and white armor, four huge glowing wings, sun disc halo with rays behind the head, contour-line glowing patterns, game monster, full body" },
    { id: "ボルテックス・スプリント・ライノ", icon: "🦏", note: "Lv10", por: "vortex-rhino", prompt: "a huge armored lightning rhinoceros charging, heavy plated hide, giant glowing horn, electric arcs, spinning wheel-like rings on the legs, game monster, full body" },
    { id: "クロノ・トライアル・ゼファー", icon: "⏱️", note: "Lv9", por: "chrono-zephyr", prompt: "a sleek aerodynamic time-trial knight with a teardrop aero helmet, disc-wheel shield, clock-face halo with moving hands, long aero lance, silver and cyan, game monster, full body" },
    { id: "ミッドナイト・ランタン・レイス", icon: "🏮", note: "Lv8", por: "lantern-wraith", prompt: "a hooded night wraith in tattered reflective cloak carrying a huge glowing bicycle headlamp lantern, red tail-light eye, floating, game monster, full body" },
    { id: "グランピーク・ギガス", icon: "🏔️", note: "Lv8", por: "granpeak-gigas", prompt: "a giant mountain golem with snowy peaks on its shoulders and head, a glowing hairpin road spiraling around its rocky body, summit beacon, game monster, full body" },
    { id: "スプロケット・エンペラー", icon: "👑", note: "Lv9", por: "sprocket-emperor", prompt: "a majestic emperor knight in gold gear-plated armor, giant rotating cogwheel halo behind the back, crown of sprocket teeth, long red cape, greatsword, game monster, full body" },
    { id: "ソニック・ストリーム・ドラゴン", icon: "🐲", note: "エース Lv10", por: "sonic-stream-dragon", prompt: "a sleek white and gold mechanical dragon with glowing blue wings, made of carbon fiber bicycle parts, heroic pose, game monster, full body" },
    { id: "ストリーム・ドラゴン", icon: "🐲", note: "Lv8", por: "stream-dragon", prompt: "a streamlined silver mechanical dragon with wind-shaped wings, bicycle chain details, game monster, full body" },
    { id: "ホライズン・ウォリアー", icon: "⚔️", note: "Lv7", por: "horizon-warrior", prompt: "an armored knight warrior with a long lance, cycling-themed armor, game monster, full body" },
    { id: "ケイデンス・ナイト", icon: "🛡️", note: "Lv6", por: "cadence-knight", prompt: "a hooded magic knight with a long cape, a huge glowing rune greatsword as tall as the body, floating magic circles, game monster, full body" },
    { id: "リズム・スプリンター", old: "シンクロ・スプリンター", icon: "💫", note: "Lv5", por: "rhythm-sprinter", prompt: "a fast humanoid robot sprinter with glowing green lines, game monster, full body" },
    { id: "カーボン・ドラゴン", icon: "🐉", note: "Lv6", por: "carbon-dragon", prompt: "a black carbon fiber dragon, matte with blue highlights, game monster, full body" },
    { id: "エアロ・ファルコン", icon: "🦅", note: "Lv4", por: "aero-falcon", prompt: "a mechanical falcon with aerodynamic metal wings, game monster" },
    { id: "スポーク・ガーディアン", icon: "🛡️", note: "Lv4", por: "spoke-guardian", prompt: "a guardian golem holding a large spoked wheel as a shield, game monster, full body" },
    { id: "スプロケット・パラディン", icon: "🔩", note: "Lv5", por: "sprocket-paladin", prompt: "a heavily armored paladin made of bronze gears and chainrings, large cogwheel shield, crank-arm war hammer, game monster, full body" },
    { id: "スプロケット・ナイト", icon: "⚙️", note: "Lv3", por: "sprocket-knight", prompt: "a small knight made of gears and sprockets, game monster, full body" },
    { id: "ケイデンス・メトロン", old: "ケイデンス・シンクロン", icon: "🎵", note: "Lv3", por: "cadence-metron", prompt: "a small cute robot with a metronome head, glowing green, game monster" },
    { id: "チェーン・ウルフ", icon: "🐺", note: "Lv2", por: "chain-wolf", prompt: "a wolf made of bicycle chains and metal plates, game monster, full body" },
    { id: "ドラフティング・ラビット", icon: "🐇", note: "Lv2", por: "drafting-rabbit", prompt: "a cute aerodynamic rabbit with a cycling helmet, game monster" },
    { id: "*you", icon: "🙂", note: "自分のモンスター(上で決めていないもの全部)", prompt: "" },
    { id: "*opp", icon: "😈", note: "相手のモンスター(全部)", prompt: "a dark menacing mechanical monster with red glowing eyes, game monster, full body" },
  ];
  // シティデュエルのカードの数字とテキスト(バトルのカードと同じ値)。レースの相棒としての文は、下の PARTNER
  const CARD = {
    // 伝説(デッキに入らない。走りとデュエルの条件がそろうと1ライドに1度だけ現れる)
    "ゼニス・ヴェロ・フェニックス": { lv: 12, atk: 4500, kind: "legend", attr: "炎", type: "鳥獣族/レジェンド", text: "【条件】このライドで8km以上・スプリント(220mを平均27km/h以上)4回・LPが相手より少ない。場のシンクロ1体からバトンを受けて現れる(1ライド1度)。召喚すると相手の伏せカードを全部破壊。攻撃した後、相手に1000ダメージ。" },
    "ヘリオス・サミット・ドラゴン": { lv: 12, atk: 4000, kind: "legend", attr: "光", type: "ドラゴン族/レジェンド", text: "【条件】このライドで100m以上登る・墓地のモンスター5体以上。場のLv8以上1体からバトンを受けて現れる(1ライド1度)。召喚すると相手のモンスターを全部破壊。1ターンに1度、戦闘では破壊されない。" },
    // 高レベル(SPCに加えて、自分の場のモンスターを墓地へ送る「バトン」が要る)
    "ボルテックス・スプリント・ライノ": { lv: 10, atk: 3200, kind: "effect", attr: "地", type: "獣族/効果", text: "SPC10以上・バトン2体で召喚。召喚すると、相手の攻撃力1800以下のモンスターを全部破壊する。" },
    "クロノ・トライアル・ゼファー": { lv: 9, atk: 2900, kind: "effect", attr: "風", type: "機械族/効果", text: "SPC9以上・バトン2体で召喚。前の区間をゴーストより速く走っていたら、1ターンに2回攻撃できる。" },
    "ミッドナイト・ランタン・レイス": { lv: 8, atk: 2500, kind: "effect", attr: "闇", type: "アンデット族/効果", text: "SPC7以上・バトン1体で召喚。召喚すると、相手のモンスター全部の攻撃力-400。夜(18時〜翌5時)に走っているあいだ攻撃力+600。" },
    "グランピーク・ギガス": { lv: 8, atk: 2500, kind: "effect", attr: "地", type: "岩石族/効果", text: "SPC7以上・バトン1体で召喚。このライドで登った高さ10mごとに攻撃力+100(最大+1000)。1ターンに1度、戦闘では破壊されない。" },
    "スプロケット・エンペラー": { lv: 9, atk: 3200, kind: "synchro", attr: "地", type: "機械族/シンクロ", text: "チューナー+チューナー以外のモンスター。シンクロ召喚すると、相手のいちばん強いモンスターを破壊する。1ターンに1度、戦闘では破壊されない。" },
    "ソニック・ストリーム・ドラゴン": { lv: 10, atk: 3500, kind: "ace", attr: "光", type: "ドラゴン族/エース", text: "運命のドローで呼ばれる。相手のいちばん強いモンスターを破壊して現れる。攻撃した後、相手に500ダメージ。" },
    "ストリーム・ドラゴン": { lv: 8, atk: 3000, kind: "synchro", attr: "風", type: "ドラゴン族/シンクロ", text: "チューナー+チューナー以外のモンスター。攻撃した後、相手に500ダメージ。" },
    "ホライズン・ウォリアー": { lv: 7, atk: 2700, kind: "synchro", attr: "風", type: "戦士族/シンクロ", text: "チューナー+チューナー以外のモンスター。地平の彼方から駆けつける戦士。" },
    "ケイデンス・ナイト": { lv: 6, atk: 2500, kind: "synchro", attr: "風", type: "戦士族/シンクロ", text: "チューナー+チューナー以外のモンスター。回転のリズムを剣に宿す魔法騎士。1ターンに1度、戦闘では破壊されない。" },
    "シンクロ・スプリンター": { lv: 5, atk: 2300, kind: "synchro", attr: "風", type: "機械族/シンクロ", text: "チューナー+チューナー以外のモンスター。シンクロ召喚すると1枚ドロー。" },
    "カーボン・ドラゴン": { lv: 6, atk: 2400, kind: "effect", attr: "風", type: "ドラゴン族/効果", text: "スピードカウンターが5以上なら召喚できる。" },
    "エアロ・ファルコン": { lv: 4, atk: 1800, kind: "normal", attr: "風", type: "鳥獣族", text: "空気を切り裂く翼。向かい風の中でも速度を落とさない。" },
    "スポーク・ガーディアン": { lv: 4, atk: 1600, kind: "effect", attr: "地", type: "岩石族/効果", text: "1ターンに1度、戦闘では破壊されない。" },
    "スプロケット・パラディン": { lv: 5, atk: 2100, kind: "effect", attr: "地", type: "機械族/効果", text: "スピードカウンターが3以上なら召喚できる。歯車の盾で守り、攻撃されたとき攻撃力が500上がる。" },
    "スプロケット・ナイト": { lv: 3, atk: 1300, kind: "normal", attr: "地", type: "機械族", text: "歯車の騎士。チューナーと組んでシンクロ召喚につなげる。" },
    "ケイデンス・シンクロン": { lv: 3, atk: 1000, kind: "tuner", attr: "光", type: "機械族/チューナー", text: "召喚すると、手札のレベル3以下のモンスター1体を特殊召喚する。" },
    "チェーン・ウルフ": { lv: 2, atk: 800, kind: "tuner", attr: "地", type: "獣族/チューナー", text: "召喚すると、スピードカウンターが1つ増える。" },
    "ドラフティング・ラビット": { lv: 2, atk: 600, kind: "effect", attr: "風", type: "獣族/効果", text: "召喚すると1枚ドロー。" },
  };
  // 前の名前 → 今の名前(シティデュエルのカードは前の名前のまま)
  const OLD = {};
  for (const sl of SLOTS) if (sl.old) OLD[sl.old] = sl.id;
  const idOf = (name) => OLD[name] || name;
  // 今の名前でも、カードの数字・属性・種族を引けるように
  for (const [o, n] of Object.entries(OLD)) if (CARD[o] && !CARD[n]) CARD[n] = CARD[o];
  for (const sl of SLOTS) if (CARD[sl.id]) sl.card = CARD[sl.id];

  // ---------- レースデュエルの相棒(ガレージのカードに出す) ----------
  // 自転車の上を飛んでついてきて、近くの選手を攻撃する。「気合い」がたまると呼べる。Lv8以上は、いまの相棒から「バトンタッチ」して呼ぶ
  // 技は、レースの走り(追い抜き・ドリフト・スリップストリーム・上り・夜)と、しるし(💧🔥🌀🎈🍃⚡🪨)に結びつける。言葉はこのアプリのオリジナル
  // kind: カードの枠(effect / ace / legend)。文は短く(カードに収まるように)
  const PARTNER = {
    "ゼニス・ヴェロ・フェニックス": { kind: "legend", type: "鳥/伝説", text: "後ろから3人抜くと現れる(1レースに1度)。前にいる全員に🔥を付ける。" },
    "ヘリオス・サミット・ドラゴン": { kind: "legend", type: "竜/伝説", text: "このレースで100m登ると現れる(1レースに1度)。相手の相棒を全部砕く。" },
    "ボルテックス・スプリント・ライノ": { kind: "effect", type: "獣/バトンタッチ", text: "呼ぶと前へ突進。弱い相棒を全部砕き、当たった人に⚡を付ける。" },
    "クロノ・トライアル・ゼファー": { kind: "effect", type: "機械/バトンタッチ", text: "追い抜くたびに、抜いた人を攻撃する。" },
    "ミッドナイト・ランタン・レイス": { kind: "effect", type: "霊/バトンタッチ", text: "後ろの選手をまぶしくする。夜は強くなる。" },
    "グランピーク・ギガス": { kind: "effect", type: "岩/バトンタッチ", text: "上りで強くなる。後ろに石を落として🪨を付ける。" },
    "スプロケット・エンペラー": { kind: "effect", type: "機械/バトンタッチ", text: "呼ぶと、相手のいちばん強い相棒を砕く。1度だけ砕かれない。" },
    "ソニック・ストリーム・ドラゴン": { kind: "ace", type: "竜/エース", text: "最下位のときだけ引ける。前を走る相棒を砕いて現れる。" },
    "ストリーム・ドラゴン": { kind: "effect", type: "竜/バトンタッチ", text: "スリップストリームの中から、前の人へ🍃のブレス。" },
    "ホライズン・ウォリアー": { kind: "effect", type: "騎士/相棒", text: "押し合いに勝つと、追い打ちで槍を突く。" },
    "ケイデンス・ナイト": { kind: "effect", type: "騎士/相棒", text: "こぎ続けるほど剣が光って強くなる。1度だけ砕かれない。" },
    "リズム・スプリンター": { kind: "effect", type: "機械/相棒", text: "スプリント中に呼ぶと、カードを1枚引く。" },
    "カーボン・ドラゴン": { kind: "effect", type: "竜/相棒", text: "前にいる全員にブレス。" },
    "エアロ・ファルコン": { kind: "effect", type: "鳥/相棒", text: "ドリフトの出口で、遠くまで急降下する。" },
    "スポーク・ガーディアン": { kind: "effect", type: "岩/相棒", text: "投げられた物を1つ、つかんで止める。" },
    "スプロケット・パラディン": { kind: "effect", type: "機械/相棒", text: "攻撃されると盾で受けて、パワー+500。" },
    "スプロケット・ナイト": { kind: "effect", type: "機械/相棒", text: "ほかの攻撃に続けて斬る(続けて当てた数+1)。" },
    "ケイデンス・メトロン": { kind: "effect", type: "機械/相棒", text: "同じリズムでこぐと、気合いが早くたまる。" },
    "チェーン・ウルフ": { kind: "effect", type: "獣/相棒", text: "3人以上の列にいると強くなる。" },
    "ドラフティング・ラビット": { kind: "effect", type: "獣/相棒", text: "スリップストリームに入ると、カードを1枚引く。" },
  };
  for (const sl of SLOTS) if (PARTNER[sl.id]) sl.partner = PARTNER[sl.id];
  // ガレージのカードに出す、3Dの姿の絵(なければ null)
  const por = (id) => {
    const sl = SLOTS.find((x) => x.id === id);
    return sl && sl.por ? "assets/mons/" + sl.por + ".webp" : null;
  };
  const urls = {};
  let loading = null;

  function db() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("no indexedDB"));
      const req = indexedDB.open("cycling_garage", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("photos");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function get(key) {
    const d = await db();
    return new Promise((resolve) => {
      const req = d.transaction("photos").objectStore("photos").get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }
  async function put(key, blob) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction("photos", "readwrite");
      if (blob == null) tx.objectStore("photos").delete(key);
      else tx.objectStore("photos").put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  const meta = () => (typeof Store !== "undefined" && Store.garage && Store.garage.monsters) || {};

  // 保存してある絵を読み込む(アプリの起動時に1回)
  function load() {
    if (loading) return loading;
    loading = (async () => {
      for (const id of Object.keys(meta())) {
        try {
          const b = await get("monimg:" + id);
          if (b) urls[id] = URL.createObjectURL(b);
        } catch (e) {
          // 読めなければ絵文字のまま
        }
      }
      // 前の名前で登録してあった絵は、今の名前でも使う
      for (const [o, n] of Object.entries(OLD)) if (urls[o] && !urls[n]) urls[n] = urls[o];
    })();
    return loading;
  }
  function setUrl(id, blob) {
    if (urls[id]) URL.revokeObjectURL(urls[id]);
    if (blob) urls[id] = URL.createObjectURL(blob);
    else delete urls[id];
  }
  // モンスターの絵のURL(なければ null)。side: そのモンスターを出した側
  function src(m, side) {
    if (!m) return null;
    return urls[idOf(m.name)] || urls[m.name] || urls["*" + (side || "you")] || null;
  }
  // 絵があれば <img>、なければ絵文字
  function icon(m, side, cls = "") {
    const u = src(m, side);
    return u ? `<img class="mart ${cls}" src="${u}" alt="${esc(m.name)}" draggable="false" />` : `<span class="memo ${cls}">${m.icon || "❔"}</span>`;
  }

  // ---------- ガレージ: GLB を絵に焼く(three.js と GLTFLoader があるページだけ) ----------
  // tf: { rotY(ラジアン), flip(上下さかさま) }
  async function render(buffer, tf = {}) {
    const THREE = window.THREE;
    if (!THREE || !window.GLTFLoader) throw new Error("3D表示が使えないページです");
    const gltf = await new Promise((res, rej) => new window.GLTFLoader().parse(buffer, "", res, (e) => rej(e || new Error("読み込めませんでした"))));
    const model = gltf.scene;
    model.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        m.side = THREE.DoubleSide;
        if (m.metalness != null) m.metalness = Math.min(m.metalness, 0.35); // 環境マップなしでも暗くならないように
        if (m.roughness != null) m.roughness = Math.max(m.roughness, 0.35);
      }
    });
    // 向き → 大きさを1にそろえ、足元を床に、中心を真ん中に
    const turn = new THREE.Group();
    turn.add(model);
    turn.rotation.set(tf.flip ? Math.PI : 0, (tf.rotY || 0) - 0.55, 0); // 少し斜めから(3/4ビュー)
    const holder = new THREE.Group();
    holder.add(turn);
    holder.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    const k = 1 / Math.max(size.x, size.y, size.z, 1e-6);
    holder.scale.setScalar(k);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const h = box.max.y;
    const scene = new THREE.Scene();
    scene.add(holder);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(-1.5, 2.5, 2.5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fd8ff, 1.2);
    rim.position.set(2, 1.5, -2.5);
    scene.add(rim);
    const W = 512;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(W, W, false);
    renderer.setClearColor(0x000000, 0);
    if ("outputEncoding" in renderer) renderer.outputEncoding = THREE.sRGBEncoding;
    // 少し下から見上げる(強そうに見える)
    const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dist = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(15))) * 1.02;
    cam.position.set(0, h * 0.25, dist);
    cam.lookAt(0, h * 0.5, 0);
    renderer.render(scene, cam);
    const blob = await new Promise((res) => renderer.domElement.toBlob(res, "image/png"));
    renderer.dispose();
    if (renderer.forceContextLoss) renderer.forceContextLoss();
    model.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          for (const t of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"]) if (m[t]) m[t].dispose();
          m.dispose();
        }
      }
    });
    return blob;
  }

  // GLB を保存して絵を作る。戻り値: 作った絵(Blob)
  async function assign(id, file, tf) {
    const buf = await file.arrayBuffer();
    const img = await render(buf, tf);
    await put("mon:" + id, file);
    await put("monimg:" + id, img);
    setUrl(id, img);
    return img;
  }
  // 向きを変えて、保存してあるGLBから絵を作り直す
  async function rerender(id, tf) {
    const glb = await get("mon:" + id);
    if (!glb) throw new Error("この端末にモデルのファイルがありません");
    const img = await render(await glb.arrayBuffer(), tf);
    await put("monimg:" + id, img);
    setUrl(id, img);
    return img;
  }
  async function remove(id) {
    await put("mon:" + id, null);
    await put("monimg:" + id, null);
    setUrl(id, null);
  }
  // 3Dモデル(GLB)そのもの。シティデュエルで浮かせて使う。{ buf, tf } か null
  async function glb(m, side) {
    for (const id of [m && idOf(m.name), m && m.name, "*" + (side || "you")]) {
      if (!id) continue;
      try {
        const b = await get("mon:" + id);
        if (b) return { buf: await b.arrayBuffer(), tf: meta()[id] || {} };
      } catch (e) {}
    }
    return null;
  }
  const has = (id) => !!urls[id];
  const url = (id) => urls[id] || null;

  return { SLOTS, CARD, PARTNER, por, idOf, load, src, icon, assign, rerender, remove, has, url, glb };
})();

if (typeof module !== "undefined") module.exports = MonsterArt;
