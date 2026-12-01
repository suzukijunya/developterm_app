// シティ・デュエルの「抜き去り」演出。
// 自分がライバルを後ろから抜いたとき: 画面のふちに集中線とズーム、自転車の後ろに風の帯(3D)、カメラを少し揺らす、
// 「OVERTAKE! 抜き去った!」の見出しと今のリード(m)、ライバルのモンスターがひるむ、風切り音とひとこと。
// ライバルに抜き返されたときは、小さめの演出とライバルの挑発。
// city.js からは Overtake.frame(real, p, ctx) を毎コマ(カメラを決めたあと・描く前)に呼ぶだけ。
// ctx は { sim, scene, camera, me, rival, renderer, THREE, banner(text,sec), say([文,側,演技]), sfx(name,delay,arg), $ } (ゲッターでよい)

const Overtake = (() => {
  const DUR = 1.8; // 演出の長さ(秒・実時間)
  const COOL = 20; // 同じ向きの抜き去りは、走行時間で20秒あける
  const ARM = 3; // 抜く前に、3m以上うしろにいたことがあるときだけ(並走でちらつかない)
  const TRAIL_N = 48; // 風の帯の点の数
  let st = null; // 今の演出 { side:"you"/"opp", t, roll, flinch:[obj], ... }
  let arm = { behind: false, ahead: false, lastYou: -1e9, lastOpp: -1e9, ride: null, prevGap: null };
  let cv = null, g = null, trail = null, hist = [];
  let nFrame = 0;
  let slow = 1; // 試験用: 演出の時間の進み方(スクリーンショットを順に撮るとき小さくする)
  const reduce = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const chk = (ctx, id, def) => {
    const el = ctx.$ && ctx.$(id);
    return el ? el.checked : def;
  };

  // ---------- 画面の上にかぶせる絵(集中線・ふちの光・見出し) ----------
  function canvas() {
    if (cv && cv.isConnected) return cv;
    cv = document.createElement("canvas");
    cv.className = "ct-ot-fx";
    cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:7";
    (document.getElementById("ct-hud") || document.body).appendChild(cv); // 押せない絵なので、ボタンのじゃまはしない
    g = cv.getContext("2d");
    return cv;
  }
  function draw2d(k, ctx) {
    const c = canvas(), dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
    if (c.width !== W || c.height !== H) (c.width = W), (c.height = H);
    g.clearRect(0, 0, W, H);
    if (!st) return;
    const you = st.side === "you", a = st.t / DUR; // 0→1
    const fade = a < 0.08 ? a / 0.08 : Math.min(1, Math.max(0, 1 - (a - 0.55) / 0.45));
    const cx = W / 2, cy = H * 0.46, R0 = Math.hypot(W, H) * 0.5;
    const col = you ? [120, 210, 255] : [255, 90, 110];
    // 集中線: 真ん中は空けて、ふちから中へ向かう細い線(毎コマ少しずつ形を変えて、流れて見せる)
    if (!st.clean) {
      g.save();
            const n = you ? 90 : 50;
      for (let i = 0; i < n; i++) {
        const L = st.lines[i];
        const ang = L.a + Math.sin(st.t * 3 + L.ph) * 0.004;
        // 画面の形に合わせただ円の上で考える(1 = 画面の上下左右のふち)。線は外側の半分ほどだけ。
        // 外側が太く、内側がとがったくさび形(白い線のまわりに色をにじませる)
        const r1 = 0.5 + L.r * 0.32 + (1 - fade) * 0.3 + Math.sin(st.t * 40 + L.ph * 9) * 0.03;
        const ux = Math.cos(ang), uy = Math.sin(ang), ex = W * 0.5, ey = H * 0.5;
        const x1 = cx + ux * ex * r1, y1 = cy + uy * ey * r1, x2 = cx + ux * ex * 1.6, y2 = cy + uy * ey * 1.6;
        const hw = L.w * dpr * (0.6 + 0.8 * fade); // 外側の半分の太さ
        g.fillStyle = L.c ? `rgba(${col[0]},${col[1]},${col[2]},${(L.al * fade).toFixed(3)})` : `rgba(255,255,255,${(L.al * fade).toFixed(3)})`;
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x2 - uy * hw * 2, y2 + ux * hw * 2);
        g.lineTo(x2 + uy * hw * 2, y2 - ux * hw * 2);
        g.closePath();
        g.fill();
      }
      // ふちの光(動きのぶれのように、外側ほど白く明るい)
      const gr = g.createRadialGradient(cx, cy, R0 * 0.55, cx, cy, R0 * 1.05);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},${(0.32 * fade).toFixed(3)})`);
      g.fillStyle = gr;
      g.fillRect(0, 0, W, H);
      g.restore();
    }
    // 見出し: 斜めに滑り込む「OVERTAKE!」と「抜き去った!」、今のリード
    const ta = Math.min(1, st.t / 0.22), ease = 1 - Math.pow(1 - ta, 3);
    const out = a > 0.8 ? (a - 0.8) / 0.2 : 0;
    const fs = Math.min(W * (you ? 0.13 : 0.09), H * 0.11) * (st.small ? 0.7 : 1);
    const slide = (1 - ease) * W * 0.6 * (you ? 1 : -1) - out * W * 0.4 * (you ? -1 : 1);
    g.save();
    g.globalAlpha = Math.max(0, 1 - out);
    g.translate(cx + slide, H * 0.3);
    g.transform(1, 0, -0.22, 1, 0, 0); // 斜体
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `900 ${fs.toFixed(0)}px system-ui, "Hiragino Sans", sans-serif`;
    const t1 = you ? "OVERTAKE!" : "PASSED!";
    // 帯
    const bw = g.measureText(t1).width + fs * 1.2;
    g.fillStyle = you ? "rgba(8,22,44,0.72)" : "rgba(44,8,16,0.72)";
    g.fillRect(-bw / 2, -fs * 0.62, bw, fs * 1.95);
    g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
    g.fillRect(-bw / 2, -fs * 0.62, bw, fs * 0.08);
    g.fillRect(-bw / 2, fs * 1.25, bw, fs * 0.08);
    g.lineWidth = fs * 0.09;
    g.strokeStyle = you ? "#05213f" : "#3f0512";
    g.strokeText(t1, 0, 0);
    const tg = g.createLinearGradient(0, -fs * 0.5, 0, fs * 0.5);
    tg.addColorStop(0, "#fff");
    tg.addColorStop(1, you ? "#ffd23d" : "#ff8a9a");
    g.fillStyle = tg;
    g.fillText(t1, 0, 0);
    const gap = ctx.sim ? ctx.sim.along - ctx.sim.rAlong : 0;
    const sub = st.sub || (you ? "抜き去った!  " : "抜き返された…  ") + (Math.round(gap) >= 0 ? `リード +${Math.max(0, Math.round(gap))} m` : `ビハインド ${Math.round(gap)} m`);
    g.font = `800 ${(fs * 0.36).toFixed(0)}px system-ui, "Hiragino Sans", sans-serif`;
    g.lineWidth = fs * 0.05;
    g.strokeText(sub, 0, fs * 0.85);
    g.fillStyle = "#fff";
    g.fillText(sub, 0, fs * 0.85);
    g.restore();
  }

  // ---------- 自転車の後ろの風の帯(3D・足し算で光る帯) ----------
  function makeTrail(ctx) {
    const THREE = ctx.THREE;
    const grp = new THREE.Group();
    // 昼の明るい道でも見えるように、足し算ではなく半透明の白っぽい水色(色に透明度を持たせる)
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const bands = [];
    // 左右の肩の高さ・足もとの左右・背中の上の5本
    for (const [off, h, w] of [[-0.5, 1.1, 0.2], [0.5, 1.1, 0.2], [-0.35, 0.4, 0.16], [0.35, 0.4, 0.16], [0, 1.45, 0.14]]) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3));
      geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 4), 4));
      const idx = [];
      for (let i = 0; i < TRAIL_N - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = 5;
      grp.add(m);
      bands.push({ m, off, h, w });
    }
    grp.visible = false;
    ctx.scene.add(grp);
    return { grp, bands, mat, scene: ctx.scene };
  }
  function updTrail(ctx, p, k) {
    if (!trail || trail.scene !== ctx.scene) trail = makeTrail(ctx);
    const on = !!st && st.side === "you" && !st.lite;
    trail.grp.visible = on;
    if (!on) return;
    const n = Math.min(hist.length, TRAIL_N);
    const col = [0.45, 0.9, 1.0]; // 明るい道の上でも見える、白みがかった水色(昼でも見えるよう帯を太く・濃くした)
    for (const b of trail.bands) {
      const pos = b.m.geometry.attributes.position.array, c = b.m.geometry.attributes.color.array;
      for (let i = 0; i < TRAIL_N; i++) {
        const q = hist[Math.min(i, n - 1)] || { x: p.x, y: p.y, z: p.z, tx: p.tx, tz: p.tz };
        const nx = -q.tz, nz = q.tx; // 横の向き
        // 先頭(自転車の位置)は細く、後ろへ広がって薄れる。ゆらゆら波打つ
        const u = i / (TRAIL_N - 1), wob = Math.sin(u * 9 - st.t * 14 + b.off * 5) * 0.08 * u;
        const ox = nx * (b.off * (1 + u * 0.8) + wob), oz = nz * (b.off * (1 + u * 0.8) + wob);
        const w = b.w * (0.5 + u * 3);
        const y = q.y + b.h + Math.sin(u * 6 + st.t * 10) * 0.05 * u;
        // 帯の幅は、外向きに斜め上へ(後ろ上のカメラから面が見える。真上に立てると真横からしか見えない)
        const sg = b.off < 0 ? -1 : b.off > 0 ? 1 : 0, wx = nx * sg * 0.8 * w, wz = nz * sg * 0.8 * w, wy = (sg ? 0.6 : 0.15) * w;
        const ex = sg ? wx : nx * w, ez = sg ? wz : nz * w;
        const o = i * 6;
        pos[o] = q.x + ox - ex;
        pos[o + 1] = y - wy;
        pos[o + 2] = q.z + oz - ez;
        pos[o + 3] = q.x + ox + ex;
        pos[o + 4] = y + wy;
        pos[o + 5] = q.z + oz + ez;
        const al = (i >= n ? 0 : (1 - u * 0.55) * Math.min(1, u * 25)) * k, oc = i * 8;
        for (let j = 0; j < 2; j++) (c[oc + j * 4] = col[0]), (c[oc + j * 4 + 1] = col[1]), (c[oc + j * 4 + 2] = col[2]), (c[oc + j * 4 + 3] = al);
      }
      b.m.geometry.attributes.position.needsUpdate = true;
      b.m.geometry.attributes.color.needsUpdate = true;
    }
  }

  // ---------- ライバルのモンスター(足もとの赤い輪で見分ける) ----------
  function rivalMons(ctx) {
    const out = [];
    for (const o of ctx.scene.children) {
      const ring = o.children && o.children.find((c) => c.geometry && c.geometry.type === "RingGeometry" && c.material && c.material.color && c.material.color.getHex() === 0xff5a78);
      if (ring) out.push({ o, ring });
    }
    return out;
  }

  // ---------- 始める ----------
  function fire(side, ctx) {
    const s = ctx.sim, fast = s.speedX >= 5;
    const gap = s.along - s.rAlong;
    if (fast || reduce()) {
      // 早送りでは文だけ
      if (ctx.banner) ctx.banner(side === "you" ? `抜き去った! リード +${Math.max(0, gap).toFixed(0)}m` : `抜き返された… ${gap.toFixed(0)}m`, 1.8);
      return;
    }
    const R = Math.random;
    st = {
      side,
      t: 0,
      lite: side !== "you",
      clean: chk(ctx, "ct-clean", false),
      roll: 0,
      lines: Array.from({ length: 90 }, () => ({ a: R() * Math.PI * 2, r: R(), w: 1 + R() * 3, al: 0.35 + R() * 0.45, c: R() < 0.4, ph: R() * 6 })),
      mons: side === "you" && chk(ctx, "ct-board", true) ? rivalMons(ctx) : [],
    };
    // ライバルがいる側へ少しカメラを傾ける
    const p = hist[0];
    if (p && ctx.rival) {
      const rp = ctx.rival.g.position;
      const sd = (rp.x - p.x) * -p.tz + (rp.z - p.z) * p.tx; // 正 = ライバルが左
      st.roll = sd >= 0 ? 1 : -1;
    }
    if (ctx.sfx) {
      if (side === "you") ctx.sfx("whoosh", 0, st.roll > 0 ? -1 : 1), ctx.sfx("sweep", 0.12), ctx.sfx("stab", 0.18);
      else ctx.sfx("whoosh", 0, st.roll > 0 ? 1 : -1);
    }
    if (ctx.say && typeof DuelLines !== "undefined") ctx.say(side === "you" ? DuelLines.overtake() : DuelLines.overtaken());
  }

  // ---------- 毎コマ ----------
  function frame(real, p, ctx) {
    const s = ctx.sim;
    nFrame++;
    if (!s || !p) return;
    if (arm.ride !== s) (arm = { behind: false, ahead: false, lastYou: -1e9, lastOpp: -1e9, ride: s, prevGap: null }), (hist = []), (st = null);
    // 通った所を覚える(0.2mごと・約10m。風の帯の形になる)
    // hist[0] はいつも今の位置。hist[1] から0.2m離れたら、新しい点を足す
    const h1 = hist[1];
    if (!hist.length || !h1 || Math.hypot(p.x - h1.x, p.z - h1.z) > 0.2) {
      hist.unshift({ x: p.x, y: p.y, z: p.z, tx: p.tx, tz: p.tz });
      if (hist.length > TRAIL_N) hist.length = TRAIL_N;
    } else Object.assign(hist[0], { x: p.x, y: p.y, z: p.z, tx: p.tx, tz: p.tz });
    // 抜いたかどうか
    const gap = s.along - s.rAlong;
    // レース・モードでは、ライバルもほかの選手の一人(抜いた・抜かれたは js/race.js が知らせる)。デュエルの抜き去り演出は出さない
    const live = !s.paused && !s.done && s.t > 3 && s.rAlong > 0 && !(typeof Race !== "undefined" && Race.on());
    if (live && arm.prevGap != null && Math.abs(gap - arm.prevGap) < 40) {
      if (gap <= -ARM) arm.behind = true;
      if (gap >= ARM) arm.ahead = true;
      if (arm.behind && gap > 0.3 && arm.prevGap <= 0.3) {
        arm.behind = false;
        if (s.t - arm.lastYou > COOL) (arm.lastYou = s.t), fire("you", ctx);
      } else if (arm.ahead && gap < -0.3 && arm.prevGap >= -0.3) {
        arm.ahead = false;
        if (s.t - arm.lastOpp > COOL) (arm.lastOpp = s.t), fire("opp", ctx);
      }
    }
    arm.prevGap = gap;
    if (st) {
      st.t += real * slow;
      if (st.t >= DUR) {
        for (const m of st.mons) (m.o.rotation.x = 0), (m.o.rotation.z = 0), (m.ring.material.opacity = 0.7);
        st = null;
      }
    }
    const k = st ? Math.min(1, st.t / 0.1) * Math.max(0, 1 - Math.max(0, st.t - DUR * 0.5) / (DUR * 0.5)) : 0;
    updTrail(ctx, p, k);
    // カメラ: 視野をぐっと広げてから戻す(ズームのパンチ)。少しだけ傾ける
    const cam = ctx.camera, el = ctx.renderer && ctx.renderer.domElement;
    if (st && cam) {
      const a = st.t / DUR, punch = Math.sin(Math.min(1, a * 2.2) * Math.PI) * (st.lite ? 0.5 : 1);
      cam.fov += punch * 9;
      cam.updateProjectionMatrix();
      cam.rotateZ(st.roll * punch * (st.lite ? 0.02 : 0.045));
      if (el && !st.clean) el.style.transform = `scale(${(1 + punch * 0.035).toFixed(4)})`;
      // ライバルのモンスターがひるむ(のけぞって、がたがた震える)。輪も暗くする
      for (const m of st.mons) {
        const f = Math.max(0, 1 - a * 1.4);
        m.o.rotation.x = Math.sin(st.t * 38) * 0.06 * f;
        m.o.rotation.z = -0.28 * f * st.roll;
        if (m.ring.material.opacity != null) m.ring.material.opacity = 0.7 * (1 - 0.75 * f);
      }
    } else if (el && el.style.transform) el.style.transform = "";
    if (st || (cv && cv.dataset.on)) {
      draw2d(k, ctx);
      if (cv) cv.dataset.on = st ? "1" : "";
    }
  }
  // ほかの選手(レース・モードの js/race.js)を抜いたとき: 少し小さめの見出しと、風の帯・ズーム(モンスターはひるまない)
  // sub: 見出しの下の文。obj: 抜いた相手の3Dの物(カメラを傾ける向き)
  function pass(sub, obj, ctx) {
    const s = ctx.sim;
    if (!s || st) return;
    if (s.speedX >= 5 || reduce()) return ctx.banner && ctx.banner(sub, 1.4);
    const R = Math.random;
    st = { side: "you", t: 0, lite: false, small: true, sub, clean: chk(ctx, "ct-clean", false), roll: 0, mons: [], lines: Array.from({ length: 90 }, () => ({ a: R() * Math.PI * 2, r: R(), w: 1 + R() * 3, al: 0.35 + R() * 0.45, c: R() < 0.4, ph: R() * 6 })) };
    const p = hist[0];
    if (p && obj) st.roll = (obj.position.x - p.x) * -p.tz + (obj.position.z - p.z) * p.tx >= 0 ? 0.6 : -0.6;
    if (ctx.sfx) ctx.sfx("whoosh", 0, st.roll > 0 ? -1 : 1), ctx.sfx("sweep", 0.12);
  }
  // 試しに鳴らす(開発用): Overtake.test("you")
  function test(side, ctx) {
    fire(side || "you", ctx);
  }
  return { frame, test, pass, active: () => !!st, slow: (k) => (slow = k), seek: (t) => st && (st.t = t), dbg: () => ({ behind: arm.behind, ahead: arm.ahead, prevGap: arm.prevGap, h: hist.length, n: nFrame }) };
})();

if (typeof module !== "undefined") module.exports = Overtake;
