// ガレージの3D表示(three.js)。工房の作業スタンドに載ったバイクと、乗ったときのライダーを描く。
// 部位ごとにまとめて描くので、光らせる・外す/付ける・分解して見せる、ができる。

const View3D = (() => {
  const T = () => window.THREE;
  const V = (p) => new (T().Vector3)(p.x, p.y, p.z || 0);

  let renderer, scene, camera, root, bikeGroup, riderGroup, envGroup, flowPoints;
  let container;
  let groups = {}; // 部位ID → THREE.Group
  let anim = { crank: 90, pedaling: true, exploded: 0, explodeTarget: 0, flow: false, rider: false };
  let state = null; // { fit結果, build, body }
  let cam = { az: 0.0, el: 0.12, dist: 2.6, target: null, goal: null };
  let highlightId = null;
  let mountAnim = {}; // 部位ID → { t, dir }
  let riderParts = [];
  let raf = 0;
  let lastT = 0;

  const COLORS = {
    tire: 0x17181b,
    rim: 0x2a2d34,
    metal: 0xb7bec6,
    dark: 0x1f2125,
    saddle: 0x121316,
    tape: 0x101113,
    jersey: 0x0a3d91,
    jersey2: 0xf2f4f8,
    shorts: 0x0e0f12,
    skin: 0xe0ac86,
    sock: 0xf5f5f5,
    shoe: 0xf2f2f2,
    sole: 0x1a1a1a,
    helmet: 0xf7f7f7,
    lens: 0x16202e,
  };

  // ---------- 初期化 ----------
  function create(el) {
    container = el;
    const THREE = T();
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    // PCの画面(倍率1)でも、少し大きく描いてから縮めて、細い線やロゴをなめらかにする
    renderer.setPixelRatio(Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)));
    renderer.outputEncoding = THREE.sRGBEncoding;
    // 写真のような明るさの出方と、床に落ちる影
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050607);
    scene.fog = new THREE.Fog(0x050607, 6, 14);
    // 工房の照明が映り込むように、周りの景色(環境マップ)を作る
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromEquirectangular(envTexture()).texture;
      pmrem.dispose();
    } catch (e) {
      // 環境マップが使えない端末では、照明だけで描く
    }
    camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3226, 0.35));
    const key = new THREE.DirectionalLight(0xfff4e6, 1.15);
    key.position.set(1.4, 3.6, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    keyLight = key;
    Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 0.5, far: 9 });
    key.shadow.bias = -0.0005;
    key.shadow.radius = 4;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9cc0ff, 0.4);
    fill.position.set(-3, 2, -1.5);
    scene.add(fill);
    // 後ろからの光(輪郭が光って、ショールームのように立体的に見える)
    const rim = new THREE.DirectionalLight(0xffffff, 0.55);
    rim.position.set(-0.5, 2.2, -3.5);
    scene.add(rim);
    root = new THREE.Group();
    scene.add(root);
    envGroup = new THREE.Group();
    scene.add(envGroup);
    buildEnvironment();
    cam.target = new THREE.Vector3(0.15, 0.55, 0);
    cam.goal = cam.target.clone();
    bindControls(renderer.domElement);
    resize();
    window.addEventListener("resize", resize);
    // PCの横並びレイアウトなど、入れ物の大きさだけが変わったときも描き直す
    if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(container);
    lastT = performance.now();
    loop();
  }

  // 周りの景色: 天井の照明(明るい四角)と、壁・床の色のグラデーション
  // 工房の照明の映り込み(塗装やリムに、天井のライトと窓の光が映る)
  function envTexture() {
    const THREE = T();
    const W = 2048, H = 1024;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#6b7482");
    grad.addColorStop(0.42, "#2c323b");
    grad.addColorStop(0.5, "#1a1d22");
    grad.addColorStop(0.58, "#111317");
    grad.addColorStop(1, "#08090b");
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    // 天井の細長いライト(塗装に白い線として映る)
    g.filter = "blur(3px)";
    g.fillStyle = "#ffffff";
    for (const [x, w] of [[120, 260], [620, 180], [1000, 300], [1500, 220]]) g.fillRect(x, 60, w, 34);
    for (const [x, w] of [[300, 160], [1250, 200]]) g.fillRect(x, 180, w, 22);
    // 窓(暖かい光)とソフトボックス
    g.fillStyle = "rgba(255,150,40,0.9)";
    g.fillRect(560, 430, 260, 18);
    g.fillStyle = "rgba(235,242,255,0.95)";
    g.fillRect(1660, 260, 160, 150);
    g.filter = "none";
    envCanvas = c;
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }
  let envCanvas = null;
  let keyLight = null;

  function resize() {
    if (!renderer || !container) return;
    const w = container.clientWidth || 360;
    const h = container.clientHeight || 300;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    sizePhoto();
    if (cam.auto !== false) cam.distGoal = fitDist();
  }

  // 画面の縦横比に合わせて、バイク(乗車中は人も)がちょうど収まる距離
  function fitDist() {
    const t = Math.tan(((camera ? camera.fov : 40) * Math.PI) / 360);
    const aspect = camera ? camera.aspect : 1;
    const w = anim.rider ? 2.3 : 1.95, h = anim.rider ? 2.15 : 1.4;
    return Math.max(1.5, w / 2 / (t * aspect), h / 2 / t);
  }

  // 工房: 床・壁・有孔ボード・作業台・マット・作業スタンド
  function buildEnvironment() {
    const THREE = T();
    // ハンガーの床: 黒っぽいコンクリートに、細い目地
    const floorTex = canvasTexture(512, (g, s) => {
      g.fillStyle = "#1a1d21";
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 5000; i++) {
        g.fillStyle = `rgba(${Math.random() < 0.5 ? "255,255,255" : "0,0,0"},${Math.random() * 0.05})`;
        g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
      }
      g.strokeStyle = "rgba(255,255,255,0.06)";
      g.lineWidth = 2;
      g.strokeRect(1, 1, s - 2, s - 2);
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(6, 6);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16, 32, 32), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.55 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = "floor";
    envGroup.add(floor);
    // 組み立て台: 黄色と黒の警告の縞で囲み、床の輪が光る
    const hazard = canvasTexture(256, (g, s) => {
      g.fillStyle = "#111";
      g.fillRect(0, 0, s, s);
      g.fillStyle = "#e0a400";
      for (let x = -s; x < s * 2; x += 32) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 16, 0);
        g.lineTo(x + 16 + s, s);
        g.lineTo(x + s, s);
        g.fill();
      }
    });
    hazard.wrapS = THREE.RepeatWrapping;
    for (const [x, z, w, d, rx] of [[0.15, -0.95, 3.2, 0.08, 16], [0.15, 0.95, 3.2, 0.08, 16], [-1.45, 0, 0.08, 1.98, 1], [1.75, 0, 0.08, 1.98, 1]]) {
      const t = hazard.clone();
      t.needsUpdate = true;
      t.repeat.set(rx, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }));
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.004, z);
      m.receiveShadow = true;
      envGroup.add(m);
    }
    const padRing = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.02, 96), new THREE.MeshStandardMaterial({ color: 0x110800, emissive: 0xff8a14, emissiveIntensity: 1.4, side: THREE.DoubleSide }));
    padRing.rotation.x = -Math.PI / 2;
    padRing.position.set(0.15, 0.005, 0);
    padRing.name = "padRing";
    envGroup.add(padRing);
    // 壁の照明(細長いライト)。塗装やリムにも映り込む
    const lightMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xe8f1ff, emissiveIntensity: 1.6 });
    for (const x of [-2.4, -0.8, 0.8, 2.4]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.035, 0.03), lightMat);
      bar.position.set(x, 2.75, -1.57);
      envGroup.add(bar);
    }
    const amberMat = new THREE.MeshStandardMaterial({ color: 0x110800, emissive: 0xff8a14, emissiveIntensity: 1.2 });
    for (const x of [-3.0, 3.0]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.03, 2.4, 0.03), amberMat);
      col.position.set(x, 1.3, -1.57);
      envGroup.add(col);
    }
    const glow = new THREE.PointLight(0xff8a14, 0.6, 3.2);
    glow.position.set(0.15, 0.15, 0.6);
    envGroup.add(glow);
    // ゴムマット
    const matTex = canvasTexture(128, (g, s) => {
      g.fillStyle = "#1c1e22";
      g.fillRect(0, 0, s, s);
      g.strokeStyle = "#26292e";
      g.lineWidth = 3;
      for (let x = 0; x < s; x += 16) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + 16, s);
        g.stroke();
      }
    });
    matTex.wrapS = matTex.wrapT = THREE.RepeatWrapping;
    matTex.repeat.set(6, 3);
    const rubber = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.1), new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.95 }));
    rubber.rotation.x = -Math.PI / 2;
    rubber.position.set(0.15, 0.003, 0);
    rubber.receiveShadow = true;
    envGroup.add(rubber);
    // 有孔ボードの壁
    // ハンガーの壁: 金属のパネル(継ぎ目・ボルト・番号の文字)。壁全体を1枚の絵で描く(繰り返さない)
    const pegTex = canvasTexture(2048, (g, s, H) => {
      g.fillStyle = "#1c2026";
      g.fillRect(0, 0, s, H);
      const cols = 10, rows = 4, pw = s / cols, ph = H / rows;
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
          const x = i * pw, y = j * ph;
          const sh = 26 + Math.floor(Math.random() * 10);
          g.fillStyle = `rgb(${sh},${sh + 3},${sh + 8})`;
          g.fillRect(x + 3, y + 3, pw - 6, ph - 6);
          for (let k = 0; k < 120; k++) {
            g.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`;
            g.fillRect(x + Math.random() * pw, y + Math.random() * ph, 1 + Math.random() * 30, 1);
          }
          g.fillStyle = "#0a0c0f";
          for (const [bx, by] of [[10, 10], [pw - 10, 10], [10, ph - 10], [pw - 10, ph - 10]]) {
            g.beginPath();
            g.arc(x + bx, y + by, 3, 0, Math.PI * 2);
            g.fill();
          }
        }
      // 下の方の警告の帯と、番号
      const by = H * 0.88;
      g.fillStyle = "#151515";
      g.fillRect(0, by, s, H * 0.06);
      g.fillStyle = "#c78f00";
      for (let x = 0; x < s; x += 40) {
        g.beginPath();
        g.moveTo(x, by);
        g.lineTo(x + 20, by);
        g.lineTo(x + 20 + H * 0.06, by + H * 0.06);
        g.lineTo(x + H * 0.06, by + H * 0.06);
        g.fill();
      }
      g.fillStyle = "rgba(230,235,241,0.55)";
      g.font = `bold ${Math.round(ph * 0.22)}px sans-serif`;
      g.fillText("BAY-03", pw * 1.2, ph * 0.55);
      g.font = `${Math.round(ph * 0.09)}px sans-serif`;
      g.fillText("FRAME ASSEMBLY / MAINTENANCE", pw * 1.2, ph * 0.72);
      g.fillStyle = "rgba(255,154,46,0.7)";
      g.font = `bold ${Math.round(ph * 0.14)}px sans-serif`;
      g.fillText("RC-07", pw * 7.4, ph * 1.6);
    }, 820);
    pegTex.anisotropy = 8;
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 4, 20, 8), new THREE.MeshStandardMaterial({ map: pegTex, roughness: 0.55, metalness: 0.6 }));
    wall.position.set(0, 2, -1.6);
    wall.receiveShadow = true;
    wall.name = "wall";
    envGroup.add(wall);
    // 横の壁(正面から見たときの背景)
    const side = new THREE.Mesh(new THREE.PlaneGeometry(6, 4, 12, 8), new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.6, metalness: 0.5 }));
    side.rotation.y = Math.PI / 2;
    side.position.set(-3.2, 2, 1.2);
    side.receiveShadow = true;
    envGroup.add(side);
    // 壁の工具(レンチ・ドライバー)
    const toolMat = new THREE.MeshStandardMaterial({ color: 0xc9cfd6, metalness: 0.9, roughness: 0.3 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1f6fe5, roughness: 0.6 });
    for (let i = 0; i < 8; i++) {
      const L = 0.18 + (i % 4) * 0.05;
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.018, L, 0.008), toolMat);
      t.position.set(-1.25 + i * 0.2, 1.65, -1.585);
      envGroup.add(t);
      const head = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.007, 8, 16), toolMat);
      head.position.set(t.position.x, 1.65 + L / 2 + 0.015, -1.585);
      envGroup.add(head);
      if (i % 2) {
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.09, 12), gripMat);
        grip.position.set(t.position.x + 0.1, 1.4, -1.58);
        envGroup.add(grip);
      }
    }
    // 作業台
    const wood = new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.7, roughness: 0.35 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.6, roughness: 0.45 });
    const bench = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.55), wood);
    top.position.y = 0.9;
    bench.add(top);
    for (const x of [-0.56, 0.56]) for (const z of [-0.24, 0.24]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.88, 0.04), steel);
      leg.position.set(x, 0.44, z);
      bench.add(leg);
    }
    const drawer = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.25, 0.5), new THREE.MeshStandardMaterial({ color: 0xc46a12, metalness: 0.4, roughness: 0.4 }));
    drawer.position.set(0, 0.7, 0);
    bench.add(drawer);
    bench.position.set(-2.1, 0, -1.2);
    bench.traverse((o) => o.isMesh && ((o.castShadow = true), (o.receiveShadow = true)));
    envGroup.add(bench);
    // 作業スタンド(整備モードのときだけ見せる)
    const stand = new THREE.Group();
    stand.name = "stand";
    const sMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.7, roughness: 0.35 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x1f6fe5, metalness: 0.3, roughness: 0.35 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 16, 24), sMat);
    pole.name = "pole";
    stand.add(pole);
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 10, 12), sMat);
      leg.name = "leg";
      leg.userData.ang = (i / 3) * Math.PI * 2;
      stand.add(leg);
    }
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.04, 0.04), sMat);
    arm.name = "arm";
    stand.add(arm);
    const clampM = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), accent);
    clampM.name = "clamp";
    stand.add(clampM);
    stand.traverse((o) => o.isMesh && (o.castShadow = true));
    envGroup.add(stand);
    buildClerk();
  }

  // 店員さん(メカニック)。タップすると相談できる
  let clerkGroup = null;
  let clerkArm = null;
  let clerkTap = null;
  let clerkWave = 0;
  function buildClerk() {
    const THREE = T();
    const g = new THREE.Group();
    g.name = "clerk";
    // 本物の人体モデルが読めないとき(と読み込みの間)用の、簡単な形。本物と同じ見た目に寄せる:
    // 金髪のロング、白い肌、白いTシャツ、デニムのオーバーオール(胸当てとつり紐)、白いブーツ、ピンクの時計
    const skin = skinMat(0xf4d6c6);
    const pants = fabricMat(0x34507c, { roughness: 0.8 });
    const shirt = fabricMat(0xf1f1ee, { roughness: 0.75 });
    const apronTex = canvasTexture(256, (c, sz) => {
      // デニムの綾織り
      c.fillStyle = "#34507c";
      c.fillRect(0, 0, sz, sz);
      for (let i = -sz; i < sz * 2; i += 3) {
        c.strokeStyle = i % 2 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.12)";
        c.beginPath();
        c.moveTo(i, 0);
        c.lineTo(i + sz, sz);
        c.stroke();
      }
      // ふちのステッチ・胸ポケット・ロゴ
      c.strokeStyle = "rgba(232,150,70,0.85)";
      c.setLineDash([4, 3]);
      c.strokeRect(sz * 0.05, sz * 0.05, sz * 0.9, sz * 0.9);
      c.strokeRect(sz * 0.22, sz * 0.26, sz * 0.56, sz * 0.36);
      c.setLineDash([]);
      c.fillStyle = "#eef0f3";
      c.font = `700 ${sz * 0.1}px "Rajdhani", sans-serif`;
      c.textAlign = "center";
      c.fillText("RIDE CAL", sz / 2, sz * 0.42);
      c.font = `600 ${sz * 0.065}px "Rajdhani", sans-serif`;
      c.fillText("BIKE GARAGE", sz / 2, sz * 0.53);
    });
    const apron = new THREE.MeshStandardMaterial({ map: apronTex, roughness: 0.85 });
    const cyl = (r1, r2, h, m, y, x = 0, z = 0) => {
      const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, 16, Math.max(1, Math.ceil(h / 0.05))), m);
      o.position.set(x, y, z);
      g.add(o);
      return o;
    };
    for (const s of [-1, 1]) {
      cyl(0.06, 0.05, 0.8, pants, 0.42, s * 0.085);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.14, 0.2), mat(0xf3f1ee, { roughness: 0.4, metalness: 0 }));
      boot.position.set(s * 0.085, 0.07, 0.03);
      g.add(boot);
    }
    cyl(0.15, 0.145, 0.18, pants, 0.86);
    cyl(0.165, 0.145, 0.5, shirt, 1.18);
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.165, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), shirt);
    shoulders.position.y = 1.42;
    shoulders.scale.y = 0.45;
    g.add(shoulders);
    // オーバーオールの胸当て(体の円柱は上ほど太いので、少し前へ傾ける)とつり紐
    const ap = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.34), apron);
    ap.position.set(0, 1.1, 0.158);
    ap.rotation.x = 0.04;
    g.add(ap);
    for (const s of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.17, 0.008), pants);
      strap.position.set(s * 0.085, 1.355, 0.143);
      g.add(strap);
    }
    cyl(0.045, 0.05, 0.1, skin, 1.5);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 40, 30), skin);
    head.position.y = 1.62;
    head.scale.set(0.9, 1.06, 0.98);
    g.add(head);
    // 顔: 白目と明るい茶色の瞳(カラコン)・まつ毛・明るいまゆ・鼻・耳・ピンクの口
    const hair = mat(0xc9a25e, { roughness: 0.9, metalness: 0 });
    for (const s of [-1, 1]) {
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.015, 12, 8), mat(0xf4f2ee, { roughness: 0.3 }));
      white.position.set(s * 0.036, 1.636, 0.09);
      white.scale.set(1.2, 0.8, 0.6);
      g.add(white);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 8), new THREE.MeshPhysicalMaterial({ color: 0x8a5a2e, roughness: 0.1, clearcoat: 1 }));
      iris.position.set(s * 0.035, 1.636, 0.096);
      g.add(iris);
      const lash = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.005, 0.008), mat(0x141010, { roughness: 0.8, metalness: 0 }));
      lash.position.set(s * 0.036, 1.6495, 0.096);
      lash.rotation.z = s * -0.15;
      g.add(lash);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.005, 0.008), mat(0xb08a5a, { roughness: 0.9, metalness: 0 }));
      brow.position.set(s * 0.038, 1.668, 0.087);
      brow.rotation.z = s * -0.1;
      g.add(brow);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), skin);
      ear.position.set(s * 0.094, 1.622, 0);
      ear.scale.set(0.4, 1, 0.75);
      g.add(ear);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.03, 12), skin);
    nose.position.set(0, 1.612, 0.1);
    nose.rotation.x = Math.PI / 2.4;
    g.add(nose);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.006, 0.006), mat(0xe27a8a, { roughness: 0.35, metalness: 0 }));
    mouth.position.set(0, 1.583, 0.098);
    g.add(mouth);
    // 金髪: 頭の上と後ろ、背中まで届くロング(顔の前はあけた、すそが広がる回転体)
    const back = new THREE.Mesh(new THREE.SphereGeometry(0.108, 24, 14, Math.PI * 0.2, Math.PI * 1.6, Math.PI * 0.3, Math.PI * 0.3), hair);
    back.position.set(0, 1.622, -0.004);
    back.rotation.y = Math.PI;
    g.add(back);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), hair);
    top.position.y = 1.65;
    top.scale.set(0.95, 0.85, 1.0);
    g.add(top);
    const longPts = [[0.098, 1.66], [0.108, 1.58], [0.13, 1.5], [0.175, 1.43], [0.182, 1.3]].map(([r, y]) => new THREE.Vector2(r, y));
    const longHair = new THREE.Mesh(new THREE.LatheGeometry(longPts, 24, Math.PI * 0.3, Math.PI * 1.4), mat(0xc9a25e, { roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
    g.add(longHair);
    // 腕: 左は下ろしてレンチを持つ、右は手を振れるように肩を中心に回す。Tシャツの半そでから先は素肌
    const armL = new THREE.Group();
    armL.position.set(-0.185, 1.4, 0);
    const ual = new THREE.Group();
    const sleeveM = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.048, 0.14, 16, 3), shirt);
    sleeveM.position.y = -0.07;
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.18, 16, 4), skin);
    upper.position.y = -0.22;
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.03, 0.27, 16, 6), skin);
    fore.position.y = -0.43;
    ual.add(sleeveM, upper, fore);
    armL.add(ual);
    const handL = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), skin);
    handL.position.y = -0.6;
    armL.add(handL);
    const watch = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.022, 16), mat(0xf08cb4, { roughness: 0.4, metalness: 0 }));
    watch.position.y = -0.545;
    armL.add(watch);
    const wrench = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.24, 0.01), mat(0xc9ced6, { metalness: 0.9, roughness: 0.25 }));
    wrench.position.set(0, -0.7, 0.03);
    armL.add(wrench);
    armL.rotation.z = -0.08;
    g.add(armL);
    clerkArm = new THREE.Group();
    clerkArm.position.set(0.185, 1.4, 0);
    const uar = ual.clone();
    clerkArm.add(uar);
    const handR = handL.clone();
    clerkArm.add(handR);
    clerkArm.rotation.z = 0.08;
    g.add(clerkArm);
    g.traverse((o) => o.isMesh && (o.castShadow = true));
    // 前輪の向こう側に立って、少しバイクの方を向く(スマホの横長でない画面でも見える位置)
    g.position.set(1.05, 0, -1.05);
    g.rotation.y = -0.35;
    envGroup.add(g);
    clerkGroup = g;
    loadClerkModel();
  }

  // ---------- 整備士の本物の人体モデル(Microsoft Rocketbox "Female_Adult_08"・MITライセンス) ----------
  // 金髪の「白ギャル」のメカニック: 白い肌・カラコン・まつ毛・チーク・つやのあるピンクの口紅・ピンクの爪。
  // 目を少し大きく・鼻を小さく・あごを少し細くして、口角を上げてにっこり(形と骨の位置で。素材を作るときに入れてある)
  // 服は白いTシャツに、デニムのサロペット(胸ポケットに店のロゴ)。白いブーツ・ピンクの時計
  // 読み込めたら、プログラムで組んだ整備士と入れ替える。読み込めなければ(オフラインなど)そのまま
  let clerkBones = null; // { rArm, rFore, head, spine }
  let clerkIdle = null; // { t, rest: Map(bone → quaternion) }
  function loadClerkModel() {
    if (!window.GLTFLoader) return;
    const THREE = T();
    const base = "assets/clerk/", ver = "?v=3"; // ver: モデルや絵を入れ替えたら上げる(古い絵と新しい形が混ざらないように)
    const texLoader = new THREE.TextureLoader();
    const tex = (name, srgb) => {
      const t = texLoader.load(base + name + ver);
      if (srgb) t.encoding = THREE.sRGBEncoding;
      t.flipY = false; // glTF の決まり(絵の上下を返さない)。このモデルの uv はその向きで作ってある
      t.anisotropy = 4;
      return t;
    };
    new window.GLTFLoader().load(
      base + "clerk.glb" + ver,
      (gltf) => {
        if (!clerkGroup) return;
        const model = gltf.scene;
        // 単位は m。身長 173cm(ヒール込み) → 1.63m に
        model.scale.setScalar(0.94);
        const bodyMap = tex("body_color.jpg", true), headMap = tex("head_color.webp", true);
        const bodyN = tex("body_normal.jpg"), headN = tex("head_normal.jpg");
        let hairMat = null; // 髪の房とまつ毛(透ける絵)。透ける所は描かない(影も同じ形になる)
        let eyeMat = null; // 目玉: つやのある面にする(肌用の「うぶ毛の光」をかけると、黒目が白っぽくなる)
        model.traverse((o) => {
          if (!o.isMesh && !o.isSkinnedMesh) return;
          o.castShadow = true;
          o.frustumCulled = false;
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          const out = ms.map((m) => {
            // 髪の房は裏と表の両方の面がモデルに入っているので、表だけ描く(法線は下の頭の面と同じ向き。房と頭皮の明るさがそろう)
            if (/opacity/i.test(m.name)) return hairMat || (hairMat = new THREE.MeshStandardMaterial({ map: tex("hair.webp", true), alphaTest: 0.42, roughness: 0.95, metalness: 0, envMapIntensity: 0.1, name: m.name }));
            if (/eye/i.test(m.name)) return eyeMat || (eyeMat = new THREE.MeshStandardMaterial({ map: headMap, roughness: 0.3, metalness: 0, envMapIntensity: 0.3, name: m.name }));
            const head = /head/i.test(m.name);
            const skin = new THREE.MeshPhysicalMaterial({
              map: head ? headMap : bodyMap,
              normalMap: head ? headN : bodyN,
              normalScale: new THREE.Vector2(0.6, 0.6),
              roughness: head ? 0.55 : 0.8,
              sheen: head ? 0.3 : 0.15,
              sheenColor: new THREE.Color(head ? 0xe8a888 : 0x8a9099).convertSRGBToLinear(),
              sheenRoughness: 0.5,
              envMapIntensity: 0.35,
              name: m.name,
            });
            if (head) {
              // 頭の絵の「透け具合」に、髪の場所を入れてある(髪 = 半分、肌 = 透けない。絵そのものは透けさせない)。
              // 髪の所は、肌用のつやと「うぶ毛の光」を消す(うしろや上から見たとき、頭のてっぺんが天井の明かりでてかてか光らないように)
              skin.onBeforeCompile = (sh) => {
                sh.fragmentShader = sh.fragmentShader
                  .replace("#include <map_fragment>", "#include <map_fragment>\n\tfloat hairK = clamp( ( 1.0 - sampledDiffuseColor.a ) * 2.0, 0.0, 1.0 );")
                  .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 1.0, hairK );")
                  .replace("vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;", "vec3 totalSpecular = ( reflectedLight.directSpecular + reflectedLight.indirectSpecular ) * ( 1.0 - 0.85 * hairK );")
                  .replace("outgoingLight = outgoingLight * sheenEnergyComp + sheenSpecular;", "outgoingLight = outgoingLight * sheenEnergyComp + sheenSpecular * ( 1.0 - hairK );");
              };
              skin.customProgramCacheKey = () => "clerkHeadA";
            }
            return skin;
          });
          o.material = Array.isArray(o.material) ? out : out[0];
        });
        const bone = (n) => model.getObjectByName(n);
        const b = { rArm: bone("Bip01_R_UpperArm"), rFore: bone("Bip01_R_Forearm"), lArm: bone("Bip01_L_UpperArm"), lFore: bone("Bip01_L_Forearm"), head: bone("Bip01_Head"), spine: bone("Bip01_Spine1"), rHand: bone("Bip01_R_Hand") };
        if (!b.rArm || !b.lArm) return;
        // Aポーズ(両腕を斜め下に広げた姿勢)から、腕を体の横に下ろす
        const rest = new Map();
        for (const k of Object.keys(b)) if (b[k]) rest.set(b[k], b[k].quaternion.clone());
        const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
        const rot = (bn, axis, a) => bn && bn.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis, a));
        // Aポーズから腕を下ろす。この骨組みでは、腕の骨のY軸まわりが体の面の中で腕を振る向き(測って決めた)
        // (下ろしすぎると腕が胴に埋まり、ひじを大きく曲げると手が股の前で重なるので、角度は控えめに。正面・横から描いて確かめた)
        rot(b.rArm, Y, -0.8);
        rot(b.lArm, Y, 0.8);
        // 腕を少し後ろへ引いて体の横に沿わせ、ひじは軽く曲げるだけ(手が太ももの横に来る)
        rot(b.rArm, Z, 0.15);
        rot(b.lArm, Z, 0.15);
        rot(b.rFore, Z, -0.15);
        rot(b.lFore, Z, -0.15);
        for (const k of Object.keys(b)) if (b[k]) rest.set(b[k], b[k].quaternion.clone());
        // 左手はにぎりこぶしにして、レンチをにぎる。手の骨の向き: x = 指の先、y = 手のひら側、z = 小指側(単位は m)
        // 指の3つの関節を手のひら側へ曲げる(人さし指〜小指。親指はそのまま)
        const curl = { 1: [1.1, 1.2, 0.8], 2: [1.15, 1.25, 0.8], 3: [1.2, 1.25, 0.8], 4: [1.25, 1.15, 0.8] };
        for (const f of [1, 2, 3, 4]) ["", "1", "2"].forEach((seg, k) => rot(bone(`Bip01_L_Finger${f}${seg}`), Z, curl[f][k]));
        const hand = bone("Bip01_L_Hand");
        if (hand) {
          // 細い柄の先に、口の開いた頭(スパナ)、反対側に輪(メガネ)。柄はこぶしの中を通り、親指側から前下へ出る
          // (下へぶら下げると太ももに埋まる。体の中心へ向けると不自然なので、少し外向き。横と正面から描いて確かめた)
          const wm = mat(0xc9ced6, { metalness: 0.9, roughness: 0.25 });
          const wrench = new THREE.Group();
          const handle = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.014, 0.005), wm);
          const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0055, 8, 18, Math.PI * 1.45), wm);
          jaw.position.x = 0.1;
          jaw.rotation.z = Math.PI * 0.275; // 口(すき間)を柄の先の向き(+x)へ
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0045, 8, 18), wm);
          ring.position.x = -0.096;
          wrench.add(handle, jaw, ring);
          const dir = new THREE.Vector3(0.5, -0.5, -0.7).normalize(); // 柄の向き(輪 → 口)
          const wide = new THREE.Vector3(0.906, 0, 0.42); // 柄の幅の向き(柄の向きと直角にそろえる)
          wide.sub(dir.clone().multiplyScalar(wide.dot(dir))).normalize();
          wrench.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dir, wide, new THREE.Vector3().crossVectors(dir, wide)));
          wrench.position.set(0.095, 0.022, 0.012).addScaledVector(dir, 0.05); // こぶしの中が、柄の輪の側に来るように
          wrench.traverse((o) => o.isMesh && (o.castShadow = true));
          hand.add(wrench);
        }
        // 入れ替え: 位置と向きは今の整備士のまま
        const g = clerkGroup;
        while (g.children.length) g.remove(g.children[0]);
        g.add(model);
        // タップ判定用の見えない柱(皮膚つきのメッシュは判定が不安定なので、こちらに当てる)
        const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 1.8, 10), new THREE.MeshBasicMaterial({ visible: false }));
        hit.name = "clerkHit";
        hit.position.y = 0.9;
        g.add(hit);
        clerkArm = null;
        clerkBones = b;
        clerkIdle = { t: 0, rest };
        photo.dirty = true;
      },
      undefined,
      () => {
        // 読み込めないときはプログラムで組んだ整備士のまま
      }
    );
  }

  // 店員さんをタップしたときに呼ぶ関数
  function onClerk(fn) {
    clerkTap = fn;
  }
  function waveClerk(sec = 2.5) {
    clerkWave = sec;
  }

  function canvasTexture(size, draw, h) {
    const THREE = T();
    const c = document.createElement("canvas");
    c.width = size;
    c.height = h || size;
    draw(c.getContext("2d"), size, h || size);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  // ---------- 質感 ----------
  function mat(color, opts = {}) {
    const THREE = T();
    return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.45, metalness: 0.2 }, opts));
  }

  // クリア塗装(フレームの塗装やカーボンのツヤ)
  // 塗装の仕上げ(ミッションのごほうび)
  const FINISH = {
    gloss: {},
    matte: { roughness: 0.75, clearcoat: 0, metalness: 0.02 },
    pearl: { roughness: 0.3, metalness: 0.15, sheen: 1, sheenColor: 0xf3e6ff, sheenRoughness: 0.35 },
    metal: { roughness: 0.28, metalness: 0.85, clearcoat: 1, clearcoatRoughness: 0.05 },
    holo: { roughness: 0.2, metalness: 0.6, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [200, 900] },
  };

  function paint(color, opts = {}) {
    const THREE = T();
    return new THREE.MeshPhysicalMaterial(Object.assign({ color, roughness: 0.38, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.55 }, opts));
  }

  let texCache = {};
  // カーボンの綾織り模様
  function carbonTex() {
    if (texCache.carbon) return texCache.carbon;
    const THREE = T();
    const t = canvasTexture(64, (g, s) => {
      g.fillStyle = "#16171a";
      g.fillRect(0, 0, s, s);
      const n = 8;
      const w = s / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const on = (i + j) % 4 < 2;
        const gr = g.createLinearGradient(i * w, j * w, i * w + w, j * w + w);
        gr.addColorStop(0, on ? "#2c2e33" : "#1b1c20");
        gr.addColorStop(1, on ? "#3a3d43" : "#232428");
        g.fillStyle = gr;
        g.fillRect(i * w + 0.5, j * w + 0.5, w - 1, w - 1);
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(24, 2);
    texCache.carbon = t;
    return t;
  }

  // タイヤのトレッド(細かい模様)
  function treadTex() {
    if (texCache.tread) return texCache.tread;
    const THREE = T();
    const t = canvasTexture(256, (g, s, h) => {
      g.fillStyle = "#1a1b1e";
      g.fillRect(0, 0, s, h);
      g.strokeStyle = "#232428";
      g.lineWidth = 1.5;
      for (let x = 0; x < s; x += 4) {
        g.beginPath();
        g.moveTo(x, 10);
        g.lineTo(x + 3, h - 10);
        g.stroke();
      }
      g.fillStyle = "#2b2c30";
      g.fillRect(0, 0, s, 8);
      g.fillRect(0, h - 8, s, 8);
    }, 32);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(30, 1);
    texCache.tread = t;
    return t;
  }

  // バーテープの巻き模様
  // バーテープの巻き目。color でテープの色(ミッションのごほうび)
  function tapeTex(color) {
    const key = "tape" + (color || "");
    if (texCache[key]) return texCache[key];
    const THREE = T();
    const base = new THREE.Color(color || "#121315");
    const line = base.clone().multiplyScalar(color ? 0.78 : 1.6);
    const t = canvasTexture(64, (g, s) => {
      g.fillStyle = "#" + base.getHexString();
      g.fillRect(0, 0, s, s);
      g.strokeStyle = "#" + line.getHexString();
      g.lineWidth = 6;
      for (let x = -s; x < 2 * s; x += 14) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + s, s);
        g.stroke();
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(30, 1);
    texCache[key] = t;
    return t;
  }

  // ---------- 人の質感(肌・ニットの生地・ロゴ入りジャージ) ----------
  // 細かいニットの凹凸(生地のざらつき。光の当たり方が布らしくなる)
  function knitBump() {
    if (texCache.knit) return texCache.knit;
    const THREE = T();
    const t = canvasTexture(128, (g, s) => {
      g.fillStyle = "#808080";
      g.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 2)
        for (let x = 0; x < s; x += 2) {
          const v = Math.round(110 + ((x * 7 + y * 13) % 5) * 9 + Math.random() * 30);
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fillRect(x, y, 2, 1);
        }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(8, 8);
    texCache.knit = t;
    return t;
  }
  // 肌の毛穴・むら
  function skinBump() {
    if (texCache.skinB) return texCache.skinB;
    const THREE = T();
    const t = canvasTexture(128, (g, s) => {
      g.fillStyle = "#808080";
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 2600; i++) {
        const v = Math.round(100 + Math.random() * 60);
        g.fillStyle = `rgba(${v},${v},${v},0.6)`;
        g.fillRect(Math.random() * s, Math.random() * s, 1, 1);
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 4);
    texCache.skinB = t;
    return t;
  }
  // 色は見た目どおり(sRGB)の値で指定し、計算用(リニア)に直して使う
  const srgb = (hex) => new (T().Color)(hex).convertSRGBToLinear();
  function skinMat(color = 0xc68a66) {
    const THREE = T();
    return new THREE.MeshPhysicalMaterial({ color: srgb(color), roughness: 0.5, sheen: 0.45, sheenColor: srgb(0xe8a888), sheenRoughness: 0.5, clearcoat: 0.06, clearcoatRoughness: 0.6, bumpMap: skinBump(), bumpScale: 0.0006, envMapIntensity: 0.35 });
  }
  function fabricMat(color, opts = {}) {
    const THREE = T();
    if (opts.sheenColor && opts.sheenColor.isColor) opts = Object.assign({}, opts, { sheenColor: opts.sheenColor.clone().convertSRGBToLinear() });
    return new THREE.MeshPhysicalMaterial(Object.assign({ color: srgb(color), roughness: 0.62, sheen: 0.25, sheenColor: srgb(0x4a505a), sheenRoughness: 0.45, bumpMap: knitBump(), bumpScale: 0.0012, envMapIntensity: 0.3 }, opts));
  }
  // 横から見える胸のロゴ(ジャージの円柱の、こちら側=u 0 の位置に来るように半分ずらす)
  function jerseyTex() {
    if (texCache.jersey) return texCache.jersey;
    const THREE = T();
    const t = canvasTexture(1024, (g, w, h) => {
      g.fillStyle = "#17191d";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#22252b";
      g.fillRect(w * 0.18, 0, w * 0.06, h);
      g.fillRect(w * 0.76, 0, w * 0.06, h);
      g.save();
      g.translate(w / 2, h * 0.62);
      g.rotate(-Math.PI / 2);
      g.font = `900 ${h * 0.05}px "Rajdhani", "Arial Black", sans-serif`;
      g.textAlign = "center";
      g.fillStyle = "#8a909b";
      g.fillText("RIDE CALORIE", 0, h * 0.04);
      g.restore();
      g.fillStyle = "#0c0d10";
      g.fillRect(w * 0.245, 0, 4, h);
    }, 512);
    t.wrapS = THREE.RepeatWrapping;
    t.offset.x = 0.5;
    texCache.jersey = t;
    return t;
  }

  // ヘルメットの通気口の模様
  function helmetTex() {
    if (texCache.helmet) return texCache.helmet;
    const t = canvasTexture(256, (g, s) => {
      // つや消しの黒いヘルメット。通気口は黒く深く、縁に細いグレーのライン
      g.fillStyle = "#2b2e34";
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < 9; i++) {
        const x = 10 + i * 27;
        g.fillStyle = "#08090b";
        g.beginPath();
        g.ellipse(x + 8, 95, 6, 46, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = "#4a4f57";
        g.lineWidth = 2;
        g.stroke();
      }
      g.fillStyle = "#5c626b";
      g.fillRect(0, 196, s, 6);
      g.font = "700 18px sans-serif";
      g.fillStyle = "#9aa1ab";
      g.fillText("RIDE CALORIE", 12, 228);
    });
    texCache.helmet = t;
    return t;
  }

  // ---------- 形を作る小道具 ----------
  // a から b への円柱。ra は a 側、rb は b 側の太さ(先細りにできる)。flat で断面を楕円に
  function tube(a, b, ra, material, flat = 1, rb) {
    const THREE = T();
    const A = V(a), B = V(b);
    const dir = new THREE.Vector3().subVectors(B, A);
    const L = dir.length();
    // 長いパイプは長さ方向にも区切る(細長い三角形は、写真モードの光の計算をとても遅く・不正確にする)
    const geo = new THREE.CylinderGeometry(rb == null ? ra : rb, ra, L, 24, Math.min(80, Math.max(1, Math.ceil(L / (((2 * Math.PI * Math.max(ra, rb || ra)) / 24) * 1.5)))));
    // 平たいパイプは形そのものを潰す(物の拡大率を縦横で変えると、写真モードの光の計算が崩れる)
    if (flat !== 1) geo.scale(1, 1, flat), (geo.userData.flat = flat);
    const m = new THREE.Mesh(geo, material);
    m.position.copy(A).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.userData.axis = { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } }; // 写真を貼るときに使う中心線
    return m;
  }

  function ball(center, r, material) {
    const THREE = T();
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), material);
    m.position.copy(V(center));
    m.userData.center = { x: center.x, y: center.y };
    return m;
  }

  function box(center, size, material) {
    const THREE = T();
    const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
    m.position.copy(V(center));
    return m;
  }

  // 歯車の形(チェーンリング・スプロケット)。z方向に厚み depth
  // いくつもの形を1つにまとめる(チェーンのコマなど、数が多いもの用)
  function mergeGeos(list) {
    const THREE = T();
    const flat = list.map((g) => (g.index ? g.toNonIndexed() : g));
    const count = flat.reduce((n, g) => n + g.attributes.position.count, 0);
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    let o = 0;
    for (const g of flat) {
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
      o += g.attributes.position.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    return out;
  }

  function gear(rOuter, teeth, depth, material, holeR, cut) {
    const THREE = T();
    const sh = new THREE.Shape();
    const rRoot = rOuter - 0.004;
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.3) / teeth) * Math.PI * 2;
      const a2 = ((i + 0.7) / teeth) * Math.PI * 2;
      const p = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
      if (i === 0) sh.moveTo(...p(rRoot, a0));
      else sh.lineTo(...p(rRoot, a0));
      sh.lineTo(...p(rOuter, a1));
      sh.lineTo(...p(rOuter, a2));
    }
    sh.closePath();
    if (holeR) {
      const hole = new THREE.Path();
      hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
      sh.holes.push(hole);
    }
    // 肉抜きの丸穴(cut: { n 個, r 穴の半径, at 中心からの距離 })
    if (cut && cut.r > 0.0015)
      for (let i = 0; i < cut.n; i++) {
        const a = ((i + 0.5) / cut.n) * Math.PI * 2;
        const h = new THREE.Path();
        h.absarc(Math.cos(a) * cut.at, Math.sin(a) * cut.at, cut.r, 0, Math.PI * 2, true);
        sh.holes.push(h);
      }
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 8 });
    geo.translate(0, 0, -depth / 2);
    return new THREE.Mesh(geo, material);
  }

  function group(id) {
    const THREE = T();
    const g = new THREE.Group();
    g.name = id;
    g.userData.slot = id;
    bikeGroup.add(g);
    groups[id] = g;
    return g;
  }

  // 前後のホイール。リムの高さ(mm)とタイヤ幅(mm)で形が変わる
  // o(省略可): { spokes 本数, radial ラジアル組み, spokeMat, hubMat, rimMat, track ブレーキ面の色, sidewall タイヤの横の線の色, mats 共有する材質の入れ物 }
  function wheel(center, R, tireW, rimMm, disc, gw, gt, o = {}) {
    const THREE = T();
    const tw = tireW / 1000;
    const rimOuter = R - tw * 0.92;
    const depth = Math.max(0.018, rimMm / 1000);
    const rimInner = rimOuter - depth;
    // タイヤ(タイヤの部位): トレッドの模様つき。回る
    const tireSpin = new THREE.Group();
    tireSpin.position.copy(V(center));
    tireSpin.userData.spin = true;
    const sm = o.mats || {};
    const tireMat = sm.tire || (sm.tire = new THREE.MeshStandardMaterial({ map: treadTex(), color: 0xffffff, roughness: 0.88, metalness: 0 }));
    tireSpin.add(new THREE.Mesh(new THREE.TorusGeometry(R - tw / 2, tw / 2, 16, 120), tireMat));
    // タイヤの横の細い線(文字は入れない。うすい茶色がかった灰色の帯だけ)
    if (o.sidewall != null) {
      const swMat = sm.sw || (sm.sw = mat(o.sidewall, { roughness: 0.8, metalness: 0 }));
      for (const zs of [-1, 1]) {
        const sw = new THREE.Mesh(new THREE.TorusGeometry(R - tw * 0.62, tw * 0.1, 6, 120), swMat);
        sw.position.z = zs * tw * 0.4;
        tireSpin.add(sw);
      }
    }
    gt.add(tireSpin);
    // リム・ハブ・スポーク(ホイールの部位): まとめて回す
    const spin = new THREE.Group();
    spin.position.copy(V(center));
    spin.userData.spin = true;
    const carbon = rimMm >= 30;
    const rimMat = o.rimMat || carbon
      ? o.rimMat || new THREE.MeshPhysicalMaterial({ map: carbonTex(), color: 0xffffff, roughness: 0.35, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08 })
      : mat(0x1d1f23, { metalness: 0.7, roughness: 0.3 });
    const hw = 0.0115; // リムの幅の半分
    const prof = [
      [rimInner + 0.003, 0],
      [rimInner + depth * 0.25, -hw * 0.85],
      [rimOuter - 0.004, -hw],
      [rimOuter, -hw * 0.9],
      [rimOuter, hw * 0.9],
      [rimOuter - 0.004, hw],
      [rimInner + depth * 0.25, hw * 0.85],
      [rimInner + 0.003, 0],
    ].map(([r, z]) => new THREE.Vector2(r, z));
    const rim = new THREE.Mesh(new THREE.LatheGeometry(prof, 96), rimMat);
    rim.rotation.x = Math.PI / 2;
    spin.add(rim);
    // アルミリムのブレーキ面(削り出しの灰色の帯。リムの横面の外側)
    if (o.track != null) {
      const trMat = sm.track || (sm.track = mat(o.track, { metalness: 0.85, roughness: 0.38 }));
      const tp = [
        [rimOuter - 0.0105, hw * 1.03],
        [rimOuter - 0.0005, hw * 0.95],
      ].map(([r, z]) => new THREE.Vector2(r, z));
      for (const zs of [1, -1]) {
        const g = new THREE.LatheGeometry(zs > 0 ? tp : tp.map((v) => new THREE.Vector2(v.x, -v.y)).reverse(), 96);
        const tr = new THREE.Mesh(g, trMat);
        tr.rotation.x = Math.PI / 2;
        spin.add(tr);
      }
    }
    // ハブ(胴とフランジ)
    const hubMat = o.hubMat || mat(0x2a2c31, { metalness: 0.8, roughness: 0.3 });
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.1, 20), hubMat);
    hub.rotation.x = Math.PI / 2;
    spin.add(hub);
    for (const z of [-0.03, 0.03]) {
      const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.004, 24), hubMat);
      fl.rotation.x = Math.PI / 2;
      fl.position.z = z;
      spin.add(fl);
    }
    // バルブ
    const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.03, 8), mat(0xcfd5db, { metalness: 0.9 }));
    valve.position.set(0, rimInner - 0.008, 0);
    spin.add(valve);
    if (disc) {
      const dp = [
        [0.02, 0.014],
        [rimInner + 0.01, 0.011],
        [rimInner + 0.01, -0.011],
        [0.02, -0.014],
      ].map(([r, z]) => new THREE.Vector2(r, z));
      const d = new THREE.Mesh(new THREE.LatheGeometry(dp, 64), rimMat);
      d.rotation.x = Math.PI / 2;
      spin.add(d);
    } else {
      // スポーク(細い棒をまとめて描く)。左右交互・接線組み
      const n = o.spokes || (rimMm >= 40 ? 20 : 24);
      const spokeGeo = new THREE.CylinderGeometry(0.0011, 0.0011, 1, 5, 10);
      const inst = new THREE.InstancedMesh(spokeGeo, o.spokeMat || mat(0x9aa3ad, { metalness: 0.9, roughness: 0.25 }), n);
      const m4 = new THREE.Matrix4();
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 0.03 : -0.03;
        const aH = (i / n) * Math.PI * 2;
        const aR = o.radial ? aH : aH + (i % 4 < 2 ? 1 : -1) * 0.35; // 接線組み(ラジアル組みなら真っすぐ外へ)
        const A = new THREE.Vector3(Math.cos(aH) * 0.024, Math.sin(aH) * 0.024, side);
        const B = new THREE.Vector3(Math.cos(aR) * (rimInner + 0.004), Math.sin(aR) * (rimInner + 0.004), 0);
        const dir = new THREE.Vector3().subVectors(B, A);
        const q = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
        m4.compose(A.clone().addScaledVector(dir, 0.5), q, new THREE.Vector3(1, dir.length(), 1));
        inst.setMatrixAt(i, m4);
      }
      spin.add(inst);
    }
    gw.add(spin);
  }

  // ドロップハンドルの片側の形
  function barPath(c, reach, drop, hw, side) {
    const THREE = T();
    const z = side * hw;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(c.x, c.y, side * 0.02),
      new THREE.Vector3(c.x, c.y, side * (hw - 0.04)),
      new THREE.Vector3(c.x + reach * 0.7, c.y + 0.005, z),
      new THREE.Vector3(c.x + reach, c.y - drop * 0.25, z),
      new THREE.Vector3(c.x + reach * 0.8, c.y - drop * 0.8, z + side * 0.01),
      new THREE.Vector3(c.x + reach * 0.3, c.y - drop, z + side * 0.015),
      new THREE.Vector3(c.x - 0.04, c.y - drop + 0.01, z + side * 0.015),
    ]);
  }

  // ---------- バイク ----------
  function buildBike(fit, build) {
    const THREE = T();
    if (bikeGroup) root.remove(bikeGroup);
    bikeGroup = new THREE.Group();
    root.add(bikeGroup);
    groups = {};
    const bk = fit.bike;
    const parts = build.parts;
    const at = (id) => (parts[id] && parts[id].attrs) || {};
    // 「装着済み(いまのバイク)」は、持ち主の実車(アルミの小さいフレーム・ドロップハンドル化)の形。ほかの構成は TCR の形
    if (build.look === "mine") myBike(bk, at, build);
    else tcrBike(bk, at, build);
    // 影を落とす・受ける
    bikeGroup.traverse((o) => o.isMesh && ((o.castShadow = true), (o.receiveShadow = true)));
    // 外しているパーツは隠す
    for (const id of Object.keys(groups)) {
      groups[id].visible = !(parts[id] && parts[id].mounted === false);
      groups[id].userData.offset = new THREE.Vector3();
      // 光らせる(選んだ部位の強調)のは部位ごとなので、材質は部位ごとに複製する。同じ部位の中では1つを使い回す(切り替えの手間を減らす)
      const own = new Map();
      groups[id].traverse((o) => {
        if (o.isMesh) {
          if (!own.has(o.material)) own.set(o.material, o.material.clone());
          o.material = own.get(o.material);
          o.userData.baseEmissive = o.material.emissive ? o.material.emissive.clone() : null;
          o.userData.baseEmissiveI = o.material.emissiveIntensity;
        }
      });
    }
    // タイヤとチューブは同じ場所にあるので、チューブを外したらタイヤを半透明にする
    if (parts.tubes && parts.tubes.mounted === false) {
      groups.tires.traverse((o) => o.isMesh && ((o.material.transparent = true), (o.material.opacity = 0.35)));
    }
  }

  // z軸向きの円柱(ボルト・軸・カップなど)
  function cylZ(x, y, z, r, len, material, seg = 24) {
    const m = new (T().Mesh)(new (T().CylinderGeometry)(r, r, len, seg), material);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    return m;
  }

  // スプロケット・リアディレイラー・チェーン(どの形のバイクでも同じ作り)。ringR/ringZ: チェーンが掛かるチェーンリングの半径と左右位置
  // m: { steel, darkAl, blackM, chainM, cogMat }
  function rearDrive(gg, bk, ringR, ringZ, m) {
    const THREE = T();
    const { steel, darkAl, blackM, chainM } = m;
    // スプロケット(11〜28T): 肉抜き穴つきの歯車を、スペーサーをはさんで重ねる
    const rx = bk.rearAxle.x, ry = bk.rearAxle.y;
    const cogs = [11, 12, 13, 14, 15, 17, 19, 21, 24, 28];
    // real: 実寸(ピッチ 12.7mm の歯数から外径を出す。28T で約118mm)、10速の間隔 3.95mm
    const cogRad = m.real ? (t) => 0.0127 / (2 * Math.sin(Math.PI / t)) + 0.0023 : (t) => 0.0042 * t + 0.002;
    const cogZ = m.real ? (i) => 0.052 - i * 0.00395 : (i) => 0.052 - i * 0.0039;
    cogs.forEach((t, i) => {
      const r = cogRad(t);
      const cog = gear(r, t, 0.0017, m.cogMat || steel, 0.0175, t >= 17 ? { n: t >= 24 ? 8 : 6, r: (r - 0.0275) * 0.36, at: 0.0175 + (r - 0.0215) * 0.5 } : null);
      cog.position.set(rx, ry, cogZ(i));
      cog.userData.spin = true;
      gg.add(cog);
    });
    gg.add(cylZ(rx, ry, cogZ(4.5), 0.0172, 0.041, darkAl, 24)); // フリーボディ
    // 大きい歯車(21〜28T)を支えるスパイダー(5本腕・少し暗い灰色)。いちばん内側の歯車の奥に置く
    if (m.spiderMat) {
      const sh = new THREE.Shape();
      sh.absarc(0, 0, 0.0185, 0, Math.PI * 2, false);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const arm = new THREE.Shape();
        const c = Math.cos(a), sn = Math.sin(a), w = 0.0055;
        arm.moveTo(c * 0.016 - sn * w, sn * 0.016 + c * w);
        arm.lineTo(c * 0.044 - sn * w * 0.8, sn * 0.044 + c * w * 0.8);
        arm.lineTo(c * 0.044 + sn * w * 0.8, sn * 0.044 - c * w * 0.8);
        arm.lineTo(c * 0.016 + sn * w, sn * 0.016 - c * w);
        arm.closePath();
        const ag = new THREE.ExtrudeGeometry(arm, { depth: 0.0024, bevelEnabled: false });
        const am = new THREE.Mesh(ag, m.spiderMat);
        am.position.set(rx, ry, cogZ(cogs.length - 1) - 0.0032);
        am.userData.spin = true;
        gg.add(am);
      }
      const hub = gear(0.0205, 20, 0.0024, m.spiderMat, 0.0172);
      hub.position.set(rx, ry, cogZ(cogs.length - 1) - 0.002);
      gg.add(hub);
    }
    const lock = gear(0.0165, 12, 0.003, steel, 0.006); // ロックリング
    lock.position.set(rx, ry, cogZ(0) + 0.003);
    gg.add(lock);
    // リアディレイラー: 取り付け部 → 平行四辺形のリンク → プーリーケージ(2枚の板の間にプーリー2つ)
    const ci = 4; // チェーンが掛かっている段(15T)
    const cz = cogZ(ci);
    const pulR = 0.0185;
    const pU = { x: rx + 0.012, y: ry - (cogRad(cogs[ci]) + pulR + 0.014), z: cz };
    const pL = { x: rx + 0.04, y: pU.y - 0.072, z: cz };
    const bK = { x: rx + 0.002, y: ry - 0.03 }; // Bナックル(ハンガーに付く側)
    const pK = { x: pU.x + 0.016, y: pU.y + 0.012 }; // Pナックル(ケージの軸)
    gg.add(cylZ(bK.x, bK.y, 0.067, 0.0125, 0.018, blackM, 24), cylZ(bK.x, bK.y, 0.077, 0.006, 0.003, steel, 6));
    gg.add(box({ x: bK.x + 0.012, y: bK.y - 0.004, z: 0.069 }, [0.022, 0.02, 0.014], blackM));
    for (const off of [-0.008, 0.008]) {
      const lk = tube({ x: bK.x + 0.014 + off * 0.3, y: bK.y - 0.012 - off, z: 0.07 }, { x: pK.x + 0.004 + off * 0.3, y: pK.y + 0.004 - off, z: cz + 0.02 }, 0.0055, off < 0 ? darkAl : blackM, 0.5);
      gg.add(lk);
    }
    gg.add(cylZ(pK.x, pK.y, cz + 0.016, 0.0115, 0.016, blackM, 24), cylZ(pK.x, pK.y, cz + 0.0255, 0.0045, 0.003, steel, 6));
    // ケージの板(プーリーを2つ囲む長円。中を抜いて軽くした形)
    const cdx = pL.x - pU.x, cdy = pL.y - pU.y, cLen = Math.hypot(cdx, cdy), cAng = Math.atan2(cdy, cdx);
    const plateShape = () => {
      const sh = new THREE.Shape();
      const r = 0.0125;
      sh.absarc(0, 0, r, Math.PI / 2, -Math.PI / 2, false);
      sh.absarc(cLen, 0, r, -Math.PI / 2, Math.PI / 2, false);
      sh.closePath();
      const slot = new THREE.Path();
      slot.absarc(cLen * 0.3, 0, 0.0048, Math.PI / 2, -Math.PI / 2, false);
      slot.absarc(cLen * 0.7, 0, 0.0048, -Math.PI / 2, Math.PI / 2, false);
      slot.closePath();
      sh.holes.push(slot);
      return sh;
    };
    for (const [dz, m] of [[0.0052, blackM], [-0.0062, darkAl]]) {
      const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(plateShape(), { depth: 0.0013, bevelEnabled: false, curveSegments: 10 }), m);
      plate.rotation.z = cAng;
      plate.position.set(pU.x, pU.y, cz + dz);
      gg.add(plate);
    }
    for (const pp of [pU, pL]) {
      const pul = gear(pulR, 11, 0.0028, mat(0x2e3036, { metalness: 0.3, roughness: 0.5 }), 0.004);
      pul.position.set(pp.x, pp.y, cz);
      pul.userData.spin = true;
      gg.add(pul);
      gg.add(cylZ(pp.x, pp.y, cz + 0.0072, 0.0038, 0.002, steel, 6), cylZ(pp.x, pp.y, cz, 0.0034, 0.013, steel, 10));
    }
    // 変速ワイヤー(アウターが後ろに輪を描いてチェーンステーへ)
    const cable = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bK.x + 0.02, bK.y - 0.002, 0.072),
      new THREE.Vector3(bK.x - 0.035, bK.y + 0.012, 0.07),
      new THREE.Vector3(bK.x - 0.05, bK.y + 0.05, 0.062),
      new THREE.Vector3(bK.x - 0.012, bK.y + 0.065, 0.05),
      new THREE.Vector3(rx + 0.07, ry + 0.012, 0.04),
    ]);
    gg.add(new THREE.Mesh(new THREE.TubeGeometry(cable, 40, 0.0024, 8, false), mat(0x101114, { roughness: 0.6 })));
    gg.add(cylZ(bK.x + 0.022, bK.y - 0.002, 0.072, 0.004, 0.006, steel, 10));
    // チェーン: 1コマずつ(外プレート・内プレート・ローラー)。歯車に接する線をたどって並べる
    {
      const pitch = 0.0127;
      // 回る向き s: 反時計回り +1 / 時計回り -1(右が前)
      const circ = [
        { c: [0, 0], r: ringR - 0.0035, s: -1 },
        { c: [pL.x, pL.y], r: pulR - 0.003, s: -1 },
        { c: [pU.x, pU.y], r: pulR - 0.003, s: 1 },
        { c: [rx, ry], r: cogRad(cogs[ci]) - 0.0035, s: -1 },
      ];
      const n = circ.length;
      const tan = circ.map((A, i) => {
        const B = circ[(i + 1) % n];
        const dx = B.c[0] - A.c[0], dy = B.c[1] - A.c[1], D = Math.hypot(dx, dy), phi = Math.atan2(dy, dx);
        const k = Math.max(-0.999, Math.min(0.999, (A.r * A.s - B.r * B.s) / D));
        for (const sg of [1, -1]) {
          const th = phi + sg * Math.acos(k);
          const R = [Math.cos(th), Math.sin(th)], u = [-R[1], R[0]];
          if (dx * u[0] + dy * u[1] > 0) return { a: [A.c[0] + A.r * A.s * R[0], A.c[1] + A.r * A.s * R[1]], b: [B.c[0] + B.r * B.s * R[0], B.c[1] + B.r * B.s * R[1]] };
        }
      });
      const line = [];
      for (let i = 0; i < n; i++) {
        const C = circ[i], inn = tan[(i + n - 1) % n].b, out = tan[i].a;
        let a0 = Math.atan2(inn[1] - C.c[1], inn[0] - C.c[0]), a1 = Math.atan2(out[1] - C.c[1], out[0] - C.c[0]);
        if (C.s > 0) while (a1 < a0) a1 += Math.PI * 2;
        else while (a1 > a0) a1 -= Math.PI * 2;
        const steps = Math.max(2, Math.ceil((Math.abs(a1 - a0) * C.r) / 0.002));
        for (let j = 0; j <= steps; j++) {
          const t = a0 + ((a1 - a0) * j) / steps;
          line.push([C.c[0] + Math.cos(t) * C.r, C.c[1] + Math.sin(t) * C.r]);
        }
        const st2 = Math.ceil(Math.hypot(tan[i].b[0] - out[0], tan[i].b[1] - out[1]) / 0.002);
        for (let j = 1; j < st2; j++) line.push([out[0] + ((tan[i].b[0] - out[0]) * j) / st2, out[1] + ((tan[i].b[1] - out[1]) * j) / st2]);
      }
      // 線の上を、コマの長さずつ歩いてピンの位置を決める(コマ数は偶数にして、長さを少しだけ合わせる)
      const cum = [0];
      for (let i = 1; i <= line.length; i++) {
        const p0 = line[i - 1], p1 = line[i % line.length];
        cum.push(cum[i - 1] + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
      }
      const total = cum[cum.length - 1];
      const links = Math.round(total / pitch / 2) * 2;
      const at = (d) => {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < d) i++;
        const f = (d - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
        const p0 = line[i - 1], p1 = line[i % line.length];
        return [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
      };
      // チェーンラインは、前(チェーンリング)から後ろ(スプロケット)へ少し内側に寄る
      const zAt = (x) => cz + (ringZ - cz) * Math.max(0, Math.min(1, (x - (rx + 0.04)) / (-0.02 - (rx + 0.04))));
      const plateSh = new THREE.Shape();
      plateSh.absarc(-pitch / 2, 0, 0.0041, Math.PI / 2, -Math.PI / 2, false);
      plateSh.absarc(pitch / 2, 0, 0.0041, -Math.PI / 2, Math.PI / 2, false);
      plateSh.closePath();
      const plateGeo = new THREE.ExtrudeGeometry(plateSh, { depth: 0.0009, bevelEnabled: false, curveSegments: 4 });
      plateGeo.translate(0, 0, -0.00045);
      const rollGeo = new THREE.CylinderGeometry(0.0037, 0.0037, 0.0044, 10);
      rollGeo.rotateX(Math.PI / 2);
      const parts = [];
      const M = new THREE.Matrix4();
      for (let i = 0; i < links; i++) {
        const p0 = at((i / links) * total), p1 = at((((i + 1) % links) / links) * total || total);
        const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2, ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
        const z0 = zAt(mx);
        const half = i % 2 ? 0.0024 : 0.0034;
        for (const sgn of [-1, 1]) {
          M.makeRotationZ(ang).setPosition(mx, my, z0 + sgn * half);
          parts.push(plateGeo.clone().applyMatrix4(M));
        }
        M.makeTranslation(p0[0], p0[1], zAt(p0[0]));
        parts.push(rollGeo.clone().applyMatrix4(M));
      }
      gg.add(new THREE.Mesh(mergeGeos(parts), chainM));
    }
  }

  // ---------- 持ち主の実車(装着済み): 小さいサイズのアルミのロードフレーム ----------
  // つや消しの黒。トップチューブは濃いガンメタ、ダウンチューブは少し灰色がかった黒。丸パイプ・後ろ下がりのトップチューブ・短いヘッドチューブ。
  // カーボン調の灰色のストレートフォーク、ワイヤーは外を回す。文字・ロゴ・ステッカーは一切入れない(無地の面だけ)
  // 乗る人が触れる所(サドル上面・ブラケット・ペダル・BB・車軸)は fit の値のまま。フレームの見た目だけ小さいサイズの形にする
  function myBike(bk, at, build) {
    const THREE = T();
    const p = bk.p, g = bk.g;
    const bb = { x: 0, y: 0, z: 0 };
    const up = bk.up, sd = bk.seatDir;
    const unit = (a, b) => {
      const d = { x: b.x - a.x, y: b.y - a.y, z: (b.z || 0) - (a.z || 0) };
      const l = Math.hypot(d.x, d.y, d.z) || 1;
      return { x: d.x / l, y: d.y / l, z: d.z / l };
    };
    const withZ = (a, z) => ({ x: a.x, y: a.y, z });
    // いくつもの部品を1つの形に焼き込む(位置・向きをそのまま頂点に移す)。描く命令が1回で済む
    const bake = (meshes, material) => {
      const gs = meshes.map((m) => {
        m.updateMatrix();
        const ge = m.geometry.clone().applyMatrix4(m.matrix);
        m.geometry.dispose();
        return ge;
      });
      return new THREE.Mesh(mergeGeos(gs), material);
    };
    const curveTube = (pts, r, seg = 24, rs = 8) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => V(q))), seg, r, rs, false));

    // 材質(同じ物は1つを使い回す)
    const M = {
      frame: paint(0x030304, { roughness: 0.82, metalness: 0, clearcoat: 0.05, clearcoatRoughness: 0.75, envMapIntensity: 0.22 }), // つや消しの深い黒(街の光でも灰色に浮かない)
      top: paint(0x2b2d31, { roughness: 0.42, metalness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 0.5 }), // トップチューブ(濃いガンメタ)
      down: paint(0x08090a, { roughness: 0.74, metalness: 0.04, clearcoat: 0.08, clearcoatRoughness: 0.65, envMapIntensity: 0.3 }), // ダウンチューブ(ほんの少し灰色がかった黒)
      fork: new THREE.MeshPhysicalMaterial({ map: carbonTex(), color: new THREE.Color().setRGB(1.6, 1.62, 1.68), roughness: 0.4, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.15, envMapIntensity: 0.5 }), // カーボン調の灰色
      black: mat(0x0c0d0f, { metalness: 0.35, roughness: 0.45, envMapIntensity: 0.5 }), // 黒い小物(ディレイラー・ケージなど)
      gloss: paint(0x0b0c0e, { roughness: 0.25, metalness: 0.2 }), // つやのある黒(ヘッドパーツ・キャップ)
      silver: mat(0xc9cdd2, { metalness: 0.88, roughness: 0.26 }), // アルミの銀(クランク・ハブ・ブレーキ)
      steel: mat(0xc4c9d0, { metalness: 0.95, roughness: 0.22 }),
      white: mat(0xe4e6e8, { metalness: 0.55, roughness: 0.3 }), // シートクランプ(白っぽい銀)
      ring: mat(0x17181b, { metalness: 0.6, roughness: 0.34 }), // 黒いチェーンリング
      cog: mat(0xb4b9bf, { metalness: 0.85, roughness: 0.3 }), // スプロケット(鋼の銀灰色)
      cogSpider: mat(0x6c7178, { metalness: 0.8, roughness: 0.38 }), // スプロケットのスパイダー(少し暗い灰色)
      chain: mat(0x868c94, { metalness: 0.92, roughness: 0.34 }),
      housing: mat(0x0d0e10, { roughness: 0.5, metalness: 0.1 }), // ワイヤーのアウター
      wire: mat(0xb9bec4, { metalness: 0.95, roughness: 0.3 }), // むき出しのインナー
      rubber: mat(0x111214, { roughness: 0.82, metalness: 0 }), // ブラケットのゴム・ブレーキシュー
      red: mat(0xd2202a, { metalness: 0.5, roughness: 0.35 }), // ペダルのピン・スマホマウントの差し色
    };

    // ===== フレーム =====
    const gf = group("frame");
    // シートチューブは小さいサイズ(サドルの下にシートポストが長く出る)。ヘッドチューブも短く、上はコラムスペーサーで埋める
    const stLen = Math.min(g.seatTube, Math.max(0.38, p.saddleHeight - 0.235));
    const stTop = mul3(sd, stLen);
    const htDrop = Math.max(0.015, Math.min(0.04, g.headTube - 0.12));
    const htTop = add3(bk.htTop, mul3(up, -htDrop));
    const htBot = add3(bk.htBot, mul3(up, -0.004));
    const ttF = add3(htTop, mul3(up, -0.026));
    const ttR = mul3(sd, stLen - 0.032);
    const dtF = add3(bk.htBot, mul3(up, 0.036));
    gf.add(tube(htBot, htTop, 0.0212, M.frame, 1, 0.0198)); // ヘッドチューブ(下が少し太い)
    gf.add(tube(ttF, ttR, 0.0162, M.top, 1, 0.0152)); // トップチューブ
    gf.add(tube(dtF, bb, 0.0196, M.down, 1, 0.0212)); // ダウンチューブ
    gf.add(tube(bb, stTop, 0.0172, M.frame, 1, 0.0159)); // シートチューブ
    gf.add(ball(ttR, 0.0163, M.frame)); // トップチューブとシートチューブのつなぎ目
    // BB(ハンガー)
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.0215, 0.0215, 0.07, 24), M.frame);
    shell.rotation.x = Math.PI / 2;
    gf.add(shell);
    // シートステー(つなぎ目のすぐ下から)とチェーンステー
    const ssTop = mul3(sd, stLen - 0.046);
    const ra = bk.rearAxle;
    for (const s of [-1, 1]) {
      const drop = { x: ra.x, y: ra.y, z: s * 0.064 };
      gf.add(tube(withZ(ssTop, s * 0.015), drop, 0.0086, M.frame, 1, 0.0066));
      gf.add(tube({ x: -0.012, y: 0.004, z: s * 0.031 }, drop, 0.0118, M.frame, 1, 0.0076));
      // エンド(車軸を受ける板)
      gf.add(box(add3(drop, { x: 0.006, y: 0.006 }), [0.032, 0.03, 0.006], M.frame));
    }
    // ブレーキの台座(シートステーのブリッジ): 後ろの車軸から約35cm
    const ssDir = unit(ra, ssTop);
    const ssLen = Math.hypot(ssTop.x - ra.x, ssTop.y - ra.y);
    const brT = Math.min(0.92, 0.352 / ssLen);
    const brC = { x: ra.x + ssDir.x * 0.352, y: ra.y + ssDir.y * 0.352 };
    const brZ = 0.064 + (0.015 - 0.064) * brT;
    gf.add(tube({ x: brC.x, y: brC.y, z: -brZ }, { x: brC.x, y: brC.y, z: brZ }, 0.0062, M.frame));
    // 変速機のハンガー(右のエンドから下へ)
    gf.add(box({ x: ra.x + 0.004, y: ra.y - 0.022, z: 0.067 }, [0.018, 0.03, 0.005], M.black));
    // シートクランプ(白っぽい銀の輪と締めボルト)
    gf.add(tube(add3(stTop, mul3(sd, -0.014)), add3(stTop, mul3(sd, 0.004)), 0.0186, M.white));
    gf.add(box(add3(stTop, add3(mul3(sd, -0.005), { x: -0.022 })), [0.016, 0.012, 0.03], M.white));
    // ワイヤーの受け(ヘッドチューブの横・トップチューブの上)
    const ttDir = unit(ttF, ttR);
    const ttUp = { x: -ttDir.y, y: ttDir.x };
    const stopF = add3(ttF, add3(mul3(ttDir, 0.075), mul3(ttUp, 0.0175)));
    const stopR = add3(ttR, add3(mul3(ttDir, -0.06), mul3(ttUp, 0.0175)));
    const dtDir = unit(dtF, bb);
    const dtSide = add3(dtF, mul3(dtDir, 0.05));
    const bits = [];
    for (const st of [stopF, stopR]) bits.push(tube(add3(st, mul3(ttDir, -0.009)), add3(st, mul3(ttDir, 0.009)), 0.0042, null));
    for (const s of [-1, 1]) bits.push(tube(withZ(add3(dtSide, mul3(dtDir, -0.008)), s * 0.021), withZ(add3(dtSide, mul3(dtDir, 0.008)), s * 0.021), 0.004, null)); // 左右の受け(左は使っていない)
    gf.add(bake(bits, M.black));

    // ===== フォーク: カーボン調のまっすぐな刃。根元が太く、先が細い =====
    const gk = group("fork");
    const crownC = add3(bk.htBot, mul3(up, -0.02));
    gk.add(tube(withZ(crownC, -0.045), withZ(crownC, 0.045), 0.024, M.fork, 0.6));
    for (const s of [-1, 1]) {
      const top = withZ(add3(crownC, mul3(up, -0.008)), s * 0.035);
      gk.add(tube(top, { x: bk.frontAxle.x, y: bk.frontAxle.y + 0.006, z: s * 0.05 }, 0.0195, M.fork, 0.55, 0.0085));
      gk.add(box({ x: bk.frontAxle.x + 0.002, y: bk.frontAxle.y + 0.004, z: s * 0.05 }, [0.02, 0.024, 0.006], M.black));
    }

    // ===== ホイールとタイヤ: 低いアルミのリム(黒)、黒いスポーク(前20本ラジアル・後ろ24本)、銀のハブ =====
    const gw = group("wheels");
    const gt = group("tires");
    group("tubes"); // 見えないが、選ぶとタイヤと一緒に光らせる
    const w = at("wheels");
    const tireW = at("tires").width || 25;
    const wm = {};
    const wo = { rimMat: mat(0x121315, { metalness: 0.55, roughness: 0.35 }), spokeMat: mat(0x101114, { metalness: 0.5, roughness: 0.4 }), hubMat: M.silver, track: 0x6f747a, sidewall: 0x7c7466, mats: wm };
    const rimMm = (v) => Math.min(24, v || 22);
    wheel(bk.frontAxle, bk.R, tireW, rimMm(w.rimFront), false, gw, gt, Object.assign({ spokes: 20, radial: true }, wo));
    wheel(bk.rearAxle, bk.R, tireW, rimMm(w.rimRear), false, gw, gt, Object.assign({ spokes: 24 }, wo));
    // クイックリリース(左側のレバー)
    const qr = [];
    for (const ax of [bk.frontAxle, bk.rearAxle]) {
      qr.push(box({ x: ax.x - 0.022, y: ax.y + 0.004, z: -0.064 }, [0.058, 0.009, 0.006], null));
      qr.push(cylZ(ax.x, ax.y, -0.062, 0.008, 0.01, null, 16));
      qr.push(cylZ(ax.x, ax.y, 0.062, 0.007, 0.008, null, 16));
    }
    gw.add(bake(qr, M.silver));

    // ===== 駆動系: 銀のアルミクランク(スクエアテーパー風・5本腕のスパイダー)・黒いチェーンリング1枚・黒い変速機 =====
    // 歯数は groupset の ringTeeth で変えられる(初期値 42T。130BCD の 52T にも付け替えられる)。外径はピッチ 12.7mm から出す
    const gg = group("groupset");
    const ringT = Math.max(38, Math.min(56, Math.round(at("groupset").ringTeeth || 42)));
    const ringR = 0.0127 / (2 * Math.sin(Math.PI / ringT)) + 0.0025, ringZ = 0.049; // 42T で外径約175mm
    const ring = gear(ringR, ringT, 0.0038, M.ring, 0.0575);
    ring.position.z = ringZ;
    ring.userData.crank = true;
    gg.add(ring);
    const spider = new THREE.Group();
    spider.userData.crank = true;
    const boltR = 0.065; // 130mm の BCD(ボルトは中心から 65mm)
    const spiderParts = [], bolts = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.PI / 2; // 1本はクランクの腕の向き
      const sh = new THREE.Shape();
      sh.moveTo(0.016, -0.0105);
      sh.lineTo(boltR, -0.0062);
      sh.absarc(boltR, 0, 0.0062, -Math.PI / 2, Math.PI / 2, false);
      sh.lineTo(0.016, 0.0105);
      sh.closePath();
      const arm = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.0045, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 8 }));
      arm.rotation.z = a;
      arm.position.z = ringZ + 0.002;
      spiderParts.push(arm);
      bolts.push(cylZ(Math.cos(a) * boltR, Math.sin(a) * boltR, ringZ + 0.0085, 0.0042, 0.003, null, 12));
    }
    spiderParts.push(cylZ(0, 0, ringZ + 0.004, 0.024, 0.009, null, 32));
    spider.add(bake(spiderParts, M.silver), bake(bolts, M.steel));
    gg.add(spider);
    // BB(カップと軸)
    gg.add(bake([cylZ(0, 0, -0.0385, 0.0225, 0.009, null, 32), cylZ(0, 0, 0.0385, 0.0225, 0.009, null, 32)], M.black));
    gg.add(cylZ(0, 0, -0.005, 0.012, 0.15, M.steel, 20));
    // クランク(銀のアルミ。先細りの腕)
    const crank = new THREE.Group();
    crank.name = "crank";
    crank.userData.crank = true;
    const armShape = new THREE.Shape();
    const cl = p.crank;
    armShape.moveTo(-0.017, 0);
    armShape.lineTo(-0.011, cl);
    armShape.absarc(0, cl, 0.011, Math.PI, 0, true);
    armShape.lineTo(0.017, 0);
    armShape.absarc(0, 0, 0.017, 0, Math.PI, true);
    const armGeo = new THREE.ExtrudeGeometry(armShape, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3, curveSegments: 12 });
    const armR = new THREE.Mesh(armGeo);
    armR.position.z = 0.068;
    const armL = new THREE.Mesh(armGeo.clone());
    armL.rotation.z = Math.PI;
    armL.position.z = -0.08;
    crank.add(bake([armR, armL, cylZ(0, cl, 0.0845, 0.0085, 0.003, null, 16), cylZ(0, -cl, -0.0825, 0.0085, 0.003, null, 16)], M.silver));
    crank.add(bake([cylZ(0, 0, 0.0845, 0.0105, 0.003, null, 20), cylZ(0, 0, -0.0825, 0.0105, 0.003, null, 20)], M.black));
    gg.add(crank);
    // スプロケット・リアディレイラー(黒)・チェーン
    rearDrive(gg, bk, ringR, ringZ, { steel: M.steel, darkAl: M.black, blackM: M.black, chainM: M.chain, cogMat: M.cog, spiderMat: M.cogSpider, real: true });

    // ===== ブレーキ: 銀と黒のデュアルピボットのキャリパー(前後) =====
    // c: 台座の中心、axle: 車軸。シューはリムのブレーキ面(車軸から約30cm)に当てる
    const caliper = (c, axle, flip) => {
      const d = unit(axle, c);
      const n = { x: -d.y * flip, y: d.x * flip }; // 車輪の外へ(前輪は前、後輪は後ろ)
      const padR = bk.R - (tireW / 1000) * 0.92 - 0.006;
      const pad = { x: axle.x + d.x * padR, y: axle.y + d.y * padR };
      const reach = Math.hypot(c.x - pad.x, c.y - pad.y);
      const arms = [], blk = [];
      for (const s of [-1, 1]) {
        // アーチ: 台座から横へ張り出し、タイヤをまたいでシューへ下りる
        arms.push(
          curveTube(
            [
              add3(c, mul3(n, 0.008)),
              { x: c.x + n.x * 0.012 - d.x * 0.006, y: c.y + n.y * 0.012 - d.y * 0.006, z: s * 0.024 },
              { x: c.x + n.x * 0.008 - d.x * reach * 0.6, y: c.y + n.y * 0.008 - d.y * reach * 0.6, z: s * 0.03 },
              { x: pad.x + n.x * 0.004, y: pad.y + n.y * 0.004, z: s * 0.021 },
            ],
            s > 0 ? 0.0042 : 0.0038,
            20,
            8
          )
        );
        // シュー(黒いゴム)と取り付けボルト
        const sh = box({ x: pad.x, y: pad.y, z: s * 0.0175 }, [0.04, 0.008, 0.007], null);
        sh.rotation.z = Math.atan2(n.y, n.x);
        blk.push(sh);
      }
      // 真ん中のボルト・バネ・ワイヤーの止め
      arms.push(tube(add3(c, mul3(n, -0.006)), add3(c, mul3(n, 0.02)), 0.0035, null));
      blk.push(tube(withZ(add3(c, mul3(n, 0.012)), 0.0), withZ(add3(c, mul3(n, 0.012)), 0.028), 0.0055, null));
      const g2 = new THREE.Group();
      g2.add(bake(arms, M.silver), bake(blk, M.rubber));
      return g2;
    };
    const fBrake = add3(crownC, mul3(bk.fwd, 0.024));
    gg.add(caliper(fBrake, bk.frontAxle, 1));
    gg.add(caliper(brC, ra, -1));

    // ===== ハンドル: ステムと一体のカーボンハンドル(黒)。上は平たい翼の形で、ステムへなめらかにつながる。柄の入った黒いバーテープ =====
    // 幅は pos.barWidth(芯-芯。実車は380mm)。ガレージの「ハンドル」の幅で変えられる
    const gh = group("handlebar");
    const gbt = group("bartape");
    const c = bk.barClamp, reach = p.barReach, dropH = p.barDrop, hw = p.barWidth / 2;
    const barMat = paint(0x08090a, { roughness: 0.55, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.4, envMapIntensity: 0.45 });
    const tapeMat = new THREE.MeshStandardMaterial({ map: tapeTex(build.tapeColor), color: 0xffffff, roughness: 0.9 });
    const flatW = hw - 0.072; // 平たい所の端
    // 平たい上の部分(前後に広く、上下に薄い)
    gh.add(tube({ x: c.x + 0.004, y: c.y, z: -flatW }, { x: c.x + 0.004, y: c.y, z: flatW }, 0.0175, barMat, 0.52));
    // ステムから上の部分へ広がるつなぎ(上から見ると T の字の角が丸く埋まった形)
    {
      const fl = new THREE.Shape();
      const fw = Math.min(0.075, flatW - 0.01);
      fl.moveTo(-0.042, -0.0155);
      fl.quadraticCurveTo(-0.012, -0.02, -0.006, -fw);
      fl.lineTo(0.016, -fw);
      fl.lineTo(0.016, fw);
      fl.lineTo(-0.006, fw);
      fl.quadraticCurveTo(-0.012, 0.02, -0.042, 0.0155);
      fl.closePath();
      const fg = new THREE.ExtrudeGeometry(fl, { depth: 0.011, bevelEnabled: true, bevelThickness: 0.0035, bevelSize: 0.003, bevelSegments: 3, curveSegments: 10 });
      fg.translate(0, 0, -0.0055);
      fg.rotateX(-Math.PI / 2);
      const fm = new THREE.Mesh(fg, barMat);
      fm.position.set(c.x + 0.004, c.y, 0);
      gh.add(fm);
    }
    for (const s of [-1, 1]) {
      const path = new THREE.CatmullRomCurve3(
        [
          [c.x + 0.004, c.y, s * (flatW - 0.006)],
          [c.x + 0.012, c.y + 0.002, s * (hw - 0.032)],
          [c.x + reach * 0.7, c.y + 0.005, s * hw],
          [c.x + reach, c.y - dropH * 0.25, s * hw],
          [c.x + reach * 0.8, c.y - dropH * 0.8, s * (hw + 0.01)],
          [c.x + reach * 0.3, c.y - dropH, s * (hw + 0.015)],
          [c.x - 0.04, c.y - dropH + 0.01, s * (hw + 0.015)],
        ].map((q) => new THREE.Vector3(...q))
      );
      gh.add(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.0118, 12, false), barMat));
      gbt.add(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.0146, 14, false), tapeMat));
      // 巻き終わりのテープ(つやのある黒の帯)とエンドキャップ
      const p0 = path.getPointAt(0.012), p1 = path.getPointAt(0.04);
      gbt.add(tube(p0, p1, 0.0152, M.gloss));
      const e0 = path.getPointAt(0.995), e1 = path.getPointAt(1);
      gbt.add(tube(e0, add3(e1, mul3(unit(e0, e1), 0.002)), 0.0148, M.black));
    }

    // ===== ブラケット(シフター): 黒いゴムのフードと黒いレバー、レバーの上は銀 =====
    const hoods = bk.grips.hoods;
    {
      // フードの形: 前後に長い楕円体の先に、上へ突き出た角(ホーン)
      const hg = new THREE.SphereGeometry(1, 22, 14);
      const pa = hg.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const x = pa.getX(i) * 0.044;
        let y = pa.getY(i) * 0.0185, z = pa.getZ(i) * 0.0158;
        const f = Math.max(0, (x + 0.01) / 0.054); // 前ほど
        if (y > 0) y += 0.016 * Math.pow(f, 3) * (1 - Math.abs(pa.getZ(i)) * 0.5);
        z *= 1 - 0.25 * f;
        pa.setXYZ(i, x, y, z);
      }
      hg.computeVertexNormals();
      const hoodParts = [], blades = [], tips = [];
      for (const s of [-1, 1]) {
        const z = s * hoods.z;
        const hood = new THREE.Mesh(hg.clone());
        hood.position.set(hoods.pt.x - 0.004, hoods.pt.y - 0.006, z);
        hood.rotation.z = 0.18;
        hoodParts.push(hood);
        // ブレーキレバー(前)と変速レバー(後ろの細いもの)
        const L = [
          new THREE.Vector3(hoods.pt.x + 0.036, hoods.pt.y + 0.004, z),
          new THREE.Vector3(hoods.pt.x + 0.05, hoods.pt.y - 0.045, z),
          new THREE.Vector3(hoods.pt.x + 0.034, hoods.pt.y - 0.1, s * (hoods.z + 0.006)),
        ];
        const lc = new THREE.CatmullRomCurve3(L);
        blades.push(new THREE.Mesh(new THREE.TubeGeometry(lc, 18, 0.0058, 8, false)));
        const L2 = L.map((v, i) => v.clone().add(new THREE.Vector3(-0.011, i ? 0.004 : 0, 0)));
        L2[2].lerp(L2[0], 0.25);
        blades.push(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(L2), 14, 0.0034, 6, false)));
        // レバーの上の銀の部分
        const tp = [0.02, 0.1, 0.2].map((t) => lc.getPoint(t));
        tips.push(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tp), 8, 0.0066, 8, false)));
      }
      hg.dispose();
      gg.add(bake(hoodParts, M.rubber), bake(blades, M.black), bake(tips, M.silver));
    }

    // ===== ステム(ハンドルと一体)・コラムスペーサー(カーボン調)・ヘッドの上のふた =====
    const gs = gh;
    gs.add(tube(htTop, add3(htTop, mul3(up, 0.011)), 0.0215, M.gloss)); // ヘッドパーツの上の玉押し
    const spBot = add3(htTop, mul3(up, 0.011));
    const spTop = add3(bk.steerer, mul3(up, -0.021));
    const spLen = Math.hypot(spTop.x - spBot.x, spTop.y - spBot.y);
    const nSp = Math.max(1, Math.round(spLen / 0.01));
    const sps = [];
    for (let i = 0; i < nSp && spLen > 0.003; i++) {
      const a = add3(spBot, mul3(up, (spLen / nSp) * i));
      sps.push(tube(a, add3(a, mul3(up, spLen / nSp - 0.0008)), 0.0182, null));
    }
    if (sps.length) gs.add(bake(sps, M.fork));
    const stemMat = barMat;
    gs.add(tube(add3(bk.steerer, mul3(up, -0.021)), add3(bk.steerer, mul3(up, 0.021)), 0.0198, stemMat));
    gs.add(tube(bk.steerer, add3(c, { x: -0.01 }), 0.0172, stemMat, 0.9, 0.0152));
    gs.add(tube(add3(bk.steerer, mul3(up, 0.021)), add3(bk.steerer, mul3(up, 0.026)), 0.0175, M.gloss)); // 上のキャップ
    gs.add(bake([0.012, -0.012].map((dy) => tube(add3(bk.steerer, { x: -0.019, y: dy, z: -0.006 }), add3(bk.steerer, { x: -0.019, y: dy, z: 0.006 }), 0.0032, null)), M.steel));

    // ===== シートポスト(黒)・サドル(黒い細身、真ん中に穴) =====
    const gp = group("seatpost");
    gp.add(tube(add3(stTop, mul3(sd, -0.02)), bk.clamp, 0.0136, paint(0x0a0b0c, { roughness: 0.5, metalness: 0.1, envMapIntensity: 0.5 })));
    gp.add(box(add3(bk.clamp, { y: 0.012 }), [0.045, 0.018, 0.028], M.black));
    const gsd = group("saddle");
    const sh = new THREE.Shape();
    // 上から見たサドルの形(後ろが広く、前が細い)
    sh.moveTo(-0.128, 0);
    sh.bezierCurveTo(-0.128, 0.068, -0.08, 0.07, -0.03, 0.046);
    sh.bezierCurveTo(0.03, 0.022, 0.1, 0.018, 0.14, 0.011);
    sh.bezierCurveTo(0.15, 0.005, 0.15, -0.005, 0.14, -0.011);
    sh.bezierCurveTo(0.1, -0.018, 0.03, -0.022, -0.03, -0.046);
    sh.bezierCurveTo(-0.08, -0.07, -0.128, -0.068, -0.128, 0);
    // 真ん中の穴(前後に長い)
    const hole = new THREE.Path();
    hole.moveTo(-0.075, 0);
    hole.bezierCurveTo(-0.075, -0.014, -0.06, -0.016, -0.03, -0.012);
    hole.bezierCurveTo(0.0, -0.008, 0.045, -0.006, 0.055, 0);
    hole.bezierCurveTo(0.045, 0.006, 0.0, 0.008, -0.03, 0.012);
    hole.bezierCurveTo(-0.06, 0.016, -0.075, 0.014, -0.075, 0);
    sh.holes.push(hole);
    const sGeo = new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.006, bevelSegments: 4, curveSegments: 16 });
    sGeo.rotateX(-Math.PI / 2);
    // 後ろが少し反り上がり、横が下へ丸く落ちる
    {
      const pa = sGeo.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const x = pa.getX(i), z = pa.getZ(i);
        const tail = Math.max(0, (-x - 0.07) / 0.058);
        pa.setY(i, pa.getY(i) + 0.012 * tail * tail - 2.6 * z * z - (x > 0.09 ? (x - 0.09) * 0.08 : 0));
      }
      sGeo.computeVertexNormals();
    }
    const saddle = new THREE.Mesh(sGeo, mat(0x070708, { roughness: 0.72, metalness: 0, envMapIntensity: 0.35 }));
    saddle.userData.decal = true; // 写真を貼るのはサドルの本体だけ(レールは貼らない)
    saddle.position.set(bk.saddleTop.x - 0.015, bk.saddleTop.y - 0.022, 0);
    gsd.add(saddle);
    const rails = [];
    const sT = bk.saddleTop;
    for (const s of [-1, 1])
      rails.push(curveTube([{ x: sT.x - 0.1, y: sT.y - 0.018, z: s * 0.028 }, { x: sT.x - 0.075, y: sT.y - 0.032, z: s * 0.021 }, { x: sT.x + 0.05, y: sT.y - 0.032, z: s * 0.017 }, { x: sT.x + 0.11, y: sT.y - 0.016, z: s * 0.006 }], 0.0035, 20, 6));
    gsd.add(bake(rails, M.black));

    // ===== ペダル: 黒いアルミの平たいペダル、赤いピン =====
    const gpd = group("pedals");
    {
      const a = 0.05, b = 0.04; // 前後の半分・左右の半分
      const ps = new THREE.Shape();
      const rr = 0.008;
      ps.moveTo(-a + rr, -b);
      ps.lineTo(a - rr, -b);
      ps.quadraticCurveTo(a, -b, a, -b + rr);
      ps.lineTo(a, b - rr);
      ps.quadraticCurveTo(a, b, a - rr, b);
      ps.lineTo(-a + rr, b);
      ps.quadraticCurveTo(-a, b, -a, b - rr);
      ps.lineTo(-a, -b + rr);
      ps.quadraticCurveTo(-a, -b, -a + rr, -b);
      // 4つの窓(真ん中の軸の通る帯と、前後の真ん中の帯を残す)
      const m = 0.007, cw = 0.009, cz = 0.006;
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          const h = new THREE.Path();
          const x0 = sx > 0 ? cw : -a + m, x1 = sx > 0 ? a - m : -cw;
          const z0 = sz > 0 ? cz : -b + m, z1 = sz > 0 ? b - m : -cz;
          h.moveTo(x0, z0);
          h.lineTo(x0, z1);
          h.lineTo(x1, z1);
          h.lineTo(x1, z0);
          h.closePath();
          ps.holes.push(h);
        }
      const body = new THREE.ExtrudeGeometry(ps, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 1, curveSegments: 4 });
      body.translate(0, 0, -0.007);
      body.rotateX(-Math.PI / 2);
      // 軸の通る胴(左右方向の円柱)
      const axle = new THREE.CylinderGeometry(0.009, 0.009, 2 * b - 0.004, 14);
      axle.rotateX(Math.PI / 2);
      const bodyGeo = mergeGeos([body, axle]);
      // ピン: 上下の面の、縁に沿って10本ずつ
      const pinG = [];
      for (const yy of [0.0095, -0.0095])
        for (const [px, pz] of [[-0.04, -0.03], [-0.04, 0], [-0.04, 0.03], [0.04, -0.03], [0.04, 0], [0.04, 0.03], [-0.015, -0.034], [0.015, -0.034], [-0.015, 0.034], [0.015, 0.034]]) {
          const pg = new THREE.CylinderGeometry(0.0017, 0.0017, 0.006, 6);
          pg.translate(px, yy, pz);
          pinG.push(pg);
        }
      const pinGeo = mergeGeos(pinG);
      const pedMat = mat(0x0d0e10, { metalness: 0.5, roughness: 0.42, envMapIntensity: 0.6 });
      for (const s of [-1, 1]) {
        const pg = new THREE.Group();
        pg.userData.pedal = s;
        const bm = new THREE.Mesh(bodyGeo, pedMat);
        const pm = new THREE.Mesh(pinGeo, M.red);
        bm.position.z = pm.position.z = s * 0.03; // 踏み面の真ん中は車体の中心から約13cm(クランクの外)
        pg.add(bm, pm);
        pg.add(tube({ x: 0, y: 0, z: -s * 0.018 }, { x: 0, y: 0, z: -s * 0.008 }, 0.005, M.steel));
        pg.position.set(0, 0, s * 0.1);
        gpd.add(pg);
      }
    }

    // ===== ボトルケージ(黒)2つ: ダウンチューブの上とシートチューブの前。ボトルは付けている本数だけ =====
    const gc = group("cages");
    const bottles = at("cages").bottles != null ? at("cages").bottles : 0;
    const dtMid = lerp3(dtF, bb, 0.5);
    const stMid = lerp3(bb, stTop, 0.5);
    const cage = (center, toward, side, tubeR) => {
      const dir = unit(center, toward);
      const n = { x: -dir.y * side, y: dir.x * side };
      const off = tubeR + 0.036; // ボトルの中心までの距離
      const cc = (t, k = 1) => ({ x: center.x + n.x * off * k + dir.x * t, y: center.y + n.y * off * k + dir.y * t, z: 0 });
      const ps = [];
      // 背骨(パイプに沿う2本)
      for (const s of [-1, 1]) {
        const q0 = cc(0.06, 0.55);
        ps.push(
          curveTube(
            [
              { x: center.x + n.x * (tubeR + 0.004) - dir.x * 0.07, y: center.y + n.y * (tubeR + 0.004) - dir.y * 0.07, z: s * 0.012 },
              { x: center.x + n.x * (tubeR + 0.006) + dir.x * 0.02, y: center.y + n.y * (tubeR + 0.006) + dir.y * 0.02, z: s * 0.014 },
              { x: q0.x, y: q0.y, z: s * 0.03 },
            ],
            0.0028,
            14,
            6
          )
        );
      }
      // 上の輪(ボトルを抱える。外側が開いた形)
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.0028, 6, 28, Math.PI * 1.45));
      const D = new THREE.Vector3(dir.x, dir.y, 0);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), D);
      // 輪の開き口を外(n の向き)へ: 輪の始まり(x軸)を回して合わせる
      const startDir = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      const want = new THREE.Vector3(n.x, n.y, 0);
      const spin = Math.atan2(new THREE.Vector3().crossVectors(startDir, want).dot(D), startDir.dot(want));
      ring.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(D, spin + Math.PI * 0.275).multiply(q));
      const rc = cc(0.045);
      ring.position.set(rc.x, rc.y, 0);
      ps.push(ring);
      // 下の受け(ボトルの底を受けるかぎ)
      ps.push(curveTube([cc(-0.07, 0.15), cc(-0.085, 0.7), cc(-0.078, 1.25)], 0.003, 10, 6));
      return bake(ps, M.black);
    };
    gc.add(cage(dtMid, dtF, 1, 0.02), cage(stMid, stTop, -1, 0.017));
    if (bottles >= 1) gc.add(bottleMesh(dtMid, dtF, 1));
    if (bottles >= 2) gc.add(bottleMesh(stMid, stTop, -1));

    // ===== ワイヤー: ブレーキと変速のアウターが、レバーからフレームの外を回る =====
    {
      const housings = [], wires = [];
      const fbTop = add3(fBrake, mul3(unit(bk.frontAxle, fBrake), 0.012));
      // 前ブレーキ(右レバー): バーテープの下から出て、前へ輪を描いてキャリパーの上へ
      housings.push(curveTube([{ x: c.x + 0.03, y: c.y - 0.012, z: 0.07 }, { x: c.x + 0.075, y: c.y - 0.06, z: 0.05 }, { x: fbTop.x + 0.035, y: fbTop.y + 0.1, z: 0.025 }, { x: fbTop.x + 0.006, y: fbTop.y + 0.03, z: 0.022 }, { x: fbTop.x, y: fbTop.y, z: 0.022 }], 0.0023, 40));
      // 後ろブレーキ(左レバー): ヘッドの前で輪を描き、トップチューブの受けへ。そこからインナーがむき出しで後ろへ
      housings.push(curveTube([{ x: c.x + 0.03, y: c.y - 0.012, z: -0.07 }, { x: c.x + 0.07, y: c.y - 0.075, z: -0.05 }, { x: stopF.x + 0.03, y: stopF.y + 0.02, z: -0.022 }, add3(stopF, mul3(ttDir, -0.04)), add3(stopF, mul3(ttDir, -0.009))], 0.0023, 40));
      wires.push(tube(stopF, stopR, 0.0008, null));
      const rbTop = add3(brC, add3(mul3(unit(ra, brC), 0.01), { x: -0.006 }));
      housings.push(curveTube([add3(stopR, mul3(ttDir, 0.009)), add3(stopR, mul3(ttDir, 0.05)), { x: rbTop.x - 0.02, y: rbTop.y + 0.07, z: 0.0 }, { x: rbTop.x - 0.008, y: rbTop.y + 0.02, z: 0.02 }, { x: rbTop.x, y: rbTop.y, z: 0.022 }], 0.0023, 30));
      // 変速(右のレバー → 後ろの変速機。前はシングルなので左の変速ワイヤーはない): ヘッドチューブの前を回って、ダウンチューブの横の受けへ
      for (const s of [1]) {
        const st = withZ(add3(dtSide, mul3(dtDir, -0.008)), s * 0.021);
        housings.push(curveTube([{ x: c.x + 0.025, y: c.y - 0.014, z: s * 0.05 }, { x: c.x + 0.06, y: c.y - 0.1, z: s * 0.04 }, { x: dtF.x + 0.05, y: dtF.y - 0.01, z: s * 0.035 }, add3(st, mul3(dtDir, -0.03)), st], 0.0023, 40));
        // インナー: ダウンチューブの下を通ってBBの下へ
        const under = (t) => add3(lerp3(dtF, bb, t), mul3({ x: -dtDir.y, y: dtDir.x }, -0.022));
        wires.push(tube(withZ(add3(dtSide, mul3(dtDir, 0.008)), s * 0.02), withZ(under(0.3), s * 0.006), 0.0008, null));
        wires.push(tube(withZ(under(0.3), s * 0.006), withZ(under(0.96), s * 0.006), 0.0008, null));
      }
      // BBの下から、右のチェーンステーに沿って後ろの変速機へ(アウターの輪は変速機の所で描く)
      wires.push(tube({ x: 0.0, y: -0.026, z: 0.012 }, { x: -0.03, y: -0.01, z: 0.035 }, 0.0008, null));
      wires.push(tube({ x: -0.03, y: -0.01, z: 0.035 }, { x: ra.x + 0.07, y: ra.y + 0.012, z: 0.04 }, 0.0008, null));
      gg.add(bake(housings, M.housing), bake(wires, M.wire));
    }

    // ===== 小物: 前のライト(バーの右上)・スマホのマウント(ステムの上)・サイコンのマウント(バーの真ん中の前)・後ろのライト(シートポスト) =====
    const ga = group("accessories");
    const extras = at("accessories").extras || 0;
    if (extras > 0) {
      const blk = [];
      // 前のライト: 黒い円柱をバーの上に留める
      const lz = 0.055;
      const ly = c.y + 0.0175 * 0.52 + 0.006 + 0.0135;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.088, 18));
      body.rotation.z = Math.PI / 2;
      body.position.set(c.x + 0.018, ly, lz);
      blk.push(body, box({ x: c.x + 0.004, y: ly - 0.012, z: lz }, [0.02, 0.012, 0.018], null));
      // スマホのマウント: ステムの上の丸い台(赤い輪)
      const cap = add3(bk.steerer, mul3(up, 0.026));
      const capQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), V(up));
      const disc = (r, h, dy) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24));
        m.quaternion.copy(capQ);
        m.position.copy(V(add3(cap, mul3(up, dy))));
        return m;
      };
      blk.push(disc(0.019, 0.007, 0.0035), disc(0.0125, 0.008, 0.013));
      // サイコンのマウント: バーの真ん中から前へ出て、少し下に丸い受け
      blk.push(tube({ x: c.x + 0.01, y: c.y - 0.01, z: 0 }, { x: c.x + 0.07, y: c.y - 0.026, z: 0 }, 0.0055, null, 0.6));
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.006, 24));
      cup.position.set(c.x + 0.078, c.y - 0.022, 0);
      blk.push(cup);
      // 後ろのライト: シートポストに留めた黒い小箱
      const rl = lerp3(add3(stTop, mul3(sd, 0.02)), bk.clamp, 0.35);
      blk.push(box({ x: rl.x - 0.032, y: rl.y, z: 0 }, [0.026, 0.046, 0.036], null));
      blk.push(tube(add3(rl, mul3(sd, -0.006)), add3(rl, mul3(sd, 0.006)), 0.0152, null));
      ga.add(bake(blk, mat(0x111214, { metalness: 0.45, roughness: 0.4 })));
      const red = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0026, 8, 32), M.red);
      red.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), V(up));
      red.position.copy(V(add3(cap, mul3(up, 0.0075))));
      ga.add(red);
      const sil = [];
      for (const dz of [-0.006, 0.006]) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.002, 8));
        m.position.set(c.x + 0.078, c.y - 0.0185, dz);
        sil.push(m);
      }
      ga.add(bake(sil, M.steel));
      // ライトのレンズ(前)と、後ろのライトの赤いレンズ(点けていないので控えめ)
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0115, 18), mat(0xf2f4f6, { emissive: 0xfff4d8, emissiveIntensity: 0.6, roughness: 0.1, metalness: 0.3 }));
      lens.rotation.y = Math.PI / 2;
      lens.position.set(c.x + 0.0625, ly, lz);
      ga.add(lens);
      const rlens = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.03), mat(0x5a0a0e, { emissive: 0x6a0005, emissiveIntensity: 0.5, roughness: 0.25 }));
      rlens.rotation.y = -Math.PI / 2;
      rlens.position.set(rl.x - 0.0455, rl.y, 0);
      ga.add(rlens);
      if (extras >= 3) ga.add(box({ x: bk.saddleTop.x - 0.06, y: bk.saddleTop.y - 0.07, z: 0 }, [0.1, 0.06, 0.06], mat(0x222222, { roughness: 0.8 })));
    }
  }

  // TCR の形(乗り換えの構成など)
  function tcrBike(bk, at, build) {
    const THREE = T();
    const parts = build.parts;
    // GIANT TCR のフレーム(乗り換えの構成): つや消しの黒・前下がりのトップチューブ(コンパクト)・太いダウンチューブ
    // (どの構成でもこの見た目にする。フレームの名前で分けていたのをやめた)
    // (レースのほかの選手のバイクだけは、型が形で分かるように、build.shape = "plain" で丸いパイプ・エアロのパイプの形も使う)
    const tcr = build.shape !== "plain";
    // PROPEL(エアロロード)の構成だけは、前後に深く横に薄いパイプ・低いシートステー・PROPEL の文字にする(フレームの名前で見分ける)
    const propel = tcr && /PROPEL/i.test((parts.frame && parts.frame.name) || "");
    const color = tcr ? "#0b0c0e" : build.color || "#0a3d91";
    const frameMat = paint(new THREE.Color(color), tcr ? FINISH.matte : FINISH[build.finish] || {});
    frameMat.userData.paint = true; // フレームの塗装(レースのほかの選手は、この材質の色を選手の色にする)
    const aero = at("frame").aero === "aero";
    const k = aero ? 1.2 : 1; // エアロフレームは太め
    const flat = aero ? 0.55 : 1;
    const bb = { x: 0, y: 0, z: 0 };
    const blackM = mat(COLORS.dark, { metalness: 0.5, roughness: 0.35 });
    const metal = mat(COLORS.metal, { metalness: 0.95, roughness: 0.22 });

    // フレーム: 先細りのパイプと、つなぎ目の丸み
    const gf = group("frame");
    const ttBack = lerp3(bb, bk.stTop, tcr ? 0.8 : 0.97);
    // つなぎ目の丸み。PROPEL は横に潰して、薄いパイプからはみ出さないようにする
    const joint = (p, r, f) => {
      const m = ball(p, r, frameMat);
      if (f !== 1) m.geometry.scale(1, 1, f);
      return m;
    };
    if (propel) {
      // 切り落とした翼の形: 横から見ると太く、前から見ると薄い。ダウンチューブとヘッドチューブがいちばん深い
      gf.add(tube(bk.ttFront, ttBack, 0.019, frameMat, 0.68, 0.013));
      gf.add(tube(bk.dtFront, bb, 0.034, frameMat, 0.5, 0.036));
      gf.add(tube(bb, bk.stTop, 0.027, frameMat, 0.48, 0.019));
      gf.add(tube(bk.htBot, bk.htTop, 0.037, frameMat, 0.6, 0.03));
    } else if (tcr) {
      // トップチューブは前が太く後ろが細い平たい形、ダウンチューブは太い角ばった形、シートチューブは後輪に沿う薄い形
      gf.add(tube(bk.ttFront, ttBack, 0.017, frameMat, 1.3, 0.011));
      gf.add(tube(bk.dtFront, bb, 0.028, frameMat, 0.9, 0.032));
      gf.add(tube(bb, bk.stTop, 0.022, frameMat, 0.7, 0.016));
      gf.add(tube(bk.htBot, bk.htTop, 0.031, frameMat, 1, 0.024));
    } else {
      gf.add(tube(bk.ttFront, ttBack, 0.017 * k, frameMat, flat, 0.015 * k));
      gf.add(tube(bk.dtFront, bb, 0.022 * k, frameMat, flat, 0.026 * k));
      gf.add(tube(bb, bk.stTop, 0.02 * k, frameMat, flat, 0.016 * k));
      gf.add(tube(bk.htBot, bk.htTop, 0.026 * k, frameMat, 1, 0.021 * k));
    }
    if (tcr) {
      // ダウンチューブの文字(灰色)
      try {
        const cv = document.createElement("canvas");
        cv.width = 512;
        cv.height = 96;
        const c2 = cv.getContext("2d");
        c2.fillStyle = "#8d9096";
        c2.font = "italic 900 78px Arial, Helvetica, sans-serif";
        c2.textAlign = "center";
        c2.textBaseline = "middle";
        if (propel) c2.font = "italic 900 72px Arial, Helvetica, sans-serif";
        c2.fillText(propel ? "PROPEL" : "TCR", 256, 52);
        const tx = new THREE.CanvasTexture(cv);
        const mid = lerp3(bk.dtFront, bb, 0.48);
        const ang = Math.atan2(bk.dtFront.y - bb.y, bk.dtFront.x - bb.x);
        for (const sd of [1, -1]) {
          const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.26, propel ? 0.042 : 0.049), new THREE.MeshStandardMaterial({ map: tx, transparent: true, roughness: 0.8, depthWrite: false }));
          lab.position.set(mid.x, mid.y, sd * (propel ? 0.0186 : 0.0282));
          lab.userData.brand = true; // 車種名の文字(レースのほかの選手のバイクでは出さない)
          lab.rotation.set(0, sd > 0 ? 0 : Math.PI, sd > 0 ? ang : -ang);
          gf.add(lab);
        }
      } catch (e) {}
    }
    if (propel) {
      for (const p of [bk.ttFront, bk.dtFront]) gf.add(joint(p, 0.03, 0.6));
      gf.add(joint(ttBack, 0.019, 0.68));
    } else {
      for (const p of [bk.ttFront, bk.dtFront]) gf.add(ball(p, 0.021 * k, frameMat));
      gf.add(ball(ttBack, 0.017 * k, frameMat));
    }
    // シートステーがシートチューブにつく高さ(PROPEL はとても低い)
    const stJoin = lerp3(bb, bk.stTop, propel ? 0.6 : tcr ? 0.76 : 0.9);
    for (const s of [-1, 1]) {
      const drop = { x: bk.rearAxle.x, y: bk.rearAxle.y, z: s * 0.065 };
      gf.add(tube({ x: stJoin.x, y: stJoin.y, z: s * 0.014 }, drop, (propel ? 0.0105 : 0.0095 * k), frameMat, propel ? 0.7 : 1, 0.007));
      gf.add(tube({ x: 0, y: 0, z: s * 0.032 }, drop, 0.013 * k, frameMat, 1, 0.008));
      gf.add(box(add3(drop, { x: 0.004, y: 0.004 }), [0.03, 0.03, 0.006], blackM));
    }
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.072, 24), frameMat);
    shell.rotation.x = Math.PI / 2;
    gf.add(shell);
    // ヘッドセットの上のふた・シートクランプ
    gf.add(tube(bk.htTop, add3(bk.htTop, mul3(bk.up, 0.008)), 0.022, blackM));
    gf.add(tube(lerp3(bb, bk.stTop, 0.985), add3(bk.stTop, mul3(bk.seatDir, 0.012)), propel ? 0.0205 : 0.019, blackM, propel ? 0.5 : 1));

    // フォーク: 根元が太く、先が細い
    const gk = group("fork");
    const forkMat = frameMat.clone();
    const crownC = add3(bk.crown, mul3(bk.up, -0.01));
    gk.add(box(crownC, [0.05, 0.035, 0.085], forkMat));
    for (const s of [-1, 1]) {
      gk.add(tube({ x: crownC.x, y: crownC.y, z: s * 0.036 }, { x: bk.frontAxle.x, y: bk.frontAxle.y, z: s * 0.05 }, (aero ? 0.016 : 0.014) * 1, forkMat, aero ? 0.6 : 0.8, 0.008));
      gk.add(box({ x: bk.frontAxle.x, y: bk.frontAxle.y + 0.004, z: s * 0.05 }, [0.022, 0.026, 0.006], blackM));
    }

    // ホイールとタイヤ
    const gw = group("wheels");
    const gt = group("tires");
    group("tubes"); // 見えないが、選ぶとタイヤと一緒に光らせる
    const w = at("wheels");
    const tireW = at("tires").width || 28;
    wheel(bk.frontAxle, bk.R, tireW, w.rimFront || 25, false, gw, gt);
    wheel(bk.rearAxle, bk.R, tireW, w.rimRear || 25, !!w.discRear, gw, gt);
    // クイックリリースのレバー
    for (const ax of [bk.frontAxle, bk.rearAxle]) gw.add(box({ x: ax.x - 0.02, y: ax.y, z: -0.06 }, [0.06, 0.008, 0.006], metal));

    // コンポ: チェーンリング・クランク・スプロケット・チェーン・変速機・ブレーキ・シフター
    const gg = group("groupset");
    const steel = mat(0xc4c9d0, { metalness: 0.95, roughness: 0.22 });
    const darkAl = mat(0x25272c, { metalness: 0.75, roughness: 0.32 });
    const chainM = mat(0x9aa0a8, { metalness: 0.95, roughness: 0.3 });
    // z軸向きの円柱(ボルト・軸・カップなど)
    const ringR = 0.1;
    const ringZ = 0.052;
    // チェーンリング: 細い歯の輪 + 5本腕のスパイダー + 固定ボルト
    const ring = gear(ringR, 50, 0.0035, darkAl, 0.079);
    ring.position.set(0, 0, ringZ);
    gg.add(ring);
    const spider = new THREE.Group();
    spider.userData.crank = true;
    const bcd = 0.0715;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
      const sh = new THREE.Shape();
      sh.moveTo(0.012, -0.013);
      sh.lineTo(bcd + 0.004, -0.0075);
      sh.absarc(bcd + 0.004, 0, 0.0075, -Math.PI / 2, Math.PI / 2, false);
      sh.lineTo(0.012, 0.013);
      sh.closePath();
      const arm = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.005, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 8 }), paint(0x1b1c20, { metalness: 0.4 }));
      arm.rotation.z = a;
      arm.position.z = ringZ + 0.002;
      spider.add(arm);
      // チェーンリングボルト
      spider.add(cylZ(Math.cos(a) * (bcd + 0.004), Math.sin(a) * (bcd + 0.004), ringZ + 0.0085, 0.0042, 0.003, steel, 12));
      spider.add(cylZ(Math.cos(a) * (bcd + 0.004), Math.sin(a) * (bcd + 0.004), ringZ + 0.0095, 0.002, 0.003, blackM, 6));
    }
    spider.add(cylZ(0, 0, ringZ + 0.004, 0.026, 0.008, paint(0x1b1c20, { metalness: 0.4 }), 32));
    gg.add(spider);
    // BB(カップと軸)
    for (const sgn of [-1, 1]) gg.add(cylZ(0, 0, sgn * 0.0385, 0.0225, 0.009, darkAl, 32));
    gg.add(cylZ(0, 0, -0.005, 0.012, 0.15, steel, 20));
    // クランク(先細りの腕)
    const crank = new THREE.Group();
    crank.name = "crank";
    crank.userData.crank = true;
    const armShape = new THREE.Shape();
    const cl = bk.p.crank;
    armShape.moveTo(-0.018, 0);
    armShape.lineTo(-0.012, cl);
    armShape.absarc(0, cl, 0.012, Math.PI, 0, true);
    armShape.lineTo(0.018, 0);
    armShape.absarc(0, 0, 0.018, 0, Math.PI, true);
    const armGeo = new THREE.ExtrudeGeometry(armShape, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3, curveSegments: 12 });
    const armR = new THREE.Mesh(armGeo, paint(0x1b1c20, { metalness: 0.4 }));
    armR.position.z = 0.068;
    const armL = new THREE.Mesh(armGeo, paint(0x1b1c20, { metalness: 0.4 }));
    armL.rotation.z = Math.PI;
    armL.position.z = -0.08;
    crank.add(armR, armL);
    // 軸のキャップと、ペダルを付ける側のボス
    crank.add(cylZ(0, 0, 0.0845, 0.0105, 0.003, steel, 20), cylZ(0, 0, 0.0855, 0.004, 0.003, blackM, 6));
    crank.add(cylZ(0, cl, 0.0845, 0.0085, 0.003, steel, 16), cylZ(0, -cl, -0.0825, 0.0085, 0.003, steel, 16));
    crank.add(cylZ(0, 0, -0.0825, 0.0105, 0.003, blackM, 20));
    gg.add(crank);
    rearDrive(gg, bk, ringR, ringZ, { steel, darkAl, blackM, chainM, cogMat: steel });
    // ブレーキ(キャリパー)
    const caliper = (c, flipX) => {
      const g = new THREE.Group();
      const arch = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 8, 20, Math.PI), blackM);
      arch.rotation.y = Math.PI / 2;
      g.add(arch);
      for (const s of [-1, 1]) g.add(box({ x: 0, y: -0.03, z: s * 0.03 }, [0.03, 0.012, 0.008], mat(0x111111)));
      g.position.copy(V(c));
      g.rotation.z = flipX ? -0.3 : 0.3;
      return g;
    };
    gg.add(caliper(add3(bk.crown, { x: 0.025, y: -0.02 }), false));
    gg.add(caliper({ x: bk.stTop.x * 0.78 - 0.035, y: bk.stTop.y * 0.78 - 0.04 }, true));
    // シフター(ブラケットとレバー)
    const hoods = bk.grips.hoods;
    for (const s of [-1, 1]) {
      const hood = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), mat(0x18191c, { roughness: 0.7 }));
      hood.scale.set(0.045, 0.02, 0.016);
      hood.position.set(hoods.pt.x - 0.01, hoods.pt.y, s * hoods.z);
      hood.rotation.z = 0.35;
      gg.add(hood);
      const lever = new THREE.CatmullRomCurve3([
        new THREE.Vector3(hoods.pt.x + 0.03, hoods.pt.y + 0.01, s * hoods.z),
        new THREE.Vector3(hoods.pt.x + 0.045, hoods.pt.y - 0.05, s * hoods.z),
        new THREE.Vector3(hoods.pt.x + 0.03, hoods.pt.y - 0.1, s * (hoods.z + 0.005)),
      ]);
      gg.add(new THREE.Mesh(new THREE.TubeGeometry(lever, 16, 0.006, 8, false), metal));
    }

    // ハンドル・バーテープ
    const gh = group("handlebar");
    const gbt = group("bartape");
    const barCarbon = at("handlebar").type !== "round";
    const barMat = barCarbon ? paint(0xffffff, { map: carbonTex(), roughness: 0.4 }) : mat(0x2c2f36, { metalness: 0.6, roughness: 0.3 });
    const tapeMat = new THREE.MeshStandardMaterial({ map: tapeTex(build.tapeColor), color: 0xffffff, roughness: 0.95 });
    for (const s of [-1, 1]) {
      const path = barPath(bk.barClamp, bk.p.barReach, bk.p.barDrop, bk.p.barWidth / 2, s);
      const r = at("handlebar").type === "aero" ? 0.013 : 0.012;
      const bar = new THREE.Mesh(new THREE.TubeGeometry(path, 60, r, 14, false), barMat);
      if (at("handlebar").type === "aero") bar.scale.set(1, 0.85, 1);
      gh.add(bar);
      gbt.add(new THREE.Mesh(new THREE.TubeGeometry(path, 60, 0.0148, 14, false), tapeMat));
    }

    // ステム・コラムスペーサー
    // 一体型ハンドル(ステム込み)なら、ステム部分はハンドルと一緒に表示する
    const integrated = at("handlebar").type === "integrated";
    const gs = integrated ? gh : group("stem");
    const spacerMat = mat(0x2a2d33, { metalness: 0.5, roughness: 0.4 });
    const nSp = Math.max(1, Math.round(bk.p.spacers / 0.005));
    for (let i = 0; i < nSp && bk.p.spacers > 0.002; i++) {
      const a = add3(bk.htTop, mul3(bk.up, 0.008 + (bk.p.spacers / nSp) * i));
      gs.add(tube(a, add3(a, mul3(bk.up, bk.p.spacers / nSp - 0.0008)), 0.0185, spacerMat));
    }
    const stemMat = integrated ? barMat : paint(0x18191c, { metalness: 0.4 });
    gs.add(tube(add3(bk.steerer, mul3(bk.up, -0.02)), add3(bk.steerer, mul3(bk.up, 0.02)), 0.02, stemMat));
    gs.add(tube(bk.steerer, bk.barClamp, 0.016, stemMat, 1, 0.014));
    gs.add(box(add3(bk.barClamp, { x: 0.012 }), [0.016, 0.045, 0.05], stemMat));

    // シートポスト・サドル
    const gp = group("seatpost");
    // PROPEL は専用のエアロシートポスト(前後に深く、横に薄い)
    if (propel) gp.add(tube(bk.stTop, bk.clamp, 0.0185, paint(0x1c1e22, { metalness: 0.3 }), 0.5, 0.017));
    else gp.add(tube(bk.stTop, bk.clamp, 0.0136, paint(0x1c1e22, { metalness: 0.3 })));
    gp.add(box(add3(bk.clamp, { y: 0.012 }), [0.05, 0.02, 0.03], blackM));
    const gsd = group("saddle");
    const sh = new THREE.Shape();
    // 上から見たサドルの形(後ろが広く、前が細い)
    sh.moveTo(-0.13, 0);
    sh.bezierCurveTo(-0.13, 0.07, -0.08, 0.072, -0.03, 0.05);
    sh.bezierCurveTo(0.03, 0.025, 0.1, 0.02, 0.14, 0.012);
    sh.bezierCurveTo(0.152, 0.006, 0.152, -0.006, 0.14, -0.012);
    sh.bezierCurveTo(0.1, -0.02, 0.03, -0.025, -0.03, -0.05);
    sh.bezierCurveTo(-0.08, -0.072, -0.13, -0.07, -0.13, 0);
    const sGeo = new THREE.ExtrudeGeometry(sh, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.007, bevelSegments: 4, curveSegments: 16 });
    sGeo.rotateX(-Math.PI / 2);
    const saddle = new THREE.Mesh(sGeo, mat(COLORS.saddle, { roughness: 0.65 }));
    saddle.userData.decal = true; // 写真を貼るのはサドルの本体だけ(レールは貼らない)
    saddle.position.set(bk.saddleTop.x - 0.015, bk.saddleTop.y - 0.026, 0);
    gsd.add(saddle);
    for (const s of [-1, 1]) gsd.add(tube({ x: bk.saddleTop.x - 0.09, y: bk.saddleTop.y - 0.03, z: s * 0.02 }, { x: bk.saddleTop.x + 0.08, y: bk.saddleTop.y - 0.03, z: s * 0.012 }, 0.0035, metal));

    // ペダル(クランクに合わせて回る)
    const gpd = group("pedals");
    for (const s of [-1, 1]) {
      const pg = new THREE.Group();
      pg.userData.pedal = s;
      const ps = new THREE.Shape();
      ps.moveTo(-0.045, -0.01);
      ps.lineTo(0.045, -0.006);
      ps.lineTo(0.045, 0.006);
      ps.lineTo(-0.045, 0.01);
      ps.closePath();
      const body = new THREE.Mesh(new THREE.ExtrudeGeometry(ps, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2 }), paint(0x15161a));
      // ペダルの中心は z = ±0.1(毎フレームの位置合わせと同じ)。軸はクランクの先(±0.075)から
      body.position.z = s > 0 ? -0.012 : -0.058;
      pg.add(body);
      pg.add(tube({ x: 0, y: 0, z: -s * 0.025 }, { x: 0, y: 0, z: -s * 0.008 }, 0.005, metal));
      pg.position.set(0, 0, s * 0.1);
      gpd.add(pg);
    }

    // ボトルケージ・その他
    const gc = group("cages");
    const bottles = at("cages").bottles != null ? at("cages").bottles : 1;
    const dtMid = lerp3(bk.dtFront, bb, 0.5);
    const stMid = lerp3(bb, bk.stTop, 0.45);
    if (bottles >= 1) gc.add(bottleMesh(dtMid, bk.dtFront, 1));
    if (bottles >= 2) gc.add(bottleMesh(stMid, bk.stTop, -1));
    const ga = group("accessories");
    if ((at("accessories").extras || 0) > 0) {
      // サイコン(アウトフロントマウント)
      ga.add(tube(bk.barClamp, add3(bk.barClamp, { x: 0.06 }), 0.005, blackM));
      ga.add(box(add3(bk.barClamp, { x: 0.075, y: 0.01 }), [0.07, 0.016, 0.05], mat(0x0b0c0f, { roughness: 0.3 })));
      ga.add(box(add3(bk.barClamp, { x: 0.075, y: 0.0185 }), [0.055, 0.002, 0.04], mat(0x334455, { emissive: 0x223344, emissiveIntensity: 0.6, roughness: 0.1 })));
      // 前後のライト
      const light = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.06, 16), mat(0x222222, { metalness: 0.6 }));
      light.rotation.z = Math.PI / 2;
      light.position.set(bk.barClamp.x + 0.02, bk.barClamp.y - 0.03, 0.09);
      ga.add(light);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.012, 16), mat(0xffffff, { emissive: 0xfff2c0, emissiveIntensity: 1.2 }));
      lens.rotation.y = Math.PI / 2;
      lens.position.set(bk.barClamp.x + 0.051, bk.barClamp.y - 0.03, 0.09);
      ga.add(lens);
      ga.add(box(lerp3(bk.stTop, bk.clamp, 0.4), [0.02, 0.05, 0.03], mat(0xff2a2a, { emissive: 0xff0000, emissiveIntensity: 0.8 })));
      if ((at("accessories").extras || 0) >= 3) ga.add(box({ x: bk.saddleTop.x - 0.06, y: bk.saddleTop.y - 0.07, z: 0 }, [0.1, 0.06, 0.06], mat(0x222222, { roughness: 0.8 })));
    }

  }

  // ボトル(キャップとくびれつき)
  function bottleMesh(center, toward, side = 1) {
    const THREE = T();
    const g = new THREE.Group();
    const dir = new THREE.Vector3(toward.x - center.x, toward.y - center.y, 0).normalize();
    const prof = [
      [0, -0.1],
      [0.034, -0.1],
      [0.036, -0.06],
      [0.032, -0.02],
      [0.036, 0.03],
      [0.035, 0.075],
      [0.024, 0.095],
      [0.012, 0.1],
      [0, 0.1],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const b = new THREE.Mesh(new THREE.LatheGeometry(prof, 24), new THREE.MeshPhysicalMaterial({ color: 0xf2f4f7, roughness: 0.5, transmission: 0, clearcoat: 0.3 }));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.022, 16), mat(0x1f6fe5));
    cap.position.y = 0.11;
    const holder = new THREE.Group();
    holder.add(b, cap);
    holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const n = new THREE.Vector3(-dir.y, dir.x, 0).multiplyScalar(0.046 * side);
    holder.position.set(center.x + n.x, center.y + n.y, 0);
    g.add(holder);
    return g;
  }

  const add3 = (a, b) => ({ x: a.x + (b.x || 0), y: a.y + (b.y || 0), z: (a.z || 0) + (b.z || 0) });
  const mul3 = (a, k) => ({ x: a.x * k, y: a.y * k, z: (a.z || 0) * k });
  const lerp3 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * t });

  // サングラスの形: 1つの形の中に、レンズ(材質0)と、フレーム・つる(材質1)の2つの部分。
  // 向き: 前 +x・上 +z・横 y で作り、最後に z のまわりに回す(前の輪の一部の形と同じ置き方・同じ大きさの決まりのまま使えるように)。
  // 1 = 頭の大きさの約0.8倍(約7.5cm)。目の高さが z=0、頭の中心は x=-0.5 あたり
  function glassesGeo() {
    const THREE = T();
    const PM = 1.22; // レンズの端の角度(約70度。顔の横まで回りこむ)
    // 下の縁: 鼻の上は高く(鼻の切りかき)、目の下で低く、外へ向かって上がる
    const BOT = [[0, -0.1], [0.1, -0.2], [0.25, -0.36], [0.45, -0.41], [0.7, -0.35], [0.88, -0.25], [1, -0.15]];
    const bot = (p) => {
      const t = Math.min(1, Math.abs(p) / PM);
      for (let i = 1; i < BOT.length; i++)
        if (t <= BOT[i][0]) {
          const [t0, v0] = BOT[i - 1], [t1, v1] = BOT[i], k = (t - t0) / (t1 - t0);
          return v0 + (v1 - v0) * k * k * (3 - 2 * k);
        }
      return BOT[BOT.length - 1][1];
    };
    const top = (p) => 0.31 + 0.025 * Math.cos(p); // 上の縁(少し山なり)
    const rad = (v) => 0.99 + 0.1 * v; // 下の縁ほど顔に近い(レンズの下を少し内へ倒す)
    const NU = 48, NV = 8, P = [], I = [];
    for (let i = 0; i <= NU; i++) {
      const p = -PM + (2 * PM * i) / NU, zb = bot(p), zt = top(p);
      for (let j = 0; j <= NV; j++) {
        const v = j / NV, r = rad(v);
        P.push(r * Math.cos(p), r * Math.sin(p), zb + (zt - zb) * v);
      }
    }
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < NV; j++) {
        const a = i * (NV + 1) + j, b = a + NV + 1;
        I.push(a, b, a + 1, a + 1, b, b + 1);
      }
    const lens = new THREE.BufferGeometry();
    lens.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    lens.setIndex(I);
    lens.computeVertexNormals();
    // フレーム: レンズの上の縁にそった細い棒
    const R1 = rad(1) + 0.012, fr = [];
    for (let i = 0; i <= 24; i++) {
      const p = -PM * 1.01 + (2 * PM * 1.01 * i) / 24;
      fr.push(new THREE.Vector3(R1 * Math.cos(p), R1 * Math.sin(p), top(p) + 0.005));
    }
    const parts = [lens, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(fr), 48, 0.03, 6, false)];
    // つる: レンズの両端から、頭の横を通って耳の上へ(耳の後ろで少し下がる)
    for (const s of [-1, 1]) {
      const p = PM * 1.01 * s;
      const pts = [new THREE.Vector3(R1 * Math.cos(p), R1 * Math.sin(p), top(p) - 0.02), new THREE.Vector3(-0.05, s * 1.06, 0.2), new THREE.Vector3(-0.62, s * 1.08, 0.12), new THREE.Vector3(-0.78, s * 1.03, 0)];
      parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.026, 5, false));
    }
    // ひとつにまとめる(レンズで1回、フレームとつるで1回描く)
    const pos = [], nor = [];
    let n0 = 0;
    parts.forEach((g, k) => {
      const q = g.index ? g.toNonIndexed() : g;
      for (const v of q.attributes.position.array) pos.push(v);
      for (const v of q.attributes.normal.array) nor.push(v);
      if (!k) n0 = pos.length / 3;
      if (q !== g) q.dispose();
      g.dispose();
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    geo.addGroup(0, n0, 0);
    geo.addGroup(n0, pos.length / 3 - n0, 1);
    geo.rotateZ(Math.PI * 0.475);
    geo.computeBoundingSphere();
    return geo;
  }

  // ---------- ライダー ----------
  // 服装: ジャージ(胴・上腕)、ビブショーツ(太もも)、素肌(前腕・すね)、ソックス・シューズ・グローブ
  function buildRider() {
    const THREE = T();
    if (riderGroup) root.remove(riderGroup);
    riderGroup = new THREE.Group();
    root.add(riderGroup);
    riderParts = [];
    const sph = new THREE.SphereGeometry(1, 20, 14);
    // 黒のジャージ(ニットの生地)・グレーのアームカバー・つやのある黒いビブショーツ・素肌
    const jersey = fabricMat(0x1a1c20);
    const chestMat = fabricMat(0xffffff, { map: jerseyTex() });
    const sleeve = fabricMat(0x5e646d, { roughness: 0.55, sheen: 0.3, sheenColor: new THREE.Color(0x9aa2ae) });
    const shorts = fabricMat(0x0c0d0f, { roughness: 0.35, sheen: 0.3, sheenColor: new THREE.Color(0x3a4048), bumpScale: 0.0006 });
    const skin = skinMat();
    const shoe = paint(0x15171b, { roughness: 0.3 });
    const matFor = (part) => (part === "torso" || part === "arm" ? jersey : part === "forearm" ? sleeve : part === "thigh" ? shorts : part === "foot" ? shoe : skin);
    for (let i = 0; i < state.fit.caps.length; i++) {
      const c = state.fit.caps[i];
      const m = matFor(c.part);
      // 先細りの円柱(根元の太さ1に対して先の太さ r2/r)
      const ratio = c.r > 0 ? (c.r2 == null ? 1 : c.r2 / c.r) : 1;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(ratio, 1, 1, 20, 10), m);
      const e1 = new THREE.Mesh(sph, m);
      const e2 = new THREE.Mesh(sph, c.part === "thigh" ? skin : m); // 膝は素肌
      riderGroup.add(body, e1, e2);
      riderParts.push({ body, e1, e2 });
    }
    // 胴の中身(左右2本のあいだを埋めて、胸と背中の形にする。表示だけで計算には使わない)
    // 腰側の太さは体型で変わる(体重が多いと、胸より腰回りが太くなる)
    const sgB = state.fit.seg;
    const waistRatio = Math.max(0.78, Math.min(1.35, (sgB.r.torso[0] / sgB.r.torso[1]) * 0.9));
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(1, waistRatio, 1, 48, 10), chestMat);
    chest.name = "chest";
    riderGroup.add(chest);
    // お腹(前傾すると下側に出る)
    const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), jersey);
    belly.name = "belly";
    riderGroup.add(belly);
    const shoulders = new THREE.Mesh(sph, jersey);
    shoulders.name = "shoulders";
    riderGroup.add(shoulders);
    // ソックス(足首)・シューズの底・グローブ
    const sockMat = fabricMat(0x15171a, { roughness: 0.8 });
    const extras = new THREE.Group();
    extras.name = "extras";
    for (let i = 0; i < 2; i++) {
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16), sockMat);
      sock.name = "sock";
      extras.add(sock);
      const glove = new THREE.Mesh(sph, fabricMat(0x101113, { roughness: 0.7 }));
      glove.name = "glove";
      extras.add(glove);
    }
    riderGroup.add(extras);
    // ヘルメット(通気口の模様)とサングラス
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 1.85), paint(0xffffff, { map: helmetTex(), roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 }));
    helmet.name = "helmet";
    riderGroup.add(helmet);
    // 一枚レンズのサングラス(オレンジのミラー。見る角度で色が変わる)。顔に沿って曲がった1枚のレンズと、
    // 上の細いフレーム、耳へのびるつる(前は輪の一部の太い棒で、正面から見ると銅のパイプのように見えた)
    const glasses = new THREE.Mesh(glassesGeo(), [
      new THREE.MeshPhysicalMaterial({ color: 0xff6a20, metalness: 0.85, roughness: 0.06, clearcoat: 1, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessRange: [250, 700], envMapIntensity: 1.2, side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.45, metalness: 0.2 }),
    ]);
    glasses.name = "glasses";
    riderGroup.add(glasses);
    // 無精ひげ(あごのまわり)
    const beard = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45), new THREE.MeshStandardMaterial({ color: 0x2a221d, roughness: 1, transparent: true, opacity: 0.55 }));
    beard.name = "beard";
    riderGroup.add(beard);
    riderGroup.traverse((o) => o.isMesh && (o.castShadow = true));
    riderGroup.visible = anim.rider;
    loadRig();
    updateRider();
  }

  // 今のクランク角度でライダーの姿勢を計算し直して、各部を動かす
  function updateRider() {
    if (!riderGroup || !state) return;
    const THREE = T();
    for (const o of rig ? [riderGroup, rig.root] : [riderGroup]) o.position.set(0, 0, 0), o.quaternion.identity(); // thrown() で動かした分を、もとへ
    const pose = Fit.rider(state.fit.bike, state.fit.seg, anim.crank);
    const caps = Fit.capsules(pose, state.fit.seg);
    const up = new THREE.Vector3(0, 1, 0);
    caps.forEach((c, i) => {
      const p = riderParts[i];
      if (!p) return;
      const A = V(c.a), B = V(c.b);
      const d = new THREE.Vector3().subVectors(B, A);
      const L = d.length();
      p.body.visible = L > 1e-4;
      if (L > 1e-4) {
        p.body.position.copy(A).addScaledVector(d, 0.5);
        p.body.quaternion.setFromUnitVectors(up, d.clone().normalize());
        p.body.scale.set(c.r, L, c.r);
      }
      p.e1.position.copy(A);
      p.e2.position.copy(B);
      p.e1.scale.setScalar(c.r);
      p.e2.scale.setScalar(c.r2 == null ? c.r : c.r2);
    });
    // 胴: 腰から肩へ、肩幅に合わせた楕円の断面(胸の厚み × 肩幅)
    const sg = state.fit.seg;
    const chest = riderGroup.getObjectByName("chest");
    const H0 = V(pose.hipMid), S0 = V(pose.shoulderMid);
    const td = new THREE.Vector3().subVectors(S0, H0);
    const tl = td.length();
    chest.position.copy(H0).addScaledVector(td, 0.5);
    chest.quaternion.setFromUnitVectors(up, td.clone().normalize());
    chest.scale.set(sg.r.torso[1] * 1.05, tl * 0.92, sg.shoulderHalf + sg.r.torso[1] * 0.35);
    const belly = riderGroup.getObjectByName("belly");
    const bl = sg.belly || 0;
    belly.visible = bl > 0.008;
    if (belly.visible) {
      const tn = td.clone().normalize();
      // 胴の向きに直角で下を向く向き(横から見た面の中で)
      const nrm = new THREE.Vector3(tn.y, -tn.x, 0).normalize();
      belly.position.copy(H0).addScaledVector(td, 0.36).addScaledVector(nrm, sg.r.torso[0] * 0.35 + bl * 0.5);
      belly.quaternion.setFromUnitVectors(up, tn);
      belly.scale.set(sg.r.torso[0] * 0.75 + bl, tl * 0.3, sg.shoulderHalf * 0.8 + bl * 0.6);
    }
    const shoulders = riderGroup.getObjectByName("shoulders");
    shoulders.position.copy(S0).addScaledVector(td.clone().normalize(), -0.02);
    shoulders.scale.set(sg.r.torso[1] * 1.0, sg.r.torso[1] * 0.85, sg.shoulderHalf + sg.r.arm[0] * 0.6);
    // ソックスは足首、グローブは手
    const extras = riderGroup.getObjectByName("extras");
    const socks = extras.children.filter((o) => o.name === "sock");
    const gloves = extras.children.filter((o) => o.name === "glove");
    ["R", "L"].forEach((side, i) => {
      const l = pose.legs[side];
      const A = V(l.ankle);
      const K = V(l.knee);
      const d = new THREE.Vector3().subVectors(K, A).normalize();
      socks[i].position.copy(A).addScaledVector(d, 0.045);
      socks[i].quaternion.setFromUnitVectors(up, d);
      const r = (state.fit.seg.r.shank[1] || 0.035) * 1.08;
      socks[i].scale.set(r, 0.09, r);
      gloves[i].position.copy(V(pose.arms[side].hand));
      gloves[i].scale.set(0.045, 0.03, 0.035);
    });
    const head = caps.find((c) => c.part === "head");
    const helmet = riderGroup.getObjectByName("helmet");
    const tilt = ((pose.torsoAngle - 20) * Math.PI) / 180 * 0.5;
    helmet.position.copy(V(head.a)).add(new THREE.Vector3(-0.005, 0.012, 0));
    helmet.scale.set(head.r * 1.25, head.r * 1.05, head.r * 1.08);
    helmet.rotation.set(0, 0, tilt - 0.15);
    const glasses = riderGroup.getObjectByName("glasses");
    glasses.position.copy(V(head.a)).add(new THREE.Vector3(head.r * 0.35, -head.r * 0.2, 0));
    glasses.scale.setScalar(head.r * 0.82);
    glasses.rotation.set(Math.PI / 2, 0, Math.PI / 2 + Math.PI * 0.05);
    const beard = riderGroup.getObjectByName("beard");
    beard.position.copy(V(head.a)).add(new THREE.Vector3(head.r * 0.08, -head.r * 0.05, 0));
    beard.scale.setScalar(head.r * 1.02);
    beard.rotation.set(0, 0, tilt - 0.35);
    // 本物の人体モデルが読み込めていれば、そちらを同じ姿勢にして、プログラムで組んだ体は隠す(ヘルメットとサングラスは使う)
    const rigOn = poseRig(pose);
    if (rigOn) for (const o of riderGroup.children) if (o !== helmet && o !== glasses) o.visible = false;
    if (rigOn) capOn(helmet, glasses, rig.headPos, rig.headAng, rig.scale);
  }
  // 人体モデルの頭に、ヘルメットとサングラスをのせる(hp: 首の付け根、ang: 頭の上向きの軸の、水平からの角度)
  function capOn(helmet, glasses, hp, ang, scale) {
    const THREE = T();
    const up = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0), fw = new THREE.Vector3(Math.sin(ang), -Math.cos(ang), 0);
    const hr = 0.098 * scale * 100; // 頭の半径の目安
    const c = hp.clone().addScaledVector(up, hr * 0.95).addScaledVector(fw, hr * 0.12);
    // ヘルメットは額の上にのせる(低いと目が隠れる)。前を少し上げて、目とサングラスが見えるように
    helmet.position.copy(c).addScaledVector(up, hr * 0.52).addScaledVector(fw, -hr * 0.1);
    helmet.scale.set(hr * 1.3, hr * 1.3, hr * 1.12);
    helmet.rotation.set(0, 0, ang - Math.PI / 2 + 0.1);
    glasses.position.copy(c).addScaledVector(fw, hr * 0.42).addScaledVector(up, -hr * 0.02);
    glasses.scale.setScalar(hr * 0.8);
    // 弧(輪の一部)のまん中を顔の前へ、輪の面を頭の上向きの軸に直角に向ける(前は弧が頭の後ろ側へ回り、レンズが頭の中に隠れていた)
    const mid = new THREE.Vector3(Math.cos(Math.PI * 0.475), Math.sin(Math.PI * 0.475), 0), z0 = new THREE.Vector3(0, 0, 1);
    const L = new THREE.Matrix4().makeBasis(mid, new THREE.Vector3().crossVectors(z0, mid), z0);
    const W = new THREE.Matrix4().makeBasis(fw, new THREE.Vector3().crossVectors(up, fw), up);
    glasses.quaternion.setFromRotationMatrix(W.multiply(L.transpose()));
  }

  // ---------- ライダーの本物の人体モデル(Microsoft Rocketbox "Sports_Male_01"・MITライセンス) ----------
  // 肌にぴったりした体のモデルに、サイクルウェアを描いたテクスチャを貼っている。
  // 骨組みを、フィッティングの計算(Fit.rider)が出した関節の位置に毎回合わせる:
  // 各骨を「目標の関節の位置」に置き、「次の関節への向き」に向ける(腕や脚の長さは、計算の長さに合わせて伸び縮みする)
  let rig = null; // { root, bones, rest, scale, headPos, headAng }
  let rigLoading = false;
  function loadRig() {
    if (rig || rigLoading || !window.GLTFLoader) return;
    rigLoading = true;
    const THREE = T();
    const base = "assets/rider/";
    const tl = new THREE.TextureLoader();
    const tex = (n, srgb) => {
      const t = tl.load(base + n, () => (photo.dirty = true));
      if (srgb) t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    };
    const wearP = window.Wear ? Wear.load() : Promise.resolve(null); // 服(js/wear.js)。読めなければ、服を描いた体のまま
    new window.GLTFLoader().load(
      base + "rider.glb",
      (gltf) => wearP.then((wd) => {
        const model = gltf.scene;
        const bodyMap = tex("body_color.jpg", true), headMap = tex("head_color.jpg", true), bodyN = tex("body_normal.jpg"), headN = tex("head_normal.jpg");
        model.traverse((o) => {
          if (!o.isSkinnedMesh) return;
          o.castShadow = true;
          o.frustumCulled = false;
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          const out = ms.map((m) => {
            const head = /head/i.test(m.name);
            return new THREE.MeshPhysicalMaterial({ map: head ? headMap : bodyMap, normalMap: head ? headN : bodyN, normalScale: new THREE.Vector2(0.7, 0.7), roughness: head ? 0.55 : 0.62, sheen: 0.25, sheenColor: new THREE.Color(head ? 0xe8a888 : 0x59606b).convertSRGBToLinear(), sheenRoughness: 0.5, envMapIntensity: 0.35, name: m.name });
          });
          o.material = Array.isArray(o.material) ? out : out[0];
        });
        // 体の上に、別の布の服を着せる(服に隠れる体は、外す)
        let wear = null;
        if (wd) {
          const list = [];
          model.traverse((o) => o.isSkinnedMesh && list.push(o));
          if (list.length && Wear.trim(THREE, wd, list)) {
            const mt = Wear.material(THREE);
            mt.envMapIntensity = 0.35;
            wear = Wear.mesh(THREE, wd, list[0], mt);
            list[0].parent.add(wear);
          }
        }
        const g = new THREE.Group();
        g.name = "riderRig";
        g.add(model);
        g.updateMatrixWorld(true);
        const B = (n) => model.getObjectByName("Bip01_" + n);
        const names = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head"];
        for (const sd of ["R", "L"]) for (const n of ["Thigh", "Calf", "Foot", "Toe0", "UpperArm", "Forearm", "Hand"]) names.push(sd + "_" + n);
        const bones = {}, rest = {};
        for (const n of names) {
          const b = B(n);
          if (!b) return (rigLoading = false);
          bones[n] = b;
          rest[n] = { p: b.getWorldPosition(new THREE.Vector3()), q: b.getWorldQuaternion(new THREE.Quaternion()) };
        }
        // モデルの向き(前・上・右)を、足先の向きから求める
        const fwd = rest.R_Toe0.p.clone().sub(rest.R_Foot.p).add(rest.L_Toe0.p).sub(rest.L_Foot.p);
        fwd.y = 0;
        fwd.normalize();
        const up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3().crossVectors(fwd, up);
        const hipY = (rest.R_Thigh.p.y + rest.L_Thigh.p.y) / 2, shY = (rest.R_UpperArm.p.y + rest.L_UpperArm.p.y) / 2;
        const frac = {};
        for (const n of ["Spine", "Spine1", "Spine2", "Neck"]) frac[n] = (rest[n].p.y - hipY) / (shY - hipY);
        // 身長(足の裏〜頭のてっぺん)。頭の骨は首の付け根のあたりなので、頭の分を足す
        const height = rest.Head.p.y + 14 - Math.min(rest.R_Toe0.p.y, 0);
        rig = { root: g, model, wear, bones, rest, fwd, up, right, frac, height, scale: 0.01, headPos: new THREE.Vector3(), headAng: Math.PI / 2 };
        rigLoading = false;
        root.add(g);
        g.visible = anim.rider;
        updateRider();
        photo.dirty = true;
      }).catch((e) => ((rigLoading = false), console.error(e))),
      undefined,
      () => (rigLoading = false)
    );
  }

  // 骨を、位置 pos(root の中の座標)に置き、基準の向き(rest)から R だけ回した向きにする
  // m: 投げ出された選手(thrown)。{ node(骨組みの入れ物), bones, fit, headPos, headAng }。なければ、自転車に乗っている自分
  function poseRig(pose, m) {
    if (!rig || !(m || state)) return false;
    const THREE = T();
    const { rest } = rig, { bones } = m || rig, { fit } = m || state, base = m ? m.node : root;
    const sc = (fit.seg.H || 1.72) / rig.height; // cm → m と身長合わせ
    if (!m) {
      if (rig.root.parent !== root) root.add(rig.root);
      rig.root.visible = anim.rider;
      rig.scale = sc;
      rig.model.scale.setScalar(sc);
      rig.root.updateMatrixWorld(true);
    }
    const rootQ = base.getWorldQuaternion(new THREE.Quaternion());
    // 計算の途中の入れ物(毎コマ骨の数だけ作って捨てると、掃除でコマが落ちることがあるので、使い回す)
    const W = rig.work || (rig.work = { x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), u: new THREE.Vector3(0, 1, 0.01), p: new THREE.Vector3(), m: new THREE.Matrix4(), a: new THREE.Quaternion(), b: new THREE.Quaternion(), w: new THREE.Quaternion(), q: new THREE.Quaternion() });
    // 向きの基準: (主軸 a, 目印 h) から直交する3軸を作って、o に入れる
    const basis = (a, h, o) => {
      const { x, y, z } = W;
      x.copy(a).normalize();
      z.crossVectors(x, h);
      if (z.lengthSq() < 1e-8) z.crossVectors(x, W.u);
      z.normalize();
      y.crossVectors(z, x);
      return o.setFromRotationMatrix(W.m.makeBasis(x, y, z));
    };
    const Z = new THREE.Vector3(0, 0, 1), X = new THREE.Vector3(1, 0, 0);
    // name の骨: 位置 p、主軸 restDir→dir、目印 restHint→hint
    const set = (name, p, restDir, restHint, dir, hint) => {
      const b = bones[name];
      const R = basis(dir, hint, W.a).multiply(basis(restDir, restHint, W.b).invert());
      const worldQ = W.w.copy(rootQ).multiply(R).multiply(rest[name].q);
      const pq = b.parent.getWorldQuaternion(W.q);
      b.quaternion.copy(pq.invert().multiply(worldQ));
      if (p) b.position.copy(b.parent.worldToLocal(base.localToWorld(W.p.copy(p))));
      b.updateMatrixWorld(true);
    };
    // 腰の骨はお尻の肉より前にあるので、そのままだとサドルの前のほうに座って見える。
    // 腰を少し後ろへ下げて、お尻がサドルの広い所に乗るようにする(ひざは脚の長さを保って解き直す)
    // 立ちこぎ(サドルから腰を浮かせているとき)は、ずらさない
    const stand = m ? 1 : Math.max(0, Math.min(1, fit.bike.p.stand || 0));
    const HIPB = new THREE.Vector3(-0.065, -0.008, 0).multiplyScalar(1 - stand);
    const hip = V(pose.hipMid).add(HIPB), sh = V(pose.shoulderMid);
    const spine = sh.clone().sub(hip);
    // 背中を少し丸める: 腰は立て気味、胸は前に倒す
    const bend = (k) => spine.clone().normalize().applyAxisAngle(Z, k);
    set("Pelvis", hip, rig.up, rig.right, bend(0.22), Z);
    const along = (f) => hip.clone().addScaledVector(spine, f).addScaledVector(new THREE.Vector3(-spine.y, spine.x, 0).normalize(), Math.sin(Math.min(1, Math.max(0, f)) * Math.PI) * 0.025);
    set("Spine", along(rig.frac.Spine), rig.up, rig.right, bend(0.12), Z);
    set("Spine1", along(rig.frac.Spine1), rig.up, rig.right, bend(0), Z);
    set("Spine2", along(rig.frac.Spine2), rig.up, rig.right, bend(-0.14), Z);
    const head = V(pose.head);
    // 首: 背中の続きで前へ伸ばす(背中より少しだけ起こす)。立てすぎると、頭が後ろへ引けて見える
    const spineAng = Math.atan2(spine.y, spine.x);
    const neckAng = Math.min(Math.atan2(head.y - sh.y, head.x - sh.x), spineAng + 0.3 - 0.12 * stand);
    const neckDir = new THREE.Vector3(Math.cos(neckAng), Math.sin(neckAng), 0);
    const neckP = along(rig.frac.Neck);
    set("Neck", neckP, rig.up, rig.right, neckDir, Z);
    // 頭: 前を見るように、首より少し起こす。起こしすぎると空を見上げて、あごが突き出て見える。
    // 立ちこぎ(もがき)では、ほとんど起こさず目線を下げる(数m先の路面を見る)
    const headAng = Math.max(neckAng, Math.min(1.2, neckAng + 0.28 - 0.2 * stand));
    const neckLen = rest.Head.p.distanceTo(rest.Neck.p) * sc;
    const headP = neckP.clone().addScaledVector(neckDir, neckLen);
    set("Head", headP, rig.up, rig.right, new THREE.Vector3(Math.cos(headAng), Math.sin(headAng), 0), Z);
    (m || rig).headPos.copy(headP);
    (m || rig).headAng = headAng;
    for (const sd of ["R", "L"]) {
      const l = pose.legs[sd];
      const H0 = V(l.hip), K0 = V(l.knee), A = V(l.ankle), To = V(l.toe);
      // 見た目だけ: 足をペダルの踏み面の真ん中へ寄せる(計算の足の位置はクランクのすぐ外。ペダルの踏み面はもう少し外にある)
      const out = m ? 0 : (sd === "R" ? 1 : -1) * 0.045;
      A.z += out;
      To.z += out;
      const H = H0.clone().add(HIPB);
      let K = K0;
      {
        const L1 = K0.distanceTo(H0), L2 = A.distanceTo(K0), dv = A.clone().sub(H);
        const dist = Math.min(dv.length(), L1 + L2 - 0.002), dn = dv.clone().normalize();
        const al = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), hgt = Math.sqrt(Math.max(0, L1 * L1 - al * al));
        const n = K0.clone().sub(H);
        n.addScaledVector(dn, -n.dot(dn));
        if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
        K = H.clone().addScaledVector(dn, al).addScaledVector(n.normalize(), hgt);
      }
      const rd = (a, b) => rest[sd + "_" + b].p.clone().sub(rest[sd + "_" + a].p);
      set(sd + "_Thigh", H, rd("Thigh", "Calf"), rig.right, K.clone().sub(H), Z);
      set(sd + "_Calf", K, rd("Calf", "Foot"), rig.right, A.clone().sub(K), Z);
      set(sd + "_Foot", A, rd("Foot", "Toe0"), rig.right, To.clone().sub(A), Z);
      const a = pose.arms[sd];
      const S = V(a.shoulder), G0 = V(a.hand);
      let E = V(a.elbow), Hd = G0;
      // a.hand は握る位置(手のひらの中心)。手首はそこから手のひらの長さだけ手前に置き、ひじを解き直す
      const grip = (!m && state.build && state.build.pos && state.build.pos.hands) || "hoods";
      const f0 = G0.clone().sub(E).normalize();
      const zs = sd === "R" ? 1 : -1;
      // kg: 0 = ブラケット 〜 1 = 下ハン。持ちかえの途中(poseAt の blend)は、その間の向きにする(前は、まん中で向きが切りかわって、手が1コマで2cm 飛んだ)
      const kg = m ? 0 : state.fit.bike.p.hands === "blend" && state.fit.bike.grips && state.fit.bike.grips.blend ? state.fit.bike.grips.blend.k : grip === "drops" ? 1 : 0;
      const hDir = f0.clone().multiplyScalar(1 - 0.45 * kg).add(new THREE.Vector3(0.45 * kg, -0.1 * kg, 0)).normalize();
      {
        const palm = 0.085 * (sc * rig.height / 1.72);
        const W = G0.clone().addScaledVector(hDir, -palm).add(new THREE.Vector3(0, 0.02 - 0.008 * kg, zs * 0.012 * kg));
        const L1 = E.distanceTo(S), L2 = G0.distanceTo(E);
        const d = W.clone().sub(S);
        const dist = Math.min(d.length(), L1 + L2 - 0.002);
        const dn = d.clone().normalize();
        const al = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
        const hgt = Math.sqrt(Math.max(0, L1 * L1 - al * al));
        const es = E.clone().sub(S);
        const n = es.addScaledVector(dn, -es.dot(dn));
        if (n.lengthSq() < 1e-6) n.set(0, -1, 0);
        n.normalize();
        E = S.clone().addScaledVector(dn, al).addScaledVector(n, hgt);
        Hd = S.clone().addScaledVector(dn, dist);
      }
      const u = E.clone().sub(S).normalize(), f = Hd.clone().sub(E).normalize();
      // ひじの曲がる側を目印にする(腕がねじれないように)。まっすぐに近いときは上向きを使う
      let hu = f.clone().addScaledVector(u, -u.dot(f)), hf = u.clone().addScaledVector(f, -f.dot(u)).negate();
      if (hu.lengthSq() < 1e-4) (hu = new THREE.Vector3(0, 1, 0)), (hf = hu.clone());
      set(sd + "_UpperArm", S, rd("UpperArm", "Forearm"), rig.fwd, u, hu);
      set(sd + "_Forearm", E, rd("Forearm", "Hand"), rig.fwd, f, hf);
      // 手: ブラケットを握る向き(前腕の続きで、手のひらを内側に)
      set(sd + "_Hand", Hd, rd("Forearm", "Hand"), rig.fwd, grip === "tops" ? f.clone().applyAxisAngle(Z, -0.25) : hDir, hf);
      // 指を曲げて、ハンドルを握らせる
      for (let i = 0; i <= 4 && !m; i++)
        for (const j of ["", "1", "2"]) {
          const fb = rig.model.getObjectByName(`Bip01_${sd}_Finger${i}${j}`);
          if (!fb) continue;
          if (!fb.userData.restQ) fb.userData.restQ = fb.quaternion.clone();
          const amt = i === 0 ? 0.35 : j === "" ? 0.9 : 1.0;
          fb.quaternion.copy(fb.userData.restQ).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), amt));
        }
    }
    return true;
  }

  // 自転車から投げ出された乗り手(レースで転んだとき。js/kart/street.js から、毎コマ)。
  // m: { base(自転車と乗り手の入れ物), node(骨組みの入れ物), group(ヘルメットとサングラスの入れ物), cap: [ヘルメット, サングラス], bones, fit }。null なら自分
  // g: 選手の入れ物(原点は車輪の接地点)、W: 乗り手の置き場所(世界の行列。乗り手だけを乗せた、見えない自転車の場所)、
  // t[i]〜: 左手・右手・左足・右足の行き先(見えない自転車から見た x 左・y 上・z 前)、k: 力のぬけ具合(0 = こぐ姿勢のまま)
  let self = null;
  function thrown(m, g, W, t, i, k) {
    if (!rig || !(m || (state && root && riderGroup))) return;
    const THREE = T();
    if (!m) {
      m = self ||= {};
      Object.assign(m, { base: root, node: rig.root, group: riderGroup, cap: ["helmet", "glasses"].map((n) => riderGroup.getObjectByName(n)), bones: rig.bones, fit: state.fit });
    }
    const w = (m.w ||= { A: new THREE.Matrix4(), B: new THREE.Matrix4(), s: new THREE.Vector3(), keep: BAKE_BONES.map(() => [new THREE.Vector3(), new THREE.Quaternion()]), cap: [0, 1].map(() => [new THREE.Vector3(), new THREE.Quaternion()]) });
    m.headPos ||= new THREE.Vector3();
    // 乗り手の部品だけを、W の場所へ動かす(自転車の揺れ・体格の大きさは、そのまま)
    m.base.updateWorldMatrix(true, false);
    const inv = w.A.copy(m.base.matrixWorld).invert(), wt = m.node.scale.z;
    const toBase = w.B.multiplyMatrices(inv, g.matrixWorld).clone(); // 選手の入れ物の座標 → base の座標
    w.B.multiplyMatrices(inv, W).multiply(new THREE.Matrix4().copy(g.matrixWorld).invert()).multiply(m.base.matrixWorld).decompose(m.node.position, m.node.quaternion, w.s);
    m.group.position.copy(m.node.position), m.group.quaternion.copy(m.node.quaternion);
    m.node.scale.z = 1;
    m.node.updateWorldMatrix(false, true);
    if (k > 0) {
      const { bike: bk, seg: s } = m.fit, bone = (j) => m.bones[BAKE_BONES[j]];
      w.keep.forEach((q, j) => (q[0].copy(bone(j).position), q[1].copy(bone(j).quaternion)));
      const at = (j) => new THREE.Vector3(t[i + j * 3 + 2], t[i + j * 3 + 1], -t[i + j * 3]).applyMatrix4(toBase);
      const e = m.node.matrixWorld.elements, up = new THREE.Vector3(e[1], e[5], e[9]).normalize(); // 体から見た、空の向き
      const v3 = (x, y, z) => new THREE.Vector3(x, y, z), sd = v3(Math.cos(0.8), Math.sin(0.8), 0), back = v3(-sd.y, sd.x, 0);
      const hip = v3(bk.saddle.x + (0.06 * s.H) / 1.72, bk.saddle.y + (0.045 * s.H) / 1.72, 0), sh = hip.clone().addScaledVector(sd, s.torso), na = 0.95;
      // a から b へ、長さ l1・l2 の2本の骨。曲がる向きは pole
      const ik = (a, b, l1, l2, pole) => {
        const d = b.clone().sub(a), L = Math.max(Math.abs(l1 - l2) + 0.03, Math.min(l1 + l2 - 0.01, d.length()));
        d.normalize(), b.copy(a).addScaledVector(d, L);
        const u = (l1 * l1 - l2 * l2 + L * L) / (2 * L), n = pole.addScaledVector(d, -pole.dot(d));
        return a.clone().addScaledVector(d, u).addScaledVector(n.normalize(), Math.sqrt(Math.max(0, l1 * l1 - u * u)));
      };
      const pose = { hipMid: hip, shoulderMid: sh, head: sh.clone().add(v3(Math.cos(na) * 0.2, Math.sin(na) * 0.2, 0)), legs: {}, arms: {} };
      for (const n of [0, 1]) {
        const q = n ? 1 : -1, sg = n ? "R" : "L"; // 0 = 左(-z)
        const H = hip.clone().setZ(q * s.hipHalf), A = at(2 + n), knee = ik(H, A, s.thigh, s.shank, v3(0, 0, q * 0.25).sub(back).addScaledVector(up, 0.7));
        pose.legs[sg] = { hip: H, knee, ankle: A, toe: A.clone().addScaledVector(v3(0, 0, 0).addScaledVector(back, -0.7).addScaledVector(sd, -0.7).normalize(), 0.13) };
        const S = sh.clone().setZ(q * s.shoulderHalf), D = at(n), elbow = ik(S, D, s.upperArm, s.forearm, v3(0, 0, q).addScaledVector(back, 0.6).addScaledVector(up, 0.7));
        pose.arms[sg] = { shoulder: S, elbow, hand: D };
      }
      poseRig(pose, m);
      w.cap.forEach((q, j) => (q[0].copy(m.cap[j].position), q[1].copy(m.cap[j].quaternion)));
      capOn(m.cap[0], m.cap[1], m.headPos, m.headAng, (s.H || 1.72) / rig.height);
      const mix = (o, q) => (o.position.lerpVectors(q[0], o.position, k), o.quaternion.slerpQuaternions(q[1], o.quaternion.clone(), k));
      w.keep.forEach((q, j) => mix(bone(j), q)), w.cap.forEach((q, j) => mix(m.cap[j], q));
    }
    m.node.scale.z = wt;
  }

  // ---------- 空気の流れ(イメージ) ----------
  function buildFlow() {
    const THREE = T();
    if (flowPoints) scene.remove(flowPoints);
    const N = 700;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(col, 3));
    flowPoints = new THREE.Points(geom, new THREE.PointsMaterial({ size: 0.022, vertexColors: true, transparent: true, opacity: 0.9 }));
    flowPoints.userData.seed = [];
    for (let i = 0; i < N; i++) {
      flowPoints.userData.seed.push(resetParticle(pos, i, true));
    }
    flowPoints.visible = anim.flow && anim.rider;
    scene.add(flowPoints);
  }

  function resetParticle(pos, i, anywhere) {
    const fa = state.fit.frontal;
    const y = fa.minY - 0.1 + Math.random() * (fa.ny * fa.cell + 0.2);
    const z = fa.minZ - 0.12 + Math.random() * (fa.nz * fa.cell + 0.24);
    pos[i * 3] = anywhere ? -1.2 + Math.random() * 2.8 : 1.6;
    pos[i * 3 + 1] = y + root.position.y;
    pos[i * 3 + 2] = z;
    return { y0: y, z0: z, jit: Math.random() };
  }

  // 正面から見た体の形(前面投影)に当たる粒は、体の外側へ回り込ませる
  function inBody(y, z) {
    const fa = state.fit.frontal;
    const i = Math.floor((z - fa.minZ) / fa.cell);
    const j = Math.floor((y - fa.minY) / fa.cell);
    if (i < 0 || j < 0 || i >= fa.nz || j >= fa.ny) return false;
    return fa.mask[j * fa.nz + i] === 1;
  }

  function updateFlow(dt) {
    if (!flowPoints || !flowPoints.visible) return;
    const pos = flowPoints.geometry.attributes.position.array;
    const col = flowPoints.geometry.attributes.color.array;
    const seeds = flowPoints.userData.seed;
    const front = state.fit.pose.legs.R.toe.x + 0.25; // 体の一番前より少し前
    const back = state.fit.pose.hipMid.x - 0.35;
    const cy = (state.fit.pose.shoulderMid.y + state.fit.pose.hipMid.y) / 2;
    const oy = root.position.y;
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i];
      let x = pos[i * 3] - dt * 1.6;
      let y = s.y0;
      let z = s.z0;
      let r = 0.45, g = 0.75, b = 1.0; // ふつうの流れ: 水色
      if (inBody(s.y0, s.z0)) {
        if (x < front && x > back) {
          // 体の外側(左右・上)へ押し出す
          const t = Math.min(1, (front - x) / 0.25);
          const dzs = s.z0 >= 0 ? 1 : -1;
          let k = 0;
          while (k < 40 && inBody(y, z)) {
            z += dzs * 0.012;
            if (y > cy) y += 0.006;
            k++;
          }
          y = s.y0 + (y - s.y0) * t;
          z = s.z0 + (z - s.z0) * t;
          r = 1.0; g = 0.45 - 0.25 * (1 - t); b = 0.3; // 体に当たる所は赤(圧力が高い)
        } else if (x <= back) {
          // 体の後ろは渦(乱れた流れ)
          y = s.y0 + Math.sin(x * 9 + s.jit * 6) * 0.03;
          z = s.z0 + Math.cos(x * 7 + s.jit * 6) * 0.03;
          r = 0.75; g = 0.6; b = 1.0;
        }
      }
      if (x < -1.3) {
        seeds[i] = resetParticle(pos, i, false);
        continue;
      }
      pos[i * 3] = x;
      pos[i * 3 + 1] = y + oy;
      pos[i * 3 + 2] = z;
      col[i * 3] = r;
      col[i * 3 + 1] = g;
      col[i * 3 + 2] = b;
    }
    flowPoints.geometry.attributes.position.needsUpdate = true;
    flowPoints.geometry.attributes.color.needsUpdate = true;
  }

  // ---------- 写真のデザインを3Dに貼る(投影マッピング) ----------
  // 横から撮った写真を、プロジェクターで映すように3Dの面に貼る。横から見ると写真とほぼ同じ見た目になる
  const texLoaded = {};
  function loadTex(url, cb) {
    const THREE = T();
    if (texLoaded[url]) return cb(texLoaded[url]);
    new THREE.TextureLoader().load(url, (tex) => {
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      texLoaded[url] = tex;
      cb(tex);
      photo.dirty = true;
    });
  }

  // mesh の頂点を、base(部位のグループやホイールの中心)から見た座標にして fn(x, y) → [u, v] を貼る
  function projectUV(mesh, base, fn, shrink) {
    const THREE = T();
    mesh.userData.projected = true; // 写真の貼り方を計算した形(写真モードで作り直さない)
    const M = new THREE.Matrix4();
    for (let o = mesh; o && o !== base; o = o.parent) {
      o.updateMatrix();
      M.premultiply(o.matrix);
    }
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    const v = new THREE.Vector3();
    const ax = mesh.userData.axis;
    const ce = mesh.userData.center;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      let x = v.x, y = v.y;
      // パイプの縁は、写真ではパイプの外(壁など)が写りやすいので、中心線に少し寄せて取る
      if (shrink && ax) {
        const dx = ax.b.x - ax.a.x, dy = ax.b.y - ax.a.y;
        const L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax.a.x) * dx + (y - ax.a.y) * dy) / L2));
        const cx = ax.a.x + t * dx, cy = ax.a.y + t * dy;
        x = cx + (x - cx) * shrink;
        y = cy + (y - cy) * shrink;
      } else if (shrink && ce) {
        x = ce.x + (x - ce.x) * shrink;
        y = ce.y + (y - ce.y) * shrink;
      }
      const [u, w] = fn(x, y, v.z);
      uv[i * 2] = u;
      uv[i * 2 + 1] = w;
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  }

  function photoMaterial(tex, opts) {
    const THREE = T();
    const m = new THREE.MeshPhysicalMaterial(Object.assign({ map: tex, color: 0xffffff, roughness: 0.38, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.5 }, opts));
    return m;
  }

  // 写真の背景(パーツ以外の所)を、近くのパーツの色で埋める。
  // 細いパイプなど、3Dと写真の位置が少しずれても、背景の白ではなく塗装の色になるように
  const cleanCache = {};
  function cleanedTexture(url, crop, cb) {
    const k = url + "|" + (crop || []).join(",");
    if (cleanCache[k]) return cb(cleanCache[k]);
    const img = new Image();
    img.onload = () => {
      const THREE = T();
      const s0 = Math.min(1, 1024 / Math.max(img.width, img.height));
      const W = Math.max(1, Math.round(img.width * s0)), H = Math.max(1, Math.round(img.height * s0));
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, W, H);
      const im = g.getImageData(0, 0, W, H);
      const d = im.data;
      // 背景の色: パーツの範囲の外周の色の平均(範囲が写真全体なら、写真の縁)
      const [x0, y0, x1, y1] = (crop || [0, 0, 1, 1]).map((v, i) => Math.round(v * (i % 2 ? H : W)));
      // (平均ではなく真ん中の値: 縁にタイヤなどが少しかかっていても、背景の色になる)
      const rs = [], gs = [], bs = [];
      const pick = (x, y) => {
        x = Math.max(0, Math.min(W - 1, x));
        y = Math.max(0, Math.min(H - 1, y));
        const i = (y * W + x) * 4;
        rs.push(d[i]), gs.push(d[i + 1]), bs.push(d[i + 2]);
      };
      for (let x = x0; x < x1; x += 3) pick(x, y0), pick(x, y1 - 1);
      for (let y = y0; y < y1; y += 3) pick(x0, y), pick(x1 - 1, y);
      const med = (a) => a.sort((p, q) => p - q)[a.length >> 1] || 0;
      const br = med(rs), bgc = med(gs), bb = med(bs);
      // パーツの所(背景と色が違う所)の重み
      const L = [];
      let w = W, h = H;
      let cur = { w, h, r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h), m: new Float32Array(w * h) };
      for (let i = 0; i < w * h; i++) {
        const r = d[i * 4], gg = d[i * 4 + 1], b2 = d[i * 4 + 2];
        const diff = Math.abs(r - br) + Math.abs(gg - bgc) + Math.abs(b2 - bb);
        const m = diff > 60 ? 1 : diff > 35 ? (diff - 35) / 25 : 0;
        cur.r[i] = r * m, cur.g[i] = gg * m, cur.b[i] = b2 * m, cur.m[i] = m;
      }
      L.push(cur);
      // 縮めながら色を平均(重みつき)
      while (cur.w > 1 || cur.h > 1) {
        const nw = Math.max(1, cur.w >> 1), nh = Math.max(1, cur.h >> 1);
        const nx = { w: nw, h: nh, r: new Float32Array(nw * nh), g: new Float32Array(nw * nh), b: new Float32Array(nw * nh), m: new Float32Array(nw * nh) };
        for (let y = 0; y < cur.h; y++)
          for (let x = 0; x < cur.w; x++) {
            const j = Math.min(nh - 1, y >> 1) * nw + Math.min(nw - 1, x >> 1), i = y * cur.w + x;
            nx.r[j] += cur.r[i], nx.g[j] += cur.g[i], nx.b[j] += cur.b[i], nx.m[j] += cur.m[i];
          }
        L.push(nx);
        cur = nx;
      }
      // 粗い段から細かい段へ: 重みが足りない所を、粗い段の平均の色で埋める
      for (let l = L.length - 2; l >= 0; l--) {
        const a = L[l], p2 = L[l + 1];
        for (let y = 0; y < a.h; y++)
          for (let x = 0; x < a.w; x++) {
            const i = y * a.w + x, j = Math.min(p2.h - 1, y >> 1) * p2.w + Math.min(p2.w - 1, x >> 1);
            const pm = p2.m[j] || 1e-6;
            const m = a.m[i];
            if (m >= 1) {
              // パーツの色がわかっている所: その平均
              a.r[i] /= m, a.g[i] /= m, a.b[i] /= m;
            } else {
              // 一部だけ・まったくわからない所: 粗い段の色で埋める
              a.r[i] += (1 - m) * (p2.r[j] / pm);
              a.g[i] += (1 - m) * (p2.g[j] / pm);
              a.b[i] += (1 - m) * (p2.b[j] / pm);
            }
            a.m[i] = 1;
          }
      }
      const top = L[0];
      for (let i = 0; i < W * H; i++) (d[i * 4] = top.r[i]), (d[i * 4 + 1] = top.g[i]), (d[i * 4 + 2] = top.b[i]);
      g.putImageData(im, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      cleanCache[k] = tex;
      cb(tex);
      photo.dirty = true;
    };
    img.src = url;
  }

  // 写真を、部位の形の範囲にそのまま投影する(どの部位でも使える貼り方)。
  // d.crop: 写真の中でパーツが写っている範囲 [左, 上, 右, 下](0〜1)、d.view: 写真の向き(side/top/front)、
  // d.flip: 横からの写真でパーツの前が左向き、d.ref: "bike" なら自転車全体の写真(フレームの部分に貼る)
  function applyAutoDecal(slot, d) {
    const THREE = T();
    const owner = bikeGroup;
    const ids = slot === "frame" ? ["frame", "fork"] : slot === "tubes" ? [] : [slot === "stem" && !groups.stem ? "handlebar" : slot];
    const targets = [];
    for (const id of ids) {
      const g = groups[id];
      if (!g || !g.visible) continue;
      g.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || o.userData.projected) return;
        if (slot === "groupset") {
          // コンポの写真はクランクまわり(BBの近く・右側)に貼る
          const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
          const bb = new THREE.Vector3(0, 0, 0).applyMatrix4(bikeGroup.matrixWorld);
          if (c.distanceTo(bb) > 0.2 || c.z < -0.01) return;
        }
        targets.push(o);
      });
    }
    if (!targets.length) return;
    // 写真に合わせる3Dの範囲
    const box = new THREE.Box3();
    if (d.ref === "bike") box.setFromObject(bikeGroup);
    else for (const o of targets) box.expandByObject(o);
    const plane = (x, y, z) => (d.view === "top" ? [z, x] : d.view === "front" ? [-z, y] : [x, y]);
    const [h0, v0] = plane(box.min.x, box.min.y, box.min.z), [h1, v1] = plane(box.max.x, box.max.y, box.max.z);
    const hMin = Math.min(h0, h1), hMax = Math.max(h0, h1), vMin = Math.min(v0, v1), vMax = Math.max(v0, v1);
    // 写っている範囲の縁は背景の色が混ざりやすいので、少し内側を使う
    const [ax0, ay0, ax1, ay1] = d.crop || [0, 0, 1, 1];
    const ix = (ax1 - ax0) * 0.06, iy = (ay1 - ay0) * 0.1;
    const cx0 = ax0 + ix, cx1 = ax1 - ix, cy0 = ay0 + iy, cy1 = ay1 - iy;
    const fn = (x, y, z) => {
      const [h, v] = plane(x, y, z);
      let u = (h - hMin) / (hMax - hMin || 1);
      if (d.flip) u = 1 - u;
      const t = (v - vMin) / (vMax - vMin || 1);
      return [cx0 + u * (cx1 - cx0), 1 - (cy0 + (1 - t) * (cy1 - cy0))];
    };
    cleanedTexture(d.url, d.crop, (tex) => {
      if (bikeGroup !== owner) return;
      scene.updateMatrixWorld(true);
      for (const o of targets) {
        projectUV(o, null, fn, 0);
        const old = o.material;
        o.material = photoMaterial(tex, { metalness: old.metalness != null ? Math.min(0.5, old.metalness) : 0.1, roughness: old.roughness != null ? Math.max(0.3, old.roughness) : 0.4, clearcoat: slot === "frame" ? 1 : 0.4 });
        o.userData.baseEmissive = o.material.emissive.clone();
        o.userData.baseEmissiveI = 1;
      }
      if (highlightId) highlight(highlightId);
    });
  }

  function applyDecals(decals) {
    if (!decals) return;
    for (const [slot, d] of Object.entries(decals)) if (d && d.kind === "auto") applyAutoDecal(slot, d);
    const owner = bikeGroup;
    const bk = state.fit.bike;
    if (decals.frame && decals.frame.pts) {
      const d = decals.frame;
      // 写真の3点(後輪の軸・BB・ヘッドチューブの上端)と、3Dの同じ3点を合わせる
      const m = Measure.affine3([bk.rearAxle, { x: 0, y: 0 }, bk.htTop], [d.pts.rearAxle, d.pts.bb, d.pts.htTop]);
      if (m) {
        const fn = (x, y) => [(m[0] * x + m[1] * y + m[2]) / d.w, 1 - (m[3] * x + m[4] * y + m[5]) / d.h];
        loadTex(d.url, (tex) => {
          if (bikeGroup !== owner) return; // 描き直されていたら何もしない
          for (const id of ["frame", "fork"]) {
            const g = groups[id];
            if (!g) continue;
            g.traverse((o) => {
              if (!o.isMesh || o.isInstancedMesh) return;
              projectUV(o, g, fn, 0.6);
              o.material = photoMaterial(tex);
              o.userData.baseEmissive = o.material.emissive.clone();
              o.userData.baseEmissiveI = 1;
            });
          }
          if (highlightId) highlight(highlightId);
        });
      }
    }
    // 2点の対応(回転・拡大・移動)で、平面の座標 [h, v] → 写真のピクセルを求める。
    // 複素数で 写真 = A + (B − A) / (b − a) × (p − a)。写真は下向きが+なので、向きは座標の取り方で合わせる
    const similar = (a, b, A, B, d) => {
      const mx = b[0] - a[0], my = b[1] - a[1];
      const ix = B.x - A.x, iy = B.y - A.y;
      const den = mx * mx + my * my || 1;
      const kr = (ix * mx + iy * my) / den, ki = (iy * mx - ix * my) / den;
      return (h, v) => {
        const px = h - a[0], py = v - a[1];
        return [(A.x + kr * px - ki * py) / d.w, 1 - (A.y + ki * px + kr * py) / d.h];
      };
    };
    const paintGroups = (ids, url, fn, filter, opts) =>
      loadTex(url, (tex) => {
        if (bikeGroup !== owner) return;
        for (const id of ids) {
          const g = groups[id];
          if (!g) continue;
          g.traverse((o) => {
            if (!o.isMesh || o.isInstancedMesh || (filter && !filter(o))) return;
            projectUV(o, g, fn, 0);
            o.material = photoMaterial(tex, opts);
            o.userData.baseEmissive = o.material.emissive.clone();
            o.userData.baseEmissiveI = 1;
          });
        }
        if (highlightId) highlight(highlightId);
      });
    // サドル: 上から撮った写真の、先端と後ろの端の中心
    if (decals.saddle && decals.saddle.pts && groups.saddle) {
      const d = decals.saddle;
      const x0 = bk.saddleTop.x - 0.015;
      const tail = [x0 - 0.137, 0], nose = [x0 + 0.155, 0];
      // 写真で先端が上なら、乗る人の右(z+)は写真の右
      const f = similar(tail, nose, d.pts.tail, d.pts.nose, d);
      paintGroups(["saddle"], d.url, (x, y, z) => f(x, z), (o) => o.userData.decal, { clearcoat: 0.3, roughness: 0.55 });
    }
    // ハンドル・バーテープ: 正面から撮った写真の、左右のドロップの下の端
    for (const id of ["handlebar", "bartape"]) {
      const d = decals[id];
      if (!d || !d.pts || !groups[id]) continue;
      const hw = bk.p.barWidth / 2 + 0.015;
      const yEnd = bk.barClamp.y - bk.p.barDrop + 0.01;
      // 正面から見ると、乗る人の右(z+)は写真の左、上(y+)は写真の上
      const f = similar([hw, yEnd], [-hw, yEnd], d.pts.barL, d.pts.barR, d);
      // ハンドルだけ貼るときは、ステム込み(一体型)の部分にも貼る
      paintGroups([id], d.url, (x, y, z) => f(z, y), null, id === "bartape" ? { clearcoat: 0, roughness: 0.9 } : {});
    }
    if (decals.wheels && decals.wheels.pts) {
      const d = decals.wheels;
      const tw = ((state.build.parts.tires && state.build.parts.tires.attrs && state.build.parts.tires.attrs.width) || 28) / 1000;
      const rimOuter = bk.R - tw * 0.92;
      const k = Math.hypot(d.pts.rimEdge.x - d.pts.hub.x, d.pts.rimEdge.y - d.pts.hub.y) / rimOuter; // 1mが写真で何ピクセルか
      const fn = (x, y) => [(d.pts.hub.x + x * k) / d.w, 1 - (d.pts.hub.y - y * k) / d.h];
      (d.clean ? (cb) => cleanedTexture(d.url, null, cb) : (cb) => loadTex(d.url, cb))((tex) => {
        if (bikeGroup !== owner) return;
        for (const id of ["wheels", "tires"]) {
          const g = groups[id];
          if (!g) continue;
          // ホイールごとの回る入れ物(中心が軸)を基準にする
          g.children.forEach((spin) => {
            if (!spin.userData.spin) return;
            spin.traverse((o) => {
              if (!o.isMesh || o.isInstancedMesh || o === spin) return;
              const r = o.geometry.boundingSphere || (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere);
              if (r.radius < 0.1) return; // ハブ・バルブはそのまま
              projectUV(o, spin, fn, 0);
              o.material = photoMaterial(tex, id === "tires" ? { clearcoat: 0, roughness: 0.85 } : {});
              o.userData.baseEmissive = o.material.emissive.clone();
              o.userData.baseEmissiveI = 1;
            });
          });
        }
        if (highlightId) highlight(highlightId);
      });
    }
  }

  // ---------- 分解ビューのずらし方 ----------
  const EXPLODE = {
    frame: [0, 0, 0],
    fork: [0.25, 0, 0],
    wheels: [0, 0, 0.55],
    tires: [0, 0, 0.75],
    tubes: [0, 0, 0],
    groupset: [0, -0.15, 0.4],
    handlebar: [0.3, 0.3, 0],
    bartape: [0.4, 0.45, 0],
    stem: [0.2, 0.2, 0],
    seatpost: [-0.1, 0.25, 0],
    saddle: [-0.15, 0.45, 0],
    pedals: [0, -0.2, 0.3],
    cages: [0, 0, -0.35],
    accessories: [0.2, 0.25, -0.3],
  };

  // ---------- 外部から呼ぶ操作 ----------
  // fit: Fit.compute の結果、build: パーツ構成、body: 体
  function setModel(fit, build, body, decals) {
    state = { fit, build, body };
    buildBike(fit, build);
    if (scanGroup) {
      bikeGroup.visible = false;
      layoutScan();
    }
    applyDecals(decals);
    buildRider();
    buildFlow();
    placeOnStand();
    if (highlightId) highlight(highlightId);
    photo.dirty = true;
  }

  // 整備モードはスタンドに持ち上げる。乗車モードは床に置く
  function placeOnStand() {
    if (!state) return;
    const bk = state.fit.bike;
    const ground = bk.g.bbDrop - bk.R; // タイヤの接地点の高さ(BB基準)
    // スキャンしたバイクは床に直接置く(スタンドはプログラムのバイクのシートポストをつかむ形なので)
    const lift = anim.rider || scanGroup ? 0 : 0.35;
    root.position.y = -ground + lift;
    const stand = envGroup.getObjectByName("stand");
    stand.visible = !anim.rider && !scanGroup;
    if (!anim.rider && !scanGroup) {
      // シートポストをクランプする
      const c = bk.clamp;
      const clampPt = new (T().Vector3)(c.x - 0.03, c.y - 0.12 + root.position.y, 0);
      const baseX = clampPt.x - 0.3;
      const pole = stand.getObjectByName("pole");
      pole.scale.y = clampPt.y;
      pole.position.set(baseX, clampPt.y / 2, -0.25);
      stand.children.filter((o) => o.name === "leg").forEach((leg) => {
        const a = leg.userData.ang;
        leg.position.set(baseX + Math.cos(a) * 0.25, 0.08, -0.25 + Math.sin(a) * 0.25);
        leg.rotation.set(Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2);
      });
      const arm = stand.getObjectByName("arm");
      arm.position.set((baseX + clampPt.x) / 2, clampPt.y, -0.12);
      arm.rotation.y = -0.6;
      stand.getObjectByName("clamp").position.copy(clampPt);
    }
    // 乗車モードはライダーの頭まで入るように、少し上を中心にして引く
    cam.goal.set(anim.rider ? 0.1 : 0.15, root.position.y + (anim.rider ? 0.8 : 0.55), 0);
    cam.distGoal = fitDist();
    cam.auto = true;
  }

  function setRider(on) {
    anim.rider = on;
    photo.dirty = true;
    if (riderGroup) riderGroup.visible = on;
    if (rig) rig.root.visible = on;
    if (flowPoints) flowPoints.visible = anim.flow && on;
    placeOnStand();
    // 止めている間にペダルだけ回っていたときも、足をいまのペダルの位置に合わせる
    if (on && state) updateRider();
  }

  function setFlow(on) {
    anim.flow = on;
    photo.dirty = true;
    if (flowPoints) flowPoints.visible = on && anim.rider;
  }

  function setPedaling(on) {
    anim.pedaling = on;
  }

  function setExploded(on) {
    anim.explodeTarget = on ? 1 : 0;
    // 横からだと手前にずれるだけで分かりにくいので、斜めから見る
    setView(on ? "iso" : "side");
  }

  // 部位を光らせて、カメラをそこへ寄せる
  function highlight(id, focus) {
    highlightId = id;
    photo.dirty = true;
    for (const [gid, g] of Object.entries(groups)) {
      const on = gid === id || (id === "tubes" && gid === "tires") || (id === "stem" && !groups.stem && gid === "handlebar");
      g.traverse((o) => {
        if (!o.isMesh || !o.material.emissive) return;
        if (on) o.material.emissive.setHex(0x1f6fe5);
        else if (o.userData.baseEmissive) o.material.emissive.copy(o.userData.baseEmissive);
        o.material.emissiveIntensity = on ? 0.5 : o.userData.baseEmissiveI != null ? o.userData.baseEmissiveI : 1;
      });
    }
    if (focus && groups[id]) {
      const THREE = T();
      const b = new THREE.Box3().setFromObject(groups[id]);
      if (!b.isEmpty()) {
        const c = b.getCenter(new THREE.Vector3());
        cam.goal.copy(c);
        const size = b.getSize(new THREE.Vector3()).length();
        cam.distGoal = Math.max(0.9, Math.min(2.6, size * 1.6 + 0.5));
        cam.auto = false;
      }
    }
  }

  function clearHighlight() {
    highlight(null);
    if (state) placeOnStand();
  }

  // 取り外し/取り付けのアニメーション
  function animateMount(id, mounted) {
    const g = groups[id];
    if (!g) return;
    mountAnim[id] = { t: 0, mounted };
    g.visible = true;
  }

  function setView(name) {
    if (name === "side") Object.assign(cam, { azGoal: 0, elGoal: 0.08 });
    if (name === "front") Object.assign(cam, { azGoal: Math.PI / 2, elGoal: 0.05 });
    if (name === "iso") Object.assign(cam, { azGoal: 0.7, elGoal: 0.35 });
    if (name === "top") Object.assign(cam, { azGoal: 0.001, elGoal: 1.45 });
  }

  // ---------- カメラ操作(ドラッグで回す、ピンチ・ホイールで寄る) ----------
  function bindControls(el) {
    const pts = new Map();
    let lastDist = 0;
    el.style.touchAction = "none";
    let down = null;
    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = pts.size === 1 ? { x: e.clientX, y: e.clientY } : null;
      cam.azGoal = cam.elGoal = undefined;
    });
    el.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        cam.az -= (e.clientX - prev.x) * 0.008;
        cam.el = Math.max(-0.1, Math.min(1.5, cam.el + (e.clientY - prev.y) * 0.006));
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastDist) cam.dist = Math.max(0.6, Math.min(5, cam.dist * (lastDist / d)));
        lastDist = d;
        cam.distGoal = cam.dist;
        cam.auto = false;
      }
    });
    const end = (e) => {
      // 動かさずに離したらタップ: 店員さんに当たったか調べる
      if (e.type === "pointerup" && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && clerkGroup && clerkTap) {
        const THREE = T();
        const r = renderer.domElement.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        const hit = clerkGroup.getObjectByName("clerkHit");
        if ((hit ? ray.intersectObject(hit, false) : ray.intersectObject(clerkGroup, true)).length) clerkTap();
      }
      down = null;
      pts.delete(e.pointerId);
      if (pts.size < 2) lastDist = 0;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        cam.dist = Math.max(0.6, Math.min(5, cam.dist * (1 + e.deltaY * 0.001)));
        cam.distGoal = cam.dist;
        cam.auto = false;
      },
      { passive: false }
    );
  }

  // ---------- 付けたときのエフェクト ----------
  // レア度 lv(0〜4)が高いほど派手に: 衝撃波の輪・光の粒・部品の光・(lv3以上)光の柱
  const fxList = [];
  let fxGlow = null;
  // パーツ合体の演出: 緑の光の輪がいくつも、バイクを後ろから前へくぐり抜ける
  function synchroRings(lv) {
    const THREE = T();
    const b = new THREE.Box3().setFromObject(bikeGroup);
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3());
    const sz = b.getSize(new THREE.Vector3());
    const R = Math.max(sz.y, sz.z) * 0.62;
    const count = 3 + Math.min(3, lv);
    for (let i = 0; i < count; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(R, 0.006, 8, 120),
        new THREE.MeshBasicMaterial({ color: 0x3dff8a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      ring.rotation.y = Math.PI / 2;
      ring.position.copy(c);
      scene.add(ring);
      const delay = i * 0.18;
      fxList.push({
        obj: ring, t: 0, life: 1.6 + delay,
        update: (o, t) => {
          const k = Math.max(0, Math.min(1, (t - delay) / 1.2));
          o.position.x = b.min.x - 0.2 + (sz.x + 0.4) * k;
          o.material.opacity = k <= 0 || k >= 1 ? 0 : Math.sin(k * Math.PI) * 0.95;
          o.scale.setScalar(1 - 0.25 * Math.sin(k * Math.PI));
        },
      });
    }
  }

  function equipFx(id, colorHex, lv = 0, synchro = false) {
    const THREE = T();
    if (synchro && bikeGroup) synchroRings(lv);
    const gid = id === "stem" && !groups.stem ? "handlebar" : id === "tubes" ? "tires" : id;
    const g = groups[gid];
    const color = new THREE.Color(colorHex);
    const c = new THREE.Vector3(0.2, 0.6, 0);
    let size = 0.6;
    if (g) {
      const b = new THREE.Box3().setFromObject(g);
      if (!b.isEmpty()) b.getCenter(c), (size = Math.max(0.15, b.getSize(new THREE.Vector3()).length() * 0.5));
    }
    const add = (obj, life, update) => {
      scene.add(obj);
      fxList.push({ obj, t: 0, life, update });
    };
    const glowMat = (opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    // 衝撃波の輪(カメラの方を向く)
    for (let r = 0; r < 1 + (lv >= 3 ? 1 : 0); r++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(size, 0.004 + lv * 0.0015, 8, 96), glowMat(0.9));
      ring.position.copy(c);
      ring.lookAt(camera.position);
      add(ring, 0.9 + r * 0.25, (o, t, k) => {
        const e = Math.max(0, k - r * 0.2);
        o.scale.setScalar(0.3 + e * (1.6 + lv * 0.3));
        o.material.opacity = 0.9 * (1 - e);
      });
    }
    // 光の粒
    const n = 30 + lv * 45;
    const pos = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) {
      pos.set([c.x, c.y, c.z], i * 3);
      const v = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 0.6, Math.random() * 2 - 1).normalize().multiplyScalar((0.4 + Math.random() * 0.9) * (0.8 + lv * 0.25));
      vel.push(v);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(pg, new THREE.PointsMaterial({ color, size: 0.014 + lv * 0.004, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
    add(pts, 1.2 + lv * 0.15, (o, t, k, dt) => {
      const a = o.geometry.attributes.position;
      for (let i = 0; i < n; i++) {
        vel[i].y -= dt * 1.2;
        vel[i].multiplyScalar(1 - dt * 1.5);
        a.setXYZ(i, a.getX(i) + vel[i].x * dt, a.getY(i) + vel[i].y * dt, a.getZ(i) + vel[i].z * dt);
      }
      a.needsUpdate = true;
      o.material.opacity = 1 - k * k;
    });
    // 光の柱(レアなパーツだけ)
    if (lv >= 3) {
      const tex = canvasTexture(64, (gc, sz) => {
        const gr = gc.createLinearGradient(0, 0, 0, sz);
        gr.addColorStop(0, "rgba(255,255,255,0)");
        gr.addColorStop(0.7, "rgba(255,255,255,0.6)");
        gr.addColorStop(1, "rgba(255,255,255,1)");
        gc.fillStyle = gr;
        gc.fillRect(0, 0, sz, sz);
      });
      const m = glowMat(0.0);
      m.map = tex;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 3, 32, 1, true), m);
      pillar.position.set(c.x, root.position.y - (state ? state.fit.bike.g.bbDrop - state.fit.bike.R : 0) + 1.5, 0);
      add(pillar, 2.0, (o, t, k) => {
        o.material.opacity = Math.sin(Math.min(1, k) * Math.PI) * (lv >= 4 ? 0.55 : 0.35);
        o.rotation.y += 0.02;
      });
    }
    // 部品そのものを光らせる
    fxGlow = g ? { g, color, t: 0, life: 1.1 + lv * 0.2, lv } : null;
    photo.dirty = true;
  }

  function updateFx(dt) {
    for (let i = fxList.length - 1; i >= 0; i--) {
      const f = fxList[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      f.update(f.obj, f.t, k, dt);
      if (f.t >= f.life) {
        scene.remove(f.obj);
        f.obj.geometry.dispose();
        f.obj.material.dispose();
        fxList.splice(i, 1);
      }
    }
    if (fxGlow) {
      fxGlow.t += dt;
      const k = fxGlow.t / fxGlow.life;
      const e = k >= 1 ? 0 : (1 - k) * (0.6 + fxGlow.lv * 0.2) * (0.75 + 0.25 * Math.sin(fxGlow.t * 30));
      fxGlow.g.traverse((o) => {
        if (!o.isMesh || !o.material.emissive) return;
        if (k >= 1) {
          if (o.userData.baseEmissive) o.material.emissive.copy(o.userData.baseEmissive);
          o.material.emissiveIntensity = o.userData.baseEmissiveI != null ? o.userData.baseEmissiveI : 1;
        } else {
          o.material.emissive.copy(fxGlow.color);
          o.material.emissiveIntensity = e;
        }
      });
      if (k >= 1) {
        fxGlow = null;
        if (highlightId) highlight(highlightId);
      }
    }
    return fxList.length > 0 || !!fxGlow;
  }

  // ---------- 写真モード(パストレーシング) ----------
  // 光の通り道を1画素ずつ何百回もたどって、映り込み・柔らかい影・まわりからの照り返しを計算する。
  // 動かしている間はふつうの表示、止めると少しずつ写真のようにきれいになる。
  const photo = { on: false, loading: null, pt: null, mat: null, quad: null, gen: null, dirty: true, still: 0, last: null, onStatus: null, error: "" };
  const PHOTO_MAX = 600; // ここまで重ねたら止める(電池を使いすぎないように)
  // 画質の段階: tiles = 1回に描く範囲の分け方、scale = 解像度、bounces = 光の跳ね返りの回数、tex = 模様の細かさ
  const PHOTO_LEVELS = [
    { tiles: 2, scale: 1, bounces: 5, tex: 1024, glossy: 0.4 },
    { tiles: 4, scale: 0.6, bounces: 3, tex: 512, glossy: 0.7 },
    { tiles: 6, scale: 0.4, bounces: 2, tex: 256, glossy: 1 },
  ];
  try {
    photo.level = Math.min(PHOTO_LEVELS.length - 1, +localStorage.getItem("cycling_photo_level") || 0);
  } catch (e) {}

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error("load " + src));
      document.head.appendChild(el);
    });
  }

  // 工房の景色を、明るさの幅がある(照明がとても明るい)データにする
  function hdrEnv() {
    const THREE = T();
    const W = 1024, H = 512;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    g.drawImage(envCanvas, 0, 0, W, H);
    const src = g.getImageData(0, 0, W, H).data;
    const f = new Float32Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, o = ((H - 1 - y) * W + x) * 4; // 上下を合わせる
        const r = src[i] / 255, gg = src[i + 1] / 255, b = src[i + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
        const boost = lum > 0.9 ? 14 : lum > 0.75 ? 3 : 1; // ライト・窓はとても明るい
        f[o] = Math.pow(r, 2.2) * boost;
        f[o + 1] = Math.pow(gg, 2.2) * boost;
        f[o + 2] = Math.pow(b, 2.2) * boost;
        f[o + 3] = 1;
      }
    }
    const tex = new THREE.DataTexture(f, W, H, THREE.RGBAFormat, THREE.FloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  async function initPhoto() {
    const THREE = T();
    const v = (document.querySelector('script[src*="view3d.js"]') || {}).src || "";
    const q = (v.match(/\?v=[^&]+/) || [""])[0];
    await loadScript("js/vendor/three-extras.js" + q);
    await loadScript("js/vendor/three-mesh-bvh-0.5.24.js" + q);
    await loadScript("js/vendor/three-gpu-pathtracer-0.0.16.js" + q);
    const P = window.ThreePathTracer;
    // 写真モード専用の描画先(重すぎてGPUが止まっても、ふつうの3D表示は止まらないように分ける)
    const r2 = new THREE.WebGLRenderer({ antialias: false });
    if (!r2.capabilities.isWebGL2) throw new Error("webgl2");
    r2.outputEncoding = renderer.outputEncoding;
    r2.toneMapping = renderer.toneMapping;
    r2.toneMappingExposure = renderer.toneMappingExposure;
    r2.setPixelRatio(1);
    const cv = r2.domElement;
    cv.className = "g-photo-canvas";
    Object.assign(cv.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: "1", display: "none" });
    container.appendChild(cv);
    cv.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      cv.style.display = "none";
      // 重すぎてGPUが止まったら、もっと軽い設定で自動でやり直す
      const lv = (photo.level || 0) + 1;
      try {
        cv.remove();
      } catch (err) {}
      Object.assign(photo, { pt: null, mat: null, quad: null, gen: null, r2: null, checked: false });
      if (lv <= PHOTO_LEVELS.length - 1) {
        photo.level = lv;
        try {
          localStorage.setItem("cycling_photo_level", String(lv));
        } catch (err) {}
        photoStatus({ retry: lv });
        if (photo.on) setTimeout(() => photo.on && setPhotoreal(true), 600);
        return;
      }
      photo.broken = true;
      startHQ();
    });
    photo.r2 = r2;
    const mat = new P.PhysicalPathTracingMaterial();
    const pt = new P.PathTracingRenderer(r2);
    pt.camera = camera;
    pt.material = mat;
    // 画質の段階(重すぎて止まったら次の段階へ)。スマホは1回に描く範囲を小さくして、GPUが止まらないようにする
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    const L = PHOTO_LEVELS[photo.level || 0];
    pt.tiles.set(L.tiles + (small ? 1 : 0), L.tiles + (small ? 1 : 0));
    photo.scale = L.scale * (small ? 0.8 : 1);
    photo.texSize = L.tex;
    mat.bounces = L.bounces;
    mat.filterGlossyFactor = L.glossy; // 細かいざらつきを抑える
    mat.envMapInfo.updateFrom(hdrEnv());
    mat.environmentIntensity = 1.6;
    const quad = new THREE.FullScreenQuad(
      P.DenoiseMaterial
        ? new P.DenoiseMaterial({ map: pt.target.texture, blending: THREE.CustomBlending, premultipliedAlpha: r2.getContextAttributes().premultipliedAlpha })
        : new THREE.MeshBasicMaterial({ map: pt.target.texture })
    );
    if (quad.material.sigma != null) Object.assign(quad.material, { sigma: 2.5, threshold: 0.05, kSigma: 1.0 });
    Object.assign(photo, { pt, mat, quad, gen: new P.PathTracingSceneGenerator() });
    sizePhoto();
  }

  function sizePhoto() {
    if (!photo.pt) return;
    const v = renderer.getDrawingBufferSize(new (T().Vector2)());
    const w = Math.round(v.x * (photo.scale || 1)), h = Math.round(v.y * (photo.scale || 1));
    photo.r2.setSize(w, h, false);
    photo.pt.setSize(w, h);
  }

  // 面積がほぼ0の三角形(球の極・円すいの先など)を取り除く。光の計算で当たり判定が乱れるため
  function dropDegenerate(g) {
    const THREE = T();
    const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array;
    const n = P.length / 9;
    const keep = [];
    for (let t = 0; t < n; t++) {
      const i = t * 9;
      const ax = P[i + 3] - P[i], ay = P[i + 4] - P[i + 1], az = P[i + 5] - P[i + 2];
      const bx = P[i + 6] - P[i], by = P[i + 7] - P[i + 1], bz = P[i + 8] - P[i + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      if (cx * cx + cy * cy + cz * cz > 1e-16) keep.push(t);
    }
    if (keep.length === n || g.groups.length) return g;
    const p2 = new Float32Array(keep.length * 9), n2 = new Float32Array(keep.length * 9), u2 = new Float32Array(keep.length * 6);
    keep.forEach((t, k) => {
      p2.set(P.subarray(t * 9, t * 9 + 9), k * 9);
      n2.set(N.subarray(t * 9, t * 9 + 9), k * 9);
      u2.set(U.subarray(t * 6, t * 6 + 6), k * 6);
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(p2, 3));
    out.setAttribute("normal", new THREE.BufferAttribute(n2, 3));
    out.setAttribute("uv", new THREE.BufferAttribute(u2, 2));
    g.dispose();
    return out;
  }

  // 細長い三角形(長いパイプの側面など)が多いと、写真モードの当たり判定が途中で打ち切られ、黒い影やすじが出る。
  // 形の作り方(パラメータ)がわかる形は、細かく区切って作り直す(すき間ができないように、割るのではなく作り直す)
  // scaleLen: インスタンスなどで縦に伸ばしている倍率
  function densify(geo, scaleLen = 1, scaleRad = 1) {
    const THREE = T();
    const p = geo.parameters;
    if (!p) return null;
    const seg = (len, cell, cap) => Math.min(cap, Math.max(1, Math.ceil(len / Math.max(cell, 1e-4))));
    let g = null;
    if (geo.type === "CylinderGeometry") {
      const r = Math.max(p.radiusTop, p.radiusBottom);
      const cell = ((2 * Math.PI * r * scaleRad) / p.radialSegments) * 1.5;
      const hs = seg(p.height * scaleLen, cell, 120);
      if (hs <= p.heightSegments) return null;
      g = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, p.radialSegments, hs, p.openEnded, p.thetaStart, p.thetaLength);
    } else if (geo.type === "BoxGeometry") {
      const m = Math.min(p.width, p.height, p.depth) * 1.5;
      const ws = seg(p.width, m, 40), hs = seg(p.height, m, 40), ds = seg(p.depth, m, 40);
      if (ws <= p.widthSegments && hs <= p.heightSegments && ds <= p.depthSegments) return null;
      g = new THREE.BoxGeometry(p.width, p.height, p.depth, ws, hs, ds);
    } else if (geo.type === "TorusGeometry") {
      const cell = ((2 * Math.PI * p.tube) / p.radialSegments) * 1.5;
      const ts = seg(p.arc * p.radius, cell, 720);
      if (ts <= p.tubularSegments) return null;
      g = new THREE.TorusGeometry(p.radius, p.tube, p.radialSegments, ts, p.arc);
    } else if (geo.type === "LatheGeometry") {
      // 断面の線を細かく区切り直し、回す方向もそれに合わせて区切る(ボトル・リムなど)
      let maxR = 0;
      for (const q of p.points) maxR = Math.max(maxR, q.x);
      const around = (p.phiLength * maxR) / Math.max(p.segments, 24);
      const step = Math.max(0.002, around);
      const pts = [];
      for (let i = 0; i < p.points.length; i++) {
        const a = p.points[i];
        if (i === 0) {
          pts.push(a.clone());
          continue;
        }
        const b = p.points[i - 1];
        const n = Math.max(1, Math.ceil(a.distanceTo(b) / (step * 1.5)));
        for (let k = 1; k <= n; k++) pts.push(new THREE.Vector2().lerpVectors(b, a, k / n));
      }
      const ss = Math.max(p.segments, Math.min(720, Math.ceil((p.phiLength * maxR) / step)));
      if (pts.length <= p.points.length && ss <= p.segments) return null;
      g = new THREE.LatheGeometry(pts, ss, p.phiStart, p.phiLength);
    } else if (geo.type === "TubeGeometry") {
      const cell = ((2 * Math.PI * p.radius) / p.radialSegments) * 1.5;
      const ts = seg(p.path.getLength(), cell, 1500);
      if (ts <= p.tubularSegments) return null;
      g = new THREE.TubeGeometry(p.path, ts, p.radius, p.radialSegments, p.closed);
    } else if (geo.type === "PlaneGeometry") {
      const m = Math.min(p.width / p.widthSegments, p.height / p.heightSegments);
      const ws = seg(p.width, m, 64), hs = seg(p.height, m, 64);
      if (ws <= p.widthSegments && hs <= p.heightSegments) return null;
      g = new THREE.PlaneGeometry(p.width, p.height, ws, hs);
    }
    if (!g) return null;
    if (geo.userData.flat) g.scale(1, 1, geo.userData.flat);
    // 写真を貼った形(uvを計算し直したもの)は作り直すと貼り方が変わるので、作り直さない
    return g;
  }

  // 場面を光の計算用に組み直す(パーツや写真が変わったとき)。
  // 見えている形をすべて「置き場所・向き・拡大を形そのものに焼き込んだ」複製にしてから渡す
  // (縦横で拡大率が違う物や、同じ形をたくさん並べた物も、そのまま正しく計算できるように)
  function rebuildPhoto() {
    const THREE = T();
    scene.updateMatrixWorld(true);
    const temp = new THREE.Group();
    const made = [];
    const lights = [];
    const hg = highlightId && groups[highlightId === "tubes" ? "tires" : highlightId];
    const lit = new Set();
    if (hg) hg.traverse((o) => o.isMesh && lit.add(o));
    const mi = new THREE.Matrix4(), mw = new THREE.Matrix4();
    // 形の縦(y)方向の伸び(スポークのように、長さ1の形を引き伸ばして使っているとき)
    const scaleLen = (o, matrix) => new THREE.Vector3().setFromMatrixColumn(matrix, 1).length();
    const bake = (o, matrix) => {
      // 細長い三角形を減らすため、作り直せる形は細かく作り直す(写真を貼った形はそのまま)
      if (o.material && o.material.visible === false) return; // タップ判定用の見えない柱など
      if (o.geometry.index && !o.geometry.index.count) return; // 服に全部かくれた体の部分
      if (o.userData.wear) return Wear.still(THREE, o).forEach((w) => { // 人の服: いまの姿勢の形を、部品ごとに
        const m = new THREE.Mesh(w.geometry, w.material);
        m.userData.projected = true; // 形は、もう十分に細かい
        bake(m, matrix);
        w.geometry.dispose();
      });
      const sx = new THREE.Vector3().setFromMatrixColumn(matrix, 0).length();
      // 皮膚つきのメッシュ(整備士の人体モデル)は、いまの姿勢を頂点に焼き込む
      let skinned = null;
      if (o.isSkinnedMesh) {
        skinned = o.geometry.clone();
        const pos = skinned.attributes.position, nrm = skinned.attributes.normal;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          o.boneTransform(i, v.fromBufferAttribute(pos, i)); // v に、動かす前の場所を入れて渡す(この版の three.js の決まり)
          pos.setXYZ(i, v.x, v.y, v.z);
        }
        if (nrm) skinned.computeVertexNormals();
      }
      const dense = skinned ? null : o.userData.projected ? null : densify(o.geometry, scaleLen(o, matrix), sx);
      const src = skinned || dense || o.geometry;
      // 頂点の番号つき・なしが混ざると、まとめるときに別の物どうしがつながってしまうので、すべて番号なしにそろえる
      let g = src.index ? src.toNonIndexed() : src.clone();
      if (dense) dense.dispose();
      if (skinned) skinned.dispose();
      for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!Array.isArray(o.material)) g.clearGroups(); // 円柱のふたなどの面グループ(ない材質を見に行かないように)
      g.applyMatrix4(matrix);
      g = dropDegenerate(g);
      made.push(g);
      let m = o.material;
      // 光らせている部位は、写真モードでは光らせない
      if (lit.has(o) && m.emissive) {
        m = m.clone();
        if (o.userData.baseEmissive) m.emissive.copy(o.userData.baseEmissive);
        m.emissiveIntensity = o.userData.baseEmissiveI != null ? o.userData.baseEmissiveI : 1;
      }
      // 凹凸マップ(人の肌・服)は外す。写真モードは凹凸マップのある形だけに接線を足すので、他の形とまとめられなくなる
      if (m.normalMap || m.bumpMap) {
        m = m.clone();
        m.normalMap = null;
        m.bumpMap = null;
      }
      temp.add(new THREE.Mesh(g, m));
    };
    scene.traverseVisible((o) => {
      if (o.isInstancedMesh) {
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, mi);
          bake(o, mw.multiplyMatrices(o.matrixWorld, mi));
        }
      } else if (o.isMesh) bake(o, o.matrixWorld);
      else if ((o.isDirectionalLight || o.isSpotLight || o.isPointLight)) lights.push(o);
    });
    // 撮影スタジオのような大きなソフトボックス(写真モードの計算だけで使う光)
    for (const [x, y, z, w, h, i] of [[0.3, 2.6, 0.9, 2.4, 1.2, 9], [-1.6, 1.6, 1.6, 1.2, 1.4, 4], [1.8, 1.4, 1.4, 0.9, 1.2, 3]]) {
      const l = new THREE.RectAreaLight(0xfff6ec, i, w, h);
      l.position.set(x, y, z);
      l.lookAt(0.2, 0.5, 0);
      temp.add(l);
    }
    temp.updateMatrixWorld(true);
    try {
      const { bvh, textures, materials, lights: ls } = photo.gen.generate([temp, ...lights]);
      const geo = bvh.geometry;
      const m = photo.mat;
      m.bvh.updateFrom(bvh);
      m.attributesArray.updateFrom(geo.attributes.normal, geo.attributes.tangent, geo.attributes.uv, geo.attributes.color);
      m.materialIndexAttribute.updateFrom(geo.attributes.materialIndex);
      m.textures.setTextures(photo.r2, photo.texSize || 1024, photo.texSize || 1024, textures);
      m.materials.updateFrom(materials, textures);
      m.lights.updateFrom(ls);
    } finally {
      for (const g of made) g.dispose();
    }
    photo.pt.reset();
    photo.checked = false;
  }


  function photoStatus(extra) {
    if (photo.onStatus) photo.onStatus(Object.assign({ on: photo.on, hq: !!photo.hq, samples: photo.pt ? Math.floor(photo.pt.samples) : 0, max: PHOTO_MAX, loading: !!photo.loading, error: photo.error }, extra || {}));
  }

  // 写真モードを入れる・切る。onStatus({ on, samples, loading, error, moving })
  function setPhotoreal(on, onStatus) {
    photo.on = on;
    if (onStatus) photo.onStatus = onStatus;
    photo.error = "";
    if (on && photo.broken) return startHQ();
    if (!on) setHQ(false);
    if (on && !photo.pt && !photo.loading) {
      photo.loading = initPhoto()
        .catch((e) => {
          photo.on = false;
          photo.error = /webgl2/.test(e.message) ? "この端末では写真モードを使えません(WebGL2が必要です)" : "写真モードを読み込めませんでした";
        })
        .finally(() => {
          photo.loading = null;
          photo.dirty = true;
          photoStatus();
        });
    }
    if (on) {
      anim.pedaling = false;
      photo.dirty = true;
    }
    photoStatus();
  }

  // 光の計算(パストレーシング)が重すぎる端末では、ふつうの描き方を高画質にする:
  // 止まっている間は2〜3倍の解像度で描いて縮め、影も細かくする
  const baseRatio = () => Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
  function setHQ(on) {
    photo.hq = on;
    if (keyLight) {
      const size = on ? 4096 : 2048;
      if (keyLight.shadow.mapSize.x !== size) {
        keyLight.shadow.mapSize.set(size, size);
        keyLight.shadow.radius = on ? 6 : 4;
        if (keyLight.shadow.map) keyLight.shadow.map.dispose(), (keyLight.shadow.map = null);
      }
    }
    if (!on && renderer && renderer.getPixelRatio() !== baseRatio()) renderer.setPixelRatio(baseRatio()), resize();
  }
  function startHQ() {
    photo.on = true;
    setHQ(true);
    photoStatus({ hq: true });
  }

  // 写真モードで描く。動いている間は false を返す(ふつうに描く)
  function renderPhoto(moving) {
    if (photo.on && photo.hq) {
      const want = moving ? baseRatio() : Math.min(3, baseRatio() * 1.6);
      if (renderer.getPixelRatio() !== want) renderer.setPixelRatio(want), resize();
      return false;
    }
    const cv = photo.r2 && photo.r2.domElement;
    if (!photo.on || !photo.pt) {
      if (cv) cv.style.display = "none";
      return false;
    }
    if (moving) {
      cv.style.display = "none";
      photo.still = 0;
      photo.pt.reset();
      if (photo.reported !== -1) (photo.reported = -1), photoStatus({ moving: true });
      return false;
    }
    photo.still++;
    if (photo.still < 4) {
      cv.style.display = "none";
      return false; // 止まってから少し待つ
    }
    if (photo.dirty) {
      photo.dirty = false;
      try {
        rebuildPhoto();
      } catch (e) {
        console.warn("photo rebuild", e);
        photo.on = false;
        photo.error = "写真モードで描けませんでした";
        photoStatus();
        return false;
      }
    }
    if (photo.pt.samples < PHOTO_MAX) {
      camera.updateMatrixWorld();
      photo.pt.update();
      // 最初の数回で、ちゃんと描けているか確かめる(描けない端末では、ふつうの表示に戻す)
      if (!photo.checked && photo.pt.samples >= 2) {
        photo.checked = true;
        const px = new Float32Array(4);
        const t = photo.pt.target;
        photo.r2.readRenderTargetPixels(t, t.width >> 1, t.height >> 1, 1, 1, px);
        if (!(px[3] > 0)) {
          photo.broken = true;
          cv.style.display = "none";
          startHQ();
          return false;
        }
      }
    }
    photo.quad.material.map = photo.pt.target.texture;
    photo.quad.render(photo.r2);
    cv.style.display = "block";
    const n = Math.floor(photo.pt.samples);
    if (n !== photo.reported && (n < 8 || n % 4 === 0 || n >= PHOTO_MAX)) (photo.reported = n), photoStatus();
    return true;
  }

  // ---------- 写真から作ったバイク(コマ画像) ----------
  // 3Dのバイクを隠して、カメラから見た角度のコマを板に貼って立てる(BikeSpin のコマ画像)。
  // 分解・部位の選択・写真モードの間は、3Dのバイクに戻す
  const pb = { on: false, mesh: null, tex: null, forGroup: null };
  function setPhotoBike(on) {
    pb.on = !!on;
    photo.dirty = true;
  }
  function updatePhotoBike() {
    const THREE = T();
    const show = pb.on && typeof BikeSpin !== "undefined" && state && bikeGroup && !photo.on && !highlightId && anim.exploded < 0.01 && anim.explodeTarget === 0 && !(scanGroup && scanGroup.visible) && Math.abs(cam.el) < 0.4; // 上から見ると板に見えるので、そのときは3Dに戻す
    if (!show) {
      if (pb.mesh && pb.mesh.visible) {
        pb.mesh.visible = false;
        if (bikeGroup) bikeGroup.visible = true;
      }
      return;
    }
    const S = BikeSpin.SHEET;
    if (!pb.mesh) {
      pb.tex = new THREE.TextureLoader().load(S.src);
      if ("colorSpace" in pb.tex) pb.tex.colorSpace = THREE.SRGBColorSpace;
      else pb.tex.encoding = THREE.sRGBEncoding;
      pb.tex.repeat.set(1 / S.cols, 1 / S.rows);
      pb.tex.generateMipmaps = false;
      pb.tex.minFilter = THREE.LinearFilter;
      pb.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: pb.tex, alphaTest: 0.4, side: THREE.DoubleSide, toneMapped: false }));
      pb.mesh.userData.impostor = true;
    }
    if (pb.mesh.parent !== root) root.add(pb.mesh);
    if (pb.forGroup !== bikeGroup) {
      // 大きさと位置: もとの動画で車輪の半径は150px、1コマは 780×550px、回る軸の足もとは下から70px
      pb.forGroup = bikeGroup;
      const m = state.fit.bike.R / 150;
      pb.mesh.scale.set(780 * m, 550 * m, 1);
      bikeGroup.visible = true;
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(groups.tires || bikeGroup);
      const lo = root.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2));
      pb.mesh.position.set(lo.x, lo.y + (550 / 2 - 70) * m, lo.z);
    }
    bikeGroup.visible = false;
    pb.mesh.visible = true;
    const v = root.worldToLocal(camera.position.clone());
    const a = Math.atan2(v.x - pb.mesh.position.x, v.z - pb.mesh.position.z); // 右横(+z)から見て0、正面(+x)から見て90度
    pb.mesh.rotation.y = a;
    const f = ((Math.round((a / (Math.PI * 2)) * S.n) % S.n) + S.n) % S.n;
    pb.tex.offset.set((f % S.cols) / S.cols, 1 - (Math.floor(f / S.cols) + 1) / S.rows);
  }

  // ---------- 毎フレーム ----------
  // ほかの画面(相棒の3D: monview.js)が上をおおっている間は、描くのを休む
  let held = false;
  const hold = (on) => void (held = !!on);
  function loop() {
    raf = requestAnimationFrame(loop);
    if (held) return void (lastT = performance.now());
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    // 店員さん: ゆっくり揺れる・手を振る
    if (clerkGroup && !photo.on) {
      clerkGroup.position.y = Math.sin(now / 900) * 0.004;
      if (clerkBones) {
        // 本物の人体モデル: 息をするように胸がわずかに動き、頭は少しバイクを見る。手を振るときは右腕を上げて振る
        const THREE = T();
        const q = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, a);
        const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
        const b = clerkBones, rest = clerkIdle.rest;
        b.spine.quaternion.copy(rest.get(b.spine)).multiply(q(X, Math.sin(now / 1400) * 0.015));
        b.head.quaternion.copy(rest.get(b.head)).multiply(q(Z, -0.12 + Math.sin(now / 2300) * 0.04));
        clerkIdle.wave = clerkIdle.wave || 0;
        if (clerkWave > 0) {
          clerkWave -= dt;
          clerkIdle.wave = Math.min(1, clerkIdle.wave + dt * 5);
        } else clerkIdle.wave = Math.max(0, clerkIdle.wave - dt * 4);
        const w = clerkIdle.wave;
        // 手を振る: 腕を横に上げ(Y)、腕をねじってひじの曲がる向きを上にし(X)、ひじを曲げて手を上へ(Z)。手のひらは前を向く
        // 振るのは肩のねじりと手首だけ。ひじは本物と同じ向きにしか曲げない(前はひじを横に曲げていて、関節が変に見えた)
        const Y = new THREE.Vector3(0, 1, 0);
        const sw = Math.sin(now / 120);
        b.rArm.quaternion.copy(rest.get(b.rArm)).multiply(q(Y, 1.3 * w)).multiply(q(X, (1.57 + sw * 0.28) * w));
        b.rFore.quaternion.copy(rest.get(b.rFore)).multiply(q(Z, -1.6 * w));
        if (b.rHand) b.rHand.quaternion.copy(rest.get(b.rHand)).multiply(q(Z, sw * 0.25 * w));
      } else if (clerkArm) {
        if (clerkWave > 0) {
          clerkWave -= dt;
          clerkArm.rotation.z = 2.6 + Math.sin(now / 120) * 0.35;
        } else clerkArm.rotation.z += (0.08 - clerkArm.rotation.z) * Math.min(1, dt * 6);
      }
    }
    if (!state) return renderer.render(scene, camera);
    const THREE = T();
    // 部品が動いている間は、止まってから光の計算用に組み直す
    let moving = (anim.flow && anim.rider) || anim.pedaling || clerkWave > 0 || Object.keys(mountAnim).length > 0 || Math.abs(anim.explodeTarget - anim.exploded) > 0.002;
    if (moving) photo.dirty = true;
    // ペダリング(約85rpm)
    if (anim.pedaling) {
      anim.crank = (anim.crank + dt * 510) % 360;
      if (anim.rider) updateRider();
      bikeGroup.traverse((o) => {
        if (o.userData.crank) o.rotation.z = (-anim.crank * Math.PI) / 180;
        if (o.userData.spin) o.rotation.z -= dt * 4;
        if (o.userData.pedal) {
          const th = ((anim.crank + (o.userData.pedal < 0 ? 180 : 0)) * Math.PI) / 180;
          o.position.set(Math.sin(th) * state.fit.bike.p.crank, Math.cos(th) * state.fit.bike.p.crank, o.userData.pedal * 0.1);
        }
      });
    }
    // 分解ビュー
    anim.exploded += (anim.explodeTarget - anim.exploded) * Math.min(1, dt * 5);
    for (const [id, g] of Object.entries(groups)) {
      const e = EXPLODE[id] || [0, 0, 0];
      let k = anim.exploded;
      const m = mountAnim[id];
      if (m) {
        m.t = Math.min(1, m.t + dt * 2.2);
        const ease = 1 - Math.pow(1 - m.t, 3);
        // 取り付け: 外から所定の位置へ。取り外し: 外へ動いて消える
        k = Math.max(k, m.mounted ? 1.4 * (1 - ease) : 1.4 * ease);
        if (m.t >= 1) {
          delete mountAnim[id];
          g.visible = m.mounted;
        }
      }
      g.position.set(e[0] * k, e[1] * k, e[2] * k);
    }
    // 光らせた部位はゆっくり明滅
    const fxOn = updateFx(dt);
    if (fxOn) moving = true;
    if (highlightId && !photo.on && !fxGlow) {
      const pulse = 0.35 + 0.25 * Math.sin(now / 250);
      const g = groups[highlightId === "tubes" ? "tires" : highlightId];
      if (g) g.traverse((o) => o.isMesh && o.material.emissive && (o.material.emissiveIntensity = pulse));
    }
    updateFlow(dt);
    // カメラ(動画づくりの間は、監督の指示どおりに動かす)
    if (movie && movie.direct) {
      const c = movie.direct(now / 1000, dt);
      if (c) {
        cam.az = c.az;
        cam.el = c.el;
        cam.dist = c.dist;
        cam.target.set(c.target.x, c.target.y, c.target.z);
        cam.goal.copy(cam.target);
      }
    }
    if (cam.azGoal != null) cam.az += (cam.azGoal - cam.az) * Math.min(1, dt * 4);
    if (cam.elGoal != null) cam.el += (cam.elGoal - cam.el) * Math.min(1, dt * 4);
    if (cam.distGoal != null) cam.dist += (cam.distGoal - cam.dist) * Math.min(1, dt * 4);
    cam.target.lerp(cam.goal, Math.min(1, dt * 4));
    camera.position.set(
      cam.target.x + cam.dist * Math.sin(cam.az) * Math.cos(cam.el),
      cam.target.y + cam.dist * Math.sin(cam.el),
      cam.target.z + cam.dist * Math.cos(cam.az) * Math.cos(cam.el)
    );
    camera.lookAt(cam.target);
    updatePhotoBike();
    // カメラが動いたか
    const key = [camera.position.x, camera.position.y, camera.position.z, cam.target.x, cam.target.y, cam.target.z].map((x) => x.toFixed(4)).join(",");
    if (key !== photo.last) (photo.last = key), (moving = true);
    if (!movie && renderPhoto(moving)) return;
    renderer.render(scene, camera);
    if (movie && movie.onFrame) movie.onFrame(renderer.domElement, now / 1000);
  }

  // ---------- 自分のバイクの3Dスキャン(GLB)を表示する ----------
  // スキャンアプリで作ったモデルは、向き(どの軸が上か)も大きさ(mm・cm・m)もまちまちなので、
  // 「いちばん長い方向 = 前後、いちばん薄い方向 = 左右」とみなして向きをそろえ、いまのバイクの長さに合わせて床に置く。
  // tf: { rotY(ラジアン), flip(上下さかさま), scale(倍), dx, dy(m) } は、その上でのユーザーの微調整
  let scanGroup = null;
  let scanInner = null;
  let scanTf = { rotY: 0, flip: false, scale: 1, dx: 0, dy: 0 };
  function setScan(buffer, tf, onDone) {
    const THREE = T();
    if (scanGroup) {
      root.remove(scanGroup);
      scanGroup.traverse((o) => {
        if (o.isMesh) {
          o.geometry.dispose();
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
        }
      });
      scanGroup = scanInner = null;
    }
    if (!buffer) {
      if (bikeGroup) bikeGroup.visible = true;
      placeOnStand();
      photo.dirty = true;
      if (onDone) onDone(null);
      return;
    }
    if (!window.GLTFLoader) return onDone && onDone(new Error("GLTFLoader がありません"));
    new window.GLTFLoader().parse(
      buffer,
      "",
      (gltf) => {
        const model = gltf.scene;
        model.updateMatrixWorld(true);
        // 向きをそろえる: 大きさの順に 長い→X(前後)、中→Y(上下)、薄い→Z(左右)
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const order = [0, 1, 2].sort((a, b) => size.getComponent(b) - size.getComponent(a)); // 長い順の軸番号
        const M = new THREE.Matrix4();
        const cols = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
        // 元の軸 order[i] を、行き先の軸 i(0=X,1=Y,2=Z)へ
        cols[order[0]].setComponent(0, 1);
        cols[order[1]].setComponent(1, 1);
        cols[order[2]].setComponent(2, 1);
        M.makeBasis(cols[0], cols[1], cols[2]);
        if (M.determinant() < 0) M.premultiply(new THREE.Matrix4().makeScale(1, 1, -1)); // 鏡写しなら左右(Z)を返す。上下は変えない
        const center = box.getCenter(new THREE.Vector3());
        model.applyMatrix4(new THREE.Matrix4().multiplyMatrices(M, new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z)));
        let tris = 0;
        model.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = true;
          o.frustumCulled = false;
          o.userData.projected = true; // 写真モードで細かく分け直さない(スキャンは三角形がとても多い)
          tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            m.side = THREE.DoubleSide; // スキャンは面の表裏が不ぞろいなことが多い
            if (m.map) m.map.anisotropy = 4;
          }
        });
        // 自動でそろえた向きは model に焼き込み、ユーザーの微調整はその外側の scanInner に持つ(上書きし合わないように)
        scanInner = new THREE.Group();
        scanInner.add(model);
        scanGroup = new THREE.Group();
        scanGroup.name = "scan";
        scanGroup.add(scanInner);
        root.add(scanGroup);
        scanTf = Object.assign({ rotY: 0, flip: false, scale: 1, dx: 0, dy: 0 }, tf || {});
        if (bikeGroup) bikeGroup.visible = false;
        layoutScan();
        placeOnStand();
        photo.dirty = true;
        if (onDone) onDone(null, { tris, size: size.toArray() });
      },
      (e) => onDone && onDone(e || new Error("読み込めませんでした"))
    );
  }
  function updateScan(tf) {
    if (!scanGroup) return;
    Object.assign(scanTf, tf);
    layoutScan();
    photo.dirty = true;
  }
  // 微調整を当てて、いまのバイクと同じ位置・長さで床に置き直す
  function layoutScan() {
    const THREE = T();
    if (!scanGroup || !state) return;
    const bk = state.fit.bike;
    scanInner.rotation.set(scanTf.flip ? Math.PI : 0, scanTf.rotY, 0);
    scanInner.scale.setScalar(1);
    scanInner.position.set(0, 0, 0);
    scanGroup.position.set(0, 0, 0);
    scanGroup.updateMatrixWorld(true);
    // 箱は root の中の座標で測る(setFromObject は世界座標で測るので、root の高さの分を戻す)
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const b0 = new THREE.Box3().setFromObject(scanInner).applyMatrix4(toRoot);
    const len = Math.max(1e-6, b0.getSize(new THREE.Vector3()).x);
    const want = bk.frontAxle.x - bk.rearAxle.x + 2 * bk.R; // いまのバイクの全長
    const sc = (want / len) * (scanTf.scale || 1);
    scanInner.scale.setScalar(sc);
    scanGroup.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(scanInner).applyMatrix4(toRoot);
    const c = b.getCenter(new THREE.Vector3());
    const ground = bk.g.bbDrop - bk.R;
    scanGroup.position.set((bk.frontAxle.x + bk.rearAxle.x) / 2 - c.x + (scanTf.dx || 0), ground - b.min.y + (scanTf.dy || 0), -c.z);
    scanGroup.updateMatrixWorld(true);
  }
  const hasScan = () => !!scanGroup;

  // ---------- 動画づくり ----------
  // 縦長の動画の大きさで描き、店員さんとスタンドを隠して、バイクを床に置く。
  // direct(t, dt) → { az, el, dist, target } でカメラを動かし、onFrame(canvas, t) で毎フレームの絵を受け取る
  let movie = null;
  function startMovie(opts) {
    if (!renderer || !state) return false;
    movie = Object.assign({ pr: renderer.getPixelRatio(), cam: { az: cam.az, el: cam.el, dist: cam.dist, auto: cam.auto } }, opts);
    cam.azGoal = cam.elGoal = cam.distGoal = undefined;
    renderer.setPixelRatio(1);
    renderer.setSize(opts.w, opts.h, false);
    camera.aspect = opts.w / opts.h;
    camera.updateProjectionMatrix();
    if (clerkGroup) clerkGroup.visible = false;
    const stand = envGroup.getObjectByName("stand");
    if (stand) stand.visible = false;
    const bk = state.fit.bike;
    root.position.y = -(bk.g.bbDrop - bk.R);
    return true;
  }
  function stopMovie() {
    if (!movie) return;
    const m = movie;
    movie = null;
    renderer.setPixelRatio(m.pr);
    if (clerkGroup) clerkGroup.visible = true;
    Object.assign(cam, { az: m.cam.az, el: m.cam.el, dist: m.cam.dist });
    anim.explodeTarget = 0;
    resize();
    placeOnStand();
  }
  // 部位の真ん中(カメラを寄せるため)と、バイク全体の箱
  function partBox(id) {
    const THREE = T();
    const g = id ? (scanGroup ? null : groups[id === "tubes" ? "tires" : id]) : scanGroup || bikeGroup;
    if (!g) return null;
    const b = new THREE.Box3().setFromObject(g);
    if (b.isEmpty()) return null;
    const c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
    return { x: c.x, y: c.y, z: c.z, size: Math.max(sz.x, sz.y, sz.z) };
  }

  // 部位アイコン用: いまの3Dモデルから、部位ごとに透明背景の画像を作る(開発時にPNGへ書き出して assets/parts に置く)
  function partIcons(size = 192) {
    const THREE = T();
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1);
    r.setSize(size * 2, size * 2);
    r.outputEncoding = THREE.sRGBEncoding;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.25;
    const pm = new THREE.PMREMGenerator(r);
    const keep = { bg: scene.background, fog: scene.fog, env: scene.environment };
    scene.background = null;
    scene.fog = null;
    scene.environment = pm.fromEquirectangular(envTexture()).texture;
    const L = 5;
    const lights = [];
    scene.traverse((o) => o.isLight && lights.push(o));
    lights.forEach((l) => l.layers.enable(L));
    const cam2 = new THREE.PerspectiveCamera(22, 1, 0.05, 50);
    cam2.layers.set(L);
    // チューブは3Dに無いので、ここだけ輪とバルブを作る
    const tubeG = new THREE.Group();
    const tm = new THREE.MeshStandardMaterial({ color: 0xb8521a, roughness: 0.6, metalness: 0.05 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.02, 20, 96), tm);
    const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.08, 12), new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.3, metalness: 0.9 }));
    valve.position.set(0, -0.25, 0);
    tubeG.add(ring, valve);
    tubeG.position.set(0, 5, 0);
    scene.add(tubeG);
    const DIR = { wheels: [0.7, 0.3, 1.5], tires: [0.7, 0.3, 1.5], tubes: [0.5, 0.25, 1.6], saddle: [0.9, 0.7, 1.3], handlebar: [-1.3, 0.5, 1.1], bartape: [-1.3, 0.5, 1.1], stem: [0.6, 0.6, 1.4], pedals: [0.8, 0.8, 1.3], fork: [-1.0, 0.25, 1.4] };
    // 離れて2つあるもの(前後のホイール・左右のペダルなど)は、片方だけを大きく写す
    const HALF = { wheels: ["x", 1], tires: ["x", 1], pedals: ["z", 1], groupset: ["y", -1, 0.42], accessories: ["x", 1] };
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    const fill = new THREE.HemisphereLight(0xdfe8ff, 0x3a3f4a, 0.9);
    key.layers.set(L);
    fill.layers.set(L);
    scene.add(key, key.target, fill);
    const out = {};
    const c2 = document.createElement("canvas");
    c2.width = c2.height = size;
    const cx = c2.getContext("2d");
    for (const id of Object.keys(groups).concat(["tubes"])) {
      const g = id === "tubes" ? tubeG : groups[id];
      if (!g) continue;
      const b = new THREE.Box3().setFromObject(g);
      if (b.isEmpty()) continue;
      const wasVis = g.visible;
      g.visible = true;
      const shown = [];
      const h = HALF[id];
      const mid = b.getCenter(new THREE.Vector3());
      const bb = h ? new THREE.Box3() : b;
      g.traverse((o) => {
        if (!o.isMesh && !o.isLine && !o.isPoints) return;
        if (h) {
          const ob = new THREE.Box3().setFromObject(o);
          if (ob.isEmpty() || (ob.getCenter(new THREE.Vector3())[h[0]] - (h[2] != null ? b.min[h[0]] + (b.max[h[0]] - b.min[h[0]]) * h[2] : mid[h[0]])) * h[1] < 0) return;
          bb.union(ob);
        }
        o.layers.enable(L);
        shown.push(o);
      });
      const sp = (bb.isEmpty() ? b : bb).getBoundingSphere(new THREE.Sphere());
      const d = new THREE.Vector3(...(DIR[id] || [1.0, 0.45, 1.5])).normalize();
      const dist = (sp.radius / Math.sin((cam2.fov * Math.PI) / 360)) * 1.02;
      cam2.position.copy(sp.center).addScaledVector(d, dist);
      cam2.lookAt(sp.center);
      key.position.copy(cam2.position).add(new THREE.Vector3(0.3, 1.2, 0.2));
      key.target.position.copy(sp.center);
      key.target.updateMatrixWorld();
      r.render(scene, cam2);
      cx.clearRect(0, 0, size, size);
      cx.imageSmoothingQuality = "high";
      cx.drawImage(r.domElement, 0, 0, size, size);
      out[id] = c2.toDataURL("image/png");
      shown.forEach((o) => o.layers.disable(L));
      g.visible = wasVis;
    }
    lights.forEach((l) => l.layers.disable(L));
    scene.remove(tubeG, key, key.target, fill);
    scene.background = keep.bg;
    scene.fog = keep.fog;
    scene.environment = keep.env;
    pm.dispose();
    r.dispose();
    return out;
  }

  // ---------- シティデュエル用: 画面を持たずに、バイクとライダー(ガレージと同じ3Dモデル)だけを組み立てる ----------
  // 返す group を別のシーンに置き、毎フレーム tick(秒, こいでいるか) を呼ぶとペダリングする。
  // ライダーの本物の人体モデルは非同期で読み込まれ、届いたら自動で入れ替わる
  function headless(fit, build, body) {
    const THREE = T();
    if (!root) {
      scene = new THREE.Scene();
      root = new THREE.Group();
      scene.add(root);
      envGroup = new THREE.Group();
      camera = new THREE.PerspectiveCamera();
      anim.rider = true;
      anim.pedaling = false;
    }
    state = { fit, build, body };
    buildBike(fit, build);
    buildRider();
    if (riderGroup) riderGroup.visible = true;
    if (rig) rig.root.visible = true;
    const bk = fit.bike;
    root.position.set(0, -(bk.g.bbDrop - bk.R), 0); // タイヤの接地点を y=0 に
    updateRider();
    return root;
  }
  function tick(dt, pedaling, speed) {
    if (!state || !bikeGroup) return;
    if (pedaling) anim.crank = (anim.crank + dt * 510) % 360;
    if (rig && rig.root.parent !== root) root.add(rig.root);
    if (rig) rig.root.visible = true;
    updateRider();
    bikeGroup.traverse((o) => {
      if (o.userData.crank) o.rotation.z = (-anim.crank * Math.PI) / 180;
      if (o.userData.spin) o.rotation.z -= dt * (speed != null ? speed / state.fit.bike.R : pedaling ? 4 : 0);
      if (o.userData.pedal) {
        const th = ((anim.crank + (o.userData.pedal < 0 ? 180 : 0)) * Math.PI) / 180;
        o.position.set(Math.sin(th) * state.fit.bike.p.crank, Math.cos(th) * state.fit.bike.p.crank, o.userData.pedal * 0.1);
      }
    });
  }
  // 下ハンで足す肘の曲げ(度)。手を下へ移すだけだと、腕がのびたまま肩が残り、上体はブラケットより 9° ほどしか倒れない
  // (後ろから見ると、上体を起こしたまま走っているように見える)。本物の下ハンは、肘を曲げて上体を低く倒す。
  // 上体の角度(水平から)が「ブラケットより 20° 低い(24〜30° の間)」になる肘の曲げを、その人とバイクの寸法で求める。
  // 肘の曲げは全部で 95° まで。バイクごとに1回だけ計算する
  function dropBend(bk) {
    if (bk._elD != null) return bk._elD;
    const p = bk.p, keep = { hands: p.hands, elbow: p.elbow, stand: p.stand }, e0 = bk._el0 || 0;
    const ang = (hands, el) => ((p.hands = hands), (p.elbow = el), (p.stand = 0), Fit.rider(bk, state.fit.seg, 90).torsoAngle);
    const target = Math.max(24, Math.min(30, ang("hoods", e0) - 20));
    let lo = 0, hi = Math.max(0, 95 - e0);
    if (ang("drops", e0) <= target) hi = 0;
    else if (ang("drops", e0 + hi) >= target) lo = hi;
    else
      for (let i = 0; i < 12; i++) {
        const m = (lo + hi) / 2;
        ang("drops", e0 + m) > target ? (lo = m) : (hi = m);
      }
    Object.assign(p, keep);
    return (bk._elD = (lo + hi) / 2);
  }
  // クランクの角度(度)と車輪の回転角(ラジアン)を指定して、その瞬間の姿勢にする(ライバルなど、同じモデルを別の姿勢で使うとき)
  // drops: 0=ブラケット(ふだん) 〜 1=ドロップの下(スプリント)。間は手の位置をなめらかにつなぎ、スプリント中は車体を左右に振る
  // stand: 腰を浮かせて車体を振る度合い(0〜1)。言わなければ drops と同じ(シティデュエルのスプリント)。レースの下ハンは、手だけ下へ(stand = 0)
  function poseAt(crankDeg, wheelAng, drops = 0, stand = drops) {
    if (!state || !bikeGroup) return;
    anim.crank = crankDeg;
    const bk = state.fit.bike, g = bk.grips;
    if (g && g.hoods && g.drops) {
      const h = g.hoods, d = g.drops, k = Math.max(0, Math.min(1, drops));
      const pt = {};
      for (const key of Object.keys(h.pt)) pt[key] = h.pt[key] + ((d.pt[key] || 0) - h.pt[key]) * k;
      g.blend = { pt, z: h.z + (d.z - h.z) * k, k };
      bk.p.hands = "blend";
      state.build.pos = Object.assign({}, state.build.pos, { hands: k > 0.5 ? "drops" : "hoods" });
    }
    // スプリントのダンシング: サドルから腰を浮かせ(p.stand)、ペダルを踏み下ろす足と反対側へ車体を傾ける(最大 約10°)。
    // 右足が踏み下ろす間(0〜180°)は左(-z)へ。傾ける軸はタイヤの接地点を通る線(BBのまわりで回すと、タイヤが横へすべって見える)
    const kd = Math.max(0, Math.min(1, stand));
    bk.p.stand = kd;
    // 下ハン(座ったまま): 肘を深く曲げて、上体を低く倒す(dropBend)。立ちこぎは、もともと肘を深く曲げるので足さない
    if (bk._el0 == null) bk._el0 = bk.p.elbow || 0;
    const kh = g && g.hoods && g.drops ? Math.max(0, Math.min(1, drops)) : 0;
    bk.p.elbow = bk._el0 + (kh > 0 ? dropBend(bk) * kh * (1 - kd) : 0);
    const phi = -Math.sin((crankDeg * Math.PI) / 180) * 0.175 * kd, hBB = bk.R - bk.g.bbDrop;
    root.rotation.x = phi;
    root.position.y = hBB * Math.cos(phi);
    root.position.z = hBB * Math.sin(phi);
    if (rig && rig.root.parent !== root) root.add(rig.root);
    if (rig) rig.root.visible = true;
    updateRider();
    bikeGroup.traverse((o) => {
      if (o.userData.crank) o.rotation.z = (-crankDeg * Math.PI) / 180;
      if (o.userData.spin) o.rotation.z = -wheelAng;
      if (o.userData.pedal) {
        const th = ((crankDeg + (o.userData.pedal < 0 ? 180 : 0)) * Math.PI) / 180;
        o.position.set(Math.sin(th) * state.fit.bike.p.crank, Math.cos(th) * state.fit.bike.p.crank, o.userData.pedal * 0.1);
      }
    });
  }
  const hasRig = () => !!rig;
  const wheelRadius = () => (state ? state.fit.bike.R : 0.34);
  // レースの一人称の視点で使う: 目の少し前(サングラスのレンズのすぐ前)の位置を、世界の座標で out に入れて返す。作っていなければ null
  function eyeWorld(out) {
    if (!state || !riderGroup) return null;
    const THREE = T();
    let c, fw, up, hr;
    if (rig && rig.root.visible && rig.root.parent) {
      // 頭の中心は updateRider と同じ求め方(人体モデルの首の付け根から、頭の上向きの軸に沿って)
      const ang = rig.headAng;
      up = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0);
      fw = new THREE.Vector3(Math.sin(ang), -Math.cos(ang), 0);
      hr = 0.098 * rig.scale * 100;
      c = rig.headPos.clone().addScaledVector(up, hr * 0.95).addScaledVector(fw, hr * 0.12);
    } else {
      // 人体モデルを読み込む前(プログラムで組んだ体)
      const head = state.fit.caps.find((x) => x.part === "head");
      if (!head) return null;
      (up = new THREE.Vector3(0, 1, 0)), (fw = new THREE.Vector3(1, 0, 0)), (hr = head.r);
      c = new THREE.Vector3(head.a.x, head.a.y, head.a.z || 0);
    }
    out.copy(c).addScaledVector(fw, hr * 1.4).addScaledVector(up, -hr * 0.1);
    riderGroup.updateWorldMatrix(true, false);
    return out.applyMatrix4(riderGroup.matrixWorld);
  }
  // レースの一人称の視点: 自分の頭(顔・ヘルメット・サングラス)を見えなくする(カメラが頭の中に入らないように)。
  // 影は残す(色と奥行きを書かない材質に差しかえる。材質は複製するので、ほかの選手には影響しない)
  let headHid = false;
  function hideHead(on) {
    if (!riderGroup) return;
    headHid = !!on;
    const list = [];
    for (const n of ["helmet", "glasses", "beard"]) {
      const o = riderGroup.getObjectByName(n);
      if (o) list.push(o);
    }
    if (state && riderParts)
      state.fit.caps.forEach((c, i) => c.part === "head" && riderParts[i] && list.push(riderParts[i].body, riderParts[i].e1, riderParts[i].e2));
    if (rig) rig.model.traverse((o) => o.isSkinnedMesh && /head/i.test((Array.isArray(o.material) ? o.material[0] : o.material).name || "") && list.push(o));
    for (const o of list) {
      const u = o.userData;
      if (on && !u.fpMat) {
        u.fpMat = o.material;
        const hide = (m) => {
          const h = m.clone();
          h.colorWrite = false;
          h.depthWrite = false;
          return h;
        };
        o.material = Array.isArray(o.material) ? o.material.map(hide) : hide(o.material);
      } else if (!on && u.fpMat) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
        o.material = u.fpMat;
        u.fpMat = null;
      }
    }
  }
  // レースの一人称・ハンドルの視点: 手を見やすくする。黒いグローブを、少し明るい灰色にした絵の材質に差しかえる。
  // 暗い道(夜の街・マグマの谷)では、黒いグローブ(絵の明るさ 20/255 ほど)が背景に溶けて、肌色の指先だけが ちぎれた欠片のように浮いて見えていた。
  // ほかの視点とガレージは元の絵のまま。材質は複製するので、ほかの選手(同じ材質から作る)には影響しない
  let handsOn = false, handsSwapped = false, handTex = null;
  // 体の絵のうち、手の骨(Hand・Finger)にいちばん強く付いた三角形の所の、暗い色(グローブの生地)を明るくした絵。
  // list: その絵を使う体の部分 [[SkinnedMesh, 材質の番号(配列でなければ -1)]]。人体モデルは8つに分かれているので、全部の手の三角形を集めて1枚にする
  // (体の部分どうしで、絵の上の場所は重ならない)。手の三角形がなければ null
  function gloveMap(list, map) {
    const THREE = T(), im = map.image, W = im.width, H = im.height, fy = map.flipY ? (v) => (1 - v) * H : (v) => v * H;
    // 手の三角形を、絵の上の位置(uv)に塗った地図。ふちは 1.5px 太らせる(島のふちの にじみも入れる)
    const mk = document.createElement("canvas");
    mk.width = W;
    mk.height = H;
    const mc = mk.getContext("2d");
    mc.fillStyle = mc.strokeStyle = "#fff";
    mc.lineWidth = 3;
    mc.lineJoin = "round";
    let n = 0;
    for (const [sk, mi] of list) {
      const g = sk.geometry, uv = g.attributes.uv, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, idx = g.index;
      if (!uv || !si || !sw || !sk.skeleton) continue;
      const isHand = sk.skeleton.bones.map((b) => /Hand|Finger/.test(b.name || ""));
      const top = (v) => {
        const wv = [sw.getX(v), sw.getY(v), sw.getZ(v), sw.getW(v)], iv = [si.getX(v), si.getY(v), si.getZ(v), si.getW(v)];
        let best = 0, bw = -1;
        for (let k = 0; k < 4; k++) if (wv[k] > bw) (bw = wv[k]), (best = iv[k]);
        return best;
      };
      const all = idx ? idx.count : uv.count, ranges = mi >= 0 && g.groups.length ? g.groups.filter((r) => r.materialIndex === mi) : [{ start: 0, count: all }];
      for (const r of ranges)
        for (let i = r.start; i + 2 < Math.min(all, r.start + r.count); i += 3) {
          const t = idx ? [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)] : [i, i + 1, i + 2];
          if (!isHand[top(t[0])] && !isHand[top(t[1])] && !isHand[top(t[2])]) continue;
          mc.beginPath();
          for (let k = 0; k < 3; k++) mc[k ? "lineTo" : "moveTo"](uv.getX(t[k]) * W, fy(uv.getY(t[k])));
          mc.closePath();
          mc.fill();
          mc.stroke();
          n++;
        }
    }
    if (!n) return null;
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c = cv.getContext("2d");
    c.drawImage(im, 0, 0);
    const d = c.getImageData(0, 0, W, H), p = d.data, m = mc.getImageData(0, 0, W, H).data;
    // 暗い所ほど多く足す(グローブの生地 20 → 70 ほど。肌との境目の半分暗い所は少しだけ。肌は変えない)。色みのない灰色を足す
    for (let i = 0; i < p.length; i += 4) {
      if (m[i + 3] < 128) continue;
      const L = p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11;
      if (L >= 64) continue;
      const add = 75 * (1 - L / 64);
      p[i] = Math.min(255, p[i] + add);
      p[i + 1] = Math.min(255, p[i + 1] + add);
      p[i + 2] = Math.min(255, p[i + 2] + add * 1.04);
    }
    c.putImageData(d, 0, 0);
    const t = new THREE.CanvasTexture(cv);
    t.encoding = map.encoding;
    t.flipY = map.flipY;
    t.wrapS = map.wrapS;
    t.wrapT = map.wrapT;
    t.anisotropy = map.anisotropy;
    return t;
  }
  function brightHands(on) {
    on = !!on;
    if (rig && rig.wear) Wear.bright(rig.wear.material, on);
    if (!rig || (on ? handsOn : !handsSwapped)) return;
    const body = (x) => !/head/i.test(x.name || "") && !!x.map;
    if (on && !handTex) {
      // 体の絵(1枚)ごとに、はじめての時だけ作る。絵がまだ読みこめていなければ、次に呼ばれたときに もう一度
      const uses = new Map();
      let wait = false;
      rig.model.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        const arr = Array.isArray(o.material);
        (arr ? o.material : [o.material]).forEach((x, mi) => {
          if (!body(x)) return;
          if (!(x.map.image && x.map.image.width)) return void (wait = true);
          if (!uses.has(x.map)) uses.set(x.map, []);
          uses.get(x.map).push([o, arr ? mi : -1]);
        });
      });
      if (wait) return;
      handTex = new Map();
      for (const [map, list] of uses) {
        const t = gloveMap(list, map);
        if (t) handTex.set(map, t);
      }
    }
    rig.model.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const u = o.userData;
      if (on) {
        // 差しかえる材質は、はじめての時だけ作る(2回目からは使い回す)。手の絵がない部分は null で、差しかえない
        if (u.handOut === undefined) {
          const arr = Array.isArray(o.material);
          let any = false;
          const out = (arr ? o.material : [o.material]).map((x) => {
            const t = body(x) && handTex.get(x.map);
            if (!t) return x;
            any = true;
            const h = x.clone();
            h.map = t;
            return h;
          });
          u.handOut = any ? (arr ? out : out[0]) : null;
        }
        if (u.handOut && o.material !== u.handOut) (u.handMat = o.material), (o.material = u.handOut), (handsSwapped = true);
      } else if (u.handMat) {
        o.material = u.handMat;
        u.handMat = null;
      }
    });
    if (!on) handsSwapped = false;
    handsOn = on;
  }
  // 自転車の寸法(BB を原点に、前が+x・上が+y。ハンドルの付け根 barClamp など)
  const fitBike = () => (state && state.fit ? state.fit.bike : null);

  // レースのほかの選手: 自分と同じ作り方(ガレージの3Dのバイクと人体モデル)で、別の入れ物に1台作る。
  // 毎コマ姿勢を計算し直さなくてよいように、こぐ姿勢を前もって作っておく(クランク10度ごと × 4通り: ブラケット / 下ハン / 下ハンで立ちこぎ / ブラケットで立ちこぎ)。
  // いまの自分のモデル(1つだけの入れ物)は、作り終わったら元どおりに戻す。cloneFn は SkeletonUtils.clone(骨つきの体を複製する)
  // 返す物: { root(入れ物), inner(こぐ動きで揺れる台), bones(骨の名前の順), extra(ヘルメット・サングラス), keys, nK, R, crank }
  const BAKE_BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head"];
  for (const sd of ["R", "L"]) for (const n of ["Thigh", "Calf", "Foot", "Toe0", "UpperArm", "Forearm", "Hand"]) BAKE_BONES.push(sd + "_" + n);
  const BAKE_SETS = [[0, 0], [1, 0], [1, 1], [0, 1]]; // [持ち方(0=ブラケット 1=下ハン), 立ちこぎ]
  function bakeRider(fit, build, body, cloneFn) {
    if (!rig || !root || !cloneFn) return null;
    const THREE = T();
    // 一人称の視点で自分の頭を隠している間でも、ほかの選手の頭は見えるように、作る間だけ元の材質に戻す
    const hid = headHid, hb = handsOn || handsSwapped;
    if (hid) hideHead(false);
    if (hb) brightHands(false);
    const sv = { root, bikeGroup, riderGroup, groups, riderParts, state, crank: anim.crank, rigParent: rig.root.parent, rigScale: rig.model.scale.x, rigVis: rig.root.visible };
    const out = new THREE.Group();
    const inner = new THREE.Group();
    inner.name = "cpuInner";
    out.add(inner);
    let res = null;
    try {
      root = inner;
      state = { fit, build, body };
      buildBike(fit, build);
      buildRider();
      const bk = fit.bike;
      // 車種名の文字は出さない
      const brand = [];
      bikeGroup.traverse((o) => o.userData.brand && brand.push(o));
      for (const o of brand) o.parent.remove(o), o.geometry.dispose(), o.material.dispose();
      const helmet = riderGroup.getObjectByName("helmet"), glasses = riderGroup.getObjectByName("glasses");
      poseAt(0, 0, 0, 0);
      const rc = cloneFn(rig.root);
      rc.name = "cpuRig";
      rc.visible = true;
      const cb = BAKE_BONES.map((n) => rc.getObjectByName("Bip01_" + n));
      if (cb.some((b) => !b)) throw new Error("bone");
      const src = BAKE_BONES.map((n) => rig.bones[n]);
      const nK = 36, per = src.length * 7 + 2 * 10 + 3;
      const keys = new Float32Array(BAKE_SETS.length * nK * per);
      let o = 0;
      const put = (v) => (keys[o++] = v);
      for (const [dr, stv] of BAKE_SETS)
        for (let i = 0; i < nK; i++) {
          poseAt(i * 10, 0, dr, stv);
          for (const b of src) put(b.position.x), put(b.position.y), put(b.position.z), put(b.quaternion.x), put(b.quaternion.y), put(b.quaternion.z), put(b.quaternion.w);
          for (const m of [helmet, glasses]) put(m.position.x), put(m.position.y), put(m.position.z), put(m.quaternion.x), put(m.quaternion.y), put(m.quaternion.z), put(m.quaternion.w), put(m.scale.x), put(m.scale.y), put(m.scale.z);
          put(inner.rotation.x), put(inner.position.y), put(inner.position.z);
        }
      // 作りの体(人体モデルを使うので見えない)は外す。ヘルメットとサングラスだけ残す
      for (const o of riderGroup.children.slice()) if (o !== helmet && o !== glasses) riderGroup.remove(o);
      // 人体モデルの複製を、この入れ物に入れる(ここで作った姿勢の骨を、複製の骨へ写して使う)
      inner.add(rc);
      res = { root: out, inner, bones: cb, extra: [helmet, glasses], keys, nK, per, R: bk.R, crank: bk.p.crank, bike: bikeGroup, fit };
    } catch (e) {
      console.error(e);
      res = null;
    } finally {
      root = sv.root;
      bikeGroup = sv.bikeGroup;
      riderGroup = sv.riderGroup;
      groups = sv.groups;
      riderParts = sv.riderParts;
      state = sv.state;
      anim.crank = sv.crank;
      if (sv.rigParent) sv.rigParent.add(rig.root);
      else if (rig.root.parent) rig.root.parent.remove(rig.root);
      rig.model.scale.setScalar(sv.rigScale);
      rig.root.visible = sv.rigVis;
      if (state && root) updateRider();
      if (hid) hideHead(true);
      if (hb) brightHands(true);
    }
    return res;
  }

  function dispose() {
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    if (renderer) renderer.dispose();
  }

  return { hold, setPhotoBike, bikeObj: () => bikeGroup, headless, bakeRider, thrown, BAKE_BONES, eyeWorld, hideHead, brightHands, fitBike, tick, poseAt, hasRig, wheelRadius, partIcons, setScan, updateScan, hasScan, startMovie, stopMovie, partBox, equipFx, setPhotoreal, onClerk, waveClerk, create, setModel, setRider, setFlow, setPedaling, setExploded, highlight, clearHighlight, animateMount, setView, resize, dispose };
})();
