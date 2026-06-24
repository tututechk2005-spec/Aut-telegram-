process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled rejection:', reason);
});

const { validateConfig } = require('./config');
const { createBot } = require('./bot');
const scheduler = require('./scheduler');
const db = require('./database');
const logger = require('./logger');

async function main() {
  // ─── VALIDATE CONFIG ───────────────────────────────────────────────────────
  try {
    validateConfig();
  } catch (err) {
    console.error('[STARTUP ERROR]', err.message);
    process.exit(1);
  }

  // ─── INITIALISE JSON DB ───────────────────────────────────────────────────
  const fs = require('fs');
  const { config } = require('./config');

  const defaults = {
    [config.paths.users]: [],
    [config.paths.trades]: [],
    [config.paths.signals]: [],
    [config.paths.settings]: {
      risk_percent: parseFloat(process.env.DEFAULT_RISK_PERCENT || '1'),
      scan_interval: parseInt(process.env.SCAN_INTERVAL || '30'),
      max_trades: parseInt(process.env.MAX_ACTIVE_TRADES || '5'),
      welcome_message: '',
      trading_pairs: [],
      maintenance: false,
    },
  };

  for (const [filePath, defaultValue] of Object.entries(defaults)) {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(defaultValue, null, 2), 'utf8');
      logger.info(`Initialised ${filePath}`);
    }
  }

  // ─── START BOT ────────────────────────────────────────────────────────────
  logger.info('Starting AI Crypto Trading Bot...');

  const bot = createBot();

  // ─── START BACKGROUND WORKERS ─────────────────────────────────────────────
  scheduler.start(bot);

  // ─── LAUNCH ───────────────────────────────────────────────────────────────
  await bot.launch({
    allowedUpdates: ['message', 'callback_query'],
  });

  logger.info('Bot is running. Press Ctrl+C to stop.');

  // ─── GRACEFUL SHUTDOWN ────────────────────────────────────────────────────
  process.once('SIGINT', () => {
    logger.info('SIGINT received — shutting down');
    scheduler.stop();
    bot.stop('SIGINT');
  });

  process.once('SIGTERM', () => {
    logger.info('SIGTERM received — shutting down');
    scheduler.stop();
    bot.stop('SIGTERM');
  });
}

main().catch((err) => {
  console.error('[STARTUP FATAL]', err.message);
  process.exit(1);
});
