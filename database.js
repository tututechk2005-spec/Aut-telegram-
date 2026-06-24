const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const logger = require('./logger');
const { config } = require('./config');

const locks = {};

function acquireLock(file) {
  return new Promise((resolve) => {
    if (!locks[file]) {
      locks[file] = Promise.resolve();
    }
    const current = locks[file];
    let release;
    locks[file] = new Promise((r) => (release = r));
    current.then(() => resolve(release));
  });
}

function readJSON(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    logger.error(`Failed to read ${filePath}`, { err: err.message });
    return null;
  }
}

function writeJSON(filePath, data) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    logger.error(`Failed to write ${filePath}`, { err: err.message });
    return false;
  }
}

async function withLock(filePath, fn) {
  const release = await acquireLock(filePath);
  try {
    return await fn();
  } finally {
    release();
  }
}

// ─── SETTINGS ───────────────────────────────────────────────────────────────

const db = {
  settings: {
    get() {
      const data = readJSON(config.paths.settings);
      return (
        data || {
          risk_percent: config.trading.defaultRiskPercent,
          scan_interval: config.trading.scanInterval,
          max_trades: config.trading.maxActiveTrades,
          welcome_message: '',
          trading_pairs: [],
          maintenance: false,
        }
      );
    },
    async save(settings) {
      return withLock(config.paths.settings, () => {
        writeJSON(config.paths.settings, settings);
        return settings;
      });
    },
    async update(patch) {
      return withLock(config.paths.settings, () => {
        const current = db.settings.get();
        const updated = { ...current, ...patch };
        writeJSON(config.paths.settings, updated);
        return updated;
      });
    },
  },

  // ─── USERS ──────────────────────────────────────────────────────────────────

  users: {
    getAll() {
      return readJSON(config.paths.users) || [];
    },
    findById(telegramId) {
      const users = db.users.getAll();
      return users.find((u) => String(u.telegram_id) === String(telegramId)) || null;
    },
    findByUsername(username) {
      const users = db.users.getAll();
      return users.find((u) => u.username === username) || null;
    },
    async create(data) {
      return withLock(config.paths.users, () => {
        const users = db.users.getAll();
        const existing = users.find((u) => String(u.telegram_id) === String(data.telegram_id));
        if (existing) return existing;
        const user = {
          telegram_id: String(data.telegram_id),
          username: data.username || '',
          first_name: data.first_name || '',
          join_date: new Date().toISOString(),
          api_key: '',
          api_secret: '',
          account_type: '',
          balance: 0,
          subscription: 'inactive',
          subscription_expiry: null,
          plan: null,
          auto_trading: false,
          total_profit: 0,
          total_loss: 0,
          active_trades: 0,
          total_trades: 0,
          banned: false,
        };
        users.push(user);
        writeJSON(config.paths.users, users);
        return user;
      });
    },
    async update(telegramId, patch) {
      return withLock(config.paths.users, () => {
        const users = db.users.getAll();
        const idx = users.findIndex((u) => String(u.telegram_id) === String(telegramId));
        if (idx === -1) return null;
        users[idx] = { ...users[idx], ...patch };
        writeJSON(config.paths.users, users);
        return users[idx];
      });
    },
    async delete(telegramId) {
      return withLock(config.paths.users, () => {
        let users = db.users.getAll();
        users = users.filter((u) => String(u.telegram_id) !== String(telegramId));
        writeJSON(config.paths.users, users);
        return true;
      });
    },
    count() {
      return db.users.getAll().length;
    },
    countActive() {
      return db.users.getAll().filter((u) => u.auto_trading).length;
    },
    countSubscribed() {
      return db.users.getAll().filter((u) => u.subscription === 'active').length;
    },
  },

  // ─── TRADES ─────────────────────────────────────────────────────────────────

  trades: {
    getAll() {
      return readJSON(config.paths.trades) || [];
    },
    findById(tradeId) {
      return db.trades.getAll().find((t) => t.trade_id === tradeId) || null;
    },
    forUser(userId) {
      return db.trades.getAll().filter((t) => String(t.user_id) === String(userId));
    },
    openForUser(userId) {
      return db.trades.forUser(userId).filter((t) => t.status === 'open');
    },
    async create(data) {
      return withLock(config.paths.trades, () => {
        const trades = db.trades.getAll();
        const trade = {
          trade_id: uuidv4(),
          user_id: String(data.user_id),
          symbol: data.symbol,
          side: data.side,
          entry: data.entry,
          sl: data.sl,
          tp: data.tp,
          quantity: data.quantity || 0,
          order_id: data.order_id || '',
          status: 'open',
          profit: 0,
          open_time: new Date().toISOString(),
          close_time: null,
          signal_id: data.signal_id || '',
        };
        trades.push(trade);
        writeJSON(config.paths.trades, trades);
        return trade;
      });
    },
    async update(tradeId, patch) {
      return withLock(config.paths.trades, () => {
        const trades = db.trades.getAll();
        const idx = trades.findIndex((t) => t.trade_id === tradeId);
        if (idx === -1) return null;
        trades[idx] = { ...trades[idx], ...patch };
        writeJSON(config.paths.trades, trades);
        return trades[idx];
      });
    },
    count() {
      return db.trades.getAll().length;
    },
    countOpen() {
      return db.trades.getAll().filter((t) => t.status === 'open').length;
    },
    totalProfit() {
      return db.trades
        .getAll()
        .reduce((sum, t) => sum + (t.profit || 0), 0)
        .toFixed(2);
    },
  },

  // ─── SIGNALS ────────────────────────────────────────────────────────────────

  signals: {
    getAll() {
      return readJSON(config.paths.signals) || [];
    },
    recent(limit = 20) {
      return db.signals
        .getAll()
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, limit);
    },
    async create(data) {
      return withLock(config.paths.signals, () => {
        const signals = db.signals.getAll();
        const signal = {
          signal_id: uuidv4(),
          symbol: data.symbol,
          signal: data.signal,
          entry: data.entry,
          sl: data.sl,
          tp: data.tp,
          confidence: data.confidence,
          rr: data.rr || '',
          confirmations: data.confirmations || [],
          timestamp: new Date().toISOString(),
        };
        signals.push(signal);
        if (signals.length > 1000) signals.splice(0, signals.length - 1000);
        writeJSON(config.paths.signals, signals);
        return signal;
      });
    },
    count() {
      return db.signals.getAll().length;
    },
  },
};

module.exports = db;
