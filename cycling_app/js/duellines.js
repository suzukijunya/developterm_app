// デュエルで話すセリフを1か所にまとめる。
// アプリ・演出はここの関数でセリフを作り、音声パック(AivisSpeech で Mac で作る)はここの all() で全部のセリフを数え上げる。
// 返り値は [セリフ, 話す側("you"/"opp"), 演技("shout"=叫ぶ/"low"=溜め/""=ふつう)]。
// 音声パックで鳴らせるように、数字(ダメージ・LP)はセリフに入れない(数字は画面で見せる)。

const DuelLines = (() => {
  const L = {
    stopped: () => ["止まりすぎた…", "you", "low"],
    ghostPass: () => ["ゴーストを抜いた! このまま突っ切るぜ!", "you", "shout"],
    overtake: () => ["抜いたぜ! 前は譲らない!", "you", "shout"],
    overtaken: () => ["お先に。その背中、もう見飽きたぜ", "opp", "low"],
    ghostPassed: () => ["抜かれたか…まだだ、ここからだ!", "you", "low"],
    accel: () => ["ライディング・デュエル、アクセラレーション!", "you", "shout"],
    foeIntro: (f) => [`相手は${f.name}。デッキは${f.deckName}!`, "opp", ""],
    firstDraw: () => ["俺の先攻だ。ドロー!", "you", "shout"],
    partner: (name) => [`限界を超えろ! 俺の相棒、${name}、シンクロ召喚!`, "you", "shout"],
    endWin: () => ["俺の勝ちだ。いいライディングだったぜ", "you", ""],
    endLose: () => ["負けたか…次は必ず追い抜く。もう一度、走り出すだけだ", "you", "low"],
    endFirst: () => ["デュエル終了。次はこの走りがゴーストになる", "you", ""],
    newRival: (f) => [`新たなライバル、${f.name}! デッキは${f.deckName}か…`, "opp", ""],
    rivalEnter: (f) => [`${f.name}、参上! デッキは${f.deckName}!`, "opp", "shout"],
    ko: (foeName) => [`これで終わりだ! ${foeName}、撃破!`, "you", "shout"],
    lifeZero: () => ["ライフが…ゼロに…。だが、まだ走れる!", "you", "low"],
    chain: (n, side) => (side === "you" ? [`チェーン${n}! 重ねた想いごと、全部ぶつける!`, "you", "shout"] : [`チェーン${n}…この連鎖、止められるか?`, "opp", "low"]),
    trap: (name, side) => [`罠発動! ${name}!`, side, "shout"],
    synchroCall: (mon, side) => (side === "you" ? [`チューニング! シンクロ召喚! 来い、${mon}!`, "you", "shout"] : [`シンクロ召喚! 現れろ、${mon}!`, "opp", "shout"]),
    combo: (n, side) => (side === "you" ? [`${n}連続コンボ! まだまだ行くぜ!`, "you", "shout"] : [`${n}連続コンボ…ついて来られるか?`, "opp", "low"]),
    direct: (side) => (side === "you" ? ["ダイレクトアタック! 大ダメージだ!", "you", "shout"] : ["ダイレクトアタックだ。耐えられるか?", "opp", "low"]),
    burn: (side) => (side === "you" ? ["効果ダメージ! 一気に削る!", "you", "shout"] : ["バーンで焼き尽くしてやる…!", "opp", "low"]),
    myDraw: () => ["俺のターン! ドロー!!", "you", "shout"],
    destinyFull: () => ["運命の…ドロー!! 来い、ソニック・ストリーム・ドラゴン!", "you", "shout"],
    reversal: () => ["逆転だ!! ここからが、本当の勝負だ!", "you", "shout"],
    reversed: (foeName) => [`${foeName}に逆転された…!?`, "you", "low"],
    pinchHint: () => ["LPが残りわずか…次の区間、全力で踏めば、運命のドローだ!", "you", "low"],
    pinchShort: () => ["まだだ…次の区間、全力で踏めば…!", "you", "low"],
    pinch: () => ["くっ…LPが、もう残りわずか…!", "you", "low"],
    deckOut: () => ["デッキが尽きた! ここからは手札だけで勝負だ!", "you", "shout"],
    duel: () => ["デュエル!!", "you", "shout"],
    notHere: () => ["ここで…終わるわけには、いかない…!", "you", "low"],
    destinyDraw: () => ["運命の…ドロー!!", "you", "shout"],
    thisCard: () => ["このカードは…!", "you", "low"],
    activate: (card) => [`${card}、発動!!`, "you", "shout"],
    synchroChant: (side) => (side === "you" ? ["光を束ねて、道を切り拓け! シンクロ召喚!", "you", "shout"] : ["闇を束ねろ…シンクロ召喚!", "opp", "low"]),
    summonCry: (mon, side) => (side === "you" ? [`走れ、${mon}!!`, "you", "shout"] : [`現れたのは…${mon}!`, "you", "low"]),
    aceCall: (mon, side) => (side === "you" ? [`来い! ${mon}!!`, "you", "shout"] : [`来い、${mon}!`, "opp", "shout"]),
    glare: () => ["この一撃で…決める!", "you", "low"],
    attack: (mon, side, direct) => (side === "you" ? [`行け、${mon}! ${direct ? "ダイレクトアタック!" : "攻撃!"}`, "you", "shout"] : [`${mon}、攻撃だ!`, "opp", "shout"]),
    glareStart: (foeName) => [`${foeName}…勝負だ!`, "you", "low"],
    chant: (text, side) => [text, side, "shout"],
    // バトン召喚(高レベル)と伝説の召喚
    batonCall: (mon, side) => (side === "you" ? [`バトンタッチ! 想いを受け継げ、${mon}!`, "you", "shout"] : [`バトンは渡った…来い、${mon}!`, "opp", "low"]),
    legendSeal: (side) => (side === "you" ? ["走りが、封印を解いた…! 伝説が目を覚ます!", "you", "low"] : ["この走り…伝説の封印が解ける…!", "opp", "low"]),
    legendChant: (side) => (side === "you" ? ["道の果てに眠る伝説よ、今こそ目覚めろ! 伝説召喚!", "you", "shout"] : ["封じられた伝説よ、我が前に現れよ…伝説召喚!", "opp", "shout"]),
    legendCry: (mon, side) => (side === "you" ? [`これが俺の走りの答えだ! ${mon}!!`, "you", "shout"] : [`伝説の…${mon}だと…!?`, "you", "low"]),
    // 逆転チャンス(相手の猛攻のあと、次の区間の走りで運命のドローを狙う)
    chanceIn: (side) => (side === "you" ? ["まだ終わらせない…! 次の区間、全力で踏み抜く!", "you", "shout"] : ["フン…ここから逆転できるものなら、やってみろ", "opp", "low"]),
    // 予告の色が上がったとき(tier: 1=青 2=緑 3=赤 4=金 5=虹)
    chanceTier: (tier) =>
      [
        ["鼓動が…聞こえる…", "you", "low"],
        ["風が、変わった…!?", "you", "low"],
        ["来る…何かが来る…!", "you", "shout"],
        ["逆転できるか!? できるか!?", "you", "shout"],
        ["見えた…! 運命の光だ!!", "you", "shout"],
        ["道が…虹色に輝いている…!!", "you", "shout"],
      ][Math.max(0, Math.min(5, tier))],
    // 予告の色が上がったときの、相手の反応(赤から)
    chanceFoe: (tier) => (tier >= 4 ? ["バカな…この光は…!?", "opp", "low"] : ["何だ…このプレッシャーは…", "opp", "low"]),
    // ガセ(色が一瞬上がって戻った)
    chanceFake: () => ["…今のは? いや、まだだ。踏み続けろ!", "you", "low"],
    // 区間の途中で、ゴーストより遅れているとき
    chancePush: () => ["脚を止めるな…! 運命は、走る者にだけ微笑む!", "you", "shout"],
    // 決着(運命のドローの直前)
    chanceClimax: () => ["運命よ…俺の走りに応えろ!! ドロー!!", "you", "shout"],
    chanceHit: (card) => [`来た…! これが俺の運命のカード、${card}!!`, "you", "shout"],
    miracle: () => ["虹の向こうから…ミラクル・オーバーテイク!!", "you", "shout"],
    // 外れたとき(責めない。次につなぐ)
    chanceMiss: () => ["まだだ…! 脚は、まだ回る!", "you", "low"],
    chanceMissFoe: () => ["運命は来なかったようだな…だが、その目は死んでいない", "opp", "low"],
    // 運命のカードからの反撃
    turnaround: () => ["ここからが、俺のレースだ!!", "you", "shout"],
    turnaroundFoe: () => ["この局面から…ひっくり返すだと…!?", "opp", "low"],
    // チェーンの解決(逆順に)
    chainSolve: (side) => (side === "you" ? ["チェーン、逆順に解決! 最後に重ねたカードから!", "you", "shout"] : ["チェーンを解決する…上から順にな", "opp", "low"]),
  };

  // 話す可能性のあるセリフを全部(音声パック用)。ctx: { partner: 相棒の名前 }
  function all(ctx = {}) {
    const B = typeof Battle !== "undefined" ? Battle : null;
    const out = [];
    const add = (x) => out.push(x);
    for (const [k, f] of Object.entries(L)) if (f.length === 0) add(f());
    if (ctx.partner) add(L.partner(ctx.partner));
    if (!B) return dedupe(out);
    const P = B.POOL;
    const foes = B.FOES;
    for (const f of foes) [L.foeIntro(f), L.newRival(f), L.rivalEnter(f), L.ko(f.name), L.reversed(f.name), L.glareStart(f.name)].forEach(add);
    const traps = [...new Set(Object.values(P).filter((c) => c.kind === "trap").map((c) => c.name))];
    for (const t of traps) for (const s of ["you", "opp"]) add(L.trap(t, s));
    for (let k = 0; k <= 5; k++) add(L.chanceTier(k));
    for (const k of [3, 4]) add(L.chanceFoe(k));
    if (P.destiny) add(L.chanceHit(P.destiny.name));
    if (P.miracle) add(L.chanceHit(P.miracle.name));
    for (const s of ["you", "opp"]) {
      add(L.chanceIn(s));
      add(L.chainSolve(s));
      for (let n = 2; n <= 7; n++) add(L.chain(n, s));
      for (let n = 5; n <= 20; n++) add(L.combo(n, s));
      add(L.direct(s));
      add(L.burn(s));
      add(L.synchroChant(s));
    }
    const youMons = [...new Set(B.YOU_DECK.filter((k) => P[k].kind === "monster").map((k) => P[k]))];
    const oppMons = [...new Set(foes.flatMap((f) => f.deck).filter((k) => P[k].kind === "monster").map((k) => P[k]))];
    const youSyn = B.SYNCHROS.you.concat([B.ACE]);
    const oppSyn = B.SYNCHROS.opp;
    for (const m of youMons.concat(youSyn)) for (const d of [true, false]) add(L.attack(m.name, "you", d));
    for (const m of oppMons.concat(oppSyn)) add(L.attack(m.name, "opp", true));
    // 口上のある通常モンスター(スプロケット・パラディンなど)
    if (typeof Board !== "undefined" && Board.hasChant) for (const m of youMons) if (Board.hasChant(m.name)) add(L.chant(Board.chant(m, "you"), "you"));
    for (const m of youSyn) {
      add(L.synchroCall(m.name, "you"));
      add(L.summonCry(m.name, "you"));
      add(L.aceCall(m.name, "you"));
      if (typeof Board !== "undefined") add(L.chant(Board.chant(m, "you"), "you"));
    }
    for (const m of oppSyn.concat(oppMons.filter((x) => x.atk >= 2500))) {
      add(L.synchroCall(m.name, "opp"));
      add(L.summonCry(m.name, "opp"));
      add(L.aceCall(m.name, "opp"));
      if (typeof Board !== "undefined") add(L.chant(Board.chant(m, "opp"), "opp"));
    }
    // 伝説(自分もライバルも呼べる)
    for (const s of ["you", "opp"]) (add(L.legendSeal(s)), add(L.legendChant(s)));
    for (const m of B.LEGENDS || []) {
      for (const s of ["you", "opp"]) (add(L.legendCry(m.name, s)), add(L.attack(m.name, s, true)));
      add(L.attack(m.name, "you", false));
      if (typeof Board !== "undefined") (add(L.chant(Board.chant(m, "you"), "you")), add(L.chant(Board.chant(m, "opp"), "opp")));
    }
    // バトン召喚の高レベル
    for (const m of Object.values(P).filter((c) => c.kind === "monster" && c.tribute && !c.th)) for (const s of ["you", "opp"]) add(L.batonCall(m.name, s));
    const destiny = P.destiny;
    if (destiny) add(L.activate(destiny.name));
    return dedupe(out);
  }
  function dedupe(list) {
    const seen = new Set();
    return list.filter(([t, s]) => {
      const k = s + "|" + t;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  return Object.assign({ all }, L);
})();

if (typeof module !== "undefined") module.exports = DuelLines;
