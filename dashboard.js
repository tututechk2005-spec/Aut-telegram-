const { Markup } = require('telegraf');
const { BinanceClient } = require('./binance');
const db = require('./database');
const logger = require('./logger');

// ─── KEYBOARDS ───────────────────────────────────────────────────────────────

function dashboardKeyboard(user) {
  const tradingBtn = user.auto_trading
    ? [Markup.button.callback('🔴 Auto Trading OFF', 'trading_off')]
    : [Markup.button.callback('🟢 Auto Trading ON', 'trading_on')];

  return Markup.inlineKeyboard([
    tradingBtn,
    [
      Markup.button.callback('💰 Balance', 'balance'),
      Markup.button.callback('📈 Active Trades', 'active_trades'),
    ],
    [
      Markup.button.callback('📜 Trade History', 'trade_history'),
      Markup.button.callback('📊 Statistics', 'statistics'),
    ],
    [
      Markup.button.callback('⚙️ Settings', 'user_settings'),
      Markup.button.callback('🔑 Change API', 'change_api'),
    ],
    [Markup.button.callback('🏠 Home', 'home')],
  ]);
}

// ─── DASHBOARD RENDER ────────────────────────────────────────────────────────

function renderDashboard(user) {
  const subEmoji = user.subscription === 'active' ? '✅' : '❌';
  const tradingEmoji = user.auto_trading ? '🟢 ON' : '🔴 OFF';
  const expiry =
    user.subscription === 'active' && user.subscription_expiry
      ? `\n📅 Expiry: <i>${new Date(user.subscription_expiry).toLocaleDateString()}</i>`
      : '';

  return (
    `╔══════════════════════════╗\n` +
    `║   📊 <b>TRADING DASHBOARD</b>   ║\n` +
    `╚══════════════════════════╝\n\n` +
    `👤 <b>User:</b> ${user.first_name || user.username || 'Trader'}\n` +
    `💰 <b>Balance:</b> <code>${(user.balance || 0).toFixed(2)} USDT</code>\n` +
    `🏦 <b>Account:</b> ${user.account_type ? user.account_type.toUpperCase() : 'Not Connected'}\n` +
    `📋 <b>Subscription:</b> ${subEmoji} ${user.subscription.toUpperCase()}${expiry}\n` +
    `🤖 <b>Auto Trading:</b> ${tradingEmoji}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📈 <b>Active Trades:</b> ${user.active_trades || 0}\n` +
    `📦 <b>Total Trades:</b> ${user.total_trades || 0}\n` +
    `✅ <b>Total Profit:</b> <code>+${(user.total_profit || 0).toFixed(2)} USDT</code>\n` +
    `❌ <b>Total Loss:</b> <code>-${(user.total_loss || 0).toFixed(2)} USDT</code>\n` +
    `💹 <b>Net P&L:</b> <code>${((user.total_profit || 0) - (user.total_loss || 0)).toFixed(2)} USDT</code>`
  );
}

// ─── HANDLERS ────────────────────────────────────────────────────────────────

async function showDashboard(ctx, user) {
  const keyboard = dashboardKeyboard(user);
  const text = renderDashboard(user);

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, {
        parse_mode: 'HTML',
        ...keyboard,
      });
    } catch (e) {
      await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
    }
  } else {
    await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
  }
}

async function handleBalance(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user || !user.api_key) {
    return ctx.answerCbQuery('⚠️ Connect Binance first', { show_alert: true });
  }

  await ctx.answerCbQuery('Fetching balance...');

  try {
    const binance = new BinanceClient(user.api_key, user.api_secret, user.account_type);
    const balance = await binance.getBalance();

    await db.users.update(user.telegram_id, { balance: balance.free });

    const msg =
      `💰 <b>Account Balance</b>\n\n` +
      `🟢 <b>Available:</b> <code>${balance.free.toFixed(4)} USDT</code>\n` +
      `🔒 <b>In Orders:</b> <code>${balance.locked.toFixed(4)} USDT</code>\n` +
      `📊 <b>Total:</b> <code>${balance.total.toFixed(4)} USDT</code>\n\n` +
      `🏦 Account Type: ${user.account_type.toUpperCase()}\n` +
      `✅ Can Trade: ${balance.canTrade ? 'Yes' : 'No'}\n` +
      `⏰ Updated: ${new Date().toUTCString()}`;

    await ctx.reply(msg, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
    });
  } catch (err) {
    await ctx.reply('❌ Failed to fetch balance: ' + err.message, {
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
    });
  }
}

async function handleActiveTrades(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found');

  await ctx.answerCbQuery();

  const trades = db.trades.openForUser(user.telegram_id);

  if (!trades.length) {
    return ctx.reply('📈 <b>Active Trades</b>\n\nNo open trades at the moment.', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
    });
  }

  let msg = `📈 <b>Active Trades (${trades.length})</b>\n\n`;

  for (const t of trades.slice(0, 10)) {
    const emoji = t.side === 'BUY' ? '🟢' : '🔴';
    msg +=
      `${emoji} <b>${t.symbol}</b>\n` +
      `   Entry: <code>${t.entry}</code> | SL: <code>${t.sl}</code> | TP: <code>${t.tp}</code>\n` +
      `   Opened: ${new Date(t.open_time).toLocaleString()}\n\n`;
  }

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
  });
}

