// アイテムと計器の絵(全部このアプリのオリジナル。SVG)
(() => {
  const KT = (window.KT ||= {});
  const O = 'stroke="#0a0d18" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"'; // ふちどり
  const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <linearGradient id="kg-gel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd84a"/><stop offset=".5" stop-color="#ff7a2c"/><stop offset="1" stop-color="#f0246e"/></linearGradient>
  <linearGradient id="kg-bot" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1e8fe0"/><stop offset=".35" stop-color="#a5efff"/><stop offset=".6" stop-color="#37b8f5"/><stop offset="1" stop-color="#0f5fb0"/></linearGradient>
  <linearGradient id="kg-cone" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff9a4a"/><stop offset=".45" stop-color="#ff6a1e"/><stop offset="1" stop-color="#c93a08"/></linearGradient>
  <linearGradient id="kg-imo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b5488e"/><stop offset=".6" stop-color="#7a2560"/><stop offset="1" stop-color="#4a1440"/></linearGradient>
  <linearGradient id="kg-imo2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff2a0"/><stop offset="1" stop-color="#ffb21e"/></linearGradient>
  <linearGradient id="kg-brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6c8"/><stop offset=".4" stop-color="#f2c04a"/><stop offset="1" stop-color="#9a6410"/></linearGradient>
  <radialGradient id="kg-bub" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#b8f4ff" stop-opacity=".75"/><stop offset=".72" stop-color="#b48cff" stop-opacity=".7"/><stop offset="1" stop-color="#ff7ad0"/></radialGradient>
  <linearGradient id="kg-rain" x1="0" y1="0" x2="1" y2=".3"><stop offset="0" stop-color="#ff4d6a"/><stop offset=".25" stop-color="#ffc23a"/><stop offset=".5" stop-color="#58e07a"/><stop offset=".75" stop-color="#3ab8ff"/><stop offset="1" stop-color="#b45aff"/></linearGradient>
  <linearGradient id="kg-train" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eafffb"/><stop offset=".5" stop-color="#4be8d8"/><stop offset="1" stop-color="#0c7f86"/></linearGradient>
  <linearGradient id="kg-wind" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#d8f4ff"/><stop offset="1" stop-color="#7a9cff"/></linearGradient>
  <linearGradient id="kg-ice" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#8fe6ff"/><stop offset="1" stop-color="#2a78ff"/></linearGradient>
  <radialGradient id="kg-coin" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#fff7c4"/><stop offset=".45" stop-color="#ffcf3a"/><stop offset="1" stop-color="#b87408"/></radialGradient>
  </defs></svg>`;
  const gel = (x, y, s, r) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M-9 -17 L9 -17 L12 15 Q12 20 7 20 L-7 20 Q-12 20 -12 15 Z" fill="url(#kg-gel)" ${O}/><path d="M-5 -24 L5 -24 L6 -17 L-6 -17 Z" fill="#f4f7ff" ${O}/><path d="M3 -11 L-6 4 L0 4 L-3 15 L7 -1 L1 -1 Z" fill="#fffbe0"/><path d="M-9 -13 L-10 13" stroke="#fff" stroke-opacity=".55" stroke-width="2.4" stroke-linecap="round"/></g>`;
  const bottle = (x, y, s, r) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M-10 -12 Q-10 -15 -6 -15 L6 -15 Q10 -15 10 -12 L9 -4 Q8 0 9 4 L10 18 Q10 22 6 22 L-6 22 Q-10 22 -10 18 L-9 4 Q-8 0 -9 -4 Z" fill="url(#kg-bot)" ${O}/><path d="M-8 -15 L-6 -20 L6 -20 L8 -15 Z" fill="#20263a" ${O}/><path d="M-3.5 -26 L3.5 -26 L3.5 -20 L-3.5 -20 Z" fill="#ff4d8d" ${O}/><path d="M-9.4 7 L9.4 7 L9.8 14 L-9.8 14 Z" fill="#fff" fill-opacity=".9"/><path d="M-5 -11 L-5.5 18" stroke="#fff" stroke-opacity=".7" stroke-width="2.4" stroke-linecap="round"/></g>`;
  const cone = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-20 16 L20 16 L22 22 L-22 22 Z" fill="#d9480c" ${O}/><path d="M-4 -22 L4 -22 L14 16 L-14 16 Z" fill="url(#kg-cone)" ${O}/><path d="M-6.6 -11 L6.6 -11 L9.2 -1 L-9.2 -1 Z" fill="#fff"/><path d="M-11.3 7 L11.3 7 L13 13 L-13 13 Z" fill="#fff"/></g>`;
  const coin = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><circle r="17" fill="url(#kg-coin)" ${O}/><circle r="11.6" fill="none" stroke="#a86a06" stroke-width="2"/><path d="M0 -8.5 L2.4 -2.8 L8.4 -2.6 L3.7 1.2 L5.3 7.1 L0 3.8 L-5.3 7.1 L-3.7 1.2 L-8.4 -2.6 L-2.4 -2.8 Z" fill="#fff8d0" stroke="#a86a06" stroke-width="1.2"/></g>`;
  const S = (b) => `<svg viewBox="0 0 64 64" aria-hidden="true">${b}</svg>`;
  const IC = {
    1: S(gel(32, 33, 1.12, 12)),
    2: S(gel(17, 36, 0.78, -14) + gel(47, 36, 0.78, 14) + gel(32, 32, 0.9, 0)),
    3: S(bottle(32, 33, 1.06, 24)),
    4: S(bottle(16, 36, 0.76, -18) + bottle(48, 36, 0.76, 18) + bottle(32, 33, 0.88, 0)),
    // ねずみ花火: うずまきと火花
    5: S(`<g ${O.replace("2.6", "2.2")}><path d="M32 4 L35 15 L43 7 L42 18 L54 14 L47 24 L60 27 L48 32 L60 38 L47 40 L53 51 L42 46 L42 58 L34 49 L29 61 L25 49 L15 56 L17 45 L5 46 L14 37 L3 31 L15 28 L7 17 L19 20 L18 8 L27 16 Z" fill="#ffb52a"/></g><circle cx="32" cy="32" r="16.5" fill="#e0263c" ${O}/><path d="M32 32 m0 -1.5 a4 4 0 1 1 -4 4 a7.6 7.6 0 1 0 7.6 -8.6 a11.4 11.4 0 1 0 8.6 11" fill="none" stroke="#ffe9b0" stroke-width="3" stroke-linecap="round"/>`),
    6: S(cone(32, 33, 1.12)),
    7: S(cone(16, 38, 0.72) + cone(48, 38, 0.72) + cone(32, 31, 0.86)),
    // 焼きいも: 半分に割れて、湯気
    8: S(`<path d="M17 15 q-5 -4.5 0 -9 M30 11 q-5 -4.5 0 -9 M43 14 q-5 -4.5 0 -9" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="3.2" stroke-linecap="round"/><path d="M3 47 Q7 26 30 21 Q38 19 44 21 L40 27 L47 31 L42 37 L48 41 Q36 56 20 56 Q6 56 3 47 Z" fill="url(#kg-imo)" ${O}/><path d="M44 21 Q56 18 60 27 Q62 36 48 41 L42 37 L47 31 L40 27 Z" fill="url(#kg-imo2)" ${O}/><path d="M12 42 Q17 32 29 28" fill="none" stroke="#f0a8d8" stroke-opacity=".8" stroke-width="3" stroke-linecap="round"/><path d="M20 48 l5 -1 M31 45 l4 -2 M16 38 l2 -2" stroke="#3a0e30" stroke-width="2.4" stroke-linecap="round"/><path d="M50 27 L55 26 M52 34 L56 32" stroke="#fff" stroke-opacity=".9" stroke-width="2.4" stroke-linecap="round"/>`),
    // ベル
    9: S(`<path d="M9 40 Q9 15 32 15 Q55 15 55 40 Z" fill="url(#kg-brass)" ${O}/><path d="M6 40 L58 40 L58 45 L6 45 Z" fill="#c98a1c" ${O}/><path d="M26 45 L38 45 L38 54 L26 54 Z" fill="#2a3148" ${O}/><circle cx="32" cy="13" r="4.4" fill="#fff2b8" ${O}/><path d="M45 47 L57 55" stroke="#2a3148" stroke-width="6" stroke-linecap="round"/><path d="M17 33 Q19 22 29 20" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="3.4" stroke-linecap="round"/><path d="M3 24 Q1 18 4 12 M61 24 Q63 18 60 12" fill="none" stroke="#ffe28a" stroke-width="3" stroke-linecap="round"/>`),
    // シャボン爆弾
    10: S(`<circle cx="32" cy="34" r="23" fill="url(#kg-bub)" ${O}/><path d="M18 27 Q21 18 30 16" fill="none" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/><circle cx="46" cy="45" r="3.4" fill="#fff" fill-opacity=".9"/><path d="M32 24 L35.2 31 L43 31.6 L37 36.6 L39 44.4 L32 40 L25 44.4 L27 36.6 L21 31.6 L28.8 31 Z" fill="#ff3d8b" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/><path d="M43 12 Q47 4 55 6" fill="none" stroke="#ffe28a" stroke-width="3" stroke-linecap="round"/><circle cx="56" cy="7" r="3.2" fill="#ff9a2a"/>`),
    // 虹のヘルメット
    11: S(`<path d="M6 40 Q5 14 31 13 Q56 12 59 38 Q59 44 52 44 L12 45 Q6 45 6 40 Z" fill="url(#kg-rain)" ${O}/><path d="M15 34 Q18 22 27 19 L31 25 Q24 28 22 36 Z M34 19 Q43 20 48 27 L43 32 Q38 27 34 26 Z M50 30 Q53 34 53 38 L46 38 L46 34 Z" fill="#10142a"/><path d="M14 45 Q20 58 32 58 Q28 50 27 45" fill="none" stroke="#10142a" stroke-width="3.4" stroke-linecap="round"/><path d="M11 30 Q14 20 23 16" fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="3" stroke-linecap="round"/><path d="M53 4 L55 9 L60 11 L55 13 L53 18 L51 13 L46 11 L51 9 Z M8 6 L9.4 9.6 L13 11 L9.4 12.4 L8 16 L6.6 12.4 L3 11 L6.6 9.6 Z" fill="#fff"/>`),
    // アシスト列車
    12: S(`<path d="M13 20 Q13 7 32 7 Q51 7 51 20 L53 44 Q53 50 47 50 L17 50 Q11 50 11 44 Z" fill="url(#kg-train)" ${O}/><path d="M18 20 Q18 14 32 14 Q46 14 46 20 L47 31 L17 31 Z" fill="#0c1b34" ${O}/><path d="M21 28 L27 17 M29 28 L33 19" stroke="#6ff" stroke-opacity=".8" stroke-width="2.6" stroke-linecap="round"/><circle cx="19" cy="41" r="4.2" fill="#fffbe0" ${O}/><circle cx="45" cy="41" r="4.2" fill="#fffbe0" ${O}/><path d="M27 41 L37 41" stroke="#0a3a40" stroke-width="3.4" stroke-linecap="round"/><path d="M18 51 L10 61 M46 51 L54 61 M20 57 L44 57" stroke="#4be8d8" stroke-width="3" stroke-linecap="round"/>`),
    // 大むかい風
    13: S(`<g fill="none" stroke-linecap="round" stroke="#0a0d18" stroke-width="10.5"><path d="M5 25 L40 25 a8.5 8.5 0 1 0 -8.5 -8.5"/><path d="M9 36 L51 36 a8.5 8.5 0 1 1 -8.5 9"/><path d="M5 47 L27 47 a6.5 6.5 0 1 1 -6.5 6.5"/></g><g fill="none" stroke-linecap="round" stroke="url(#kg-wind)" stroke-width="6"><path d="M5 25 L40 25 a8.5 8.5 0 1 0 -8.5 -8.5"/><path d="M9 36 L51 36 a8.5 8.5 0 1 1 -8.5 9"/><path d="M5 47 L27 47.01 a6.5 6.5 0 1 1 -6.5 6.5"/></g>`),
    // 氷のほうき星
    14: S(`<path d="M61 4 Q36 8 21 25 L38 43 Q55 28 61 4 Z" fill="#7ad4ff" fill-opacity=".55" stroke="#0a0d18" stroke-width="2.2" stroke-linejoin="round"/><path d="M56 9 Q40 16 30 28 M58 14 Q48 28 38 36" stroke="#fff" stroke-opacity=".9" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M24 22 L38 29 L42 43 L30 57 L13 56 L5 42 L10 27 Z" fill="url(#kg-ice)" ${O}/><path d="M24 22 L23 38 L42 43 M23 38 L13 56 M23 38 L5 42 M23 38 L30 57" stroke="#fff" stroke-opacity=".85" stroke-width="2" fill="none" stroke-linejoin="round"/>`),
    15: S(coin(20, 40, 0.86) + coin(45, 40, 0.86) + coin(32, 24, 0.96)),
  };
  KT.ICONS = {
    defs: DEFS, items: IC, coin: S(coin(32, 32, 1.5)),
    names: ["", "エナジージェル", "ジェル ×3", "ボトル", "ボトル ×3", "ねずみ花火", "コーン", "コーン ×3", "焼きいも", "ベル", "シャボン爆弾", "虹のヘルメット", "アシスト列車", "大むかい風", "氷のほうき星", "コイン"],
    // はじめて取ったときの説明
    tips: ["", "ぐんと加速", "3回、ぐんと加速", "前へ投げる。壁で跳ねかえる", "3本つづけて投げる", "前の人を追いかける", "うしろに置く。盾にもなる", "3本で体のまわりを守る", "しばらく何度でも加速", "まわりの人をはじく", "投げると大きくはじける", "しばらく無敵で速い", "自動で走って追い上げる", "ほかの全員を遅くする", "1位へ飛んでいく", "コイン3枚で少し速く"],
    warn: `<svg viewBox="0 0 64 60" aria-hidden="true"><path d="M32 4 L61 55 L3 55 Z" fill="#ff2a4a" stroke="#fff" stroke-width="3.4" stroke-linejoin="round"/><path d="M32 20 L32 38" stroke="#fff" stroke-width="6.4" stroke-linecap="round"/><circle cx="32" cy="47" r="3.6" fill="#fff"/></svg>`,
  };
})();
