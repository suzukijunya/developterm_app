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
  let cv = null, g = null, cvT = null, gT = null, trail = null, hist = [];
  let hidEls = []; // 見出しの間だけかくしている、ほかの表示(pass の avoid)
  const unhide = () => {
    for (const e of hidEls) e.style.visibility = "";
    hidEls = [];
  };
  let nFrame = 0;
  let slow = 1; // 試験用: 演出の時間の進み方(スクリーンショットを順に撮るとき小さくする)
  const reduce = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const chk = (ctx, id, def) => {
    const el = ctx.$ && ctx.$(id);
    return el ? el.checked : def;
  };

  // ---------- 画面の上にかぶせる絵(集中線・ふちの光・見出し) ----------
  // 2枚に分ける: 集中線とふちの光は計器の下(順位表・メーター・地図は読めるまま)、見出しは計器の上(文字が入る高さだけの横長の1枚)。
  // どちらも、演出がない間は外しておく(画面いっぱいの透明な板を、毎コマ重ねない)
  function canvas() {
    if (cv && cv.isConnected && cvT && cvT.isConnected) return cv;
    const hud = document.getElementById("ct-hud");
    if (cv) cv.remove();
    if (cvT) cvT.remove();
    cv = document.createElement("canvas");
    cv.className = "ct-ot-fx";
    cv.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${hud ? -1 : 6};display:none`;
    cvT = document.createElement("canvas");
    cvT.className = "ct-ot-tx";
    cvT.style.cssText = "position:fixed;left:0;top:0;width:100%;height:0;pointer-events:none;z-index:7;display:none";
    (hud || document.body).append(cv, cvT); // 押せない絵なので、ボタンのじゃまはしない
    g = cv.getContext("2d");
    gT = cvT.getContext("2d");
    return cv;
  }
  const show = (el, on) => {
    const d = on ? "" : "none";
    if (el.style.display !== d) el.style.display = d;
  };
  function draw2d(k, ctx) {
    const c = canvas(), dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
    show(c, !!st && !st.clean);
    show(cvT, !!st && !st.quiet);
    if (!st) return void (g.clearRect(0, 0, c.width, c.height), gT.clearRect(0, 0, cvT.width, cvT.height));
    if (c.width !== W || c.height !== H) (c.width = W), (c.height = H);
    g.clearRect(0, 0, W, H);
    // sm: レースでほかの選手を抜いたとき(何度も出る)。前を走る選手と道が見えるように、線は画面のふちだけ・見出しは小さく上へ
    const you = st.side === "you", sm = !!st.small, a = st.t / DUR; // 0→1
    const fade = a < 0.08 ? a / 0.08 : Math.min(1, Math.max(0, 1 - (a - 0.55) / 0.45));
    const cx = W / 2, cy = H * 0.46, R0 = Math.hypot(W, H) * 0.5;
    const col = you ? [120, 210, 255] : [255, 90, 110];
    // 集中線: 真ん中は空けて、ふちから中へ向かう細い線(毎コマ少しずつ形を変えて、流れて見せる)
    if (!st.clean) {
      g.save();
      const n = sm ? 64 : you ? 90 : 50, rIn = sm ? 0.62 : 0.5, rSp = sm ? 0.3 : 0.32;
      for (let i = 0; i < n; i++) {
        const L = st.lines[i];
        const ang = L.a + Math.sin(st.t * 3 + L.ph) * 0.004;
        // 画面の形に合わせただ円の上で考える(1 = 画面の上下左右のふち)。線は外側の半分ほどだけ。
        // 外側が太く、内側がとがったくさび形(白い線のまわりに色をにじませる)
        const r1 = rIn + L.r * rSp + (1 - fade) * 0.3 + Math.sin(st.t * 40 + L.ph * 9) * 0.03;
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
    // 見出しを出さないとき(同じ場所に、レースの大きな文字が出ている。hush): 線とふちの光だけ
    if (st.quiet) return;
    // 見出し: 斜めに滑り込む「OVERTAKE!」と「抜き去った!」、今のリード
    const ta = Math.min(1, st.t / 0.22), ease = 1 - Math.pow(1 - ta, 3);
    const out = a > 0.8 ? (a - 0.8) / 0.2 : 0;
    const fs = Math.min(W * (you ? 0.13 : 0.09), H * 0.11) * (sm ? 0.56 : 1);
    const slide = (1 - ease) * W * 0.6 * (you ? 1 : -1) - out * W * 0.4 * (you ? -1 : 1);
    // 見出しの高さ(画面の高さに対する割合。文字のまん中)。同じ場所にほかの表示(avoid: レースのカーブの知らせ・「区間スプリント」の秒数)が
    // 出ていたら、そのすぐ下へ。見出しの間に あとから出てきた表示にも合わせて、なめらかに下げる(下へだけ。上下に揺れないように)。
    // 下げすぎると前を走る選手にかかるので、下げるのは max まで(ふつう 0.305。カーブの知らせは かくしたくないので、もう少し下まで)。
    // それでも入らない表示は、見出しの間だけかくす(文字どうしを重ねない)。avoid の1つずつは、表示か { el: 表示, max }
    if (st.byT == null) st.byT = sm ? 0.255 : 0.3;
    for (const a of st.avoid || []) {
      const e = a.el || a, lim = a.max || 0.305;
      if (!e.isConnected || e.hidden || hidEls.includes(e)) continue;
      const av = e.getBoundingClientRect();
      if (!(av.height > 0) || av.bottom * dpr <= H * st.byT - fs * 0.62 || av.top * dpr >= H * st.byT + fs * 1.33) continue;
      const need = ((av.bottom + 4) * dpr + fs * 0.62) / H;
      if (need <= lim) st.byT = need;
      else hidEls.push(e), (e.style.visibility = "hidden");
    }
    if (st.byK == null) st.byK = st.byT;
    else st.byK += (st.byT - st.byK) * Math.min(1, Math.max(0, st.t - st.byAt) * 14);
    st.byAt = st.t;
    // 見出しの板は、文字が入る高さだけ(by: 見出しの文字のまん中の高さ)。hb: 見出しの帯の下のはし(CSS の px。レースの小さな知らせを、この下へ)
    const by = H * st.byK, y0 = Math.max(0, Math.floor(by - fs * 0.8)), bh = Math.ceil(fs * 2.5);
    st.hb = (by + fs * 1.4) / dpr;
    if (cvT.width !== W || cvT.height !== bh) (cvT.width = W), (cvT.height = bh);
    const top = (y0 / dpr).toFixed(1) + "px", hh = (bh / dpr).toFixed(1) + "px";
    if (cvT.style.top !== top) cvT.style.top = top;
    if (cvT.style.height !== hh) cvT.style.height = hh;
    const gB = g;
    g = gT;
    g.clearRect(0, 0, W, bh);
    g.save();
    g.globalAlpha = Math.max(0, 1 - out);
    g.translate(cx + slide, by - y0);
    g.transform(1, 0, -0.22, 1, 0, 0); // 斜体
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `900 ${fs.toFixed(0)}px system-ui, "Hiragino Sans", sans-serif`;
    const t1 = you ? "OVERTAKE!" : "PASSED!";
    // 帯(sm: 両はしが消えていく、うすい帯。景色をかくす四角にしない)
    const bw = g.measureText(t1).width + fs * (sm ? 2.6 : 1.2);
    if (sm) {
      const soft = (r, gg, b2, al) => {
        const lg = g.createLinearGradient(-bw / 2, 0, bw / 2, 0);
        lg.addColorStop(0, `rgba(${r},${gg},${b2},0)`);
        lg.addColorStop(0.22, `rgba(${r},${gg},${b2},${al})`);
        lg.addColorStop(0.78, `rgba(${r},${gg},${b2},${al})`);
        lg.addColorStop(1, `rgba(${r},${gg},${b2},0)`);
        return lg;
      };
      g.fillStyle = soft(8, 22, 44, 0.58);
      g.fillRect(-bw / 2, -fs * 0.62, bw, fs * 1.95);
      g.fillStyle = soft(col[0], col[1], col[2], 1);
    } else {
      g.fillStyle = you ? "rgba(8,22,44,0.72)" : "rgba(44,8,16,0.72)";
      g.fillRect(-bw / 2, -fs * 0.62, bw, fs * 1.95);
      g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
    }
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
    g = gB;
  }

  // ---------- 自転車の後ろの風の帯(3D・足し算で光る帯) ----------
  function makeTrail(ctx) {
    const THREE = ctx.THREE;
    const grp = new THREE.Group();
    // 昼の明るい道でも見えるように、足し算ではなく半透明の白っぽい水色(色に透明度を持たせる)
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false });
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
  // 帯は、後ろから見るための形(進む向きにのびる細い筋)。横から見る視点(ジャンプ台で飛ぶ間・ぶつかったときの横からの視点)では
  // 長い帯になって、ほかの選手の顔や車輪の上を横切っていた。カメラの向きが、進む向きから横へそれるほど、うすくして消す
  let fwV = null;
  function viewK(ctx, p) {
    const cam = ctx.camera, tl = Math.hypot(p.tx, p.tz);
    if (!cam || !(tl > 0) || !ctx.THREE) return 1;
    fwV = fwV || new ctx.THREE.Vector3();
    cam.getWorldDirection(fwV);
    const fl = Math.hypot(fwV.x, fwV.z);
    if (fl < 0.2) return 1; // 真上から見下ろす視点は、そのまま
    const u = Math.max(0, Math.min(1, ((fwV.x * p.tx + fwV.z * p.tz) / (fl * tl) - 0.45) / 0.35)); // 向きの差が約37°までは、もとの濃さ。約63°で消える
    return u * u * (3 - 2 * u);
  }
  function updTrail(ctx, p, k) {
    if (!trail || trail.scene !== ctx.scene) trail = makeTrail(ctx);
    const on = !!st && st.side === "you" && !st.lite;
    trail.grp.visible = on;
    if (!on) return;
    k *= viewK(ctx, p);
    const n = Math.min(hist.length, TRAIL_N), cp = ctx.camera ? ctx.camera.position : null;
    const col = [0.45, 0.9, 1.0]; // 明るい道の上でも見える、白みがかった水色
    for (const b of trail.bands) {
      const pos = b.m.geometry.attributes.position.array, c = b.m.geometry.attributes.color.array;
      for (let i = 0; i < TRAIL_N; i++) {
        const q = hist[Math.min(i, n - 1)] || { x: p.x, y: p.y, z: p.z, tx: p.tx, tz: p.tz };
        const nx = -q.tz, nz = q.tx; // 横の向き
        // 細い風の筋: 後ろへ行くほど少し細く・うすくなって、約4mで消える。ゆらゆら波打つ
        // (カメラは自転車のすぐ後ろ(約6m)にある。後ろへ広がる長い帯にすると、カメラの横で白い板になって、道と自分をかくす。
        //  カメラに近いほど大きく見えるので、後ろほど細くして、見た目の太さをそろえる)
        const u = i / (TRAIL_N - 1), wob = Math.sin(u * 9 - st.t * 14 + b.off * 5) * 0.08 * u;
        const ox = nx * (b.off * (1 + u * 0.8) + wob), oz = nz * (b.off * (1 + u * 0.8) + wob);
        const w = b.w * 0.42 * Math.max(0.25, 1 - u * 1.4);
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
        // カメラのそば(2m より近く)では消す。4.5m より先で、もとの濃さ(カメラがもっと近い視点でも、画面をふさがない。js/race.js のダッシュの帯と同じ決まり)
        const near = cp ? Math.min(1, Math.max(0, (Math.hypot(q.x - cp.x, q.z - cp.z) - 2) / 2.5)) : 1;
        const al = (i >= n ? 0 : Math.pow(Math.max(0, 1 - u / 0.42), 1.3) * Math.min(1, u * 25)) * 0.8 * k * near, oc = i * 8;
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
      const a = st.t / DUR, punch = (0.5 - 0.5 * Math.cos(Math.min(1, a * 2.2) * Math.PI * 2)) * (st.lite ? 0.5 : 1); // 広がり始めと戻り終わりも、なめらか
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
    if (!st && hidEls.length) unhide();
    if (st || (cv && cv.dataset.on)) {
      draw2d(k, ctx);
      if (cv) cv.dataset.on = st ? "1" : "";
    }
  }
  // ほかの選手(レース・モードの js/race.js)を抜いたとき: 小さめの見出しと、風の筋・ズーム(モンスターはひるまない)
  // sub: 見出しの下の文。obj: 抜いた相手の3Dの物(カメラを傾ける向き)。avoid: 見出しと同じ場所に出る、ほかの表示(1つか配列。重ねない)
  function pass(sub, obj, ctx, avoid) {
    const s = ctx.sim;
    if (!s || st) return;
    if (s.speedX >= 5 || reduce()) return ctx.banner && ctx.banner(sub, 1.4);
    const R = Math.random;
    st = { side: "you", t: 0, lite: false, small: true, sub, avoid: [].concat(avoid || []).filter((a) => a && (a.el || a.nodeType)), clean: chk(ctx, "ct-clean", false), roll: 0, mons: [], lines: Array.from({ length: 90 }, () => ({ a: R() * Math.PI * 2, r: R(), w: 1 + R() * 3, al: 0.35 + R() * 0.45, c: R() < 0.4, ph: R() * 6 })) };
    const p = hist[0];
    if (p && obj) st.roll = (obj.position.x - p.x) * -p.tz + (obj.position.z - p.z) * p.tx >= 0 ? 0.6 : -0.6;
    if (ctx.sfx) ctx.sfx("whoosh", 0, st.roll > 0 ? -1 : 1), ctx.sfx("sweep", 0.12);
  }
  // 見出しの文字だけ消す(線・ふちの光・風の帯・ズームは続ける)。同じ場所に、ほかの大きな文字を出すときに呼ぶ(js/race.js の shout。文字どうしを重ねない)
  function hush() {
    if (!st) return;
    st.quiet = true;
    unhide();
  }
  // 試しに鳴らす(開発用): Overtake.test("you")
  function test(side, ctx) {
    fire(side || "you", ctx);
  }
  return { frame, test, pass, hush, active: () => !!st, head: () => !!st && !st.quiet, headBottom: () => (st && !st.quiet && st.hb) || 0, slow: (k) => (slow = k), seek: (t) => st && (st.t = t), dbg: () => ({ behind: arm.behind, ahead: arm.ahead, prevGap: arm.prevGap, h: hist.length, n: nFrame }) };
})();

if (typeof module !== "undefined") module.exports = Overtake;
