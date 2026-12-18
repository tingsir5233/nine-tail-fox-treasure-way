/* 九尾狐寶藏 WayGame — 原創 5x3、243 路 slot 引擎。同一份程式碼供網頁（app.js）與 Node 模擬（sim.js）使用。
 * 這裡只放遊戲邏輯與數學，不碰任何 DOM；畫面相關設定在 app.js 的 SYMBOL_VIEW。 */
(function (root) {
  'use strict';

  /* ---------- 盤面 ---------- */
  const ROWS = 3, COLS = 5, N = ROWS * COLS; // 索引 = 列 × COLS + 欄，左上為 0
  const PAY_MIN = 3;                          // 至少連續 3 軸才有賠付；pay 欄位對應 3,4,5 軸
  const WAYS = ROWS ** COLS;                  // 243 路

  /* ---------- 符號表（唯一資料來源） ----------
   * id = 陣列索引。weight：每格出現權重；pay：連續 3/4/5 軸的每路賠付（總投注倍數，畫面直接顯示這些數字）。 */
  const SYMBOLS = [
    { name: '玉珠',   weight: 30, pay: [0.2, 0.5, 1] },
    { name: '藍寶',   weight: 28, pay: [0.2, 0.5, 1.2] },
    { name: '翡翠',   weight: 26, pay: [0.3, 0.6, 1.5] },
    { name: '紫晶',   weight: 24, pay: [0.3, 0.8, 2] },
    { name: '貓頭鷹', weight: 14, pay: [0.5, 1.2, 3] },
    { name: '金虎',   weight: 12, pay: [0.6, 1.5, 4] },
    { name: '赤龍',   weight: 10, pay: [0.8, 2, 6] },
    { name: '九尾狐', weight: 8,  pay: [1, 3, 10] },
  ];
  const SYM_COUNT = SYMBOLS.length;
  const WILD = SYM_COUNT, BONUS = SYM_COUNT + 1;

  /* ---------- 可調參數（sim.js 可用 JSON 覆寫任一欄位） ---------- */
  const DEFAULT = {
    weights: SYMBOLS.map(s => s.weight), // 一般符號權重（預設取自 SYMBOLS）
    wildW: [0, 5.39, 5.39, 5.39, 5.39], // 主遊戲每軸 WILD 權重（只出現在第 2~5 軸）
    bonusW: [5, 5, 5, 5, 5],         // 主遊戲每軸 BONUS 權重（每軸最多 1 個）
    freeWildW: [0, 16, 16, 16, 16],  // 免費旋轉每軸 WILD 權重（較高，配合九尾倍率）
    freeBonusW: [5, 5, 5, 5, 5],     // 免費旋轉每軸 BONUS 權重（可再觸發）
    cap: 5000,                       // 單回合最高贏分（投注倍數）
    fsSpins: { 3: 8, 4: 12, 5: 15 }, // BONUS 數 → 免費旋轉次數；最小的 key 為門檻，最大的 key 以上同值
    fsRetrigger: { 3: 8 },           // 免費旋轉中 BONUS 數 → 追加次數
    fsMax: 100,                      // 單回合免費旋轉總數上限
    maxMult: 9,                      // 九尾倍率上限（免費旋轉每次贏分後 +1）
  };

  /* ---------- 亂數 ---------- */
  // 模擬用、可重現的亂數：xoshiro128**（週期 2^128−1）。
  // 種子先經 splitmix32 展開成 128 位元狀態，不同種子的序列彼此獨立、不會重疊。
  // （舊版用 mulberry32：所有種子共用同一個 2^32 循環，大量模擬時不同種子會用到同一段亂數。）
  function makeRng(seed) {
    let x = seed >>> 0;
    const splitmix32 = () => {
      x = (x + 0x9E3779B9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85EBCA6B);
      z = Math.imul(z ^ (z >>> 13), 0xC2B2AE35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    let a = splitmix32(), b = splitmix32(), c = splitmix32(), d = splitmix32();
    const rotl = (v, k) => (v << k) | (v >>> (32 - k));
    return function () {
      const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
      const t = b << 9;
      c ^= a; d ^= b; b ^= c; a ^= d; c ^= t; d = rotl(d, 11);
      return r / 4294967296;
    };
  }
  function cryptoRng() { // 實際遊玩用
    const buf = new Uint32Array(1);
    return function () {
      root.crypto.getRandomValues(buf);
      return buf[0] / 4294967296;
    };
  }

  /* ---------- 盤面 ---------- */
  function drawSymbol(rng, weights, wildW, bonusW) {
    let total = wildW + bonusW;
    for (const x of weights) total += x;
    let r = rng() * total;
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
    r -= wildW;
    if (r < 0) return WILD;
    return bonusW > 0 ? BONUS : weights.length - 1; // 後者為浮點誤差保底
  }

  // 逐軸抽符號；同一軸 BONUS 最多 1 個
  function drawGrid(rng, cfg, free) {
    const wildW = free ? cfg.freeWildW : cfg.wildW, bonusW = free ? cfg.freeBonusW : cfg.bonusW;
    const g = new Array(N);
    for (let c = 0; c < COLS; c++) {
      let hasBonus = false;
      for (let r = 0; r < ROWS; r++) {
        const s = drawSymbol(rng, cfg.weights, wildW[c], hasBonus ? 0 : bonusW[c]);
        if (s === BONUS) hasBonus = true;
        g[r * COLS + c] = s;
      }
    }
    return g;
  }

  const countBonus = grid => grid.filter(s => s === BONUS).length;

  // BONUS 數 → 次數；表中最小的 key 為門檻，最大的 key 以上同值
  function lookupCount(table, count) {
    const keys = Object.keys(table).map(Number);
    if (count < Math.min(...keys)) return 0;
    return table[Math.min(count, Math.max(...keys))];
  }

  // 243 路：每種符號從第 1 軸起，每軸只要有該符號或 WILD 就算連上；路數 = 各軸符合格數相乘。
  // 回傳 [{ sym, n(連續軸數), ways, cells, pay(投注倍數，未乘倍率) }]
  function evalWays(grid, cfg) {
    const wins = [];
    for (let s = 0; s < SYM_COUNT; s++) {
      let ways = 1, n = 0, real = false;
      const cells = [];
      for (let c = 0; c < COLS; c++) {
        let k = 0;
        for (let r = 0; r < ROWS; r++) {
          const i = r * COLS + c, v = grid[i];
          if (v === s || v === WILD) { k++; cells.push(i); if (v === s) real = true; }
        }
        if (!k) break;
        ways *= k; n++;
      }
      if (n < PAY_MIN || !real) continue; // 全由 WILD 組成不賠
      wins.push({ sym: s, n, ways, cells, pay: SYMBOLS[s].pay[n - PAY_MIN] * ways });
    }
    return wins;
  }

  /**
   * 玩一回合（主遊戲 + 可能的免費旋轉）。金額單位皆為「投注倍數」。
   * 回傳 { win, base, free, bonusCount, freeSpins, capped, steps }
   * steps（record 為 true 才有內容）：
   *   { type:'spin',      grid, free, index, total, mult }   free 為 true 時 index/total 為第幾次免費旋轉
   *   { type:'win',       wins, stepWin, mult }               stepWin 已乘倍率
   *   { type:'multUp',    mult }                             九尾倍率 +1 後的值
   *   { type:'freeStart', spins }
   *   { type:'retrigger', add, total }
   */
  function playRound(rng, cfg, record) {
    cfg = cfg || DEFAULT;
    const out = { win: 0, base: 0, free: 0, bonusCount: 0, freeSpins: 0, capped: false, steps: [] };
    const push = st => { if (record) out.steps.push(st); };

    function spinOnce(free, mult, index, total) {
      const grid = drawGrid(rng, cfg, free);
      push({ type: 'spin', grid: grid.slice(), free, index, total, mult });
      const wins = evalWays(grid, cfg);
      let w = 0;
      for (const x of wins) w += x.pay;
      w *= mult;
      if (w > 0) {
        if (out.win + w >= cfg.cap) { w = cfg.cap - out.win; out.capped = true; }
        out.win += w;
        push({ type: 'win', wins, stepWin: w, mult });
      }
      return { win: w, bonus: countBonus(grid) };
    }

    const base = spinOnce(false, 1);
    out.base = base.win;
    out.bonusCount = base.bonus;

    let total = out.capped ? 0 : lookupCount(cfg.fsSpins, base.bonus);
    if (total) {
      push({ type: 'freeStart', spins: total });
      let mult = 1; // 九尾倍率：整段免費旋轉累積，不重置
      for (let i = 0; i < total && !out.capped; i++) {
        const r = spinOnce(true, mult, i + 1, total);
        out.free += r.win;
        if (r.win > 0 && mult < cfg.maxMult) { mult++; push({ type: 'multUp', mult }); }
        const add = Math.min(lookupCount(cfg.fsRetrigger, r.bonus), cfg.fsMax - total);
        if (add > 0 && !out.capped) { total += add; push({ type: 'retrigger', add, total }); }
      }
      out.freeSpins = total;
    }
    return out;
  }

  /* ---------- 模擬統計（網頁與 sim.js 共用） ---------- */
  const WIN_BINS = [[1, '0-1'], [5, '1-5'], [20, '5-20'], [100, '20-100'], [1000, '100-1000'], [Infinity, '1000+']];

  function createStats() {
    const dist = { '0': 0 };
    for (const [, label] of WIN_BINS) dist[label] = 0;
    return { spins: 0, tot: 0, base: 0, free: 0, sq: 0, hit: 0, bonus: 0, caps: 0, max: 0, dist };
  }

  function addStats(st, r) {
    const w = r.win;
    st.spins++; st.tot += w; st.base += r.base; st.free += r.free; st.sq += w * w;
    if (w > 0) st.hit++;
    if (r.freeSpins) st.bonus++;
    if (r.capped) st.caps++;
    if (w > st.max) st.max = w;
    st.dist[w === 0 ? '0' : WIN_BINS.find(([hi]) => w < hi)[1]]++;
  }

  // 百分比欄位單位為 %；stderrRTP 為 1 個標準誤（%）
  function summarize(st) {
    const n = st.spins, mean = st.tot / n, sd = Math.sqrt(Math.max(0, st.sq / n - mean * mean));
    return {
      spins: n, RTP: mean * 100, baseRTP: st.base / n * 100, freeRTP: st.free / n * 100,
      hitFreq: st.hit / n * 100, bonusEvery: st.bonus ? Math.round(n / st.bonus) : Infinity,
      maxWin: st.max, caps: st.caps, stdev: sd, stderrRTP: sd / Math.sqrt(n) * 100, dist: st.dist,
    };
  }

  const api = {
    ROWS, COLS, N, WILD, BONUS, SYMBOLS, PAY_MIN, WAYS, DEFAULT,
    makeRng, cryptoRng, playRound, evalWays, lookupCount,
    createStats, addStats, summarize,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SlotEngine = api; // 網頁、Cocos 插件腳本（含原生平台）都從 globalThis.SlotEngine 取用
})(typeof globalThis !== 'undefined' ? globalThis : this);
