const { Markup } = require('telegraf');
const db = require('./database');
const logger = require('./logger');
const { config } = require('./config');

// ─── AUTH CHECK ──────────────────────────────────────────────────────────────

function isAdmin(ctx) {
  return String(ctx.from.id) === String(config.bot.adminChatId);
}

function requireAdmin(ctx, next) {
  if (!isAdmin(ctx)) {
    return ctx.reply('⛔ Access denied.');
  }
  return next();
}

// ─── ADMIN KEYBOARD ──────────────────────────────────────────────────────────

function adminKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('👥 Users', 'admin_users'),
      Markup.button.callback('📈 Trades', 'admin_trades'),
    ],
    [
      Markup.button.callback('📊 Statistics', 'admin_stats'),
      Markup.button.callback('📢 Broadcast', 'admin_broadcast'),
    ],
    [
      Markup.button.callback('⚙️ Settings', 'admin_settings'),
      Markup.button.callback('📥 Export Data', 'admin_export'),
    ],
    [
      Markup.button.callback('📋 Logs', 'admin_logs'),
      Markup.button.callback('🔄 Restart Bot', 'admin_restart'),
    ],
  ]);
}

// ─── ADMIN PANEL ─────────────────────────────────────────────────────────────

async function showAdminPanel(ctx) {
  if (!isAdmin(ctx)) return ctx.reply('⛔ Access denied.');

  const totalUsers = db.users.count();
  const activeTraders = db.users.countActive();
  const subscribedUsers = db.users.countSubscribed();
  const totalTrades = db.trades.count();
  const openTrades = db.trades.countOpen();
  const totalSignals = db.signals.count();
  const totalProfit = db.trades.totalProfit();

  const msg =
    `🔐 <b>ADMIN PANEL</b>\n\n` +
    `👥 Total Users: <b>${totalUsers}</b>\n` +
    `🤖 Active Traders: <b>${activeTraders}</b>\n` +
    `💳 Subscribed: <b>${subscribedUsers}</b>\n\n` +
    `📈 Total Trades: <b>${totalTrades}</b>\n` +
    `🔓 Open Trades: <b>${openTrades}</b>\n` +
    `📡 Total Signals: <b>${totalSignals}</b>\n` +
    `💰 Total P&L: <b>${totalProfit} USDT</b>\n\n` +
    `⏰ ${new Date().toUTCString()}`;

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(msg, { parse_mode: 'HTML', ...adminKeyboard() });
    } catch {
      await ctx.reply(msg, { parse_mode: 'HTML', ...adminKeyboard() });
    }
  } else {
    await ctx.reply(msg, { parse_mode: 'HTML', ...adminKeyboard() });
  }
}

// ─── USERS ───────────────────────────────────────────────────────────────────

async function handleAdminUsers(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  const users = db.users.getAll().slice(0, 20);

  if (!users.length) {
    return ctx.reply('No users found.', {
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]]),
    });
  }

  let msg = `👥 <b>Users (${db.users.count()} total)</b>\n\n`;
  for (const u of users) {
    const sub = u.subscription === 'active' ? '✅' : '❌';
    const trading = u.auto_trading ? '🤖' : '⏹️';
    const banned = u.banned ? '🚫' : '';
    msg += `${sub}${trading}${banned} <b>${u.first_name || u.username || 'N/A'}</b> [<code>${u.telegram_id}</code>]\n`;
    msg += `   Balance: ${(u.balance || 0).toFixed(2)} USDT | Trades: ${u.total_trades || 0}\n\n`;
  }

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([
      [
        Markup.button.callback('🔒 Ban User', 'admin_ban_prompt'),
        Markup.button.callback('✅ Unban User', 'admin_unban_prompt'),
      ],
      [
        Markup.button.callback('🗑 Delete User', 'admin_delete_prompt'),
        Markup.button.callback('💳 Grant Sub', 'admin_grant_sub'),
      ],
      [Markup.button.callback('◀️ Back', 'admin_panel')],
    ]),
  });
}

