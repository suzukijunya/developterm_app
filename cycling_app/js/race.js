// シティデュエルの「レース」モード(ロードバイクで自分で操作して競う。このアプリのオリジナルのルールと見た目)。
// - ハンドル: ←→ / A・D / 画面の ◀ ▶ / ゲームパッドの左スティックで、車道の中を左右に動く。角は道に沿って自動で曲がる
// - ほかの選手6人 + ライバル + 自分 = 8人で順位を争う。抜いたら抜き去りの演出(js/overtake.js の Overtake.pass)
// - 道の上に浮かぶ「ボトルカプセル」(光るボトルの形・中で歯車が回る)を取ると、アイテムを1つ持てる(E / Enter / アイテムボタン)
// - 路面の「ブーストレーン」(光る矢じるしの帯)を通るとダッシュ。すぐ後ろについて走る(スリップストリーム)と、ためて飛び出せる
// - 車・人にぶつかると、速さが落ちてふらつく(止まらない)
// city.js からは: Race.start(ctx, on) / Race.step(dt)(走りの計算1回ごと) / Race.accel(s, dt)(自分の加速 m/s²) /
//   Race.side() / Race.rivalSide() / Race.frame(real, p)(カメラを決めたあと・描く前) / Race.result()(ゴールの順位表 HTML)
// 毎コマ新しい物を作らない(使い回す)。音は「BGM・効果音」がオンのときだけ、共有の AudioContext で鳴らす。

