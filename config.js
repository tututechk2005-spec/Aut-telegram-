require('dotenv').config();

const config = {
  bot: {
    token: process.env.BOT_TOKEN || '',
    adminChatId: process.env.ADMIN_CHAT_ID || '',
  },
  binance: {
    realApiUrl: process.env.BINANCE_REAL_API_URL || 'https://api.binance.com',
    testnetApiUrl: process.env.BINANCE_TESTNET_API_URL || 'https://testnet.binance.vision',
  },
  trading: {
    defaultRiskPercent: parseFloat(process.env.DEFAULT_RISK_PERCENT || '1'),
    maxActiveTrades: parseInt(process.env.MAX_ACTIVE_TRADES || '5'),
    scanInterval: parseInt(process.env.SCAN_INTERVAL || '30'),
  },
  paths: {
    users: './users.json',
    trades: './trades.json',
    signals: './signals.json',
    settings: './settings.json',
    logs: './logs',
  },
};

function validateConfig() {
  const errors = [];
  if (!config.bot.token) errors.push('BOT_TOKEN is required');
  if (!config.bot.adminChatId) errors.push('ADMIN_CHAT_ID is required');
  if (errors.length > 0) {
    throw new Error('Config validation failed:\n' + errors.join('\n'));
  }
}

module.exports = { config, validateConfig };