// ─── TRADES ──────────────────────────────────────────────────────────────────

async function handleAdminTrades(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  const trades = db.trades
    .getAll()
    .sort((a, b) => new Date(b.open_time) - new Date(a.open_time))
    .slice(0, 15);

  if (!trades.length) {
    return ctx.reply('No trades found.', {
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]]),
    });
  }

  let msg = `📈 <b>Recent Trades (${db.trades.count()} total)</b>\n\n`;
  for (const t of trades) {
    const statusEmoji = t.status === 'open' ? '🟡' : t.profit >= 0 ? '✅' : '❌';
    msg +=
      `${statusEmoji} <b>${t.symbol}</b> ${t.side} | User: <code>${t.user_id}</code>\n` +
      `   Entry: ${t.entry} | P&L: ${(t.profit || 0).toFixed(4)}\n\n`;
  }

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]]),
  });
}

// ─── STATISTICS ──────────────────────────────────────────────────────────────

async function handleAdminStats(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  const users = db.users.getAll();
  const trades = db.trades.getAll();
  const signals = db.signals.getAll();

  const closedTrades = trades.filter((t) => t.status === 'closed');
  const winTrades = closedTrades.filter((t) => t.profit > 0);
  const winRate =
    closedTrades.length > 0 ? ((winTrades.length / closedTrades.length) * 100).toFixed(1) : '0';

  const totalProfit = closedTrades
    .filter((t) => t.profit > 0)
    .reduce((s, t) => s + t.profit, 0)
    .toFixed(2);
  const totalLoss = closedTrades
    .filter((t) => t.profit < 0)
    .reduce((s, t) => s + Math.abs(t.profit), 0)
    .toFixed(2);

  const msg =
    `📊 <b>Bot Statistics</b>\n\n` +
    `👥 <b>Users</b>\n` +
    `   Total: ${users.length}\n` +
    `   Subscribed: ${users.filter((u) => u.subscription === 'active').length}\n` +
    `   Auto Trading: ${users.filter((u) => u.auto_trading).length}\n` +
    `   Banned: ${users.filter((u) => u.banned).length}\n\n` +
    `📈 <b>Trades</b>\n` +
    `   Total: ${trades.length}\n` +
    `   Open: ${trades.filter((t) => t.status === 'open').length}\n` +
    `   Closed: ${closedTrades.length}\n` +
    `   Win Rate: ${winRate}%\n\n` +
    `💰 <b>Financials</b>\n` +
    `   Total Profit: +${totalProfit} USDT\n` +
    `   Total Loss: -${totalLoss} USDT\n` +
    `   Net P&L: ${(parseFloat(totalProfit) - parseFloat(totalLoss)).toFixed(2)} USDT\n\n` +
    `📡 <b>Signals</b>\n` +
    `   Total Generated: ${signals.length}`;

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]]),
  });
}

// ─── BROADCAST ───────────────────────────────────────────────────────────────

const broadcastSessions = {};

async function handleAdminBroadcast(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  broadcastSessions[ctx.from.id] = { step: 'awaiting_message' };

  await ctx.reply(
    '📢 <b>Broadcast Message</b>\n\nSend the message you want to broadcast to all users.\n\n<i>Reply with /cancel to abort.</i>',
    {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'admin_panel')]]),
    }
  );
}

async function handleBroadcastMessage(ctx, bot) {
  if (!isAdmin(ctx)) return;
  if (!broadcastSessions[ctx.from.id]) return false;

  const text = ctx.message.text;
  if (text === '/cancel') {
    delete broadcastSessions[ctx.from.id];
    return ctx.reply('Broadcast cancelled.');
  }

  delete broadcastSessions[ctx.from.id];

  const users = db.users.getAll().filter((u) => !u.banned);
  let sent = 0;
  let failed = 0;

  await ctx.reply(`📢 Broadcasting to ${users.length} users...`);

  for (const user of users) {
    try {
      await bot.telegram.sendMessage(user.telegram_id, `📢 <b>Announcement</b>\n\n${text}`, {
        parse_mode: 'HTML',
      });
      sent++;
    } catch (err) {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  await ctx.reply(
    `✅ Broadcast complete\n✅ Sent: ${sent}\n❌ Failed: ${failed}`,
    Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]])
  );

  return true;
}

