const { Telegraf, Markup, session } = require('telegraf');
const { BinanceClient } = require('./binance');
const {
  showDashboard,
  handleBalance,
  handleActiveTrades,
  handleTradeHistory,
  handleStatistics,
  handleUserSettings,
  handleAutoTradingOn,
  handleAutoTradingOff,
} = require('./dashboard');
const {
  isAdmin,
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
} = require('./admin');
const db = require('./database');
const logger = require('./logger');
const { config } = require('./config');

// ─── SUBSCRIPTION PLANS ──────────────────────────────────────────────────────

const SUBSCRIPTION_PLANS = {
  daily: { label: 'Daily', days: 1, price: '$2.99' },
  weekly: { label: 'Weekly', days: 7, price: '$9.99' },
  monthly: { label: 'Monthly', days: 30, price: '$29.99' },
  lifetime: { label: 'Lifetime', days: null, price: '$99.99' },
};

// ─── BOT SESSIONS ─────────────────────────────────────────────────────────────

const apiSessions = {};

// ─── WELCOME MESSAGE ─────────────────────────────────────────────────────────

function buildWelcomeText(user) {
  const name = user ? user.first_name || user.username || 'Trader' : 'Trader';
  const lines = [
    `┌─────────────────────────┐`,
    `│  🤖 <b>AI CRYPTO TRADING BOT</b>  │`,
    `└─────────────────────────┘`,
    ``,
    `👋 Welcome, <b>${name}</b>!`,
    ``,
    `━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `📡 <b>Live Market Analysis</b>`,
    `🧠 <b>ICT Strategy Engine</b>`,
    `⚡ <b>Instant Trade Execution</b>`,
    `🛡 <b>Built-in Risk Management</b>`,
    ``,
    `━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `📊 <b>Platform Stats</b>`,
    `👥 Users: <b>${db.users.count()}</b>`,
    `📈 Signals Sent: <b>${db.signals.count()}</b>`,
    `💹 Trades Executed: <b>${db.trades.count()}</b>`,
    ``,
    `━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `💎 <b>Strategy Signals Include:</b>`,
    `• Liquidity Sweeps & Order Blocks`,
    `• BOS / CHoCH Structure Breaks`,
    `• Fair Value Gaps (FVG)`,
    `• EMA Trend + RSI + Volume Filter`,
    `• ATR-Based Stop Loss & Take Profit`,
    ``,
    `🚀 <i>Connect Binance and activate auto trading to get started!</i>`,
  ];
  return lines.join('\n');
}

function mainKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🚀 Start / Dashboard', 'dashboard')],
    [
      Markup.button.callback('🔑 Connect Binance', 'connect_binance'),
      Markup.button.callback('📊 Dashboard', 'dashboard'),
    ],
    [
      Markup.button.callback('💳 Subscription', 'subscription'),
      Markup.button.callback('ℹ️ Help', 'help'),
    ],
  ]);
}

// ─── CREATE BOT ──────────────────────────────────────────────────────────────

function createBot() {
  const bot = new Telegraf(config.bot.token);

  // ─── /start ────────────────────────────────────────────────────────────────

  bot.start(async (ctx) => {
    try {
      const from = ctx.from;

      let user = db.users.findById(from.id);
      if (!user) {
        user = await db.users.create({
          telegram_id: from.id,
          username: from.username || '',
          first_name: from.first_name || '',
        });
        logger.info(`New user registered: ${from.id} @${from.username}`);
      }

      const settings = db.settings.get();
      if (settings.maintenance && !isAdmin(ctx)) {
        return ctx.reply('🔧 Bot is under maintenance. Please try again later.');
      }

      const welcomeText = buildWelcomeText(user);

      try {
        await ctx.replyWithPhoto(
          { url: 'https://i.imgur.com/7sMJBgJ.png' },
          {
            caption: welcomeText,
            parse_mode: 'HTML',
            ...mainKeyboard(),
          }
        );
      } catch {
        await ctx.reply(welcomeText, { parse_mode: 'HTML', ...mainKeyboard() });
      }
    } catch (err) {
      logger.error('/start error', { err: err.message });
      await ctx.reply('⚠️ An error occurred. Please try again.');
    }
  });

  // ─── /help ─────────────────────────────────────────────────────────────────

  bot.command('help', async (ctx) => {
    const msg =
      `ℹ️ <b>Help & Commands</b>\n\n` +
      `<b>User Commands:</b>\n` +
      `/start — Main menu\n` +
      `/dashboard — Open dashboard\n` +
      `/connect — Connect Binance\n` +
      `/subscription — View plans\n` +
      `/signals — Recent signals\n` +
      `/trades — Your open trades\n` +
      `/help — This message\n\n` +
      `<b>How it works:</b>\n` +
      `1. Connect your Binance API\n` +
      `2. Activate a subscription\n` +
      `3. Enable Auto Trading\n` +
      `4. Bot trades automatically 24/7\n\n` +
      `<b>Strategy:</b>\n` +
      `ICT-based strategy using Order Blocks, FVG, BOS/CHoCH, Liquidity Sweeps, EMA, RSI & Volume\n\n` +
      `<b>Risk Management:</b>\n` +
      `• 1% risk per trade\n` +
      `• Max 5 concurrent trades\n` +
      `• Auto SL & TP placement\n` +
      `• Daily loss protection (5%)\n\n` +
      `📧 Support: Contact @admin`;

    await ctx.reply(msg, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('🏠 Home', 'home')]]),
    });
  });

  // ─── /dashboard ────────────────────────────────────────────────────────────

  bot.command('dashboard', async (ctx) => {
    const user = db.users.findById(ctx.from.id);
    if (!user) return ctx.reply('Use /start first.');
    await showDashboard(ctx, user);
  });

  // ─── /signals ──────────────────────────────────────────────────────────────

  bot.command('signals', async (ctx) => {
    const signals = db.signals.recent(10);
    if (!signals.length) return ctx.reply('📡 No signals generated yet. Scan in progress...');

    let msg = `📡 <b>Recent Signals (${signals.length})</b>\n\n`;
    for (const s of signals) {
      const emoji = s.signal === 'BUY' ? '🟢' : '🔴';
      msg +=
        `${emoji} <b>${s.signal} ${s.symbol}</b>\n` +
        `Entry: <code>${s.entry}</code> | Conf: <b>${s.confidence}</b>\n` +
        `${new Date(s.timestamp).toLocaleString()}\n\n`;
    }

    await ctx.reply(msg, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([[Markup.button.callback('🏠 Home', 'home')]]),
    });
  });

  // ─── /connect ──────────────────────────────────────────────────────────────

  bot.command('connect', async (ctx) => {
    await ctx.reply(
      '🔑 <b>Connect Binance</b>\n\nSelect your account type:',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback('🟢 Real Account', 'account_real'),
            Markup.button.callback('🟡 Testnet Account', 'account_testnet'),
          ],
          [Markup.button.callback('❌ Cancel', 'home')],
        ]),
      }
    );
  });

  // ─── /subscription ─────────────────────────────────────────────────────────

  bot.command('subscription', async (ctx) => {
    const user = db.users.findById(ctx.from.id);
    if (!user) return ctx.reply('Use /start first.');
    await showSubscription(ctx, user);
  });

  // ─── /admin ────────────────────────────────────────────────────────────────

  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.reply('⛔ Access denied.');
    await showAdminPanel(ctx);
  });

  // ─── CALLBACK: HOME ────────────────────────────────────────────────────────

  bot.action('home', async (ctx) => {
    await ctx.answerCbQuery();
    const user = db.users.findById(ctx.from.id);
    const welcomeText = buildWelcomeText(user);
    try {
      await ctx.editMessageText(welcomeText, { parse_mode: 'HTML', ...mainKeyboard() });
    } catch {
      await ctx.reply(welcomeText, { parse_mode: 'HTML', ...mainKeyboard() });
    }
  });

  // ─── CALLBACK: DASHBOARD ───────────────────────────────────────────────────

  bot.action('dashboard', async (ctx) => {
    await ctx.answerCbQuery();
    const user = db.users.findById(ctx.from.id);
    if (!user) return ctx.reply('Use /start first.');
    await showDashboard(ctx, user);
  });

  // ─── CALLBACK: HELP ────────────────────────────────────────────────────────

  bot.action('help', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      `ℹ️ <b>Help</b>\n\n` +
        `Use the buttons below to navigate.\n\n` +
        `• Connect Binance to link your account\n` +
        `• Subscribe to unlock auto trading\n` +
        `• Enable Auto Trading ON from dashboard\n\n` +
        `The bot runs 24/7 and will notify you of every signal and trade.`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('🏠 Home', 'home')]]),
      }
    );
  });

  // ─── CALLBACK: CONNECT BINANCE ─────────────────────────────────────────────

  bot.action('connect_binance', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      '🔑 <b>Connect Binance</b>\n\nSelect your account type:',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback('🟢 Real Account', 'account_real'),
            Markup.button.callback('🟡 Testnet Account', 'account_testnet'),
          ],
          [Markup.button.callback('❌ Cancel', 'home')],
        ]),
      }
    );
  });

  // ─── CALLBACK: ACCOUNT TYPE ────────────────────────────────────────────────

  bot.action(/^account_(real|testnet)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const accountType = ctx.match[1];
    apiSessions[ctx.from.id] = { step: 'api_key', accountType };

    await ctx.reply(
      `${accountType === 'real' ? '🟢 Real Account' : '🟡 Testnet Account'} selected.\n\n` +
        `🔑 Please enter your Binance <b>API Key</b>:`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'home')]]),
      }
    );
  });

  // ─── CALLBACK: AUTO TRADING ────────────────────────────────────────────────

  bot.action('trading_on', handleAutoTradingOn);
  bot.action('trading_off', handleAutoTradingOff);

  // ─── CALLBACK: DASHBOARD TABS ──────────────────────────────────────────────

  bot.action('balance', handleBalance);
  bot.action('active_trades', handleActiveTrades);
  bot.action('trade_history', handleTradeHistory);
  bot.action('statistics', handleStatistics);
  bot.action('user_settings', handleUserSettings);

  // ─── CALLBACK: CHANGE API ──────────────────────────────────────────────────

  bot.action('change_api', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      '🔑 <b>Change API Keys</b>\n\nSelect account type:',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback('🟢 Real Account', 'account_real'),
            Markup.button.callback('🟡 Testnet Account', 'account_testnet'),
          ],
          [Markup.button.callback('❌ Cancel', 'dashboard')],
        ]),
      }
    );
  });

  // ─── CALLBACK: SUBSCRIPTION ────────────────────────────────────────────────

  bot.action('subscription', async (ctx) => {
    await ctx.answerCbQuery();
    const user = db.users.findById(ctx.from.id);
    await showSubscription(ctx, user);
  });

  async function showSubscription(ctx, user) {
    const sub = user?.subscription === 'active';
    const expiry =
      sub && user.subscription_expiry
        ? `\n📅 Expires: ${new Date(user.subscription_expiry).toLocaleDateString()}`
        : '';

    const msg =
      `💳 <b>Subscription Plans</b>\n\n` +
      `Current Status: ${sub ? '✅ Active' : '❌ Inactive'}${expiry}\n` +
      `Plan: ${user?.plan ? user.plan.toUpperCase() : 'None'}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `📅 <b>Daily</b> — $2.99/day\n` +
      `📆 <b>Weekly</b> — $9.99/week\n` +
      `🗓 <b>Monthly</b> — $29.99/month\n` +
      `♾️ <b>Lifetime</b> — $99.99 one-time\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>Contact admin to purchase a subscription. Send your Telegram ID: </i><code>${user?.telegram_id}</code>`;

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('📋 Copy My ID', 'copy_id')],
      [Markup.button.callback('🏠 Home', 'home')],
    ]);

    if (ctx.callbackQuery) {
      try {
        await ctx.editMessageText(msg, { parse_mode: 'HTML', ...keyboard });
      } catch {
        await ctx.reply(msg, { parse_mode: 'HTML', ...keyboard });
      }
    } else {
      await ctx.reply(msg, { parse_mode: 'HTML', ...keyboard });
    }
  }

  bot.action('copy_id', async (ctx) => {
    await ctx.answerCbQuery(`Your ID: ${ctx.from.id}`, { show_alert: true });
  });

  // ─── ADMIN CALLBACKS ───────────────────────────────────────────────────────

  bot.action('admin_panel', async (ctx) => {
    await ctx.answerCbQuery();
    await showAdminPanel(ctx);
  });
  bot.action('admin_users', handleAdminUsers);
  bot.action('admin_trades', handleAdminTrades);
  bot.action('admin_stats', handleAdminStats);
  bot.action('admin_broadcast', handleAdminBroadcast);
  bot.action('admin_settings', handleAdminSettings);
  bot.action('admin_logs', handleAdminLogs);
  bot.action('admin_export', handleAdminExport);
  bot.action('admin_restart', handleAdminRestart);

  bot.action('admin_set_risk', (ctx) => promptSetting(ctx, 'risk_percent', 'Risk Percent'));
  bot.action('admin_set_interval', (ctx) => promptSetting(ctx, 'scan_interval', 'Scan Interval (seconds)'));
  bot.action('admin_set_maxTrades', (ctx) => promptSetting(ctx, 'max_trades', 'Max Active Trades'));

  bot.action('admin_ban_prompt', (ctx) => promptUserAction(ctx, 'ban'));
  bot.action('admin_unban_prompt', (ctx) => promptUserAction(ctx, 'unban'));
  bot.action('admin_delete_prompt', (ctx) => promptUserAction(ctx, 'delete'));
  bot.action('admin_grant_sub', (ctx) => promptUserAction(ctx, 'grant_sub'));

  bot.action(/^grant_plan_/, (ctx) => handleGrantPlan(ctx, bot));

  // ─── TEXT MESSAGE HANDLER ──────────────────────────────────────────────────

  bot.on('text', async (ctx) => {
    const userId = ctx.from.id;
    const text = ctx.message.text;

    if (text.startsWith('/')) return;

    // Admin broadcast
    if (broadcastSessions[userId]) {
      await handleBroadcastMessage(ctx, bot);
      return;
    }

    // Admin setting input
    if (settingSessions[userId]) {
      await handleSettingInput(ctx);
      return;
    }

    // Admin user action input
    if (actionSessions[userId]) {
      await handleUserActionInput(ctx, bot);
      return;
    }

    // API key flow
    const session = apiSessions[userId];
    if (!session) return;

    if (session.step === 'api_key') {
      apiSessions[userId] = { ...session, api_key: text.trim(), step: 'api_secret' };
      await ctx.reply(
        '✅ API Key saved.\n\n🔐 Now enter your Binance <b>Secret Key</b>:',
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'home')]]),
        }
      );
    } else if (session.step === 'api_secret') {
      const { api_key, accountType } = session;
      const api_secret = text.trim();

      delete apiSessions[userId];

      await ctx.reply('🔄 Verifying API credentials...');

      try {
        const binance = new BinanceClient(api_key, api_secret, accountType);
        const verification = await binance.verifyCredentials();

        if (!verification.valid) {
          return ctx.reply(
            `❌ <b>Invalid API Key or Secret Key</b>\n\n${verification.error || 'Check your credentials and try again.'}\n\nMake sure:\n• Spot trading is enabled\n• IP restriction is off\n• Read info & Spot trading permissions are ON`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('🔄 Try Again', 'connect_binance')],
                [Markup.button.callback('🏠 Home', 'home')],
              ]),
            }
          );
        }

        await db.users.update(userId, {
          api_key,
          api_secret,
          account_type: accountType,
          balance: verification.usdtBalance,
        });

        const user = db.users.findById(userId);

        const successMsg =
          `✅ <b>Binance Connected Successfully!</b>\n\n` +
          `🏦 Account Type: <b>${accountType.toUpperCase()}</b>\n` +
          `💰 Balance: <code>${verification.usdtBalance.toFixed(4)} USDT</code>\n` +
          `✅ Can Trade: <b>${verification.canTrade ? 'Yes' : 'No'}</b>\n` +
          `💳 Subscription: <b>${user.subscription.toUpperCase()}</b>\n` +
          `🤖 Auto Trading: <b>${user.auto_trading ? 'ON' : 'OFF'}</b>\n\n` +
          `<i>Opening your dashboard...</i>`;

        await ctx.reply(successMsg, { parse_mode: 'HTML' });

        setTimeout(async () => {
          try {
            await showDashboard(ctx, db.users.findById(userId));
          } catch {}
        }, 1000);

        logger.info(`Binance connected for user ${userId}`, { accountType });
      } catch (err) {
        logger.error('API verification error', { err: err.message, userId });
        await ctx.reply(
          `❌ <b>Verification Failed</b>\n\n${err.message}`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([[Markup.button.callback('🔄 Try Again', 'connect_binance')]]),
          }
        );
      }
    }
  });

  // ─── ERROR HANDLER ─────────────────────────────────────────────────────────

  bot.catch((err, ctx) => {
    logger.error('Bot error', { err: err.message, update: ctx.updateType });
  });

  return bot;
}

module.exports = { createBot };
