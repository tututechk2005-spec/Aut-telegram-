const { publicClient, BinanceClient } = require('./binance');
const { analyzeSymbol } = require('./strategy');
const { openTrade, monitorTrades, updateUserBalances } = require('./trading');
const db = require('./database');
const logger = require('./logger');

let scannerTimer = null;
let monitorTimer = null;
let balanceTimer = null;
let isScanning = false;
let botInstance = null;

// ─── NOTIFY USER ─────────────────────────────────────────────────────────────

async function notifyUser(telegramId, message, extra = {}) {
  if (!botInstance) return;
  try {
    await botInstance.telegram.sendMessage(telegramId, message, {
      parse_mode: 'HTML',
      ...extra,
    });
  } catch (err) {
    logger.warn(`Failed to notify user ${telegramId}`, { err: err.message });
  }
}

// ─── SIGNAL BROADCAST ────────────────────────────────────────────────────────

async function broadcastSignal(signal) {
  const users = db.users
    .getAll()
    .filter((u) => u.subscription === 'active' && !u.banned);

  const msg =
    `${signal.signal === 'BUY' ? '🟢' : '🔴'} <b>${signal.signal} ${signal.symbol}</b>\n\n` +
    `📍 Entry: <code>${signal.entry}</code>\n` +
    `🛡 Stop Loss: <code>${signal.sl}</code>\n` +
    `🎯 Take Profit: <code>${signal.tp}</code>\n` +
    `⚖️ Risk/Reward: <b>${signal.rr}R</b>\n` +
    `📊 Confidence: <b>${signal.confidence}</b>\n` +
    `✅ Confirmations: ${signal.confirmations.join(', ')}\n` +
    `⏰ ${new Date(signal.timestamp).toUTCString()}`;

  for (const user of users) {
    await notifyUser(user.telegram_id, msg);
  }
}

// ─── MARKET SCANNER ──────────────────────────────────────────────────────────

async function runMarketScan() {
  if (isScanning) return;
  isScanning = true;

  try {
    const settings = db.settings.get();
    logger.info('Market scan started');

    const pairs = await publicClient.getActivePairs(500000);
    if (!pairs.length) {
      logger.warn('No active pairs found');
      return;
    }

    logger.info(`Scanning ${pairs.length} pairs`);

    // Process in batches of 10 to avoid rate limits
    const BATCH_SIZE = 10;
    const signals = [];

    for (let i = 0; i < Math.min(pairs.length, 50); i += BATCH_SIZE) {
      const batch = pairs.slice(i, i + BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((p) => analyzeSymbol(publicClient, p.symbol))
      );

      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
          signals.push(result.value);
        }
      }

      // Rate-limit pause between batches
      if (i + BATCH_SIZE < Math.min(pairs.length, 50)) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    logger.info(`Scan complete: ${signals.length} signals found`);

    for (const signal of signals) {
      const saved = await db.signals.create(signal);
      signal.signal_id = saved.signal_id;

      // Broadcast to subscribed users
      await broadcastSignal(saved);

      // Auto-execute for users with auto_trading ON
      const autoUsers = db.users
        .getAll()
        .filter(
          (u) =>
            u.auto_trading &&
            u.subscription === 'active' &&
            u.api_key &&
            !u.banned
        );

      for (const user of autoUsers) {
        const result = await openTrade(user, signal);
        if (result.success) {
          const emoji = signal.signal === 'BUY' ? '🟢' : '🔴';
          await notifyUser(
            user.telegram_id,
            `${emoji} <b>Trade Opened Automatically</b>\n\n` +
              `📌 ${signal.signal} <b>${signal.symbol}</b>\n` +
              `📍 Entry: <code>${result.trade.entry}</code>\n` +
              `🛡 SL: <code>${result.trade.sl}</code>\n` +
              `🎯 TP: <code>${result.trade.tp}</code>\n` +
              `📦 Qty: <code>${result.trade.quantity}</code>\n` +
              `🆔 Trade ID: <code>${result.trade.trade_id.slice(0, 8)}</code>`
          );
        }
      }
    }
  } catch (err) {
    logger.error('Market scan error', { err: err.message });
  } finally {
    isScanning = false;
  }
}