async function handleTradeHistory(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found');

  await ctx.answerCbQuery();

  const trades = db.trades
    .forUser(user.telegram_id)
    .filter((t) => t.status === 'closed')
    .sort((a, b) => new Date(b.close_time) - new Date(a.close_time))
    .slice(0, 15);

  if (!trades.length) {
    return ctx.reply('📜 <b>Trade History</b>\n\nNo closed trades yet.', {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
    });
  }

  let msg = `📜 <b>Trade History (Last ${trades.length})</b>\n\n`;

  for (const t of trades) {
    const profitEmoji = t.profit >= 0 ? '✅' : '❌';
    msg +=
      `${profitEmoji} <b>${t.symbol}</b> ${t.side}\n` +
      `   P&L: <code>${t.profit >= 0 ? '+' : ''}${t.profit?.toFixed(4)} USDT</code>\n` +
      `   ${new Date(t.close_time).toLocaleDateString()}\n\n`;
  }

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
  });
}

async function handleStatistics(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found');

  await ctx.answerCbQuery();

  const allTrades = db.trades.forUser(user.telegram_id);
  const closed = allTrades.filter((t) => t.status === 'closed');
  const wins = closed.filter((t) => t.profit > 0);
  const losses = closed.filter((t) => t.profit <= 0);
  const winRate = closed.length > 0 ? ((wins.length / closed.length) * 100).toFixed(1) : '0.0';
  const avgWin =
    wins.length > 0
      ? (wins.reduce((s, t) => s + t.profit, 0) / wins.length).toFixed(4)
      : '0';
  const avgLoss =
    losses.length > 0
      ? (losses.reduce((s, t) => s + Math.abs(t.profit), 0) / losses.length).toFixed(4)
      : '0';
  const netPnl = ((user.total_profit || 0) - (user.total_loss || 0)).toFixed(2);

  const msg =
    `📊 <b>Trading Statistics</b>\n\n` +
    `📦 Total Trades: <b>${closed.length}</b>\n` +
    `✅ Wins: <b>${wins.length}</b>\n` +
    `❌ Losses: <b>${losses.length}</b>\n` +
    `🎯 Win Rate: <b>${winRate}%</b>\n\n` +
    `💰 Total Profit: <code>+${(user.total_profit || 0).toFixed(2)} USDT</code>\n` +
    `📉 Total Loss: <code>-${(user.total_loss || 0).toFixed(2)} USDT</code>\n` +
    `💹 Net P&L: <code>${netPnl >= 0 ? '+' : ''}${netPnl} USDT</code>\n\n` +
    `📈 Avg Win: <code>${avgWin} USDT</code>\n` +
    `📉 Avg Loss: <code>${avgLoss} USDT</code>\n` +
    `🔄 Active Trades: <b>${user.active_trades || 0}</b>`;

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
  });
}

async function handleUserSettings(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found');

  await ctx.answerCbQuery();

  const settings = db.settings.get();

  const msg =
    `⚙️ <b>Your Settings</b>\n\n` +
    `⚠️ Risk Per Trade: <b>${settings.risk_percent}%</b>\n` +
    `📊 Max Active Trades: <b>${settings.max_trades}</b>\n` +
    `🔄 Scan Interval: <b>${settings.scan_interval}s</b>\n` +
    `🤖 Auto Trading: <b>${user.auto_trading ? 'ON' : 'OFF'}</b>\n` +
    `🏦 Account Type: <b>${user.account_type || 'N/A'}</b>\n\n` +
    `<i>Contact admin to change risk settings</i>`;

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'dashboard')]]),
  });
}

async function handleAutoTradingOn(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found', { show_alert: true });

  if (!user.api_key) {
    return ctx.answerCbQuery('⚠️ Connect your Binance API first', { show_alert: true });
  }

  if (user.subscription !== 'active') {
    await ctx.answerCbQuery('⚠️ Active subscription required', { show_alert: true });
    return ctx.reply(
      '💳 <b>Subscription Required</b>\n\nYou need an active subscription to enable auto trading.\n\nUse /subscription to view plans.',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('💳 Subscription', 'subscription')]]),
      }
    );
  }

  await db.users.update(user.telegram_id, { auto_trading: true });
  await ctx.answerCbQuery('✅ Auto Trading enabled');

  const updatedUser = db.users.findById(user.telegram_id);
  await showDashboard(ctx, updatedUser);
}

async function handleAutoTradingOff(ctx) {
  const user = db.users.findById(ctx.from.id);
  if (!user) return ctx.answerCbQuery('User not found', { show_alert: true });

  await db.users.update(user.telegram_id, { auto_trading: false });
  await ctx.answerCbQuery('🔴 Auto Trading disabled');

  const updatedUser = db.users.findById(user.telegram_id);
  await showDashboard(ctx, updatedUser);
}

module.exports = {
  showDashboard,
  handleBalance,
  handleActiveTrades,
  handleTradeHistory,
  handleStatistics,
  handleUserSettings,
  handleAutoTradingOn,
  handleAutoTradingOff,
  dashboardKeyboard,
  renderDashboard,
};
