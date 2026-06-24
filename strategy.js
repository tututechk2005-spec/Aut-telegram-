const logger = require('./logger');

// ─── MATH UTILITIES ──────────────────────────────────────────────────────────

function ema(values, period) {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  const result = [];
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result.push(prev);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result.push(prev);
  }
  return result;
}

function rsi(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function atr(candles, period = 14) {
  if (candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevClose = candles[i - 1].close;
    trs.push(Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)));
  }
  let atrVal = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atrVal = (atrVal * (period - 1) + trs[i]) / period;
  }
  return atrVal;
}

function sma(values, period) {
  if (values.length < period) return null;
  return values.slice(-period).reduce((a, b) => a + b, 0) / period;
}

// ─── CANDLE PARSING ──────────────────────────────────────────────────────────

function parseKlines(raw) {
  return raw.map((k) => ({
    time: k[0],
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    volume: parseFloat(k[5]),
    closeTime: k[6],
  }));
}

// ─── ICT: ORDER BLOCKS ───────────────────────────────────────────────────────

function findOrderBlocks(candles, lookback = 20) {
  const blocks = [];
  const c = candles.slice(-lookback);
  for (let i = 1; i < c.length - 1; i++) {
    const prev = c[i - 1];
    const curr = c[i];
    const next = c[i + 1];
    // Bullish OB: bearish candle before a strong bullish move
    if (
      prev.close < prev.open &&
      next.close > next.open &&
      next.close > prev.open &&
      curr.volume > sma(c.slice(0, i).map((x) => x.volume), 5) * 1.2
    ) {
      blocks.push({ type: 'bullish', high: prev.high, low: prev.low, index: i });
    }
    // Bearish OB: bullish candle before a strong bearish move
    if (
      prev.close > prev.open &&
      next.close < next.open &&
      next.close < prev.open &&
      curr.volume > sma(c.slice(0, i).map((x) => x.volume), 5) * 1.2
    ) {
      blocks.push({ type: 'bearish', high: prev.high, low: prev.low, index: i });
    }
  }
  return blocks;
}

// ─── ICT: FAIR VALUE GAPS ────────────────────────────────────────────────────

function findFVGs(candles, lookback = 20) {
  const fvgs = [];
  const c = candles.slice(-lookback);
  for (let i = 1; i < c.length - 1; i++) {
    const prev = c[i - 1];
    const curr = c[i];
    const next = c[i + 1];
    // Bullish FVG: gap between prev high and next low
    if (next.low > prev.high) {
      fvgs.push({ type: 'bullish', top: next.low, bottom: prev.high, index: i });
    }
    // Bearish FVG: gap between prev low and next high
    if (next.high < prev.low) {
      fvgs.push({ type: 'bearish', top: prev.low, bottom: next.high, index: i });
    }
  }
  return fvgs;
}

// ─── ICT: BOS / CHOCH ────────────────────────────────────────────────────────

function detectStructure(candles, lookback = 30) {
  const c = candles.slice(-lookback);
  let highs = c.map((x) => x.high);
  let lows = c.map((x) => x.low);

  const recentHigh = Math.max(...highs.slice(-10));
  const recentLow = Math.min(...lows.slice(-10));
  const prevHigh = Math.max(...highs.slice(-20, -10));
  const prevLow = Math.min(...lows.slice(-20, -10));

  const bos_bull = recentHigh > prevHigh;
  const bos_bear = recentLow < prevLow;
  const choch_bull = recentHigh > prevHigh && recentLow > prevLow;
  const choch_bear = recentLow < prevLow && recentHigh < prevHigh;

  return { bos_bull, bos_bear, choch_bull, choch_bear, recentHigh, recentLow, prevHigh, prevLow };
}

// ─── LIQUIDITY SWEEP ─────────────────────────────────────────────────────────

function detectLiquiditySweep(candles, lookback = 20) {
  const c = candles.slice(-lookback);
  const last = c[c.length - 1];
  const prev = c.slice(0, -1);
  const highs = prev.map((x) => x.high);
  const lows = prev.map((x) => x.low);
  const swingHigh = Math.max(...highs);
  const swingLow = Math.min(...lows);

  // Sweep of highs then rejection (bearish)
  const swept_high =
    last.high > swingHigh && last.close < swingHigh;
  // Sweep of lows then rejection (bullish)
  const swept_low =
    last.low < swingLow && last.close > swingLow;

  return { swept_high, swept_low, swingHigh, swingLow };
}

