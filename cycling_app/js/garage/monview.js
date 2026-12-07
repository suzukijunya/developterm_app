// ガレージ: 相棒(モンスター)のカードを押すと、3Dの姿を大きく出して、回したり寄ったりして見られる。
// 3Dモデル(GLB)を入れたカードはそのモデル。入れていないカードは、レースと同じ組み立て(MonBuild)の姿を、
// カードの絵(assets/mons)を撮ったときと同じ値で組み立てる(羽ばたき・見回す動きもレースと同じ)。
// 閉じたら描くのをやめて、描画の準備(WebGL)も片づける。

const MonView = (() => {
  const T = () => window.THREE;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let V = null; // 開いている間の状態
  const CLIMB = 0.35; // 飛びながら、ゆっくり上り下りする強さ(-0.35 〜 +0.35)

  // 見られるカード: 組み立ての姿がある相棒と、GLB を入れたカード(共通の2枚も)
  const slots = () => (typeof MonsterArt === "undefined" ? [] : MonsterArt.SLOTS.filter((sl) => (sl.card && typeof MonBuild !== "undefined") || MonsterArt.has(sl.id)));
  const can = (id) => slots().some((sl) => sl.id === id);
  // カードの絵を撮ったときと同じ値
  const monOf = (sl) => {
    const c = sl.card || {};
    return { name: sl.id, icon: sl.icon, lv: c.lv, atk: c.atk, attr: c.attr, ace: c.kind === "ace", synchro: c.kind === "synchro", legend: c.kind === "legend", tuner: c.kind === "tuner" };
  };
  const sideOf = (id) => (id === "*opp" ? "opp" : "you");

  // 映り込み: レースと同じ空のグラデーション(カードの絵と同じ光り方にする)
  function envMap(renderer) {
    const THREE = T();
    const cv = document.createElement("canvas");
    cv.width = 64;
    cv.height = 32;
    const x = cv.getContext("2d"),
      gr = x.createLinearGradient(0, 0, 0, 32);
    gr.addColorStop(0, "#9cc4ee");
    gr.addColorStop(0.48, "#e8eef4");
    gr.addColorStop(0.52, "#7a7c80");
    gr.addColorStop(1, "#3a3c40");
    x.fillStyle = gr;
    x.fillRect(0, 0, 64, 32);
    const et = new THREE.CanvasTexture(cv);
    et.mapping = THREE.EquirectangularReflectionMapping;
    et.encoding = THREE.sRGBEncoding;
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromEquirectangular(et).texture;
    pm.dispose();
    et.dispose();
    return env;
  }
  // 足もとの魔法陣の輪(文字の帯を、輪に沿って貼る。外の半径が1)
  function ringGeo(r0, n = 96) {
    const THREE = T();
    const pos = [],
      uv = [],
      idx = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2,
        c = Math.cos(a),
        s = Math.sin(a);
      pos.push(c * r0, 0, s * r0, c, 0, s);
      uv.push(i / n, 0, i / n, 1);
      if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  // ---------- 開く・閉じる ----------
  function open(id, from) {
    if (!can(id)) return false;
    const THREE = T();
    if (!THREE) return false;
    if (!V) {
      const el = document.createElement("div");
      el.className = "m3d";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-modal", "true");
      el.setAttribute("aria-label", "相棒を3Dで見る");
      el.innerHTML = `<canvas class="m3d-cv"></canvas>
        <div class="m3d-top"><div class="m3d-name"></div><button class="m3d-x" type="button" aria-label="閉じる">✕</button></div>
        <button class="m3d-nav m3d-prev" type="button" aria-label="前の相棒">‹</button><button class="m3d-nav m3d-next" type="button" aria-label="次の相棒">›</button>
        <div class="m3d-bottom"><p class="m3d-text"></p><p class="m3d-hint">${
          window.matchMedia && matchMedia("(pointer: coarse)").matches ? "指でなぞって回す・2本の指で寄る" : "ドラッグで回す・ホイールで寄る・ダブルクリックで元の向き・← → で次の相棒"
        }</p></div>
        <div class="m3d-msg"></div>`;
      document.body.appendChild(el);
      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas: el.querySelector(".m3d-cv"), antialias: true, alpha: true });
      } catch (e) {
        el.remove();
        alert("この端末では3Dを表示できません");
        return false;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.setClearColor(0x000000, 0);
      const scene = new THREE.Scene();
      let env = null;
      try {
        env = envMap(renderer);
      } catch (e) {
        // 映り込みが作れない端末では、照明だけで描く
      }
      // 照明は2組。組み立ての姿は、レースでカードの絵を撮ったときの照明(色の出し方も同じ)
      const race = [new THREE.HemisphereLight(0xdfeaff, 0x302838, 1.1), new THREE.DirectionalLight(0xfff2e0, 2.4), new THREE.DirectionalLight(0x7fd8ff, 2.2)];
      race[1].position.set(3, 4, 4);
      race[2].position.set(-4, 2, -3);
      // GLB は、カードの絵に焼いたとき(monart.js)の照明。カードのカメラ(+z 側)から見た向きを、ここの最初のカメラの向きへ回す
      const card = [new THREE.HemisphereLight(0xffffff, 0x334466, 1.15), new THREE.DirectionalLight(0xffffff, 1.5), new THREE.DirectionalLight(0x9fd8ff, 1.2)];
      const up = new THREE.Vector3(0, 1, 0),
        turn = Math.PI / 2 - 0.75;
      card[1].position.set(-1.5, 2.5, 2.5).applyAxisAngle(up, turn);
      card[2].position.set(2, 1.5, -2.5).applyAxisAngle(up, turn);
      scene.add(...race, ...card);
      const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
      V = {
        el,
        renderer,
        scene,
        cam,
        env,
        race,
        card,
        rim: race[2],
        id: null,
        obj: null,
        raf: 0,
        yaw: 0.75,
        pit: -0.1,
        zoom: 1,
        idleAt: 0,
        ptr: new Map(),
        pinch: 0,
        last: performance.now(),
        from: null,
        seq: 0,
        prevOverflow: document.body.style.overflow,
      };
      look(false);
      bind();
      document.body.style.overflow = "hidden"; // 後ろのページが一緒に動かないように
      if (typeof View3D !== "undefined" && View3D.hold) View3D.hold(true); // 後ろのガレージの3Dは描くのを休む
      V.raf = requestAnimationFrame(loop);
    }
    V.from = from || V.from;
    show(id);
    setTimeout(() => V && V.el.querySelector(".m3d-x").focus(), 0);
    return true;
  }
  function close() {
    if (!V) return;
    const v = V;
    V = null;
    cancelAnimationFrame(v.raf);
    removeObj(v);
    window.removeEventListener("keydown", v.onKey);
    window.removeEventListener("resize", v.onResize);
    if (v.env) v.env.dispose();
    v.renderer.dispose();
    if (v.renderer.forceContextLoss) v.renderer.forceContextLoss();
    v.el.remove();
    document.body.style.overflow = v.prevOverflow;
    if (typeof View3D !== "undefined" && View3D.hold) View3D.hold(false);
    if (v.from && v.from.focus) v.from.focus();
  }
  function step(d) {
    if (!V) return;
    const L = slots();
    const i = L.findIndex((sl) => sl.id === V.id);
    if (!L.length) return;
    show(L[(i + d + L.length) % L.length].id);
  }

  // ---------- 姿を出す ----------
  // 照明と色の出し方を切り替える。glb: 自分で入れたモデル(カードの絵と同じ、トーンなし・映り込みなし)
  function look(glb) {
    const THREE = T(),
      r = V.renderer;
    for (const l of V.race) l.visible = !glb;
    for (const l of V.card) l.visible = !!glb;
    r.toneMapping = glb ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = glb ? 1 : 1.25;
    V.scene.environment = glb ? null : V.env;
  }
  function removeObj(v) {
    if (!v.obj) return;
    v.scene.remove(v.obj.root);
    // GLB は1回ずつ読むので、形と画像も片づける(組み立ての姿の形と画像は、レースと共有の作り置きなので残す)
    if (v.obj.glb)
      v.obj.glb.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"]) if (m[k]) m[k].dispose();
          m.dispose();
        }
      });
    for (const m of v.obj.fxMats || []) m.dispose();
    for (const g of v.obj.fxGeos || []) g.dispose();
    v.obj = null;
  }
  function info(sl) {
    const c = sl.card,
      p = sl.partner || {};
    const nm = c ? sl.id : sl.id === "*you" ? "自分(共通)" : "相手(共通)";
    const sub = c ? [p.type || c.type, c.lv ? "Lv" + c.lv : "", c.atk ? "パワー" + c.atk : ""].filter(Boolean).join(" ・ ") : "自分で入れた3Dモデル";
    V.el.querySelector(".m3d-name").innerHTML = `<b>${esc(sl.icon || "")} ${esc(nm)}</b><small>${esc(sub)}${MonsterArt.has(sl.id) ? " ・ 自分のモデル" : ""}</small>`;
    V.el.querySelector(".m3d-text").textContent = c ? p.text || "" : sl.id === "*you" ? "上で決めていない自分の相棒が、全部この姿になる。" : "相手の相棒が、全部この姿になる。";
  }
  function msg(t) {
    if (V) V.el.querySelector(".m3d-msg").textContent = t || "";
  }
  function show(id) {
    const sl = MonsterArt.SLOTS.find((x) => x.id === id);
    if (!sl || !V) return;
    const seq = ++V.seq;
    V.id = id;
    removeObj(V);
    info(sl);
    msg("組み立てています…");
    const side = sideOf(id);
    V.rim.color.set(side === "opp" ? 0xff6a8a : 0x7fd8ff);
    const done = (obj) => {
      if (!V || seq !== V.seq) return;
      V.obj = obj;
      look(!!obj.glb);
      V.scene.add(obj.root);
      reset();
      msg("");
    };
    const fail = (e) => {
      console.error(e);
      if (V && seq === V.seq) msg("3Dを作れませんでした");
    };
    // 先に「組み立てています…」を出してから組み立てる(重い姿は少し時間がかかる)
    setTimeout(() => {
      if (!V || seq !== V.seq) return;
      if (MonsterArt.has(id)) glbObj(id, side).then(done, fail);
      else
        try {
          done(procObj(sl, side));
        } catch (e) {
          fail(e);
        }
    }, 30);
  }
  // 足もとの魔法陣と、床に落ちる光(体の色)。伝説は背中に大きな光(レースの出し方と同じ。高さ1の姿に合わせた大きさ)
  function floor(root, glow, tier) {
    const THREE = T();
    const B = typeof MonBuild !== "undefined" ? MonBuild : null;
    const mats = [],
      geos = [];
    const ring = new THREE.Group();
    if (!B) return { ring, mats, geos };
    const ADD = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };
    const rm = new THREE.MeshBasicMaterial(Object.assign({ color: glow, alphaMap: B.tex("rune", 4, 1), opacity: 0.9 }, ADD));
    const rm2 = new THREE.MeshBasicMaterial(Object.assign({ color: glow, opacity: 0.7 }, ADD));
    const g1 = ringGeo(0.74),
      g2 = ringGeo(0.96),
      g3 = ringGeo(0.93);
    ring.add(new THREE.Mesh(g1, rm), new THREE.Mesh(g2, rm2));
    const inner = new THREE.Mesh(g3, rm2);
    inner.scale.setScalar(0.68);
    ring.add(inner);
    ring.scale.setScalar(0.62);
    ring.position.y = -0.01;
    const gm = new THREE.MeshBasicMaterial(Object.assign({ color: glow, map: B.glowTex(), opacity: 0.16 + 0.03 * tier }, ADD));
    const gg = new THREE.PlaneGeometry(1, 1);
    const gp = new THREE.Mesh(gg, gm);
    gp.rotation.x = -Math.PI / 2;
    gp.position.y = -0.02;
    gp.scale.setScalar(1.9);
    root.add(gp);
    mats.push(rm, rm2, gm);
    geos.push(g1, g2, g3, gg);
    if (tier >= 4) {
      const am = new THREE.SpriteMaterial({ map: B.glowTex(), color: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 });
      mats.push(am);
      const aura = new THREE.Sprite(am);
      aura.position.y = 0.55;
      aura.scale.set(4.2, 4.2, 1);
      aura.renderOrder = -1;
      root.add(aura);
    }
    return { ring, mats, geos };
  }
  // レースと同じ組み立ての姿(高さ1ほど・足もとが原点・前が +x)
  function procObj(sl, side) {
    const THREE = T();
    const fb = MonBuild.proc(monOf(sl), side);
    const root = new THREE.Group(),
      body = new THREE.Group();
    body.add(fb);
    root.add(body);
    fb.updateMatrixWorld(true);
    const box = fb.userData.bbox ? fb.userData.bbox.clone() : new THREE.Box3().setFromObject(fb);
    const ud = fb.userData || {};
    const glow = ud.glow ? ud.glow.clone() : new THREE.Color(side === "opp" ? 0xff5a78 : 0x6cc8ff);
    const f = floor(root, glow, ud.tier || 0);
    root.add(f.ring);
    return {
      root,
      body,
      box,
      fxMats: f.mats,
      fxGeos: f.geos,
      ring: f.ring,
      // climb: 上り下りを決めて動かす(画面に収まる距離を測るとき、いちばん上る姿と下る姿を見るため)
      tick(t, climb) {
        if (!ud.tick) return;
        // 上り下り(羽ばたきの強さ)をゆっくり変える(約12秒で1回り)。頭はそのまま辺りを見回す
        ud.drive = { climb: climb == null ? CLIMB * Math.sin(t * 0.5) : climb, turn: 0, lookY: null, lookP: 0, atk: 0 };
        ud.tick(t);
        body.position.y = ud.lift || 0;
      },
    };
  }
  // 自分で入れた3Dモデル(GLB)。カードの絵と同じ向き(↻・⇅)にして、高さ1・足もとを原点にそろえる
  async function glbObj(id, side) {
    const THREE = T();
    if (!window.GLTFLoader) throw new Error("3Dモデルを読めないページです");
    const g = await MonsterArt.glb({ name: id }, side);
    if (!g) throw new Error("この端末にモデルのファイルがありません");
    const gltf = await new Promise((res, rej) => new window.GLTFLoader().parse(g.buf, "", res, (e) => rej(e || new Error("読み込めませんでした"))));
    const model = gltf.scene,
      tf = g.tf || {};
    model.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        m.side = THREE.DoubleSide;
        if (m.metalness != null) m.metalness = Math.min(m.metalness, 0.35);
        if (m.roughness != null) m.roughness = Math.max(m.roughness, 0.35);
      }
    });
    // 向きはカードの絵を撮ったときと同じ(↻・⇅ と、少し斜め -0.55)。カードのカメラは +z 側から見ていて、
    // ここの最初のカメラは +x から 0.75 回った所なので、その差(π/2 - 0.75)だけ全体を回すと、最初の見え方がカードと同じになる
    const turn = new THREE.Group();
    turn.add(model);
    turn.rotation.set(tf.flip ? Math.PI : 0, (tf.rotY || 0) - 0.55, 0);
    const outer = new THREE.Group();
    outer.add(turn);
    outer.rotation.y = Math.PI / 2 - 0.75;
    const holder = new THREE.Group();
    holder.add(outer);
    holder.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    holder.scale.setScalar(1 / Math.max(size.x, size.y, size.z, 1e-6));
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const root = new THREE.Group(),
      body = new THREE.Group();
    body.add(holder);
    root.add(body);
    const f = floor(root, new THREE.Color(side === "opp" ? 0xff5a78 : 0x6cc8ff), 0);
    root.add(f.ring);
    // モデルに動きが入っていれば、最初の動きをくり返す
    const mixer = gltf.animations && gltf.animations.length ? new THREE.AnimationMixer(model) : null;
    if (mixer) mixer.clipAction(gltf.animations[0]).play();
    let t0 = null;
    return {
      root,
      body,
      box,
      glb: model,
      fxMats: f.mats,
      fxGeos: f.geos,
      ring: f.ring,
      tick(t) {
        if (mixer) mixer.update(t0 == null ? 0 : Math.max(0, Math.min(0.1, t - t0)));
        t0 = t;
        body.position.y = 0.03 + 0.025 * Math.sin(t * 1.6); // 少し浮いて、ゆっくり上下する
      },
    };
  }

  // ---------- カメラ ----------
  // 最初の向き: カードの絵と同じ、ななめ前・少し下から
  function reset() {
    if (!V) return;
    V.yaw = 0.75;
    V.pit = -0.1;
    V.zoom = 1;
    V.idleAt = performance.now() + 1500;
  }
  // ---------- 画面に収まる距離 ----------
  // 体だけを(足もとの光は外して)画面の隅に小さく描き、透明でない所の範囲を読む
  // (形の箱には翼やマントが入っていないので、箱だけで決めると、小さく映ったり、はみ出したりする)。
  // tgt を見るカメラを、遠さ d・最初の見上げる角度で、yaws の向きに置く。tanM: 測るカメラの画角(中心から端までの傾き。縦横同じ)。
  // poses: 姿を進める関数の並び(1つ進めるごとに、すべての向きから描く)。px: 測る絵の大きさ(画面の点の数)
  function shoot(o, tgt, d, tanM, yaws, poses, px) {
    const THREE = T(),
      r = V.renderer,
      gl = r.getContext();
    const pr = r.getPixelRatio(),
      S = Math.floor((px / pr) * pr),
      P = -0.1;
    const cam = new THREE.PerspectiveCamera((2 * Math.atan(tanM) * 180) / Math.PI, 1, d * 0.01, d * 10);
    const buf = new Uint8Array(S * S * 4);
    const xl = yaws.map(() => 1),
      xr = yaws.map(() => -1),
      ys = [];
    let edge = false;
    r.setViewport(0, 0, px / pr, px / pr);
    r.setScissor(0, 0, px / pr, px / pr);
    r.setScissorTest(true);
    for (const pose of poses) {
      pose();
      for (let i = 0; i < yaws.length; i++) {
        cam.position.set(tgt.x + Math.cos(P) * Math.cos(yaws[i]) * d, tgt.y + Math.sin(P) * d, tgt.z + Math.cos(P) * Math.sin(yaws[i]) * d);
        cam.lookAt(tgt);
        r.clear();
        r.render(V.scene, cam);
        gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let t1 = -1,
          b1 = 1;
        for (let y = 0; y < S; y++)
          for (let x = 0; x < S; x++) {
            if (buf[(y * S + x) * 4 + 3] < 8) continue;
            if (x === 0 || y === 0 || x === S - 1 || y === S - 1) edge = true;
            const nx = ((x + 0.5) / S) * 2 - 1,
              ny = ((y + 0.5) / S) * 2 - 1;
            if (nx < xl[i]) xl[i] = nx;
            if (nx > xr[i]) xr[i] = nx;
            if (ny > t1) t1 = ny;
            if (ny < b1) b1 = ny;
          }
        if (t1 >= b1) ys.push([t1, b1]);
      }
    }
    return { xl, xr, ys, edge };
  }
  // 向きごとの左右の範囲から、上から見た体の真ん中のずれ (cx, cz) と、そこから見た左右の広がりのいちばん大きい所 ex を出す。
  // 向きごとの「左右の真ん中」は、ずれを画面の右向き (sin, 0, -cos) に映したもの。向きが半周(または1周)に等しく並んでいれば、
  // 足し合わせて w 倍(半周に4つなら 1/2、1周に8つなら 1/4)すると、ずれが出る。u: 測った絵の端(1)が、見ている所で何 m か
  function spread(yaws, xl, xr, u, w) {
    let cx = 0,
      cz = 0,
      ex = 0;
    yaws.forEach((yaw, i) => {
      if (xl[i] > xr[i]) return;
      const c = ((xl[i] + xr[i]) / 2) * u;
      cx += w * c * Math.sin(yaw);
      cz -= w * c * Math.cos(yaw);
    });
    yaws.forEach((yaw, i) => {
      if (xl[i] > xr[i]) return;
      const n = (cx * Math.sin(yaw) - cz * Math.cos(yaw)) / u;
      ex = Math.max(ex, xr[i] - n, n - xl[i]);
    });
    return { cx, cz, ex };
  }
  // 上下: いちばん上といちばん下の真ん中を中心に(cy)、そこから端までを ey に
  function vspread(ys) {
    const t = Math.max(...ys.map((v) => v[0])),
      b = Math.min(...ys.map((v) => v[1]));
    return { cy: (t + b) / 2, ey: (t - b) / 2 };
  }
  // 画面に収まる距離を、2回に分けて測る。
  // 1回目: 遠くから、半周に4つの向きで、おおよその大きさと真ん中を出す。
  // 2回目: 1回目で決めた「本当に置く遠さ」から測る(近い所ほど大きく映る分も入る)。向きは1周に8つ(正面からは、近い頭が大きく映る)。
  //   姿は、いちばん上る時と下る時のそれぞれで、羽ばたき1回分(2秒)に5つ(上り下りで、首・翼・尾の角度が変わる)。
  // 戻り値: 遠さ d0 で見たときの広がり ex(横)・ey(縦)(縦の画角30°の画面の端を1とした値)と、
  //   見る所のずれ cx・dy・cz(m。ここを回る中心にすると、どの向きでも真ん中に来る)、測った時の画面の縦横比 aspect
  function fitOf(o) {
    const THREE = T(),
      r = V.renderer;
    const ctr = o.box.getCenter(new THREE.Vector3()),
      sz = o.box.getSize(new THREE.Vector3());
    const tanH = Math.tan((15 * Math.PI) / 180),
      aspect = V.cam.aspect;
    const hid = o.root.children.filter((c) => c !== o.body && c.visible);
    hid.forEach((c) => (c.visible = false));
    const vp = r.getViewport(new THREE.Vector4()),
      sc = r.getScissor(new THREE.Vector4()),
      st = r.getScissorTest();
    // 姿を sec 秒ぶん進める(climb: 上り下りを決めるとき)
    let tt = performance.now() / 1000;
    const run = (sec, climb) => () => {
      for (let s = 0; s < sec - 1e-6; s += 0.1) o.tick((tt += 0.1), climb);
    };
    let out = null;
    try {
      // 1回目
      const YA = [0, 1, 2, 3].map((k) => 0.75 + (k * Math.PI) / 4);
      let d0 = (Math.max(sz.x, sz.y, sz.z, 0.2) * 1.2) / tanH,
        a = null;
      for (let tries = 0; tries < 3; tries++) {
        a = shoot(o, ctr, d0, tanH, YA, [run(0.1), run(1)], 128);
        if (!a.edge) break;
        d0 *= 2;
      }
      if (a.ys.length && !a.edge) {
        const uA = tanH * d0,
          hA = spread(YA, a.xl, a.xr, uA, 0.5),
          vA = vspread(a.ys);
        const tgt = new THREE.Vector3(ctr.x + hA.cx, ctr.y + vA.cy * uA, ctr.z + hA.cz);
        out = { d0, ex: hA.ex, ey: vA.ey, cx: hA.cx, dy: vA.cy * uA, cz: hA.cz, aspect };
        // 2回目: 置く遠さ(place と同じ式)から。画角は広めにして、収まるはずの大きさが測る絵の7割ほどに映るようにする
        const dB = Math.max((hA.ex * d0) / (aspect * 0.82), (vA.ey * d0) / 0.76) * 1.05;
        const YB = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => 0.75 + (k * Math.PI) / 4);
        const poses = [];
        for (const c of [-CLIMB, CLIMB]) poses.push(run(1, c), run(0.5, c), run(0.5, c), run(0.5, c), run(0.5, c));
        let tanM = (tanH * Math.max(0.82 * aspect, 0.76)) / 0.7,
          b = null;
        for (let tries = 0; tries < 2; tries++) {
          b = shoot(o, tgt, dB, tanM, YB, poses, 160);
          if (!b.edge) break;
          tanM *= 1.6;
        }
        if (b.ys.length && !b.edge) {
          const uB = tanM * dB,
            hB = spread(YB, b.xl, b.xr, uB, 0.25),
            vB = vspread(b.ys),
            k = tanM / tanH;
          out = { d0: dB, ex: hB.ex * k, ey: vB.ey * k, cx: hA.cx + hB.cx, dy: vA.cy * uA + vB.cy * uB, cz: hA.cz + hB.cz, aspect };
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      r.setViewport(vp);
      r.setScissor(sc);
      r.setScissorTest(st);
      hid.forEach((c) => (c.visible = true));
    }
    return out;
  }
  function place() {
    const THREE = T();
    const o = V.obj,
      cam = V.cam;
    const box = o ? o.box : new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const ctr = box.getCenter(new THREE.Vector3()),
      sz = box.getSize(new THREE.Vector3());
    const f = o && o.fit;
    let d,
      tx = 0,
      ty = 0,
      tz = 0;
    if (f) {
      // 測った広がりを、今の画面に収める: 横は画面の82%まで、縦は(上の名前と下の文をよけて)76%まで
      d = Math.max((f.ex * f.d0) / (cam.aspect * 0.82), (f.ey * f.d0) / 0.76) * 1.05;
      tx = f.cx || 0;
      ty = f.dy;
      tz = f.cz || 0;
    } else {
      // 測れなかったとき: 形の箱から(画面の縦と横の、狭いほうに収める)
      const half = Math.min((cam.fov / 2) * (Math.PI / 180), Math.atan(Math.tan((cam.fov / 2) * (Math.PI / 180)) * cam.aspect));
      d = ((Math.max(sz.x, sz.y, sz.z) * 0.62) / Math.tan(half)) * 0.95;
    }
    d *= V.zoom;
    const cp = Math.cos(V.pit),
      tgt = new THREE.Vector3(ctr.x + tx, ctr.y + ty, ctr.z + tz);
    cam.position.set(tgt.x + cp * Math.cos(V.yaw) * d, tgt.y + Math.sin(V.pit) * d, tgt.z + cp * Math.sin(V.yaw) * d);
    cam.lookAt(tgt);
    cam.near = Math.max(0.01, d * 0.02);
    cam.far = d * 20 + 10;
    cam.updateProjectionMatrix();
  }
  function size() {
    const r = V.el.getBoundingClientRect(),
      w = Math.max(1, Math.round(r.width)),
      h = Math.max(1, Math.round(r.height));
    if (V.w === w && V.h === h) return;
    V.w = w;
    V.h = h;
    V.renderer.setSize(w, h, false);
    V.cam.aspect = w / h;
    V.cam.updateProjectionMatrix();
  }
  function loop(now) {
    if (!V) return;
    V.raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0, (now - V.last) / 1000));
    V.last = now;
    size();
    // さわっていないときは、ゆっくり回る
    if (!V.ptr.size && now > V.idleAt) V.yaw += dt * 0.32;
    const t = now / 1000;
    if (V.obj) {
      // 出したばかりの姿は、動かす前に、画面に収まる距離を測る(隅に小さく描くが、すぐ下で全体を描き直す)。
      // 画面の縦横の形が大きく変わったとき(スマホを横にした等)も測り直す
      const f = V.obj.fit;
      if (f === undefined || (f && Math.abs(Math.log(V.cam.aspect / f.aspect)) > 0.25)) V.obj.fit = fitOf(V.obj);
      V.obj.tick(t);
      if (V.obj.ring) V.obj.ring.rotation.y += dt * 0.4;
    }
    place();
    V.renderer.render(V.scene, V.cam);
  }

  // ---------- さわる ----------
  function bind() {
    const el = V.el,
      cv = el.querySelector(".m3d-cv");
    el.querySelector(".m3d-x").addEventListener("click", close);
    el.querySelector(".m3d-prev").addEventListener("click", () => step(-1));
    el.querySelector(".m3d-next").addEventListener("click", () => step(1));
    V.onKey = (e) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", V.onKey);
    V.onResize = () => V && size();
    window.addEventListener("resize", V.onResize);
    const pinchD = () => {
      const p = [...V.ptr.values()];
      return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
    };
    cv.addEventListener("pointerdown", (e) => {
      cv.setPointerCapture(e.pointerId);
      V.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (V.ptr.size === 2) V.pinch = pinchD();
    });
    cv.addEventListener("pointermove", (e) => {
      const p = V && V.ptr.get(e.pointerId);
      if (!p) return;
      if (V.ptr.size === 1) {
        V.yaw += (e.clientX - p.x) * 0.008;
        V.pit = Math.max(-0.55, Math.min(1.2, V.pit + (e.clientY - p.y) * 0.006));
      }
      p.x = e.clientX;
      p.y = e.clientY;
      if (V.ptr.size === 2) {
        const d = pinchD();
        if (V.pinch > 0 && d > 0) V.zoom = Math.max(0.4, Math.min(2.5, (V.zoom * V.pinch) / d));
        V.pinch = d;
      }
    });
    const up = (e) => {
      if (!V) return;
      V.ptr.delete(e.pointerId);
      V.pinch = 0;
      V.idleAt = performance.now() + 4000; // 手を離してしばらくは止めておく
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        V.zoom = Math.max(0.4, Math.min(2.5, V.zoom * Math.exp(e.deltaY * 0.0012)));
        V.idleAt = performance.now() + 4000;
      },
      { passive: false },
    );
    cv.addEventListener("dblclick", reset);
  }

  return { open, close, can, isOpen: () => !!V, _v: () => V };
})();

if (typeof module !== "undefined") module.exports = MonView;
