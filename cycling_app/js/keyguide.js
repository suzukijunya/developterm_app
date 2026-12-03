// シティデュエル: キーボードで遊ぶとき(マウスの端末)は、画面の大きなボタン(こぐ・ブレーキ・スプリント、レースの ◀ ▶ アイテム)を隠して、
// 小さな「操作のしかた」(キーの絵と短い説明)を画面の下に出す。押しているキーは光る。クリックか H で小さくたためる(端末に覚える)。
// タッチの端末(指で操作)はボタンのまま。最初に画面を指でさわったら、ボタンに戻す。
// 設定の「画面のボタン」で、ボタンを出す・隠すを決められる(端末に覚える。決めていないときは自動)。
const KeyGuide = (() => {
  const LS_BTN = "city_buttons", LS_MIN = "city_keyguide_min";
  const get = (k) => {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  };
  const set = (k, v) => {
    try {
      v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch (e) {}
  };
  let touched = false, el = null, race = false;
  const fine = () => !!(window.matchMedia && window.matchMedia("(pointer: fine)").matches);
  // ボタンを出すか: 利用者が決めていればそれ、なければ「指でさわった」か「マウスがない」ときだけ
  function buttons() {
    const o = get(LS_BTN);
    if (o === "1") return true;
    if (o === "0") return false;
    return touched || !fine();
  }
  // キー → 光らせる札(data-k)
  const CAP = { ArrowLeft: "l", a: "l", A: "l", ArrowRight: "r", d: "r", D: "r", ArrowUp: "p", w: "p", W: "p", " ": "p", ArrowDown: "b", s: "b", S: "b", Shift: "sp", e: "it", E: "it", Enter: "it", x: "dr", X: "dr", c: "dr", C: "dr", h: "h", H: "h", r: "rs", R: "rs", q: "ps", Q: "ps", v: "vw", V: "vw" };
  function css() {
    if (document.getElementById("kg-css")) return;
    const st = document.createElement("style");
    st.id = "kg-css";
    st.textContent = `
.ct-hud.kb .ct-ctrl{display:none!important}
.ct-hud.kb .ct-hand{bottom:calc(74px + env(safe-area-inset-bottom))!important}
.ct-hud.kb .ct-left{bottom:calc(92px + env(safe-area-inset-bottom))!important}
.ct-hud.kb .ct-banner{bottom:calc(150px + env(safe-area-inset-bottom))!important}
@media (min-width:1100px){.ct-hud.kb .ct-left{bottom:calc(12px + env(safe-area-inset-bottom))!important}}
/* 設定の欄が長いときは、左下の速さの表示にかからないよう、欄の中をスクロールにする */
.ct-hud.kb .ct-opts{max-height:calc(100vh - 340px);overflow-y:auto;overscroll-behavior:contain}
.ct-hud.rc-on .kg{left:10px;transform:none}
.kg{left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;align-items:center;gap:4px;padding:6px 8px 6px 10px;background:linear-gradient(180deg,rgba(14,18,28,.72),rgba(6,9,14,.72));border:1px solid rgba(255,255,255,.16);border-radius:12px;box-shadow:0 6px 22px rgba(0,0,0,.35);pointer-events:auto;font-size:.72rem;color:#cfd5df;white-space:nowrap;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);cursor:pointer;user-select:none}
.kg .g{display:flex;align-items:center;gap:3px;padding:0 6px;border-left:1px solid rgba(255,255,255,.1)}
.kg .g:first-of-type{border-left:0}
.kg .g span{margin-left:3px}
.kg kbd{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 5px;box-sizing:border-box;font:700 .72rem/1 system-ui,"Hiragino Sans",sans-serif;color:#fff;background:linear-gradient(180deg,#3a4152,#232834);border:1px solid #59627a;border-bottom-width:3px;border-radius:5px;transition:transform .06s,background .06s,box-shadow .06s}
.kg kbd.on{transform:translateY(2px);border-bottom-width:1px;background:linear-gradient(180deg,#ffb347,#ff7a1f);border-color:#ffd59a;box-shadow:0 0 10px rgba(255,150,40,.8)}
.kg .g.it kbd.on{background:linear-gradient(180deg,#c58bff,#8a4dff);border-color:#e3c8ff;box-shadow:0 0 10px rgba(180,120,255,.8)}
.kg .g.st kbd.on{background:linear-gradient(180deg,#7fe0ff,#2fa8ff);border-color:#c8f1ff;box-shadow:0 0 10px rgba(80,200,255,.8)}
.kg .or{opacity:.55;font-size:.62rem}
.kg .ttl{font-weight:800;color:#ffd23d;letter-spacing:.06em;margin-right:2px}
.kg.min{padding:5px 10px}
.kg.min .g{display:none}
.kg .hint{opacity:.6;font-size:.62rem}
.kg:not(.min) .hint{display:none}
@media (max-width:899px){.kg{font-size:.64rem}.kg kbd{min-width:19px;height:19px}}
`;
    document.head.appendChild(st);
  }
  const K = (k, c) => `<kbd data-k="${c}">${k}</kbd>`;
  function html() {
    return (
      `<b class="ttl">⌨ 操作</b>` +
      (race ? `<div class="g st">${K("←", "l")}${K("→", "r")}<span class="or">/ A D</span><span>左右</span></div>` : "") +
      `<div class="g">${K("↑", "p")}<span class="or">W・Space</span><span>こぐ</span></div>` +
      `<div class="g">${K("↓", "b")}<span class="or">S</span><span>ブレーキ</span></div>` +
      `<div class="g st">${K("Shift", "sp")}<span>スプリント</span></div>` +
      (race ? `<div class="g st">${K("X", "dr")}<span class="or">C</span><span>ドリフト</span></div>` : "") +
      (race ? `<div class="g st">${K("Q", "ps")}<span>持ち方</span><span class="or">下ハン⇄ブラケット</span></div>` : "") +
      (race ? `<div class="g it">${K("E", "it")}<span class="or">Enter</span><span>アイテム</span></div>` : "") +
      (race ? `<div class="g">${K("R", "rs")}<span>コースへ戻る</span><span class="or">長押し: やり直し</span></div>` : "") +
      (race ? `<div class="g">${K("V", "vw")}<span>視点</span></div>` : "") +
      `<div class="g">${K("H", "h")}<span>たたむ</span></div><span class="hint">H で開く</span>`
    );
  }
  function apply() {
    const hud = document.getElementById("ct-hud");
    if (!hud) return;
    const kb = !buttons();
    hud.classList.toggle("kb", kb);
    if (el) el.hidden = !kb;
    const cb = document.getElementById("ct-btns");
    if (cb) cb.checked = !kb;
  }
  function build() {
    const hud = document.getElementById("ct-hud");
    if (!hud) return;
    css();
    race = hud.classList.contains("rc-on");
    if (!el) {
      el = document.createElement("div");
      el.className = "kg";
      el.id = "kg";
      el.title = "クリックか H キーで、たたむ・開く";
      el.addEventListener("click", toggleMin);
      hud.appendChild(el);
    }
    el.innerHTML = html();
    el.classList.toggle("min", get(LS_MIN) === "1");
    apply();
  }
  function toggleMin() {
    if (!el) return;
    const m = !el.classList.contains("min");
    el.classList.toggle("min", m);
    set(LS_MIN, m ? "1" : "0");
  }
  function light(e, on) {
    if (!el) return;
    const c = CAP[e.key];
    if (!c) return;
    for (const k of el.querySelectorAll(`kbd[data-k="${c}"]`)) k.classList.toggle("on", on);
  }
  if (typeof window !== "undefined") {
    const typing = (e) => e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== "checkbox";
    window.addEventListener("keydown", (e) => {
      if (typing(e)) return;
      light(e, true);
      if ((e.key === "h" || e.key === "H") && !e.repeat && el && !el.hidden) toggleMin();
    });
    window.addEventListener("keyup", (e) => light(e, false));
    window.addEventListener("blur", () => el && el.querySelectorAll("kbd.on").forEach((k) => k.classList.remove("on")));
    // 指でさわったら、ボタンに戻す(利用者がボタンを「隠す」に決めていなければ)
    window.addEventListener(
      "touchstart",
      () => {
        if (touched) return;
        touched = true;
        apply();
      },
      { passive: true, capture: true }
    );
    document.addEventListener("DOMContentLoaded", () => {
      const cb = document.getElementById("ct-btns");
      if (cb)
        cb.addEventListener("change", () => {
          set(LS_BTN, cb.checked ? "1" : "0");
          apply();
        });
      // 走り始め(HUD が出たとき)と、レース・モードの切りかえのときに作り直す
      const hud = document.getElementById("ct-hud");
      if (hud && window.MutationObserver)
        new MutationObserver(() => {
          const r = hud.classList.contains("rc-on");
          if (!hud.hidden && (!el || r !== race)) build();
        }).observe(hud, { attributes: true, attributeFilter: ["hidden", "class"] });
      build();
    });
  }
  return { build, apply, buttons };
})();