// ─── VOLUME ANALYSIS ─────────────────────────────────────────────────────────

function analyzeVolume(candles, period = 20) {
  const vols = candles.slice(-period).map((c) => c.volume);
  const avgVol = vols.reduce((a, b) => a + b, 0) / vols.length;
  const lastVol = candles[candles.length - 1].volume;
  return {
    aboveAverage: lastVol > avgVol * 1.3,
    ratio: lastVol / avgVol,
    avgVolume: avgVol,
    lastVolume: lastVol,
  };
}

// ─── MAIN STRATEGY ───────────────────────────────────────────────────────────

async function analyzeSymbol(binanceClient, symbol) {
  try {
    const [raw15m, raw1h, raw4h] = await Promise.all([
      binanceClient.getKlines(symbol, '15m', 200),
      binanceClient.getKlines(symbol, '1h', 200),
      binanceClient.getKlines(symbol, '4h', 100),
    ]);

    if (!raw15m || raw15m.length < 50) return null;

    const c15 = parseKlines(raw15m);
    const c1h = parseKlines(raw1h);
    const c4h = parseKlines(raw4h);

    const closes15 = c15.map((c) => c.close);
    const closes1h = c1h.map((c) => c.close);
    const closes4h = c4h.map((c) => c.close);

    const currentPrice = closes15[closes15.length - 1];

    // ─── EMA TREND ──────────────────────────────────────────────────────────
    const ema21_4h = ema(closes4h, 21);
    const ema50_4h = ema(closes4h, 50);
    const ema21_1h = ema(closes1h, 21);
    const ema50_1h = ema(closes1h, 50);

    if (!ema21_4h.length || !ema50_4h.length) return null;

    const trend4h =
      ema21_4h[ema21_4h.length - 1] > ema50_4h[ema50_4h.length - 1] ? 'bull' : 'bear';
    const trend1h =
      ema21_1h.length && ema50_1h.length
        ? ema21_1h[ema21_1h.length - 1] > ema50_1h[ema50_1h.length - 1]
          ? 'bull'
          : 'bear'
        : trend4h;

    // ─── RSI ────────────────────────────────────────────────────────────────
    const rsi15 = rsi(closes15, 14);
    const rsi1h = rsi(closes1h, 14);

    if (rsi15 === null) return null;

    // ─── ATR ────────────────────────────────────────────────────────────────
    const atr15 = atr(c15, 14);
    const atr1h = atr(c1h, 14);

    if (!atr15 || atr15 === 0) return null;

    // Volatility filter: ATR must be > 0.1% of price
    const atrPercent = (atr15 / currentPrice) * 100;
    if (atrPercent < 0.1 || atrPercent > 10) return null;

    // ─── STRUCTURE ──────────────────────────────────────────────────────────
    const structure = detectStructure(c15, 30);
    const sweep = detectLiquiditySweep(c15, 20);

    // ─── ORDER BLOCKS ───────────────────────────────────────────────────────
    const orderBlocks = findOrderBlocks(c15, 30);
    const fvgs = findFVGs(c15, 20);

    // ─── VOLUME ─────────────────────────────────────────────────────────────
    const vol = analyzeVolume(c15, 20);

    // ─── SIGNAL LOGIC ───────────────────────────────────────────────────────
    const confirmations = [];
    let signalType = null;

    // BULLISH CONDITIONS
    if (trend4h === 'bull') confirmations.push('EMA_TREND_BULL');
    if (structure.bos_bull || structure.choch_bull) {
      confirmations.push(structure.choch_bull ? 'CHOCH_BULL' : 'BOS_BULL');
    }
    if (sweep.swept_low) confirmations.push('LIQ_SWEEP_LOW');
    if (rsi15 < 45 && rsi15 > 20) confirmations.push('RSI_OVERSOLD');
    if (orderBlocks.some((ob) => ob.type === 'bullish' && currentPrice >= ob.low && currentPrice <= ob.high)) {
      confirmations.push('ORDER_BLOCK_BULL');
    }
    if (fvgs.some((f) => f.type === 'bullish' && currentPrice >= f.bottom && currentPrice <= f.top)) {
      confirmations.push('FVG_BULL');
    }
    if (vol.aboveAverage) confirmations.push('VOLUME_CONFIRM');

    const bullScore = confirmations.filter(
      (c) =>
        c.includes('BULL') || c.includes('SWEEP') || c.includes('RSI') || c.includes('VOLUME')
    ).length;

    // BEARISH CONDITIONS
    const bearConf = [];
    if (trend4h === 'bear') bearConf.push('EMA_TREND_BEAR');
    if (structure.bos_bear || structure.choch_bear) {
      bearConf.push(structure.choch_bear ? 'CHOCH_BEAR' : 'BOS_BEAR');
    }
    if (sweep.swept_high) bearConf.push('LIQ_SWEEP_HIGH');
    if (rsi15 > 55 && rsi15 < 80) bearConf.push('RSI_OVERBOUGHT');
    if (orderBlocks.some((ob) => ob.type === 'bearish' && currentPrice >= ob.low && currentPrice <= ob.high)) {
      bearConf.push('ORDER_BLOCK_BEAR');
    }
    if (fvgs.some((f) => f.type === 'bearish' && currentPrice >= f.bottom && currentPrice <= f.top)) {
      bearConf.push('FVG_BEAR');
    }
    if (vol.aboveAverage) bearConf.push('VOLUME_CONFIRM');

    const bearScore = bearConf.filter(
      (c) =>
        c.includes('BEAR') || c.includes('SWEEP') || c.includes('RSI') || c.includes('VOLUME')
    ).length;

    // Require at least 4 confirmations for a signal
    if (bullScore >= 4 && bullScore > bearScore && trend4h === 'bull' && trend1h === 'bull') {
      signalType = 'BUY';
    } else if (bearScore >= 4 && bearScore > bullScore && trend4h === 'bear' && trend1h === 'bear') {
      signalType = 'SELL';
    }

    if (!signalType) return null;

    // ─── ENTRY / SL / TP ────────────────────────────────────────────────────
    let entry, sl, tp;
    const slMultiplier = 1.5;
    const tpMultiplier = 3.0;

    if (signalType === 'BUY') {
      entry = currentPrice;
      sl = entry - atr15 * slMultiplier;
      tp = entry + atr15 * tpMultiplier;
    } else {
      entry = currentPrice;
      sl = entry + atr15 * slMultiplier;
      tp = entry - atr15 * tpMultiplier;
    }

    const riskAmount = Math.abs(entry - sl);
    const rewardAmount = Math.abs(tp - entry);
    const rr = (rewardAmount / riskAmount).toFixed(2);

    const totalConf = signalType === 'BUY' ? confirmations : bearConf;
    const confidence =
      totalConf.length >= 6 ? 'HIGH' : totalConf.length >= 5 ? 'MEDIUM' : 'LOW';

    // Only emit HIGH and MEDIUM confidence signals
    if (confidence === 'LOW') return null;

    return {
      symbol,
      signal: signalType,
      entry: parseFloat(entry.toFixed(8)),
      sl: parseFloat(sl.toFixed(8)),
      tp: parseFloat(tp.toFixed(8)),
      rr,
      confidence,
      confirmations: totalConf,
      atr: atr15,
      rsi: rsi15.toFixed(2),
      trend: trend4h,
    };
  } catch (err) {
    logger.debug(`Analysis failed for ${symbol}`, { err: err.message });
    return null;
  }
}

// ─── POSITION SIZING ─────────────────────────────────────────────────────────

function calculatePositionSize(balance, riskPercent, entry, stopLoss) {
  const riskAmount = balance * (riskPercent / 100);
  const riskPerUnit = Math.abs(entry - stopLoss);
  if (riskPerUnit === 0) return 0;
  const quantity = riskAmount / riskPerUnit;
  return parseFloat(quantity.toFixed(6));
}

module.exports = { analyzeSymbol, calculatePositionSize, parseKlines, ema, rsi, atr };