// ─── TRADE MONITOR ───────────────────────────────────────────────────────────

async function runTradeMonitor() {
  try {
    await monitorTrades(publicClient);

    // Notify users of closed trades
    const recentlyClosed = db.trades
      .getAll()
      .filter((t) => {
        if (t.status !== 'closed' || !t.close_time) return false;
        const closeMs = new Date(t.close_time).getTime();
        return Date.now() - closeMs < 65000 && t.notified !== true;
      });

    for (const trade of recentlyClosed) {
      const user = db.users.findById(trade.user_id);
      if (!user) continue;

      const profitEmoji = trade.profit >= 0 ? '✅' : '❌';
      const msg =
        `${profitEmoji} <b>Trade Closed</b>\n\n` +
        `📌 ${trade.side} <b>${trade.symbol}</b>\n` +
        `📍 Entry: <code>${trade.entry}</code>\n` +
        `📤 Close: <code>${trade.close_price || 'N/A'}</code>\n` +
        `💰 P&L: <b>${trade.profit >= 0 ? '+' : ''}${trade.profit} USDT</b>\n` +
        `📋 Reason: ${trade.close_reason || 'Manual'}\n` +
        `🕐 Duration: ${getDuration(trade.open_time, trade.close_time)}`;

      await notifyUser(user.telegram_id, msg);
      await db.trades.update(trade.trade_id, { notified: true });
    }
  } catch (err) {
    logger.error('Trade monitor error', { err: err.message });
  }
}

function getDuration(start, end) {
  const ms = new Date(end) - new Date(start);
  const mins = Math.floor(ms / 60000);
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) return `${hrs}h ${mins % 60}m`;
  return `${mins}m`;
}

// ─── BALANCE UPDATER ─────────────────────────────────────────────────────────

async function runBalanceUpdate() {
  try {
    await updateUserBalances();
    logger.debug('Balance update complete');
  } catch (err) {
    logger.error('Balance update error', { err: err.message });
  }
}

// ─── SUBSCRIPTION CHECK ──────────────────────────────────────────────────────

async function checkExpiredSubscriptions() {
  const users = db.users.getAll();
  const now = new Date();

  for (const user of users) {
    if (
      user.subscription === 'active' &&
      user.subscription_expiry &&
      user.plan !== 'lifetime'
    ) {
      const expiry = new Date(user.subscription_expiry);
      if (now > expiry) {
        await db.users.update(user.telegram_id, {
          subscription: 'inactive',
          auto_trading: false,
        });
        await notifyUser(
          user.telegram_id,
          '⚠️ <b>Subscription Expired</b>\n\nYour subscription has expired. Auto trading has been paused.\n\nRenew with /subscription to continue trading.'
        );
        logger.info(`Subscription expired for user ${user.telegram_id}`);
      }
    }
  }
}

// ─── START / STOP ─────────────────────────────────────────────────────────────

function start(bot) {
  botInstance = bot;
  const settings = db.settings.get();
  const scanMs = (settings.scan_interval || 30) * 1000;

  logger.info('Starting background workers', { scanInterval: scanMs });

  // Initial run
  setTimeout(() => runMarketScan(), 5000);

  scannerTimer = setInterval(runMarketScan, scanMs);
  monitorTimer = setInterval(runTradeMonitor, 15000);
  balanceTimer = setInterval(runBalanceUpdate, 60000);
  setInterval(checkExpiredSubscriptions, 300000); // every 5 min

  logger.info('Background workers started');
}

function stop() {
  if (scannerTimer) clearInterval(scannerTimer);
  if (monitorTimer) clearInterval(monitorTimer);
  if (balanceTimer) clearInterval(balanceTimer);
  logger.info('Background workers stopped');
}

function setScanInterval(seconds) {
  if (scannerTimer) clearInterval(scannerTimer);
  scannerTimer = setInterval(runMarketScan, seconds * 1000);
  logger.info(`Scan interval updated to ${seconds}s`);
}

module.exports = { start, stop, setScanInterval, runMarketScan };