const Race = (() => {
  let C = null; // city.js から渡される道具(ゲッター)
  let on = false;
  const N_AI = 6;
  const AI_DEF = [
    { name: "アオイ", acc: 0xffffff, frame: 0x0b6f64, kit: 0x18c6b0, css: "#18c6b0", skill: 1.17 },
    { name: "ツムギ", acc: 0xffd23d, frame: 0x2a1840, kit: 0xb34dff, css: "#b34dff", skill: 1.09 },
    { name: "コマチ", acc: 0x1c1c1c, frame: 0x1c1c1c, kit: 0xffd23d, css: "#ffd23d", skill: 1.13 },
    { name: "ミナト", acc: 0xff5a5a, frame: 0xdfe8ff, kit: 0x2f7bff, css: "#2f7bff", skill: 1.05 },
    { name: "カエデ", acc: 0x2a2a2a, frame: 0x3a2214, kit: 0xff6a3d, css: "#ff6a3d", skill: 1.21 },
    { name: "ソラ", acc: 0xffffff, frame: 0x173a1e, kit: 0x9be03a, css: "#9be03a", skill: 1.01 },
  ];
  // アイテム(名前・説明・アイコンはこのアプリのオリジナル)
  const SVG = (d) => `<svg viewBox="0 0 32 32" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ITEMS = {
    wind: { name: "追い風", note: "3秒ダッシュ", col: "#7fe0ff", ic: SVG('<path d="M4 11h14a4 4 0 1 0-4-4"/><path d="M4 17h20a4 4 0 1 1-4 4"/><path d="M4 23h9"/>') },
    gel: { name: "エナジージェル", note: "スタミナ満タン+小ダッシュ", col: "#ffb84d", ic: SVG('<path d="M11 4h10l-1 4v15a5 5 0 0 1-8 0V8z"/><path d="M13 14h6M13 18h6"/>') },
    draft: { name: "スリップストリーム", note: "前の選手へ吸い寄せ→飛び出し", col: "#c58bff", ic: SVG('<path d="M5 9l7 7-7 7"/><path d="M14 9l7 7-7 7"/><circle cx="26" cy="16" r="2.5"/>') },
    splash: { name: "水しぶきボトル", note: "前の選手に投げる(ふらつく)", col: "#4dc3ff", ic: SVG('<path d="M13 3h6v4l2 3v17a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2V10l2-3z"/><path d="M11 15h10"/><path d="M26 8l2-2M27 13h3M4 8L2 6M5 13H2"/>') },
    cone: { name: "紙吹雪コーン", note: "後ろに置く(当たると減速)", col: "#ff5fa8", ic: SVG('<path d="M16 4l8 22H8z"/><path d="M10.5 19h11M13 12h6"/><path d="M4 27h24"/>') },
    vest: { name: "ウインドベスト", note: "1回だけ攻撃・衝突を防ぐ", col: "#7dffb0", ic: SVG('<path d="M11 4l5 5 5-5 6 4-2 8v12H7V16L5 8z"/><path d="M16 9v19"/>') },
  };
  const KEYS = Object.keys(ITEMS);

  // ---------- 状態 ----------
  let R = []; // 走る人: [0]=自分, [1]=ライバル, [2..]=ほかの選手
  let rows = [], pads = [], cones = [], shots = [];
  let rollT = 0, rollPick = null, rollIx = 0;
  let input = { l: 0, r: 0, tl: 0, tr: 0, gx: 0, lastT: -99 };
  let draftT = 0, draftCD = 0, draftOn = false, padFlash = 0, hitFlash = 0, kickFov = 0, passCD = 0, bumpCD = 0;
  let rank = 8, rankShown = 0, hudT = 0, started = false, lastRank = 8;
  // スタート: cdT = GO までの秒(4→0)。GO のあと0.3秒以内に こぐ を押し始めるとスタートダッシュ
  let cdT = 0, goAt = null, pedPrev = false, pedAt = null, grid = [0, 0], shakeT = 0, arch = null;
  let seed = 7, rig = null; // rig: 試験用に、次のルーレットの結果を決めておく
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // 3Dの物(作るのは start のときだけ)
  let G = null;

  function mkRacer(kind, name, css) {
    return { kind, name, css, along: 0, v: 0, side: 0, sideV: 0, tSide: 0, base: 0.2, lineT: 0, lo: -0.55, hi: 2.4, item: null, useT: 0, shieldT: 0, wobT: 0, boostT: 0, magT: 0, mag: null, done: false, ft: 0, b: null, cvT: 0, cv: 99, dodgeT: 0, dodge: 0, carNear: false, lean: 0, skill: 1, armA: false, armB: false, prevRel: null, shadow: true, vis: true, ix: 0 };
  }
  const isMe = (r) => r.kind === "me";
  const sfxOn = () => !!(C && C.$("ct-bgm") && C.$("ct-bgm").checked);

  // ---------- 始める ----------
  function start(ctx, want) {
    C = ctx;
    cleanup();
    on = !!want;
    const hud = C.$("ct-hud");
    if (hud) hud.classList.toggle("rc-on", on);
    if (!on) return;
    seed = 7 + Math.floor(Math.random() * 1e5);
    const s = C.sim;
    R = [mkRacer("me", "YOU", "#ff8a1f"), mkRacer("rival", (C.foeName && C.foeName()) || "ライバル", "#ff4455")];
    R[1].side = 1.1;
    R[0].side = 0.15;
    for (let i = 0; i < N_AI; i++) {
      const d = AI_DEF[i], r = mkRacer("ai", d.name, d.css);
      r.skill = d.skill;
      r.ix = i;
      // スタート: 2列のスタートの列(自分とライバルはいちばん後ろの列。抜いていく楽しさ)
      r.along = 4 + 4 * (2 - Math.floor(i / 2));
      r.side = i % 2 ? 1.3 : 0.15;
      r.tSide = r.side;
      r.base = rnd() * 0.5;
      r.b = C.makeBiker(d.frame, d.kit);
      kit(r.b, d);
      mergeStatic(r.b);
      r.tag = C.nameTag(d.name, d.css);
      r.b.g.add(r.tag);
      r.b.g.traverse((o) => o.isMesh && (o.castShadow = true));
      C.scene.add(r.b.g);
      R.push(r);
    }
    rank = R.length;
    layout();
    build3D();
    buildHud();
    started = false;
  }
  // ジャージの柄(胸と腰の2本の帯・肩の色)とヘルメットの色を、選手ごとに(このアプリのオリジナルの柄。ロゴは描かない)
  function kit(b, d) {
    const THREE = C.THREE;
    const accM = new THREE.MeshStandardMaterial({ color: d.acc, roughness: 0.5, metalness: 0.1 });
    const kitM = new THREE.MeshStandardMaterial({ color: d.kit, roughness: 0.35, metalness: 0.25 });
    const A = new THREE.Vector3(-0.16, 0.98, 0), B = new THREE.Vector3(0.3, 1.33, 0), ax = B.clone().sub(A), L = ax.length();
    ax.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), ax);
    for (const [u, h, m] of [[0.42, 0.07, accM], [0.58, 0.035, accM], [0.12, 0.09, kitM]]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.126, 0.126, h, 14, 1, true), m);
      band.position.copy(A).addScaledVector(ax, L * u);
      band.quaternion.copy(q);
      band.scale.z = 1.26;
      b.g.add(band);
    }
    // ヘルメット: 選手の色の殻に、まん中の1本線
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.121, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42), kitM);
    shell.position.set(0.39, 1.495, 0);
    shell.scale.set(1.26, 1, 1);
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.124, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), accM);
    stripe.position.copy(shell.position);
    stripe.scale.set(1.27, 1, 0.22);
    b.g.add(shell, stripe);
  }
  // 乗り手の形(約55個の部品)のうち、こぐ動きで動かない部品を、同じ材質ごとに1つにまとめる(描く命令を約55→約17に)。
  // 動く部品は、pose を1回動かして位置が変わったもので見分ける(脚・クランク)。車輪は回るので、車輪ごとにまとめる
  function mergeStatic(b) {
    const THREE = C.THREE;
    const snap = (o) => o.position.toArray().concat(o.quaternion.toArray(), o.scale.toArray()).join(",");
    const before = new Map();
    b.g.traverse((o) => o.isMesh && before.set(o, snap(o)));
    b.pose(0.9, 0);
    b.pose(-0.9, 0);
    b.pose(0.4, 0);
    const groups = new Map(); // parent → material → [mesh]
    for (const [o, sg] of before) {
      if (snap(o) !== sg) continue; // 動いた
      const par = o.parent;
      if (!groups.has(par)) groups.set(par, new Map());
      const gm = groups.get(par);
      if (!gm.has(o.material)) gm.set(o.material, []);
      gm.get(o.material).push(o);
    }
    for (const [par, gm] of groups)
      for (const [mat, list] of gm) {
        if (list.length < 2) continue;
        const pos = [], nor = [];
        for (const o of list) {
          o.updateMatrix();
          const gg = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrix);
          const pa = gg.attributes.position.array, na = gg.attributes.normal.array;
          for (let i = 0; i < pa.length; i++) pos.push(pa[i]), nor.push(na[i]);
          gg.dispose();
          par.remove(o);
          o.geometry.dispose();
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
        par.add(new THREE.Mesh(geo, mat));
      }
  }
  function cleanup() {
    for (const r of R) if (r.b && r.b.g.parent) r.b.g.parent.remove(r.b.g);
    R = [];
    if (G && G.root && G.root.parent) G.root.parent.remove(G.root);
    G = null;
    rows = [];
    pads = [];
    cones = [];
    shots = [];
    rollT = 0;
    rollPick = null;
    draftT = 0;
    for (const id of ["rc-hud", "rc-prog", "rc-slotw", "rc-list", "rc-gauge", "rc-cd"]) {
      const h = document.getElementById(id);
      if (h) h.remove();
    }
    cdT = 0;
    goAt = null;
    arch = null;
    if (typeof document !== "undefined") document.body.classList.remove("rc");
    const row = document.getElementById("rc-row");
    if (row) row.remove();
  }
  // カプセルの列(300〜500mごと)とブーストレーン(列と列の間に、ときどき)
  function layout() {
    const L = C.routeLen();
    let a = 170;
    let k = 0;
    while (a < L - 120) {
      const n = 3 + (rnd() < 0.5 ? 1 : 0);
      const caps = [];
      for (let i = 0; i < n; i++) caps.push({ u: (i + 0.5) / n, side: 0, until: -1, x: 0, y: 0, z: 0, ok: false });
      rows.push({ along: a, caps, sideT: -99, posT: -99 });
      const next = a + 300 + rnd() * 200;
      if (k % 2 === 0 || rnd() < 0.4) {
        const pa = a + (next - a) * (0.4 + rnd() * 0.2);
        if (pa < L - 80) pads.push({ along: pa, u: rnd(), side: 0, sideT: -99, posT: -99, pts: [0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0, z: 0, yaw: 0 })), hitBy: new Set() });
      }
      a = next;
      k++;
    }
  }
  // 横の範囲: 車道の左端(走る線から左へ0.9m)の少し内側から、右端の少し内側まで。広い道でも7.5mまで
  function lims(r, dt) {
    const q = C.Roads.ride(Math.max(0, r.along)), W = q ? q.W : 4;
    const hi = Math.max(0.5, Math.min(W - 1.5, 7.5));
    r.hi = dt > 0 ? r.hi + (hi - r.hi) * Math.min(1, dt * 2) : hi;
    r.lo = -0.55;
  }
  // 物を置く横の位置(自転車が走る左寄りの範囲: 右端か3.6mの近い方まで)
  function bandSide(along, u) {
    const q = C.Roads.ride(Math.max(0, along)), W = q ? q.W : 4;
    const hi = Math.max(0.5, Math.min(W - 1.5, 3.6)), lo = -0.4;
    return lo + u * (hi - lo);
  }

  // ---------- 3Dの物 ----------
  function build3D() {
    const THREE = C.THREE;
    const root = new THREE.Group();
    root.name = "race";
    // ボトルカプセル: ボトルの形の光る殻(回転体)+中で回る歯車+足もとの光の輪
    const prof = [[0, -0.3], [0.13, -0.3], [0.16, -0.26], [0.16, 0.08], [0.12, 0.17], [0.06, 0.22], [0.06, 0.3], [0, 0.3]].map((p) => new THREE.Vector2(p[0], p[1]));
    const shellG = new THREE.LatheGeometry(prof, 18);
    const shellM = new THREE.MeshStandardMaterial({ color: 0x7ff7e0, emissive: 0x1ab89a, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55, depthWrite: false });
    const gs = new THREE.Shape();
    const TEETH = 8;
    for (let i = 0; i < TEETH * 2; i++) {
      const a0 = (i / (TEETH * 2)) * Math.PI * 2, a1 = ((i + 1) / (TEETH * 2)) * Math.PI * 2, rr = i % 2 ? 0.085 : 0.11;
      if (i === 0) gs.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      else gs.lineTo(Math.cos(a0) * rr, Math.sin(a0) * rr);
      gs.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr);
    }
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.035, 0, Math.PI * 2, true);
    gs.holes.push(hole);
    const gearG = new THREE.ExtrudeGeometry(gs, { depth: 0.03, bevelEnabled: false });
    gearG.translate(0, 0, -0.015);
    const gearM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc83d).convertSRGBToLinear(), toneMapped: false });
    const ringG = new THREE.RingGeometry(0.28, 0.42, 24);
    ringG.rotateX(-Math.PI / 2);
    const ringM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6ff7d8).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const MAXC = 64;
    const shell = new THREE.InstancedMesh(shellG, shellM, MAXC), gear = new THREE.InstancedMesh(gearG, gearM, MAXC), ring = new THREE.InstancedMesh(ringG, ringM, MAXC);
    for (const m of [shell, gear, ring]) (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(m);
    shell.renderOrder = 3;
    // まわりの光(少し大きい殻の裏側を、足し算で光らせる。昼の明るい道でも目立つ)
    const haloM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3fffd2).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.35, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const halo = new THREE.InstancedMesh(shellG, haloM, MAXC);
    (halo.count = 0), (halo.frustumCulled = false), halo.instanceMatrix.setUsage(THREE.DynamicDrawUsage), (halo.renderOrder = 2), root.add(halo);
    // 遠くからでも見える、細い光の柱(ゆらゆら光る)
    const beamG = new THREE.CylinderGeometry(0.06, 0.16, 7, 8, 1, true);
    beamG.translate(0, 3.5, 0);
    const beamM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6ff7d8).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const beam = new THREE.InstancedMesh(beamG, beamM, MAXC);
    (beam.count = 0), (beam.frustumCulled = false), beam.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(beam);
    // ダッシュ中の光の帯(自分の後ろ。足もとと肩の高さの2本)
    const TN = 28, trG = new THREE.BufferGeometry();
    trG.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TN * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    trG.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TN * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const tIdx = [];
    for (const o of [0, TN * 2]) for (let i = 0; i < TN - 1; i++) tIdx.push(o + i * 2, o + i * 2 + 1, o + i * 2 + 2, o + i * 2 + 1, o + i * 2 + 3, o + i * 2 + 2);
    trG.setIndex(tIdx);
    const trM = new THREE.Mesh(trG, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
    trM.frustumCulled = false;
    trM.visible = false;
    root.add(trM);
    // ブーストレーン: 路面の矢じるし(前向き)と、下の帯。矢じるしは前へ流れるように光る
    const ch = new THREE.Shape();
    ch.moveTo(0.55, 0);
    ch.lineTo(-0.02, 0.74);
    ch.lineTo(-0.52, 0.74);
    ch.lineTo(0.04, 0);
    ch.lineTo(-0.52, -0.74);
    ch.lineTo(-0.02, -0.74);
    ch.closePath();
    const chevG = new THREE.ShapeGeometry(ch);
    chevG.rotateX(-Math.PI / 2);
    const chevM = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12, fog: false });
    const stripG = new THREE.PlaneGeometry(2.05, 2.6);
    stripG.rotateX(-Math.PI / 2);
    const stripM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5a1a9a).convertSRGBToLinear(), toneMapped: false, transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 });
    const MAXP = 60;
    const chev = new THREE.InstancedMesh(chevG, chevM, MAXP), strip = new THREE.InstancedMesh(stripG, stripM, MAXP);
    for (const m of [chev, strip]) (m.count = 0), (m.frustumCulled = false), m.instanceMatrix.setUsage(THREE.DynamicDrawUsage), root.add(m);
    chev.renderOrder = 4;
    const c0 = new THREE.Color();
    for (let i = 0; i < MAXP; i++) chev.setColorAt(i, c0.set(0xff3d9a));
    // 紙吹雪コーン: しま模様の円すい+てっぺんの金の玉(8個まで)
    const coneG = new THREE.ConeGeometry(0.24, 0.6, 14);
    coneG.translate(0, 0.3, 0);
    const bandG = new THREE.CylinderGeometry(0.135, 0.17, 0.1, 14, 1, true);
    bandG.translate(0, 0.27, 0);
    const ballG = new THREE.SphereGeometry(0.06, 10, 8);
    ballG.translate(0, 0.62, 0);
    const coneM = new THREE.MeshStandardMaterial({ color: 0xff4f9a, roughness: 0.5, emissive: 0x401028 });
    const bandM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, side: THREE.DoubleSide });
    const ballM = new THREE.MeshBasicMaterial({ color: 0xffd23d });
    const conesM = [];
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(coneG, coneM), new THREE.Mesh(bandG, bandM), new THREE.Mesh(ballG, ballM));
      g.visible = false;
      root.add(g);
      conesM.push(g);
    }
    // 投げたボトル(4本まで)
    const botG = new THREE.CylinderGeometry(0.06, 0.06, 0.24, 10);
    const botM = new THREE.MeshStandardMaterial({ color: 0x4dc3ff, emissive: 0x0a3a5a, roughness: 0.3 });
    const bots = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(botG, botM);
      m.visible = false;
      root.add(m);
      bots.push(m);
    }
    // ウインドベストの守り(うすい風の殻。人数分)
    const shG = new THREE.SphereGeometry(1, 20, 14), shWG = new THREE.SphereGeometry(1.01, 10, 6);
    const shM = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending });
    const shW = new THREE.MeshBasicMaterial({ color: 0x7dffb0, transparent: true, opacity: 0.09, wireframe: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const shields = [];
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(shG, shM), new THREE.Mesh(shWG, shW));
      g.scale.set(1.05, 0.95, 0.62);
      g.visible = false;
      root.add(g);
      shields.push(g);
    }
    // 水しぶき・紙吹雪の粒(使い回し)
    const NP = 240;
    const pPos = new Float32Array(NP * 3), pCol = new Float32Array(NP * 3);
    for (let i = 0; i < NP; i++) pPos[i * 3 + 1] = -1e5;
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
    pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
    const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
    pts.frustumCulled = false;
    root.add(pts);
    C.scene.add(root);
    G = {
      root, shell, halo, beam, gear, ring, trM, TN, th: new Float32Array(TN * 5), thN: 0, chev, strip, conesM, bots, shields, pts, NP, pPos, pCol,
      pv: new Float32Array(NP * 3), pl: new Float32Array(NP), alive: 0, pNext: 0,
      cA: new THREE.Color(0xff2d95).convertSRGBToLinear(), cB: new THREE.Color(0xffd23d).convertSRGBToLinear(),
      m4: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, "YXZ"), v3: new THREE.Vector3(), s3: new THREE.Vector3(1, 1, 1), col: new THREE.Color(),
      fx: null,
    };
  }

  // ---------- アイテムを決める(後ろの人ほど強いもの) ----------
  function choose(rk) {
    const q = (rk - 1) / Math.max(1, R.length - 1); // 0=1位、1=最下位
    const w = { wind: 0.8 + 4 * q, gel: 2 + q, draft: rk === 1 ? 0 : 0.3 + 4 * q, splash: rk === 1 ? 0.4 : 2 + q, cone: 3 - 2 * q, vest: 3 - 2.2 * q };
    let sum = 0;
    for (const k of KEYS) sum += w[k];
    let x = rnd() * sum;
    for (const k of KEYS) if ((x -= w[k]) <= 0) return k;
    return "wind";
  }
  function rankOf(r) {
    let n = 1;
    for (const o of R) if (o !== r && (o.done ? !r.done || o.ft < r.ft : !r.done && o.along > r.along)) n++;
    return n;
  }
  function aheadOf(r, maxD) {
    let best = null, bd = maxD;
    for (const o of R) {
      if (o === r || o.done) continue;
      const d = o.along - r.along;
      if (d > 0.5 && d < bd) (bd = d), (best = o);
    }
    return best;
  }

  // ---------- 速さを変える(自分は sim.v、ライバルは sim.rV、ほかは r.v) ----------
  function mulV(r, k) {
    const s = C.sim;
    if (r.kind === "me") s.v *= k;
    else if (r.kind === "rival") s.rV *= k;
    else r.v *= k;
  }
  function addV(r, dv, cap) {
    const s = C.sim;
    if (r.kind === "me") s.v = Math.max(s.v, Math.min(cap, s.v + dv));
    else if (r.kind === "ai") r.v = Math.max(r.v, Math.min(cap, r.v + dv));
  }
  const near = (r) => Math.abs(r.along - C.sim.along) < 140;

  // 当たった(水しぶき・コーン・ぶつかった)。ベストがあれば1回だけ防ぐ
  function hit(r, kind, by) {
    if (r.shieldT > 0) {
      r.shieldT = 0;
      if (near(r)) burst(r, "vest");
      if (isMe(r)) pop("ベストが防いだ!", "#7dffb0"), snd("shield");
      else if (by && isMe(by)) pop(`${r.name}のベストに防がれた`, "#7dffb0"), snd("shield");
      return false;
    }
    mulV(r, kind === "splash" ? 0.6 : kind === "cone" ? 0.68 : 0.75);
    r.wobT = kind === "splash" ? 1.4 : 1.0;
    r.spinT = 1; // 自転車がくるっと回る(約1秒)
    r.spinDir = rnd() < 0.5 ? -1 : 1;
    if (near(r)) burst(r, kind), burst(r, "spark"), burst(r, "dust");
    if (isMe(r)) shakeT = 0.5;
    if (isMe(r)) {
      hitFlash = kind === "splash" ? 1 : 0.4;
      snd(kind === "splash" ? "splash" : "pop");
      pop(kind === "splash" ? (by ? `${by.name}の水しぶき!` : "水しぶき!") : "紙吹雪コーン!", "#ffb0c8");
    } else if (by && isMe(by)) {
      snd(kind === "splash" ? "splash" : "pop");
      pop(`命中! ${r.name}がふらついた`, "#7fe0ff");
      if (C.ticker) C.ticker(`${ITEMS[kind === "splash" ? "splash" : "cone"].name}が${r.name}に命中`, "you");
    } else if (near(r)) snd(kind === "splash" ? "splash" : "pop", 0.5);
    return true;
  }

  // ---------- アイテムを使う ----------
  function use(r) {
    const k = r.item;
    if (!k) return false;
    r.item = null;
    const s = C.sim;
    if (k === "wind") {
      r.boostT = Math.max(r.boostT, 3);
      if (isMe(r)) snd("boost"), pop("追い風!", "#7fe0ff");
    } else if (k === "gel") {
      r.boostT = Math.max(r.boostT, 1.2);
      if (isMe(r)) (s.stamina = 1), snd("gel"), pop("エナジージェル! スタミナ満タン", "#ffb84d");
    } else if (k === "draft") {
      const t = aheadOf(r, 140);
      r.magT = 2.6;
      r.mag = t;
      if (isMe(r)) snd("sling"), pop(t ? `スリップストリーム → ${t.name}` : "スリップストリーム", "#c58bff");
      if (!t) (r.magT = 0), (r.boostT = Math.max(r.boostT, 1.5));
    } else if (k === "splash") {
      const t = aheadOf(r, 100);
      throwAt(r, t);
      if (isMe(r)) snd("throw");
    } else if (k === "cone") {
      dropCone(r);
      if (isMe(r)) snd("drop"), pop("紙吹雪コーンを置いた", "#ff5fa8");
    } else if (k === "vest") {
      r.shieldT = 14;
      if (isMe(r)) snd("shield"), pop("ウインドベスト!", "#7dffb0");
    }
    if (!isMe(r) && near(r) && C.ticker && (k === "splash" || k === "cone" || k === "draft")) C.ticker(`${r.name}: ${ITEMS[k].name}`, "opp");
    return true;
  }
  function throwAt(r, t) {
    const sh = shots.find((x) => !x.on) || (shots.length < 6 ? (shots[shots.length] = { on: false }) : null);
    if (!sh) return;
    const d = t ? t.along - r.along : 40;
    Object.assign(sh, { on: true, from: r, to: t, t: 0, T: 0.35 + d / 95, sx: null, along: r.along, side: r.side, bot: -1 });
  }
  function dropCone(r) {
    let c = cones.find((x) => !x.on);
    if (!c) {
      if (cones.length < 8) (c = { on: false }), cones.push(c);
      else c = cones.reduce((a, b) => (a.until < b.until ? a : b));
    }
    Object.assign(c, { on: true, along: Math.max(0, r.along - 2.6), side: r.side, until: C.sim.t + 30, owner: r, safe: C.sim.t + 1.2, x: null });
  }

  // ---------- 走りの計算(sim の1回ごと) ----------
  function step(dt) {
    if (!on || !C) return;
    const s = C.sim;
    if (!s || s.paused || s.done || !R.length) return;
    const L = C.routeLen();
    const M = R[0], RV = R[1];
    if (!started) (started = true), (cdT = 4), (grid = [s.along, s.rAlong]), (pedPrev = !!s.pedal), (pedAt = null);
    // カウントダウン中は、全員スタートの列で止まって待つ(早くこいでも進まない)
    if (cdT > 0) {
      M.along = s.along = grid[0];
      RV.along = s.rAlong = grid[1];
      rank = rankOf(M);
      const prev = cdT;
      cdT -= dt;
      for (const k of [3, 2, 1]) if (prev > k && cdT <= k) snd("beep");
      s.v = 0;
      s.along = grid[0];
      s.rV = 0;
      s.rAlong = grid[1];
      for (let i = 2; i < R.length; i++) R[i].v = 0;
      if (s.pedal && !pedPrev) pedAt = cdT; // 押し始めた時(GO までの秒)
      pedPrev = !!s.pedal;
      if (cdT <= 0) {
        goAt = s.t;
        snd("go");
        if (pedAt != null && pedAt <= 0.3) startDash(M);
      }
      return;
    }
    if (goAt != null && s.t - goAt < 0.3 && s.pedal && !pedPrev && !M.sd) startDash(M);
    pedPrev = !!s.pedal;
    if (cdT > -1) cdT -= dt;
    M.along = s.along;
    M.v = s.v;
    RV.along = s.rAlong;
    RV.v = s.rV;
    if (!RV.done && s.rAlong >= L - 0.5) (RV.done = true), (RV.ft = s.t);
    for (const r of R) lims(r, dt);
    // 自分の横の動き: 入力があれば入力、なければ(自動でこぐとき)ほかの選手と同じように自分で走る線を選ぶ
    const u = Math.max(-1, Math.min(1, input.r + input.tr - input.l - input.tl + input.gx));
    if (u !== 0) input.lastT = s.t;
    const manual = s.t - input.lastT < 4;
    if (M.magT > 0 && M.mag && u === 0) (M.tSide = sideOf(M.mag)), steer(M, dt, null);
    else if (s.auto && !manual) plan(M, dt), steer(M, dt, null);
    else steer(M, dt, u);
    RV.side = 1.1;
    // ほかの選手
    for (let i = 2; i < R.length; i++) {
      const r = R[i];
      move(r, dt, s, L);
      plan(r, dt);
      steer(r, dt, null);
    }
    contacts(dt);
    pickups(s);
    // 投げたボトル
    for (const sh of shots) {
      if (!sh.on) continue;
      sh.t += dt;
      if (sh.t >= sh.T) {
        sh.on = false;
        if (sh.to && !sh.to.done) hit(sh.to, "splash", sh.from);
      }
    }
    // コーン
    for (const c of cones) {
      if (!c.on) continue;
      if (s.t > c.until) {
        c.on = false;
        continue;
      }
      for (const r of R) {
        if (r.done || (r === c.owner && s.t < c.safe)) continue;
        if (Math.abs(r.along - c.along) < 0.9 && Math.abs(r.side - c.side) < 0.62) {
          c.on = false;
          hit(r, "cone", c.owner);
          break;
        }
      }
    }
    // 時間で減るもの
    for (const r of R) {
      if (r.shieldT > 0) r.shieldT -= dt;
      if (r.wobT > 0) r.wobT -= dt;
      if (r.boostT > 0) r.boostT -= dt;
      if (r.magT > 0) {
        r.magT -= dt;
        // 吸い寄せ: 相手のすぐ後ろ(4m)に来たら、飛び出す
        const t = r.mag;
        if (!t || t.done || t.along - r.along < 4 || r.magT <= 0) {
          r.magT = 0;
          r.mag = null;
          r.boostT = Math.max(r.boostT, 1.6);
          if (isMe(r)) snd("sling"), pop("スリングショット!", "#c58bff");
        }
      }
    }
    // スリップストリーム(すぐ後ろについて1.5秒で、飛び出しのダッシュ)
    draftOn = false;
    if (draftCD > 0) draftCD -= dt;
    else if (!M.done) {
      for (const o of R) {
        if (o === M || o.done) continue;
        const d = o.along - M.along;
        if (d > 0.8 && d < 7 && Math.abs(o.side - M.side) < 0.7 && s.v > 4) {
          draftOn = true;
          break;
        }
      }
      draftT = draftOn ? draftT + dt : Math.max(0, draftT - dt * 0.8);
      if (draftT >= 1.5) {
        draftT = 0;
        draftCD = 2;
        M.boostT = Math.max(M.boostT, 1.4);
        snd("sling");
        pop("スリップストリーム → スリングショット!", "#c58bff");
      }
    }
    // 自分のアイテムのルーレット
    if (rollT > 0) {
      rollT -= dt;
      if (rollT <= 0) (M.item = rollPick), (rollPick = null), snd("got");
    }
    // ほかの選手のアイテム
    for (let i = 2; i < R.length; i++) aiItem(R[i], s, dt);
    if (s.auto && !manual && M.item && (M.useT -= dt) <= 0) aiItem(M, s, dt, true);
    // 抜いた・抜かれた
    if (passCD > 0) passCD -= dt;
    for (let i = 2; i < R.length; i++) {
      const r = R[i], rel = M.along - r.along;
      if (r.prevRel != null && Math.abs(rel - r.prevRel) < 40 && s.t > 2) {
        if (rel <= -3) r.armA = true;
        if (rel >= 3) r.armB = true;
        if (r.armA && rel > 0.3 && r.prevRel <= 0.3) (r.armA = false), passed(r, s);
        else if (r.armB && rel < -0.3 && r.prevRel >= -0.3) (r.armB = false), C.ticker && C.ticker(`${r.name}に抜かれた`, "opp");
      }
      r.prevRel = rel;
    }
    rank = rankOf(M);
    if (rank !== lastRank) {
      if (rank < lastRank && s.t > 3) snd("rank");
      lastRank = rank;
    }
  }
  function startDash(M) {
    M.sd = true;
    M.boostT = Math.max(M.boostT, 1.3);
    addV(M, 3, 12);
    snd("sling");
    pop("スタートダッシュ!", "#ffd23d");
  }
  function passed(r, s) {
    const rk = rankOf(R[0]);
    snd("pass");
    if (s.speedX > 2 || passCD > 0 || (typeof Overtake !== "undefined" && Overtake.active())) {
      pop(`${r.name}を抜いた! ${rk}位`, "#7fe0ff");
      return;
    }
    passCD = 2.5;
    if (typeof Overtake !== "undefined" && Overtake.pass) Overtake.pass(`${r.name}を抜いた!  いま ${rk}位 / ${R.length}`, r.b && r.b.g, C.otCtx);
  }
  const sideOf = (r) => (r.kind === "rival" ? 1.1 : r.side);

  // ほかの選手の速さ: 決めた強さ × 坂 × ゆらぎ × 追いつき(離れすぎない) × ダッシュ。角では曲がれる速さまで
  function move(r, dt, s, L) {
    if (r.done) {
      r.v = Math.max(0, r.v - 3 * dt);
      return;
    }
    if ((r.cvT -= dt) <= 0) (r.cvT = 0.25), (r.cv = C.cornerV(r.along, r.side));
    const g = C.Terrain.grade(r.along);
    const gap = r.along - s.along;
    let rub = 1;
    if (gap > 40) rub = Math.max(0.8, 1 - (gap - 40) / 420);
    else if (gap < -25) rub = Math.min(1.35, 1 + (-gap - 25) / 220);
    let tv = s.rivalV * r.skill * Math.max(0.45, Math.min(1.3, 1 - g * 0.07)) * (1 + 0.06 * Math.sin(s.t / (19 + r.ix * 4) + r.ix * 1.7)) * rub;
    if (r.boostT > 0) tv *= 1.4;
    if (r.magT > 0 && r.mag) tv = Math.max(tv, r.mag.v + 3);
    if (r.wobT > 0) tv *= 0.7;
    tv = Math.min(tv, r.cv);
    // 踏切は、警報機が鳴っていたら手前で待つ(電車が通る踏切にはいない)
    if (C.Trains && C.Trains.limit) tv = Math.min(tv, C.Trains.limit(r.along, 1, tv));
    if (tv > r.v) r.v = Math.min(tv, r.v + (r.boostT > 0 ? 3.5 : 0.9) * dt);
    else r.v = Math.max(tv, r.v - 4 * dt);
    r.along = Math.min(L, r.along + r.v * dt);
    if (r.along >= L - 0.5) (r.done = true), (r.ft = s.t);
  }
  // 走る線を選ぶ: ふだんは左寄りの好きな線。アイテムがなければカプセル、ときどきブーストレーン。
  // 人や自転車はよけ、車が近いときは左端へ寄る。置かれたコーンもよける
  function plan(r, dt) {
    const s = C.sim;
    if ((r.lineT -= dt) <= 0) (r.lineT = 3 + rnd() * 5), (r.base = rnd() * 0.55);
    let t = r.lo + r.base * (Math.min(r.hi, 2.2) - r.lo);
    let aim = false;
    if (!r.item && !(isMe(r) && rollT > 0)) {
      for (const row of rows) {
        const d = row.along - r.along;
        if (d < 1 || d > 70) continue;
        let best = null, bd = 9;
        for (const c of row.caps) if (c.until < s.t && Math.abs(c.side - r.side) < bd) (bd = Math.abs(c.side - r.side)), (best = c);
        if (best) (t = best.side), (aim = true);
        break;
      }
    }
    if (!aim)
      for (const p of pads) {
        const d = p.along - r.along;
        if (d < 0 || d > 55) continue;
        if ((r.ix + Math.floor(p.along)) % 3 !== 0) t = p.side;
        break;
      }
    if ((r.dodgeT -= dt) <= 0) {
      r.dodgeT = 0.25;
      r.dodge = C.Traffic.dodge(r.along);
      r.carNear = false;
      for (const e of C.Traffic.list()) if (e.kind === "car" && Math.abs(e.along - r.along) < 15) r.carNear = true;
    }
    if (r.carNear && !isMe(r)) t = r.lo + 0.15;
    if (r.dodge > 0 && t < r.dodge) t = r.dodge;
    for (const c of cones) {
      if (!c.on) continue;
      const d = c.along - r.along;
      if (d > 0 && d < 25 && Math.abs(c.side - t) < 0.8) t = c.side + (t >= c.side ? 0.95 : -0.95);
    }
    r.tSide = Math.max(r.lo, Math.min(r.hi, t));
  }
  // 横に動く(慣性つき)。u: 入力(-1〜1)、null なら tSide へ向かう
  function steer(r, dt, u) {
    const vmax = 1.5 + Math.min(1.5, r.v * 0.12);
    const want = u != null ? u * vmax : Math.max(-vmax * 0.7, Math.min(vmax * 0.7, (r.tSide - r.side) * 1.8));
    r.sideV += (want - r.sideV) * Math.min(1, dt * (u ? 5 : 4));
    r.side += r.sideV * dt;
    if (r.side < r.lo) (r.side = r.lo), (r.sideV = Math.max(0, r.sideV));
    if (r.side > r.hi) (r.side = Math.max(r.hi, r.side - 4 * dt)), (r.sideV = Math.min(0, r.sideV));
  }
  // 選手どうしが横に重なったら、肩で押し合って左右に分かれる
  function contacts(dt) {
    const M = R[0];
    for (let i = 0; i < R.length; i++)
      for (let j = i + 1; j < R.length; j++) {
        const a = R[i], b = R[j];
        if (a.done || b.done) continue;
        const da = b.along - a.along;
        if (da > 1.8 || da < -1.8) continue;
        const sa = sideOf(a), sb = sideOf(b), ds = sb - sa;
        if (Math.abs(ds) > 0.62) continue;
        const push = (ds >= 0 ? 1 : -1) * 2.2 * dt * 2;
        if (a.kind !== "rival") (a.sideV -= push * 3), (a.side -= push * 0.3);
        if (b.kind !== "rival") (b.sideV += push * 3), (b.side += push * 0.3);
        if ((a === M || b === M) && bumpCD <= 0) (bumpCD = 0.8), snd("rub");
      }
    if (bumpCD > 0) bumpCD -= dt;
  }
  // カプセル・ブーストレーン
  function pickups(s) {
    for (const row of rows) {
      const d0 = row.along - s.along;
      if (d0 < -200 || d0 > 320) continue;
      if (s.t - row.sideT > 2) {
        row.sideT = s.t;
        for (const c of row.caps) c.side = bandSide(row.along, c.u);
      }
      for (const r of R) {
        if (r.done || r.kind === "rival" || Math.abs(r.along - row.along) > 1.3) continue;
        for (const c of row.caps) {
          if (c.until >= s.t || Math.abs(c.side - r.side) > 0.75) continue;
          c.until = s.t + 5; // 5秒で、また出てくる
          if (isMe(r)) {
            if (!r.item && rollT <= 0) (rollT = 1.0), (rollPick = rig || choose(rankOf(r))), (rig = null), (r.useT = 1.5 + rnd() * 2);
            snd("pick");
            if (near(r)) burst(r, "pick");
          } else if (!r.item) (r.item = choose(rankOf(r))), (r.useT = 1 + rnd() * 3);
          break;
        }
      }
    }
    for (const p of pads) {
      const d0 = p.along - s.along;
      if (d0 < -200 || d0 > 320) continue;
      if (s.t - p.sideT > 2) (p.sideT = s.t), (p.side = bandSide(p.along, p.u));
      for (const r of R) {
        if (r.done || r.kind === "rival") continue;
        const d = r.along - p.along;
        if (d < 0 || d > 10 || Math.abs(r.side - p.side) > 1.35 || p.hitBy.has(r)) continue;
        p.hitBy.add(r);
        r.boostT = Math.max(r.boostT, 1.5);
        addV(r, 2.2, 16.5);
        if (isMe(r)) (padFlash = 1), snd("pad"), pop("ブーストレーン!", "#ff7ad0");
      }
      // 通りすぎたら、次に来たときのために忘れる
      if (d0 < -30 && p.hitBy.size) p.hitBy.clear();
    }
  }
  // ほかの選手のアイテムの使い方(自分が「自動」のときも同じ)
  function aiItem(r, s, dt, mine) {
    if (!r.item || r.done) return;
    if (!mine && (r.useT -= dt) > 0) return;
    const k = r.item;
    if (k === "splash") {
      const t = aheadOf(r, 70);
      if (!t && r.useT > -8) return;
    } else if (k === "draft") {
      if (!aheadOf(r, 100) && r.useT > -8) return;
    } else if (k === "cone") {
      let behind = false;
      for (const o of R) if (o !== r && r.along - o.along > 2 && r.along - o.along < 25) behind = true;
      if (!behind && r.useT > -8) return;
    }
    use(r);
    if (mine) r.useT = 1.5;
  }

  // ---------- 自分の加速(sim.v に足す m/s²)。city.js の physics から ----------
  function accel(s) {
    if (!on || !R.length) return 0;
    const M = R[0];
    let a = 0;
    if (M.boostT > 0 && s.v < 16.5) a += 4.2;
    if (M.magT > 0 && s.v < 15.5) a += 2.6;
    if (draftOn) a += 0.35;
    if (M.wobT > 0) a -= 1.2;
    return a;
  }
  const wob = (r, t) => (r.wobT > 0 ? Math.sin(t * 13 + r.ix) * 0.22 * Math.min(1, r.wobT) : 0);
  function side() {
    if (!on || !R.length) return 0;
    return R[0].side + wob(R[0], C.sim.t);
  }
  function rivalSide() {
    if (!on || R.length < 2) return 1.1;
    return 1.1 + wob(R[1], C.sim.t);
  }

  // ---------- 毎コマ(見た目・音・入力・表示) ----------
  function frame(real, p) {
    if (!on || !C || !G || !R.length) return;
    const s = C.sim;
    pollPad();
    const t = performance.now() / 1000;
    const M = R[0];
    // ほかの選手を置く(近くの人だけ。影は40m以内だけ)
    for (let i = 2; i < R.length; i++) {
      const r = R[i], d = r.along - s.along;
      const vis = d > -70 && d < 180;
      if (r.b.g.visible !== vis) r.b.g.visible = vis;
      if (!vis) continue;
      // 名札は、カメラのすぐ前(自分の横や少し後ろ)では大きくかぶるので隠す
      const tv = d > 9 || d < -14;
      if (r.tag.visible !== tv) r.tag.visible = tv;
      const sh = Math.abs(d) < 40;
      if (sh !== r.shadow) (r.shadow = sh), r.b.g.traverse((o) => o.isMesh && (o.castShadow = sh));
      C.placeBiker(r.b, r.along, r.side + wob(r, s.t), real * s.speedX, s.paused ? 0 : r.v, !s.paused && !r.done && r.v > 0.3);
      r.b.sp = r.boostT > 0;
      leanAdd(r, r.b, real, s.paused ? 0 : r.v);
    }
    leanAdd(M, C.me, real, s.v);
    // ライバルの名札も、すぐ近くでは隠す(画面に大きくかぶるので)
    if (!G.rtag) G.rtag = C.rival.g.children.find((o) => o.isSprite) || { visible: true };
    G.rtag.visible = Math.abs(s.rAlong - s.along) > 9 || s.rAlong < s.along - 14;
    // ぶつかる(車・人・ほかの自転車)
    if (!s.paused && !s.done) bumpTraffic(p, s, real);
    // すぐ後ろの車(カメラと自分の間)は隠す。止まって待つスタートの列などで、画面が車でふさがらないように
    {
      const tl = Math.hypot(p.tx, p.tz) || 1, fx = p.tx / tl, fz = p.tz / tl;
      for (const e of C.Traffic.list()) {
        if (e.kind !== "car" || !e.obj) continue;
        const dx = e.obj.position.x - p.x, dz = e.obj.position.z - p.z, fw = dx * fx + dz * fz, lat = -dx * fz + dz * fx;
        const hide = fw > -11 && fw < 3 && Math.abs(lat) < (fw < -1.5 ? 2.6 : 1.6);
        if (e.obj.visible === hide) e.obj.visible = !hide;
      }
    }
    drawCaps(s, t);
    drawPads(s, t);
    drawCones(s, t);
    drawShots(s);
    drawShields(s, t);
    // 止まっている間(見せ場の演出など)は、粒や画面の効果も止めておく
    const fr = s.paused ? 0 : real;
    stepParticles(fr);
    // カメラ: ダッシュ中は視野を広げる。ブーストレーンでは一瞬ぐっと広げる
    const bk = M.boostT > 0 ? Math.min(1, M.boostT * 2) : 0;
    kickFov += (bk * 9 + padFlash * 7 - kickFov) * Math.min(1, real * 6);
    if (padFlash > 0) padFlash = Math.max(0, padFlash - fr * 1.6);
    if (kickFov > 0.05) (C.camera.fov += kickFov), C.camera.updateProjectionMatrix();
    // 当たった・ぶつかったときは、カメラを少しゆらす
    if (shakeT > 0) {
      const k = shakeT * 0.25;
      C.camera.position.x += (rnd() - 0.5) * k;
      C.camera.position.y += (rnd() - 0.5) * k;
      shakeT = Math.max(0, shakeT - fr);
    }
    trail(p, bk, t);
    if (!arch && C.routeLen() - s.along < 600) buildArch();
    cdHud();
    overlay(real, bk);
    if (hitFlash > 0) hitFlash = Math.max(0, hitFlash - fr * 0.9);
    if ((hudT += real) > 0.1) (hudT = 0), hud(s);
  }
  function leanAdd(r, b, real, v) {
    const w = r.wobT > 0 ? Math.sin(C.sim.t * 17 + r.ix) * 0.12 * Math.min(1, r.wobT) : 0;
    const want = Math.max(-0.3, Math.min(0.3, r.sideV * 0.14)) + w;
    r.lean += (want - r.lean) * Math.min(1, real * 8);
    b.g.rotation.x += r.lean;
    b.g.rotation.y += Math.atan2(r.sideV, Math.max(3, v));
    // 当たったとき: 1秒でくるっと1回転(はじめ速く、終わりゆっくり)
    if (r.spinT > 0) {
      if (!C.sim.paused) r.spinT = Math.max(0, r.spinT - real);
      const u = 1 - r.spinT;
      b.g.rotation.y += r.spinDir * Math.PI * 2 * (1 - (1 - u) * (1 - u));
    }
  }
  function bumpTraffic(p, s, real) {
    const M = R[0];
    if (M.hitCD > 0) return void (M.hitCD -= real);
    const tl = Math.hypot(p.tx, p.tz) || 1, fx = p.tx / tl, fz = p.tz / tl;
    for (const e of C.Traffic.list()) {
      if (!e.obj || Math.abs(e.along - s.along) > 6) continue;
      const dx = e.obj.position.x - p.x, dz = e.obj.position.z - p.z;
      const fw = dx * fx + dz * fz, lat = -dx * fz + dz * fx; // lat: 正 = 左
      const car = e.kind === "car";
      const LF = car ? 2.3 : e.kind === "bike" ? 1.0 : 0.5, LW = car ? 1.2 : 0.55;
      // 後ろから来た物(車は自分をよけて追い越す)とは、ぶつけない。前か横で重なったときだけ
      if (fw > LF || fw < (car ? -1.2 : -0.3) || Math.abs(lat) > LW) continue;
      M.hitCD = 1.2;
      M.sideV += lat > 0 ? 2.6 : -2.6; // ぶつかった物と反対へはじかれる
      if (M.shieldT > 0) {
        M.shieldT = 0;
        burst(M, "vest");
        snd("shield");
        pop("ベストが防いだ!", "#7dffb0");
        return;
      }
      s.v = Math.max(1.5, s.v * (car ? 0.5 : 0.72));
      M.wobT = car ? 1.0 : 0.7;
      shakeT = 0.35;
      burst(M, "dust");
      snd("bonk");
      pop(car ? "ゴツン! 車にぶつかった" : "あぶない! よけて", "#ffb36b");
      return;
    }
  }

  // ダッシュの光の帯: 通った所(0.3mごと)を覚えて、後ろへ細くなる帯にする
  function trail(p, bk, t) {
    const H = G.th, N = G.TN;
    if (G.thN === 0 || Math.hypot(p.x - H[0], p.z - H[2]) > 0.3) {
      H.copyWithin(5, 0, (N - 1) * 5);
      (H[0] = p.x), (H[1] = p.y), (H[2] = p.z), (H[3] = p.tx), (H[4] = p.tz);
      G.thN = Math.min(N, G.thN + 1);
    }
    const on = bk > 0.02 && G.thN > 3;
    G.trM.visible = on;
    if (!on) return;
    const pos = G.trM.geometry.attributes.position.array, col = G.trM.geometry.attributes.color.array;
    for (let s2 = 0; s2 < 2; s2++)
      for (let i = 0; i < N; i++) {
        const j = Math.min(i, G.thN - 1) * 5, u = i / (N - 1);
        const nx = -H[j + 4], nz = H[j + 3];
        const w = (s2 ? 0.28 : 0.5) * (1 - u * 0.7), y = H[j + 1] + (s2 ? 1.15 + Math.sin(u * 8 - t * 12) * 0.04 : 0.12);
        const o = (s2 * N + i) * 6;
        pos[o] = H[j] - nx * w;
        pos[o + 1] = y;
        pos[o + 2] = H[j + 2] - nz * w;
        pos[o + 3] = H[j] + nx * w;
        pos[o + 4] = y;
        pos[o + 5] = H[j + 2] + nz * w;
        const a = (i >= G.thN ? 0 : (1 - u) * Math.min(1, u * 12)) * bk * (s2 ? 0.8 : 0.65), oc = (s2 * N + i) * 8;
        // 暖かい色(金 → 桃色)
        const r = 1, g = 0.75 - u * 0.45, b = 0.25 + u * 0.4;
        for (let q = 0; q < 2; q++) (col[oc + q * 4] = r), (col[oc + q * 4 + 1] = g), (col[oc + q * 4 + 2] = b), (col[oc + q * 4 + 3] = a);
      }
    G.trM.geometry.attributes.position.needsUpdate = true;
    G.trM.geometry.attributes.color.needsUpdate = true;
  }
  // ゴールのアーチ(2本の柱と、市松の帯に「GOAL」。このアプリのオリジナルの絵)
  function buildArch() {
    const THREE = C.THREE, L = C.routeLen();
    const q = C.Roads.ride(L - 2), W = q ? q.W : 6;
    const a = C.riderPos(L, -1.2), b = C.riderPos(L, Math.max(1.5, W - 0.6));
    const dx = b.x - a.x, dz = b.z - a.z, span = Math.hypot(dx, dz);
    if (!(span > 1)) return;
    const g = new THREE.Group();
    const postM = new THREE.MeshStandardMaterial({ color: 0x1b2a52, roughness: 0.4, metalness: 0.4 });
    for (const pt of [a, b]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 5.2, 12), postM);
      post.position.set(pt.x, pt.y + 2.6, pt.z);
      g.add(post);
    }
    const cv = document.createElement("canvas");
    cv.width = 1024;
    cv.height = 160;
    const c = cv.getContext("2d");
    for (let x = 0; x < 64; x++) for (let y = 0; y < 2; y++) (c.fillStyle = (x + y) % 2 ? "#111" : "#fff"), c.fillRect(x * 16, y * 16, 16, 16), c.fillRect(x * 16, 128 + y * 16, 16, 16);
    const gr = c.createLinearGradient(0, 32, 0, 128);
    gr.addColorStop(0, "#ff9a2e");
    gr.addColorStop(1, "#ff3d7a");
    c.fillStyle = gr;
    c.fillRect(0, 32, 1024, 96);
    c.font = "italic 900 80px system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineWidth = 10;
    c.strokeStyle = "#3a0a20";
    c.strokeText("GOAL  ゴール  GOAL", 512, 82);
    c.fillStyle = "#fff";
    c.fillText("GOAL  ゴール  GOAL", 512, 82);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding;
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(span + 0.4, 1.2), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
    ban.position.set((a.x + b.x) / 2, Math.max(a.y, b.y) + 4.7, (a.z + b.z) / 2);
    ban.rotation.y = -Math.atan2(dz, dx);
    g.add(ban);
    G.root.add(g);
    arch = g;
  }

  // ---------- 3Dの物を置く ----------
  function setM(im, i, x, y, z, yaw, rx, sc) {
    G.e.set(rx || 0, yaw, 0, "YXZ");
    G.q.setFromEuler(G.e);
    G.v3.set(x, y, z);
    G.s3.set(sc, sc, sc);
    G.m4.compose(G.v3, G.q, G.s3);
    im.setMatrixAt(i, G.m4);
  }
  function drawCaps(s, t) {
    let n = 0;
    for (const row of rows) {
      const d = row.along - s.along;
      if (d < -25 || d > 420) continue;
      if (s.t - row.posT > 2 || !row.caps[0].ok) {
        row.posT = s.t;
        for (const c of row.caps) {
          if (s.t - row.sideT > 2.5) c.side = bandSide(row.along, c.u);
          const q = C.riderPos(row.along, c.side);
          (c.x = q.x), (c.y = q.y), (c.z = q.z), (c.ok = true);
          c.yaw = -Math.atan2(q.tz, q.tx);
        }
      }
      for (let i = 0; i < row.caps.length && n < 64; i++) {
        const c = row.caps[i];
        if (c.until >= s.t) continue;
        // 出てきたばかり(5秒後)は、ふくらみながら出る
        const grow = c.until > 0 ? Math.min(1, (s.t - c.until) * 2) : 1;
        const bob = Math.sin(t * 2.2 + i * 1.3 + row.along) * 0.07;
        setM(G.shell, n, c.x, c.y + 1.0 + bob, c.z, t * 0.8 + i, 0, grow);
        setM(G.halo, n, c.x, c.y + 1.0 + bob, c.z, 0, 0, grow * (1.45 + 0.12 * Math.sin(t * 5 + i)));
        setM(G.beam, n, c.x, c.y, c.z, t * 2 + i, 0, grow * (0.85 + 0.15 * Math.sin(t * 7 + i * 2.1)));
        setM(G.gear, n, c.x, c.y + 0.98 + bob, c.z, t * 3.2 + i, 0, grow);
        setM(G.ring, n, c.x, c.y + 0.03, c.z, 0, 0, grow * (1 + 0.12 * Math.sin(t * 4 + i)));
        n++;
      }
    }
    for (const m of [G.shell, G.halo, G.beam, G.gear, G.ring]) (m.count = n), (m.instanceMatrix.needsUpdate = true);
  }
  function drawPads(s, t) {
    let n = 0;
    for (const p of pads) {
      const d = p.along - s.along;
      if (d < -15 || d > 320) continue;
      if (s.t - p.posT > 2) {
        p.posT = s.t;
        for (let k = 0; k < 5; k++) {
          const q = C.riderPos(p.along + k * 2 + 1, p.side), pt = p.pts[k];
          (pt.x = q.x), (pt.y = q.y), (pt.z = q.z), (pt.yaw = -Math.atan2(q.tz, q.tx));
        }
      }
      for (let k = 0; k < 5 && n < 60; k++) {
        const pt = p.pts[k];
        setM(G.strip, n, pt.x, pt.y + 0.035, pt.z, pt.yaw, 0, 1);
        setM(G.chev, n, pt.x, pt.y + 0.05, pt.z, pt.yaw, 0, 1.6);
        // 後ろから前へ流れる光(ピンク → 金)
        const w = 0.5 + 0.5 * Math.sin(t * 11 - k * 1.3);
        G.col.copy(G.cA).lerp(G.cB, w);
        G.chev.setColorAt(n, G.col);
        n++;
      }
    }
    for (const m of [G.chev, G.strip]) (m.count = n), (m.instanceMatrix.needsUpdate = true);
    if (G.chev.instanceColor) G.chev.instanceColor.needsUpdate = true;
  }
  function drawCones(s, t) {
    for (let i = 0; i < G.conesM.length; i++) {
      const c = cones[i], g = G.conesM[i];
      const vis = !!(c && c.on && Math.abs(c.along - s.along) < 200);
      g.visible = vis;
      if (!vis) continue;
      if (c.x == null) {
        const q = C.riderPos(c.along, c.side);
        (c.x = q.x), (c.y = q.y), (c.z = q.z);
      }
      g.position.set(c.x, c.y, c.z);
      g.rotation.y = t * 1.5;
    }
  }
  function posOf(r, out) {
    if (r.kind === "me") return out.copy(C.me.g.position);
    if (r.kind === "rival") return out.copy(C.rival.g.position);
    return out.copy(r.b.g.position);
  }
  const tmpA = { x: 0, y: 0, z: 0 };
  function drawShots(s) {
    for (let i = 0; i < G.bots.length; i++) G.bots[i].visible = false;
    let k = 0;
    for (const sh of shots) {
      if (!sh.on || k >= G.bots.length) continue;
      if (!near(sh.from) && !(sh.to && near(sh.to))) continue;
      const m = G.bots[k++];
      if (sh.sx == null) {
        posOf(sh.from, G.v3);
        (sh.sx = G.v3.x), (sh.sy = G.v3.y + 1.3), (sh.sz = G.v3.z);
      }
      if (sh.to) posOf(sh.to, G.v3);
      else {
        const q = C.riderPos(sh.along + 40, sh.side);
        G.v3.set(q.x, q.y, q.z);
      }
      const a = Math.min(1, sh.t / sh.T);
      tmpA.x = sh.sx + (G.v3.x - sh.sx) * a;
      tmpA.z = sh.sz + (G.v3.z - sh.sz) * a;
      tmpA.y = sh.sy + (G.v3.y + 1.1 - sh.sy) * a + Math.sin(a * Math.PI) * 2.2;
      m.position.set(tmpA.x, tmpA.y, tmpA.z);
      m.rotation.set(sh.t * 14, 0, sh.t * 9);
      m.visible = true;
    }
  }
  function drawShields(s, t) {
    for (let i = 0; i < G.shields.length; i++) {
      const r = R[i], g = G.shields[i];
      const vis = !!(r && r.shieldT > 0 && near(r) && (r.kind !== "ai" || r.b.g.visible));
      g.visible = vis;
      if (!vis) continue;
      const b = r.kind === "me" ? C.me : r.kind === "rival" ? C.rival : r.b;
      g.position.set(b.g.position.x, b.g.position.y + 0.95, b.g.position.z);
      g.rotation.y = b.g.rotation.y + t * 0.6;
      // 切れる前は点滅
      g.children[0].material.opacity = r.shieldT < 2 ? 0.08 + 0.1 * (Math.sin(t * 20) > 0 ? 1 : 0) : 0.16;
    }
  }
  // 粒: 水しぶき(青白)・紙吹雪(いろいろな色)・カプセルを取ったとき(水色と金)・ベストが防いだ(緑)
  const PAL = {
    splash: [[0.55, 0.85, 1], [1, 1, 1], [0.3, 0.7, 1]],
    cone: [[1, 0.3, 0.6], [1, 0.85, 0.2], [0.4, 0.9, 1], [0.6, 1, 0.4], [0.8, 0.5, 1]],
    pick: [[0.45, 1, 0.9], [1, 0.8, 0.25]],
    vest: [[0.5, 1, 0.7], [0.85, 1, 0.9]],
    spark: [[1, 0.95, 0.4], [1, 1, 1], [1, 0.6, 0.15], [1, 0.4, 0.8]],
    dust: [[0.62, 0.56, 0.48], [0.75, 0.7, 0.62], [0.5, 0.46, 0.4]],
  };
  function burst(r, kind) {
    if (!G) return;
    posOf(r, G.v3);
    const pal = PAL[kind] || PAL.pick, n = kind === "cone" ? 60 : kind === "splash" ? 50 : kind === "spark" ? 40 : 30;
    const dust = kind === "dust", spk = kind === "spark";
    for (let k = 0; k < n; k++) {
      const i = G.pNext;
      G.pNext = (G.pNext + 1) % G.NP;
      const c = pal[k % pal.length];
      G.pPos[i * 3] = G.v3.x;
      G.pPos[i * 3 + 1] = G.v3.y + (dust ? 0.08 : kind === "cone" ? 0.6 : 1.2);
      G.pPos[i * 3 + 2] = G.v3.z;
      const a = rnd() * Math.PI * 2, sp = spk ? 4.5 : dust ? 1.4 : kind === "cone" ? 2.6 : 2;
      G.pv[i * 3] = Math.cos(a) * sp * rnd();
      G.pv[i * 3 + 1] = dust ? 0.4 + rnd() * 0.8 : spk ? 1 + rnd() * 4 : 2 + rnd() * (kind === "cone" ? 4 : 2.5);
      G.pv[i * 3 + 2] = Math.sin(a) * sp * rnd();
      G.pCol[i * 3] = c[0];
      G.pCol[i * 3 + 1] = c[1];
      G.pCol[i * 3 + 2] = c[2];
      G.pl[i] = 0.9 + rnd() * 0.8;
    }
    G.alive = G.NP;
    G.pts.geometry.attributes.color.needsUpdate = true;
  }
  function stepParticles(dt) {
    if (!G.alive || dt <= 0) return;
    let alive = 0;
    const P = G.pPos, V = G.pv;
    for (let i = 0; i < G.NP; i++) {
      if (G.pl[i] <= 0) continue;
      G.pl[i] -= dt;
      if (G.pl[i] <= 0) {
        P[i * 3 + 1] = -1e5;
        continue;
      }
      alive++;
      V[i * 3 + 1] -= 6 * dt;
      V[i * 3] *= 1 - dt * 0.8;
      V[i * 3 + 2] *= 1 - dt * 0.8;
      P[i * 3] += V[i * 3] * dt;
      P[i * 3 + 1] += V[i * 3 + 1] * dt;
      P[i * 3 + 2] += V[i * 3 + 2] * dt;
    }
    G.alive = alive;
    G.pts.geometry.attributes.position.needsUpdate = true;
  }

  // ---------- 画面にかぶせる絵(ダッシュの集中線・水しぶき) ----------
  let cv = null, g2 = null, cvOn = false;
  const LN = 56, lnA = new Float32Array(LN), lnP = new Float32Array(LN), lnW = new Float32Array(LN);
  for (let i = 0; i < LN; i++) (lnA[i] = Math.random() * Math.PI * 2), (lnP[i] = Math.random()), (lnW[i] = 0.5 + Math.random() * 1.5);
  const DROPS = Array.from({ length: 14 }, () => [Math.random(), Math.random(), 0.03 + Math.random() * 0.07]);
  function overlay(real, bk) {
    const k = Math.max(bk, padFlash);
    if (k < 0.02 && hitFlash < 0.02) {
      if (cvOn && g2) g2.clearRect(0, 0, cv.width, cv.height), (cvOn = false);
      return;
    }
    if (!cv || !cv.isConnected) {
      cv = document.createElement("canvas");
      cv.id = "rc-fx";
      cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:6";
      (C.$("ct-hud") || document.body).appendChild(cv);
      g2 = cv.getContext("2d");
    }
    const W = Math.round(innerWidth * Math.min(1.5, devicePixelRatio || 1)), H = Math.round(innerHeight * Math.min(1.5, devicePixelRatio || 1));
    if (cv.width !== W || cv.height !== H) (cv.width = W), (cv.height = H);
    g2.clearRect(0, 0, W, H);
    cvOn = true;
    const cx = W / 2, cy = H * 0.47, t = performance.now() / 1000;
    if (k >= 0.02) {
      // ダッシュ中は、画面のふちを水色に光らせる
      const R0 = Math.hypot(W, H) * 0.5, gr = g2.createRadialGradient(cx, cy, R0 * 0.5, cx, cy, R0 * 1.02);
      gr.addColorStop(0, "rgba(80,220,255,0)");
      gr.addColorStop(1, `rgba(80,220,255,${(0.28 * k).toFixed(3)})`);
      g2.fillStyle = gr;
      g2.fillRect(0, 0, W, H);
    }
    if (k >= 0.02 && !reduce()) {
      g2.lineCap = "round";
      for (let i = 0; i < LN; i++) {
        const u = (lnP[i] + t * 1.6) % 1, r0 = 0.55 + u * 0.55, r1 = r0 + 0.12 + u * 0.18;
        const ux = Math.cos(lnA[i]) * W * 0.5, uy = Math.sin(lnA[i]) * H * 0.5;
        g2.strokeStyle = i % 3 ? `rgba(255,255,255,${(0.55 * k * u).toFixed(3)})` : `rgba(120,220,255,${(0.6 * k * u).toFixed(3)})`;
        g2.lineWidth = lnW[i] * (1 + u * 2.5);
        g2.beginPath();
        g2.moveTo(cx + ux * r0, cy + uy * r0);
        g2.lineTo(cx + ux * r1, cy + uy * r1);
        g2.stroke();
      }
    }
    if (hitFlash >= 0.02) {
      // 水しぶきが画面にかかったように見せる(すぐ消える)
      const a = Math.min(1, hitFlash);
      for (const d of DROPS) {
        g2.fillStyle = `rgba(120,200,255,${(0.5 * a).toFixed(3)})`;
        g2.beginPath();
        g2.arc(d[0] * W, d[1] * H * 0.8, d[2] * Math.min(W, H), 0, Math.PI * 2);
        g2.fill();
        g2.strokeStyle = `rgba(255,255,255,${(0.75 * a).toFixed(3)})`;
        g2.lineWidth = 2;
        g2.stroke();
      }
    }
  }
  const reduce = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------- 表示 ----------
  function css() {
    if (document.getElementById("rc-css")) return;
    const st = document.createElement("style");
    st.id = "rc-css";
    st.textContent = `
/* レース中は、デュエルの表示と長い設定の欄を隠して、画面をすっきりさせる(設定は ⚙ で開く) */
.ct-hud.rc-on .ct-lp,.ct-hud.rc-on .ct-hand,.ct-hud.rc-on .ct-ticker,.ct-hud.rc-on .ct-left,.ct-hud.rc-on .ct-where,.ct-hud.rc-on .ct-next,.ct-hud.rc-on .ct-near{display:none!important}
.ct-hud.rc-on:not(.rc-opts) .ct-opts{display:none!important}
.ct-hud.rc-on.rc-opts .ct-opts{top:calc(96px + env(safe-area-inset-top));max-height:calc(100vh - 200px);overflow-y:auto}
body.rc .bd{display:none!important}
.rc-b{font-family:system-ui,"Hiragino Sans","Noto Sans JP",sans-serif;color:#fff;text-shadow:0 2px 4px rgba(0,0,0,.6)}
.rc-prog{left:10px;top:calc(10px + env(safe-area-inset-top));display:flex;gap:8px;align-items:flex-start;pointer-events:auto}
.rc-gear{width:34px;height:34px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(8,12,20,.6);color:#fff;font-size:1.1rem;cursor:pointer}
.rc-pbox{min-width:170px;padding:7px 12px 8px;background:linear-gradient(135deg,rgba(10,16,28,.78),rgba(10,16,28,.45));border-radius:12px;border-left:4px solid #ffb020}
.rc-pbox .k{font-size:.66rem;letter-spacing:.12em;opacity:.75}
.rc-pbox .d{font-size:1.45rem;font-weight:900;font-style:italic;font-variant-numeric:tabular-nums;line-height:1.05}
.rc-pbox .d small{font-size:.7rem;margin-left:3px}
.rc-pbar{height:5px;margin:5px 0 4px;background:rgba(255,255,255,.18);border-radius:3px;overflow:hidden}
.rc-pbar u{display:block;height:100%;width:0;background:linear-gradient(90deg,#ffb020,#ff5fa8);border-radius:3px}
.rc-pbox .tm{font-size:1rem;font-weight:800;font-variant-numeric:tabular-nums}
.rc-slotw{left:50%;top:calc(8px + env(safe-area-inset-top));transform:translateX(-50%);display:grid;justify-items:center;gap:3px;pointer-events:none}
.rc-slot{position:relative;width:84px;height:84px;display:grid;place-items:center;border-radius:22px;background:radial-gradient(circle at 50% 35%,rgba(40,52,80,.9),rgba(8,12,22,.85));border:3px solid rgba(255,255,255,.55);box-shadow:0 6px 20px rgba(0,0,0,.45),inset 0 0 18px rgba(120,200,255,.25);color:#7fe0ff;overflow:hidden}
.rc-slot .rc-ic{width:54px;height:54px;filter:drop-shadow(0 0 6px currentColor)}
.rc-slot.roll .rc-ic{animation:rc-sp .12s linear infinite}
.rc-slot.has{border-color:currentColor;box-shadow:0 0 22px currentColor,inset 0 0 18px currentColor;animation:rc-gl 1.2s ease-in-out infinite}
.rc-slot.got{animation:rc-got .35s ease-out}
.rc-iname{font-size:.72rem;font-weight:800}
.rc-key{display:inline-grid;place-items:center;min-width:22px;height:20px;padding:0 6px;font:800 .7rem/1 system-ui;border-radius:5px;background:linear-gradient(180deg,#3a4152,#232834);border:1px solid #59627a;border-bottom-width:3px;color:#fff}
.rc-list{position:relative;width:190px;margin-top:6px;pointer-events:none}
.rc-list .row{position:absolute;left:0;right:0;height:24px;display:flex;align-items:center;gap:6px;padding:0 8px;border-radius:7px;background:rgba(8,12,22,.62);font-size:.78rem;font-weight:700;transition:transform .45s cubic-bezier(.3,1.4,.5,1)}
.rc-list .row b{width:18px;text-align:right;font-style:italic;font-variant-numeric:tabular-nums}
.rc-list .row i{width:10px;height:10px;border-radius:50%;box-shadow:0 0 6px currentColor}
.rc-list .row span{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rc-list .row em{font-style:normal;font-size:.66rem;opacity:.75;font-variant-numeric:tabular-nums}
.rc-list .row.me{background:linear-gradient(90deg,rgba(255,150,30,.85),rgba(255,90,60,.7));box-shadow:0 0 12px rgba(255,140,40,.6)}
.rc-gauge{right:14px;bottom:calc(14px + env(safe-area-inset-bottom));display:flex;align-items:flex-end;gap:8px;pointer-events:none}
.rc-gw{position:relative;width:132px;height:110px}
.rc-gw svg{position:absolute;inset:0}
.rc-gw .v{position:absolute;left:0;right:0;top:40px;text-align:center;font-size:2.3rem;font-weight:900;font-style:italic;font-variant-numeric:tabular-nums;line-height:1}
.rc-gw .u{position:absolute;left:0;right:0;top:80px;text-align:center;font-size:.66rem;letter-spacing:.15em;opacity:.8}
.rc-gw .dr{position:absolute;left:28px;right:28px;bottom:2px;height:4px;border-radius:2px;background:rgba(255,255,255,.15);overflow:hidden;opacity:.3;transition:opacity .2s}
.rc-gw .dr.on{opacity:1}
.rc-gw .dr u{display:block;height:100%;width:0;background:linear-gradient(90deg,#8a5bff,#e3b8ff)}
.rc-big{font-weight:900;font-style:italic;line-height:.9;text-align:right;-webkit-text-stroke:2px rgba(0,0,0,.55)}
.rc-big b{font-size:4.6rem;font-variant-numeric:tabular-nums}
.rc-big small{font-size:1.6rem}
.rc-big.pop{animation:rc-up .5s cubic-bezier(.3,1.6,.5,1)}
.rc-big .of{display:block;font-size:.8rem;-webkit-text-stroke:0;opacity:.8;font-style:normal}
.rc-st{position:absolute;right:0;bottom:118px;font-size:.78rem;font-weight:800;color:#7dffb0;white-space:nowrap}
.rc-cd{left:50%;top:30%;transform:translate(-50%,-50%);display:grid;justify-items:center;gap:10px;pointer-events:none}
.rc-cd .lights{display:flex;gap:14px;padding:10px 16px;border-radius:18px;background:rgba(10,12,18,.85);border:2px solid rgba(255,255,255,.2)}
.rc-cd .lights i{width:34px;height:34px;border-radius:50%;background:#2a2d36;box-shadow:inset 0 3px 6px rgba(0,0,0,.6)}
.rc-cd .lights i.r{background:radial-gradient(circle at 40% 35%,#ff9a8a,#e8202a);box-shadow:0 0 22px #ff3040}
.rc-cd .lights i.g{background:radial-gradient(circle at 40% 35%,#b8ffb0,#20c84a);box-shadow:0 0 26px #30ff70}
.rc-cd .n{font-size:min(26vw,190px);font-weight:900;font-style:italic;line-height:1;color:#fff;-webkit-text-stroke:5px #1b2a52;text-shadow:0 8px 0 #1b2a52,0 0 40px rgba(120,200,255,.7)}
.rc-cd .n.go{color:#ffd23d;-webkit-text-stroke-color:#6a2a00;text-shadow:0 8px 0 #6a2a00,0 0 50px rgba(255,200,60,.9)}
.rc-cd .n.anim{animation:rc-cdn .9s cubic-bezier(.2,1.5,.4,1) both}
@keyframes rc-cdn{0%{transform:scale(2.4);opacity:0}25%{transform:scale(.92);opacity:1}40%{transform:scale(1.04)}100%{transform:scale(1);opacity:.95}}
@keyframes rc-up{0%{transform:scale(1.7)}100%{transform:scale(1)}}
@keyframes rc-sp{0%{transform:translateY(-14px) scale(.8);opacity:.3}50%{opacity:1}100%{transform:translateY(14px) scale(.8);opacity:.3}}
@keyframes rc-gl{50%{box-shadow:0 0 34px currentColor,inset 0 0 24px currentColor}}
@keyframes rc-got{0%{transform:scale(1.35)}100%{transform:scale(1)}}
.ct-hud.rc-on .ct-ctrl .rc-row{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr 1.5fr;gap:8px}
.ct-hud.rc-on .ct-ctrl .rc-row .ct-btn{height:52px;font-size:1.25rem}
.ct-hud.rc-on .rc-use{background:rgba(60,30,90,.85);border-color:#c58bff;font-size:1rem!important}
.ct-hud.rc-on .rc-use.has{background:rgba(120,60,200,.9);box-shadow:0 0 12px #c58bff}
.ct-hud.rc-on:not(.kb) .rc-gauge{bottom:calc(150px + env(safe-area-inset-bottom))}
.ct-hud.rc-on .ct-banner{bottom:calc(270px + env(safe-area-inset-bottom))}
.ct-hud.rc-on.kb .ct-banner{bottom:150px!important}
@media (max-width:899px){.rc-slot{width:64px;height:64px;border-radius:16px}.rc-slot .rc-ic{width:40px;height:40px}.rc-slotw{top:calc(58px + env(safe-area-inset-top))}.rc-list{width:150px}.rc-big b{font-size:3.2rem}.rc-gw{transform:scale(.8);transform-origin:100% 100%}.rc-pbox{min-width:130px}.rc-pbox .d{font-size:1.1rem}}
.rc-resb{min-width:min(92vw,460px)}
.rc-res{margin:12px auto 0;border-collapse:separate;border-spacing:0 4px;font-size:.92rem;width:100%}
.rc-res td{padding:5px 10px;text-align:left;color:#dfe4ec;background:rgba(255,255,255,.05)}
.rc-res td:first-child{border-radius:8px 0 0 8px;font-weight:900;font-style:italic;width:3em}
.rc-res td:last-child{border-radius:0 8px 8px 0;text-align:right;font-variant-numeric:tabular-nums}
.rc-res tr.me td{color:#1a0d00;background:linear-gradient(90deg,#ffd23d,#ff9a2e);font-weight:800}
.rc-res tr.p1 td:first-child{color:#ffd23d}
.rc-res i{display:inline-block;width:.75em;height:.75em;border-radius:50%;margin-right:6px}
`;
    document.head.appendChild(st);
  }
  // 順位の色(1位 金・2位 銀・3位 銅・ほかは白)
  const RCOL = ["#ffd23d", "#dfe6f0", "#ff9a5a"];
  const short = (n) => (n.length > 6 && n.includes("の") ? n.slice(n.lastIndexOf("の") + 1) : n);
  let el = null;
  function buildHud() {
    css();
    const hud = C.$("ct-hud");
    if (!hud) return;
    document.body.classList.add("rc");
    const mk = (id, cls, html, parent) => {
      const d = document.createElement("div");
      d.id = id;
      d.className = cls + " rc-b";
      d.innerHTML = html;
      (parent || hud).appendChild(d);
      return d;
    };
    const prog = mk("rc-prog", "rc-prog", `<button class="rc-gear" type="button" title="設定" aria-label="設定">⚙</button><div class="rc-pbox"><div class="k">ゴールまで</div><div class="d"><span id="rc-rem">0.00</span><small>km</small></div><div class="rc-pbar"><u id="rc-pb"></u></div><div class="tm" id="rc-tm">0:00.00</div></div>`);
    prog.querySelector(".rc-gear").addEventListener("click", () => hud.classList.toggle("rc-opts"));
    mk("rc-slotw", "rc-slotw", `<div class="rc-slot" id="rc-slot"><span class="rc-ic" id="rc-ic"></span></div><div class="rc-iname" id="rc-iname">アイテムなし</div><div><span class="rc-key">E</span> <small style="opacity:.75">で使う</small></div>`);
    // 順位の一覧は、右上の地図の下に入れる(地図の大きさが変わっても重ならない)
    const right = hud.querySelector(".ct-right");
    const list = mk("rc-list", "rc-list", R.map((r, i) => `<div class="row${i === 0 ? " me" : ""}" data-i="${i}"><b></b><i style="background:${r.css};color:${r.css}"></i><span>${esc(r.kind === "rival" ? short(r.name) : r.name)}</span><em></em></div>`).join(""), right || hud);
    list.style.height = R.length * 27 + "px";
    if (!right) (list.style.position = "absolute"), (list.style.right = "8px"), (list.style.top = "330px");
    mk("rc-gauge", "rc-gauge", `<div class="rc-gw"><svg viewBox="0 0 132 110"><defs><linearGradient id="rc-gg" x1="0" x2="1"><stop offset="0" stop-color="#4fd8ff"/><stop offset="1" stop-color="#b48bff"/></linearGradient><linearGradient id="rc-gb" x1="0" x2="1"><stop offset="0" stop-color="#ffd23d"/><stop offset="1" stop-color="#ff4f6a"/></linearGradient></defs><path d="M16 96 A54 54 0 1 1 116 96" fill="none" stroke="rgba(10,14,24,.7)" stroke-width="15" stroke-linecap="round"/><path id="rc-arc" d="M16 96 A54 54 0 1 1 116 96" fill="none" stroke="url(#rc-gg)" stroke-width="11" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/></svg><div class="v" id="rc-kmh">0</div><div class="u">km/h</div><div class="dr" id="rc-draft"><u id="rc-dbar"></u></div></div><div class="rc-big" id="rc-big"><b id="rc-pos">${R.length}</b><small>位</small><span class="of">/ ${R.length}人</span></div><div class="rc-st" id="rc-st"></div>`);
    const cd = mk("rc-cd", "rc-cd", `<div class="lights"><i></i><i></i><i></i></div><div class="n" id="rc-cdn"></div>`);
    cd.hidden = true;
    el = { rem: hud.querySelector("#rc-rem"), pb: hud.querySelector("#rc-pb"), tm: hud.querySelector("#rc-tm"), slot: hud.querySelector("#rc-slot"), ic: hud.querySelector("#rc-ic"), iname: hud.querySelector("#rc-iname"), rows: [...list.children], arc: hud.querySelector("#rc-arc"), kmh: hud.querySelector("#rc-kmh"), draft: hud.querySelector("#rc-draft"), dbar: hud.querySelector("#rc-dbar"), big: hud.querySelector("#rc-big"), pos: hud.querySelector("#rc-pos"), st: hud.querySelector("#rc-st"), cd, cdn: cd.querySelector("#rc-cdn"), lights: [...cd.querySelectorAll("i")], last: {} };
    // ◀ ▶ とアイテムのボタン(こぐ・ブレーキの上の段。タッチの端末だけ出る)
    const ctrl = hud.querySelector(".ct-ctrl");
    if (ctrl) {
      const row = document.createElement("div");
      row.id = "rc-row";
      row.className = "rc-row";
      row.innerHTML = `<button class="ct-btn rc-l" type="button" aria-label="左へ">◀</button><button class="ct-btn rc-r" type="button" aria-label="右へ">▶</button><button class="ct-btn rc-use" type="button">アイテム<small>E / Enter</small></button>`;
      ctrl.prepend(row);
      const hold = (b, k) => {
        const dn = (e) => (e.preventDefault(), (input[k] = 1));
        const up = () => (input[k] = 0);
        b.addEventListener("pointerdown", dn);
        for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, up);
      };
      hold(row.querySelector(".rc-l"), "tl");
      hold(row.querySelector(".rc-r"), "tr");
      row.querySelector(".rc-use").addEventListener("pointerdown", (e) => (e.preventDefault(), useMine()));
      el.use = row.querySelector(".rc-use");
    }
  }
  // カウントダウンの表示(毎コマ。変わったときだけ書きかえる)
  function cdHud() {
    if (!el) return;
    const L = el.last;
    const show = cdT > 0 || cdT > -0.9;
    if (el.cd.hidden === show) el.cd.hidden = !show;
    if (!show) return;
    const n = cdT > 3 ? "" : cdT > 0 ? String(Math.ceil(cdT)) : "GO!";
    if (L.cd !== n) {
      L.cd = n;
      el.cdn.textContent = n;
      el.cdn.className = "n" + (n === "GO!" ? " go" : "");
      void el.cdn.offsetWidth;
      if (n) el.cdn.classList.add("anim");
      const lit = cdT > 3 ? 0 : cdT > 0 ? 4 - Math.ceil(cdT) : 3;
      el.lights.forEach((x, i) => (x.className = cdT <= 0 ? "g" : i < lit ? "r" : ""));
    }
  }
  const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${String(Math.floor((t * 100) % 100)).padStart(2, "0")}`;
  function hud(s) {
    if (!el) return;
    const M = R[0], L = el.last, RL = C.routeLen();
    const rt = Math.max(0, s.t - (goAt == null ? s.t : goAt));
    el.rem.textContent = (Math.max(0, RL - s.along) / 1000).toFixed(2);
    el.pb.style.width = ((100 * s.along) / RL).toFixed(1) + "%";
    el.tm.textContent = fmtT(rt);
    if (L.rank !== rank) {
      el.pos.textContent = rank;
      el.big.style.color = RCOL[rank - 1] || "#fff";
      if (L.rank) el.big.classList.remove("pop"), void el.big.offsetWidth, el.big.classList.add("pop");
      L.rank = rank;
    }
    // アイテム枠: ルーレット中はアイコンを次々に替える
    let key = M.item, rolling = rollT > 0;
    if (rolling) key = KEYS[(rollIx = (rollIx + 1) % KEYS.length)];
    const sig = (key || "") + (rolling ? "r" : "");
    if (L.sig !== sig) {
      const got = L.sig && L.sig.endsWith("r") && !rolling && M.item;
      L.sig = sig;
      el.ic.innerHTML = key ? ITEMS[key].ic : "";
      el.slot.style.color = key ? ITEMS[key].col : "#7fe0ff";
      el.slot.classList.toggle("roll", rolling);
      el.slot.classList.toggle("has", !!M.item && !rolling);
      if (got) el.slot.classList.remove("got"), void el.slot.offsetWidth, el.slot.classList.add("got");
      el.iname.textContent = rolling ? "ルーレット…" : M.item ? ITEMS[M.item].name : "アイテムなし";
      el.iname.style.color = M.item && !rolling ? ITEMS[M.item].col : "#fff";
      if (el.use) el.use.classList.toggle("has", !!M.item && !rolling);
    }
    // 順位の一覧: 行を順位の位置へ動かす(CSS のアニメーション)
    const order = R.slice().sort((a, b) => (a.done && b.done ? a.ft - b.ft : a.done ? -1 : b.done ? 1 : b.along - a.along));
    for (let k = 0; k < order.length; k++) {
      const r = order[k], row = el.rows[R.indexOf(r)];
      const sig2 = k + (r === M ? "" : r.along > M.along ? "+" + Math.round(r.along - M.along) : String(Math.round(r.along - M.along)));
      if (row._s === sig2) continue;
      row._s = sig2;
      row.style.transform = `translateY(${k * 27}px)`;
      row.children[0].textContent = k + 1;
      row.children[0].style.color = RCOL[k] || "#fff";
      row.children[3].textContent = r === M ? "" : r.done ? "ゴール" : (r.along > M.along ? "+" : "") + Math.round(r.along - M.along) + "m";
    }
    // 速さのメーター(ダッシュ中は暖かい色)
    const kmh = s.v * 3.6;
    el.kmh.textContent = kmh.toFixed(0);
    el.arc.setAttribute("stroke-dasharray", `${Math.min(100, (kmh / 65) * 100).toFixed(1)} 100`);
    const warm = M.boostT > 0;
    if (L.warm !== warm) (L.warm = warm), el.arc.setAttribute("stroke", warm ? "url(#rc-gb)" : "url(#rc-gg)"), (el.kmh.style.color = warm ? "#ffd23d" : "#fff");
    el.draft.classList.toggle("on", draftOn || draftT > 0.05);
    el.dbar.style.width = Math.min(100, (draftT / 1.5) * 100).toFixed(0) + "%";
    const st = (M.shieldT > 0 ? `ウインドベスト ${M.shieldT.toFixed(0)}秒  ` : "") + (M.boostT > 0 ? "ダッシュ!" : draftOn ? "スリップストリーム…" : "");
    if (L.st !== st) (el.st.textContent = st), (L.st = st);
  }
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function pop(text, col) {
    const box = C && C.$("ct-pops");
    if (!box) return;
    const d = document.createElement("div");
    d.className = "ct-pop";
    d.textContent = text;
    if (col) d.style.color = col;
    box.appendChild(d);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => d.remove(), 1400);
  }
  // ゴールの順位表(自分がゴールした時点で、まだ走っている人は今の位置の順)。{ title, html }
  function result() {
    if (!on || !R.length) return null;
    const s = C.sim, M = R[0];
    const t0 = goAt || 0;
    M.done = true;
    M.ft = s.t;
    const list = R.slice().sort((a, b) => (a.done && b.done ? a.ft - b.ft : a.done ? -1 : b.done ? 1 : b.along - a.along));
    const L = C.routeLen();
    const rows2 = list
      .map((r, i) => {
        const t = r.done ? fmtT(Math.max(0, r.ft - t0)) : `あと${Math.max(0, L - r.along).toFixed(0)}m`;
        return `<tr class="${r === M ? "me" : ""} p${i + 1}"><td>${i + 1}位</td><td><i style="background:${r.css}"></i>${esc(r.kind === "rival" ? short(r.name) : r.name)}</td><td>${t}</td></tr>`;
      })
      .join("");
    const my = list.indexOf(M) + 1;
    if (el) el.cd.hidden = true;
    return { rank: my, title: `レース ${my}位 / ${R.length}人`, html: `<table class="rc-res">${rows2}</table>` };
  }

  // ---------- 入力 ----------
  function useMine() {
    if (!on || !R.length || rollT > 0) return;
    const s = C.sim;
    if (!s || s.paused || s.done) return;
    use(R[0]);
  }
  if (typeof window !== "undefined") {
    const typing = (e) => e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== "checkbox";
    window.addEventListener("keydown", (e) => {
      if (!on || typing(e)) return;
      const k = e.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") (input.l = 1), e.preventDefault();
      else if (k === "ArrowRight" || k === "d" || k === "D") (input.r = 1), e.preventDefault();
      else if ((k === "e" || k === "E" || k === "Enter") && !e.repeat) useMine(), e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      const k = e.key;
      if (k === "ArrowLeft" || k === "a" || k === "A") input.l = 0;
      else if (k === "ArrowRight" || k === "d" || k === "D") input.r = 0;
    });
    window.addEventListener("blur", () => (input.l = input.r = input.tl = input.tr = 0));
    // 始める前の画面の「レースモード」は、この端末に覚えておく
    document.addEventListener("DOMContentLoaded", () => {
      const cb = document.getElementById("ct-race0");
      if (!cb) return;
      try {
        cb.checked = localStorage.getItem("city_race") === "1";
      } catch (e) {}
      cb.addEventListener("change", () => {
        try {
          localStorage.setItem("city_race", cb.checked ? "1" : "0");
        } catch (e) {}
      });
    });
  }
  // ゲームパッド: 左スティックでハンドル、A(下のボタン)でアイテム
  let padSeen = false, padA = false;
  if (typeof window !== "undefined") window.addEventListener("gamepadconnected", () => (padSeen = true));
  function pollPad() {
    if (!padSeen || !navigator.getGamepads) return;
    const gp = navigator.getGamepads()[0];
    if (!gp) return;
    const x = gp.axes[0] || 0;
    input.gx = Math.abs(x) > 0.18 ? x : 0;
    const a = !!(gp.buttons[0] && gp.buttons[0].pressed);
    if (a && !padA) useMine();
    padA = a;
  }

  // ---------- 音(その場で作る。「BGM・効果音」がオンのときだけ) ----------
  let A = null; // { ac, out, noise }
  function audio() {
    const ac = C && C.audio && C.audio();
    if (!ac) return null;
    if (A && A.ac === ac) return A;
    const out = ac.createGain();
    out.gain.value = 0.32;
    out.connect(ac.destination);
    const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    A = { ac, out, noise: buf };
    return A;
  }
  function tone(a, t, f0, f1, dur, type, vol) {
    const o = a.ac.createOscillator(), g = a.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  function noise(a, t, dur, type, f0, f1, vol, q) {
    const src = a.ac.createBufferSource(), f = a.ac.createBiquadFilter(), g = a.ac.createGain();
    src.buffer = a.noise;
    f.type = type;
    f.Q.value = q || 1;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.05, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }
  function snd(name, vol = 1) {
    if (!sfxOn() || (C.sim && C.sim.speedX > 5)) return;
    const a = audio();
    if (!a) return;
    const t = a.ac.currentTime + 0.01, v = vol;
    try {
      switch (name) {
        case "pick": // 取った: 上がる3音(ペンタトニック)とキラッ
          [880, 1175, 1568].forEach((f, i) => tone(a, t + i * 0.055, f, f, 0.16, "triangle", 0.25 * v));
          tone(a, t + 0.17, 2637, 3136, 0.25, "sine", 0.08 * v);
          break;
        case "got": // ルーレットが止まった
          tone(a, t, 1046, 1046, 0.1, "square", 0.08 * v);
          tone(a, t + 0.08, 1568, 1568, 0.22, "triangle", 0.2 * v);
          break;
        case "boost": // 追い風: 風が吹き上がる
          noise(a, t, 0.9, "bandpass", 300, 2600, 0.5 * v, 1.2);
          tone(a, t, 110, 330, 0.7, "sawtooth", 0.06 * v);
          break;
        case "gel":
          tone(a, t, 520, 780, 0.12, "sine", 0.2 * v);
          tone(a, t + 0.1, 780, 1170, 0.18, "sine", 0.2 * v);
          noise(a, t + 0.05, 0.4, "bandpass", 500, 1800, 0.25 * v, 1);
          break;
        case "pad": // ブーストレーン: 短い上がり調子
          tone(a, t, 500, 1700, 0.18, "square", 0.07 * v);
          tone(a, t + 0.05, 750, 2400, 0.2, "triangle", 0.15 * v);
          noise(a, t, 0.35, "highpass", 1200, 5000, 0.2 * v, 0.7);
          break;
        case "sling": // 飛び出し
          tone(a, t, 180, 760, 0.38, "sawtooth", 0.07 * v);
          noise(a, t + 0.1, 0.5, "bandpass", 600, 3000, 0.3 * v, 2);
          break;
        case "throw":
          noise(a, t, 0.3, "highpass", 900, 3500, 0.3 * v, 0.8);
          break;
        case "splash": // バシャッ
          noise(a, t, 0.45, "lowpass", 4200, 500, 0.6 * v, 0.6);
          for (let i = 0; i < 4; i++) tone(a, t + 0.04 + i * 0.05, 900 + i * 260, 1500 + i * 200, 0.06, "sine", 0.05 * v);
          break;
        case "pop": // 紙吹雪がはじける
          noise(a, t, 0.08, "bandpass", 2500, 1500, 0.5 * v, 3);
          for (let i = 0; i < 6; i++) tone(a, t + 0.03 + i * 0.035, 1800 + ((i * 397) % 1300), 2400, 0.05, "triangle", 0.05 * v);
          break;
        case "drop":
          tone(a, t, 400, 220, 0.12, "triangle", 0.15 * v);
          break;
        case "shield": // ベスト: きらめく和音
          [784, 1175, 1568].forEach((f) => tone(a, t, f, f * 1.01, 0.5, "sine", 0.08 * v));
          noise(a, t, 0.3, "highpass", 3000, 6000, 0.1 * v, 0.5);
          break;
        case "bonk": // ゴツン(低い音)
          tone(a, t, 150, 55, 0.2, "sine", 0.5 * v);
          noise(a, t, 0.12, "lowpass", 900, 200, 0.3 * v, 0.7);
          break;
        case "rub": // 肩が触れる
          noise(a, t, 0.1, "bandpass", 700, 500, 0.12 * v, 2);
          break;
        case "pass": // 抜いた
          tone(a, t, 660, 990, 0.12, "triangle", 0.12 * v);
          break;
        case "beep": // カウントダウン
          tone(a, t, 660, 660, 0.18, "square", 0.12 * v);
          break;
        case "go":
          tone(a, t, 1320, 1320, 0.45, "square", 0.12 * v);
          tone(a, t, 1980, 1980, 0.45, "triangle", 0.1 * v);
          break;
        case "rank":
          tone(a, t, 1318, 1318, 0.08, "square", 0.05 * v);
          tone(a, t + 0.07, 1760, 1760, 0.14, "square", 0.05 * v);
          break;
      }
    } catch (e) {}
  }

  return {
    start,
    step,
    accel,
    side,
    rivalSide,
    frame,
    result,
    on: () => on,
    // 地図に描く: ほかの選手の位置と色
    dots(cb) {
      if (!on) return;
      for (let i = 2; i < R.length; i++) {
        const r = R[i];
        if (r.b.g.visible) cb(r.b.g.position.x, r.b.g.position.z, r.css);
        else {
          const q = C.riderPos(r.along, r.side);
          cb(q.x, q.z, r.css);
        }
      }
    },
    // 試験・開発用
    _st: () => ({ R, rows, pads, cones, shots, rank, rollT, draftT, input }),
    _give: (k) => R.length && ((R[0].item = k), (rollT = 0)),
    _hit: (i, kind, by) => R[i] && hit(R[i], kind, by == null ? null : R[by]),
    use: useMine,
    _rig: (k) => (rig = k),
    // 試験用: 今の位置でスタートの列に並び直して、カウントダウンからやり直す
    _grid() {
      const s = C.sim;
      for (let i = 2; i < R.length; i++) (R[i].along = s.along + 4 + 4 * (2 - Math.floor((i - 2) / 2))), (R[i].side = (i - 2) % 2 ? 1.3 : 0.15), (R[i].v = 0), (R[i].prevRel = null);
      s.rAlong = s.along;
      R[0].side = 0.15;
      R[0].sd = false;
      started = false;
      goAt = null;
    },
    ITEMS,
  };
})();

if (typeof module !== "undefined") module.exports = Race;
