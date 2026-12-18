/* 九尾狐寶藏 WayGame — Cocos 版進入點：243 路盤面動畫與九尾倍率。共用介面在 SlotBase.ts，數學在 engine.js。 */
import { _decorator } from 'cc';
import { SlotBase, GameDef, StepPlayer, REEL_STOP_MS } from './SlotBase';
import { fmt, round2 } from './ui';

const { ccclass } = _decorator;

@ccclass('Main')
export class Main extends SlotBase {
  def: GameDef = {
    name: 'WayGame',
    gameId: 'way',
    storeKey: 'foxslot-way',
    boardInner: { land: 760, port: 680 },
    tabletTitle: '九尾倍率',
    tabletRows: 3,
    payTitle: '賠付表（每路賠付，單位：總投注倍數）',
    rtpNote: '理論回報率（RTP）約 96%，由 Node 模擬 3,000 萬局估算，仍有隨機誤差，並非保證。',
    simNote: '結果最後一行的「統計誤差」就是這次模擬 RTP 的可信範圍；局數越多越準，要更精確請改用 Node 腳本。',
  };

  protected idleSymbol(i: number) { return [7, 4, 0, 5, 6][(i + ((i / this.COLS) | 0)) % 5]; } // 開場展示盤面

  // 九尾倍率石板：由上到下顯示「+2、+1、目前」；到頂時改顯示前兩階
  protected tabletValues(m: number) {
    const mx = this.CFG.maxMult;
    const list = m >= mx ? [mx - 2, mx - 1, mx] : [Math.min(m + 2, mx), Math.min(m + 1, mx), m];
    return list.map(v => '×' + v);
  }
  protected onRoundEnd() { this.setTablet(1); }

  protected payHead(n: number) { return `${n} 軸`; }
  protected ruleLines() {
    const E = this.E, CFG = this.CFG, fsKeys = Object.keys(CFG.fsSpins);
    return [
      `5 軸 × 3 列，共 ${E.WAYS} 路，不需連線。`,
      '同一種符號從最左邊第 1 軸起，連續 3 軸或以上每軸都有出現（位置不限）即為獲勝。',
      '路數 = 各軸該符號（含 WILD）的格數相乘，例如 2 × 1 × 3 = 6 路；贏分 = 每路賠付 × 路數。',
      'WILD 只出現在第 2~5 軸，可替代任何一般符號。',
      `任何位置出現 ${fsKeys.join(' / ')} 個 BONUS：免費旋轉 ${fsKeys.map(k => CFG.fsSpins[k]).join(' / ')} 次。`,
      `九尾倍率：免費旋轉從 ×1 開始，每次有贏分之後倍率 +1，最高 ×${CFG.maxMult}，整段免費旋轉不重置。`,
      `免費旋轉中再出現 3 個 BONUS，追加 ${E.lookupCount(CFG.fsRetrigger, Infinity)} 次（每回合最多 ${CFG.fsMax} 次）。`,
      `單回合最高贏分為投注的 ${fmt(CFG.cap)} 倍，達到即結束該回合。`,
      '鍵盤空白鍵可快速旋轉。',
    ];
  }

  // 引擎一次算完整局，這裡依 steps 逐步播放動畫
  protected players(): Record<string, StepPlayer> {
    const E = this.E, CFG = this.CFG;
    return {
      spin: async st => {
        if (st.free) this.fsbar(`免費旋轉 ${st.index} / ${st.total}`);
        this.setTablet(st.mult);
        this.spinReels(st.grid);
        this.sfx('spin');
        await this.sleep(REEL_STOP_MS); // 等最後一軸停好
        if (st.grid.includes(E.BONUS)) this.sfx('pop');
      },
      win: async (st, ctx) => {
        this.showWins(st.wins.map((w: any) => w.cells));
        st.wins.forEach((w: any) => this.floatText(w.cells[w.cells.length - 1], `${w.ways} 路 +${fmt(round2(w.pay * st.mult * ctx.bet))}`));
        this.sfx('win', Math.min(4, st.wins.length + (st.mult > 1 ? 1 : 0)));
        this.showStep(ctx, st.stepWin);
        await this.sleep(1000);
        this.clearWins();
      },
      multUp: async st => {
        this.sfx('bless');
        this.setTablet(st.mult, true);
        await this.sleep(450);
      },
      freeStart: async st => {
        this.sfx('bonus');
        await this.banner(`免費旋轉 ×${st.spins}`, `九尾倍率：每次贏分後 +1，最高 ×${CFG.maxMult}`, 1500);
        this.fsbar(`免費旋轉 0 / ${st.spins}`);
      },
      retrigger: async st => {
        this.sfx('bonus');
        await this.banner(`追加免費旋轉 +${st.add}`, `共 ${st.total} 次`, 1200);
      },
    };
  }
}
