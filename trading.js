const { BinanceClient } = require('./binance');
const { calculatePositionSize } = require('./strategy');
const db = require('./database');
const logger = require('./logger');

// ─── OPEN TRADE ──────────────────────────────────────────────────────────────

async function openTrade(user, signal) {
  try {
    const settings = db.settings.get();
    const openTrades = db.trades.openForUser(user.telegram_id);

    if (openTrades.length >= settings.max_trades) {
      logger.info(`User ${user.telegram_id} max trades reached`);
      return { success: false, reason: 'MAX_TRADES_REACHED' };
    }

    if (user.subscription !== 'active') {
      return { success: false, reason: 'SUBSCRIPTION_INACTIVE' };
    }

    if (user.banned) {
      return { success: false, reason: 'USER_BANNED' };
    }

    const binance = new BinanceClient(user.api_key, user.api_secret, user.account_type);
    const balance = await binance.getBalance();

    if (balance.free < 10) {
      return { success: false, reason: 'INSUFFICIENT_BALANCE' };
    }

    const quantity = calculatePositionSize(
      balance.free,
      settings.risk_percent,
      signal.entry,
      signal.sl
    );

    if (quantity <= 0) {
      return { success: false, reason: 'INVALID_QUANTITY' };
    }

    // Check daily loss protection
    const todayTrades = db.trades
      .forUser(user.telegram_id)
      .filter((t) => {
        if (!t.close_time) return false;
        const today = new Date().toISOString().split('T')[0];
        return t.close_time.startsWith(today) && t.profit < 0;
      });

    const dailyLoss = todayTrades.reduce((sum, t) => sum + Math.abs(t.profit), 0);
    const maxDailyLoss = balance.total * 0.05; // 5% max daily loss
    if (dailyLoss >= maxDailyLoss) {
      return { success: false, reason: 'DAILY_LOSS_LIMIT' };
    }

    // Place market order
    let order;
    try {
      order = await binance.placeMarketOrder(signal.symbol, signal.signal, quantity);
    } catch (err) {
      logger.error(`Failed to place order for ${user.telegram_id}`, { err: err.message });
      return { success: false, reason: 'ORDER_FAILED', error: err.message };
    }

    const filledPrice = order.fills
      ? order.fills.reduce((sum, f) => sum + parseFloat(f.price) * parseFloat(f.qty), 0) /
        order.fills.reduce((sum, f) => sum + parseFloat(f.qty), 0)
      : signal.entry;

    const trade = await db.trades.create({
      user_id: user.telegram_id,
      symbol: signal.symbol,
      side: signal.signal,
      entry: filledPrice,
      sl: signal.sl,
      tp: signal.tp,
      quantity,
      order_id: String(order.orderId || ''),
      signal_id: signal.signal_id || '',
    });

    await db.users.update(user.telegram_id, {
      active_trades: (user.active_trades || 0) + 1,
      total_trades: (user.total_trades || 0) + 1,
    });

    logger.info(`Trade opened: ${trade.trade_id} for user ${user.telegram_id}`, {
      symbol: signal.symbol,
      side: signal.signal,
      entry: filledPrice,
      quantity,
    });

    return { success: true, trade, order };
  } catch (err) {
    logger.error('openTrade error', { err: err.message });
    return { success: false, reason: 'ERROR', error: err.message };
  }
}

// ─── CLOSE TRADE ─────────────────────────────────────────────────────────────

async function closeTrade(user, trade, reason = 'MANUAL') {
  try {
    const binance = new BinanceClient(user.api_key, user.api_secret, user.account_type);

    const closeSide = trade.side === 'BUY' ? 'SELL' : 'BUY';
    let closePrice = trade.entry;
    let order = null;

    try {
      order = await binance.placeMarketOrder(trade.symbol, closeSide, trade.quantity);
      closePrice = order.fills
        ? order.fills.reduce((sum, f) => sum + parseFloat(f.price) * parseFloat(f.qty), 0) /
          order.fills.reduce((sum, f) => sum + parseFloat(f.qty), 0)
        : closePrice;
    } catch (err) {
      logger.warn(`Failed to close order on exchange, recording locally`, { err: err.message });
    }

    const priceDiff = trade.side === 'BUY' ? closePrice - trade.entry : trade.entry - closePrice;
    const profit = parseFloat((priceDiff * trade.quantity).toFixed(4));

    await db.trades.update(trade.trade_id, {
      status: 'closed',
      profit,
      close_time: new Date().toISOString(),
      close_reason: reason,
      close_price: closePrice,
    });

    const currentUser = db.users.findById(user.telegram_id);
    const profitUpdate =
      profit > 0
        ? { total_profit: (currentUser.total_profit || 0) + profit }
        : { total_loss: (currentUser.total_loss || 0) + Math.abs(profit) };

    await db.users.update(user.telegram_id, {
      ...profitUpdate,
      active_trades: Math.max(0, (currentUser.active_trades || 1) - 1),
      balance: Math.max(0, (currentUser.balance || 0) + profit),
    });

    logger.info(`Trade closed: ${trade.trade_id}`, { profit, reason });

    return { success: true, profit, closePrice };
  } catch (err) {
    logger.error('closeTrade error', { err: err.message });
    return { success: false, error: err.message };
  }
}

// ─── MONITOR OPEN TRADES ─────────────────────────────────────────────────────

async function monitorTrades(binanceClient) {
  const openTrades = db.trades.getAll().filter((t) => t.status === 'open');
  if (!openTrades.length) return;

  for (const trade of openTrades) {
    try {
      const user = db.users.findById(trade.user_id);
      if (!user || !user.api_key) continue;

      const ticker = await binanceClient.getPrice(trade.symbol);
      const currentPrice = parseFloat(ticker.price);

      const hitSL =
        trade.side === 'BUY' ? currentPrice <= trade.sl : currentPrice >= trade.sl;
      const hitTP =
        trade.side === 'BUY' ? currentPrice >= trade.tp : currentPrice <= trade.tp;

      if (hitTP) {
        await closeTrade(user, trade, 'TP_HIT');
        logger.info(`TP hit: ${trade.trade_id} at ${currentPrice}`);
      } else if (hitSL) {
        await closeTrade(user, trade, 'SL_HIT');
        logger.info(`SL hit: ${trade.trade_id} at ${currentPrice}`);
      }
    } catch (err) {
      logger.warn(`Monitor error for trade ${trade.trade_id}`, { err: err.message });
    }
  }
}

// ─── UPDATE BALANCES ─────────────────────────────────────────────────────────

async function updateUserBalances() {
  const users = db.users.getAll().filter((u) => u.api_key && !u.banned);
  for (const user of users) {
    try {
      const binance = new BinanceClient(user.api_key, user.api_secret, user.account_type);
      const balance = await binance.getBalance();
      await db.users.update(user.telegram_id, { balance: balance.free });
    } catch (err) {
      logger.debug(`Balance update failed for ${user.telegram_id}`, { err: err.message });
    }
  }
}

module.exports = { openTrade, closeTrade, monitorTrades, updateUserBalances };