// ─── SETTINGS ────────────────────────────────────────────────────────────────

async function handleAdminSettings(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  const settings = db.settings.get();

  const msg =
    `⚙️ <b>Bot Settings</b>\n\n` +
    `⚠️ Risk Per Trade: <b>${settings.risk_percent}%</b>\n` +
    `🔄 Scan Interval: <b>${settings.scan_interval}s</b>\n` +
    `📈 Max Active Trades: <b>${settings.max_trades}</b>\n` +
    `🔧 Maintenance: <b>${settings.maintenance ? 'ON' : 'OFF'}</b>`;

  await ctx.reply(msg, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('⚠️ Set Risk %', 'admin_set_risk')],
      [Markup.button.callback('🔄 Set Scan Interval', 'admin_set_interval')],
      [Markup.button.callback('📈 Set Max Trades', 'admin_set_maxTrades')],
      [Markup.button.callback('◀️ Back', 'admin_panel')],
    ]),
  });
}

// ─── ADMIN SETTING SESSIONS ──────────────────────────────────────────────────

const settingSessions = {};

async function promptSetting(ctx, key, label) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();
  settingSessions[ctx.from.id] = { key };
  await ctx.reply(`⚙️ Enter new value for <b>${label}</b>:`, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'admin_settings')]]),
  });
}

async function handleSettingInput(ctx) {
  if (!isAdmin(ctx)) return false;
  const session = settingSessions[ctx.from.id];
  if (!session) return false;

  const value = parseFloat(ctx.message.text);
  if (isNaN(value) || value <= 0) {
    await ctx.reply('❌ Invalid value. Please enter a positive number.');
    return true;
  }

  await db.settings.update({ [session.key]: value });
  delete settingSessions[ctx.from.id];

  await ctx.reply(
    `✅ <b>${session.key}</b> updated to <code>${value}</code>`,
    {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Settings', 'admin_settings')]]),
    }
  );
  return true;
}

// ─── BAN / UNBAN / DELETE ────────────────────────────────────────────────────

const actionSessions = {};

async function promptUserAction(ctx, action) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();
  actionSessions[ctx.from.id] = { action };
  const labels = { ban: '🔒 Ban', unban: '✅ Unban', delete: '🗑 Delete', grant_sub: '💳 Grant Subscription' };
  await ctx.reply(
    `${labels[action] || action}\n\nEnter the Telegram ID of the user:`,
    Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'admin_users')]])
  );
}

async function handleUserActionInput(ctx, bot) {
  if (!isAdmin(ctx)) return false;
  const session = actionSessions[ctx.from.id];
  if (!session) return false;

  const targetId = ctx.message.text.trim();
  const user = db.users.findById(targetId);

  if (!user) {
    await ctx.reply('❌ User not found.');
    delete actionSessions[ctx.from.id];
    return true;
  }

  delete actionSessions[ctx.from.id];

  if (session.action === 'ban') {
    await db.users.update(targetId, { banned: true, auto_trading: false });
    await ctx.reply(`🔒 User <code>${targetId}</code> has been banned.`, { parse_mode: 'HTML' });
    try {
      await bot.telegram.sendMessage(targetId, '🔒 Your account has been banned. Contact support.');
    } catch {}
  } else if (session.action === 'unban') {
    await db.users.update(targetId, { banned: false });
    await ctx.reply(`✅ User <code>${targetId}</code> has been unbanned.`, { parse_mode: 'HTML' });
    try {
      await bot.telegram.sendMessage(targetId, '✅ Your account has been unbanned.');
    } catch {}
  } else if (session.action === 'delete') {
    await db.users.delete(targetId);
    await ctx.reply(`🗑 User <code>${targetId}</code> has been deleted.`, { parse_mode: 'HTML' });
  } else if (session.action === 'grant_sub') {
    // Prompt for plan
    actionSessions[ctx.from.id] = { action: 'grant_sub_plan', targetId };
    return ctx.reply(
      'Select subscription plan:',
      Markup.inlineKeyboard([
        [
          Markup.button.callback('Daily', `grant_plan_daily_${targetId}`),
          Markup.button.callback('Weekly', `grant_plan_weekly_${targetId}`),
        ],
        [
          Markup.button.callback('Monthly', `grant_plan_monthly_${targetId}`),
          Markup.button.callback('Lifetime', `grant_plan_lifetime_${targetId}`),
        ],
      ])
    );
  }

  return true;
}

async function handleGrantPlan(ctx, bot) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });

  const data = ctx.callbackQuery.data;
  const match = data.match(/^grant_plan_(\w+)_(.+)$/);
  if (!match) return;

  const [, plan, targetId] = match;
  const durations = { daily: 1, weekly: 7, monthly: 30, lifetime: null };
  const days = durations[plan];

  let expiry = null;
  if (days !== null) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    expiry = date.toISOString();
  }

  await db.users.update(targetId, {
    subscription: 'active',
    plan,
    subscription_expiry: expiry,
  });

  await ctx.answerCbQuery(`✅ Granted ${plan} subscription`);
  await ctx.reply(
    `✅ <b>${plan.toUpperCase()}</b> subscription granted to <code>${targetId}</code>`,
    { parse_mode: 'HTML' }
  );

  try {
    await bot.telegram.sendMessage(
      targetId,
      `🎉 <b>Subscription Activated!</b>\n\nYour <b>${plan.toUpperCase()}</b> plan is now active.\n` +
        (expiry ? `Expires: ${new Date(expiry).toLocaleDateString()}\n` : 'Lifetime access!\n') +
        '\nYou can now enable Auto Trading from your dashboard.',
      { parse_mode: 'HTML' }
    );
  } catch {}
}

// ─── LOGS ────────────────────────────────────────────────────────────────────

async function handleAdminLogs(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();

  const logs = logger.getLogs(30);
  const text = logs.length ? logs.join('\n') : 'No logs available.';

  await ctx.reply(`📋 <b>Recent Logs</b>\n\n<pre>${text.slice(-3500)}</pre>`, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([[Markup.button.callback('◀️ Back', 'admin_panel')]]),
  });
}

// ─── EXPORT ──────────────────────────────────────────────────────────────────

async function handleAdminExport(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery('Preparing export...');

  const data = {
    exported_at: new Date().toISOString(),
    users: db.users.getAll().map((u) => ({ ...u, api_key: '***', api_secret: '***' })),
    trades: db.trades.getAll(),
    signals: db.signals.recent(100),
    settings: db.settings.get(),
  };

  const json = JSON.stringify(data, null, 2);
  const buf = Buffer.from(json, 'utf8');

  try {
    await ctx.replyWithDocument(
      { source: buf, filename: `export_${Date.now()}.json` },
      { caption: '📥 Bot data export' }
    );
  } catch (err) {
    await ctx.reply('❌ Export failed: ' + err.message);
  }
}

// ─── RESTART ─────────────────────────────────────────────────────────────────

async function handleAdminRestart(ctx) {
  if (!isAdmin(ctx)) return ctx.answerCbQuery('⛔ Denied', { show_alert: true });
  await ctx.answerCbQuery();
  await ctx.reply('🔄 Restarting bot...');
  logger.info('Admin triggered restart');
  setTimeout(() => process.exit(0), 1000);
}

module.exports = {
  isAdmin,
  requireAdmin,
  showAdminPanel,
  handleAdminUsers,
  handleAdminTrades,
  handleAdminStats,
  handleAdminBroadcast,
  handleBroadcastMessage,
  handleAdminSettings,
  promptSetting,
  handleSettingInput,
  promptUserAction,
  handleUserActionInput,
  handleGrantPlan,
  handleAdminLogs,
  handleAdminExport,
  handleAdminRestart,
  broadcastSessions,
  settingSessions,
  actionSessions,
};
