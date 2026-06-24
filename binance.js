const crypto = require('crypto');
const https = require('https');
const WebSocket = require('ws');
const logger = require('./logger');

class BinanceClient {
  constructor(apiKey, apiSecret, accountType = 'real') {
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
    this.accountType = accountType;
    this.baseUrl =
      accountType === 'testnet'
        ? process.env.BINANCE_TESTNET_API_URL || 'https://testnet.binance.vision'
        : process.env.BINANCE_REAL_API_URL || 'https://api.binance.com';
    this.wsBaseUrl =
      accountType === 'testnet'
        ? 'wss://testnet.binance.vision/ws'
        : 'wss://stream.binance.com:9443/ws';
    this.sockets = {};
  }

  sign(queryString) {
    return crypto.createHmac('sha256', this.apiSecret).update(queryString).digest('hex');
  }

  async request(method, path, params = {}, signed = false) {
    return new Promise((resolve, reject) => {
      let queryString = new URLSearchParams(params).toString();
      if (signed) {
        const timestamp = Date.now();
        queryString += (queryString ? '&' : '') + `timestamp=${timestamp}`;
        queryString += `&signature=${this.sign(queryString)}`;
      }

      const fullPath = path + (queryString ? '?' + queryString : '');
      const url = new URL(this.baseUrl + fullPath);

      const options = {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-MBX-APIKEY': this.apiKey || '',
        },
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (parsed.code && parsed.code < 0) {
              reject(new Error(`Binance error ${parsed.code}: ${parsed.msg}`));
            } else {
              resolve(parsed);
            }
          } catch (e) {
            reject(new Error('Failed to parse response: ' + data));
          }
        });
      });

      req.on('error', reject);
      req.setTimeout(10000, () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });
      req.end();
    });
  }

  // ─── PUBLIC ENDPOINTS ────────────────────────────────────────────────────────

  async ping() {
    return this.request('GET', '/api/v3/ping');
  }

  async getExchangeInfo() {
    return this.request('GET', '/api/v3/exchangeInfo');
  }

  async getKlines(symbol, interval, limit = 200) {
    return this.request('GET', '/api/v3/klines', { symbol, interval, limit });
  }

  async getTicker24h(symbol) {
    return this.request('GET', '/api/v3/ticker/24hr', { symbol });
  }

  async getAllTickers() {
    return this.request('GET', '/api/v3/ticker/24hr');
  }

  async getOrderBook(symbol, limit = 20) {
    return this.request('GET', '/api/v3/depth', { symbol, limit });
  }

  async getPrice(symbol) {
    return this.request('GET', '/api/v3/ticker/price', { symbol });
  }

  async getAllPrices() {
    return this.request('GET', '/api/v3/ticker/price');
  }

  // ─── PRIVATE ENDPOINTS ───────────────────────────────────────────────────────

  async getAccountInfo() {
    return this.request('GET', '/api/v3/account', {}, true);
  }

  async getBalance() {
    const account = await this.getAccountInfo();
    const usdt = account.balances.find((b) => b.asset === 'USDT');
    return {
      free: parseFloat(usdt?.free || 0),
      locked: parseFloat(usdt?.locked || 0),
      total: parseFloat(usdt?.free || 0) + parseFloat(usdt?.locked || 0),
      canTrade: account.canTrade,
      canWithdraw: account.canWithdraw,
      canDeposit: account.canDeposit,
    };
  }

  async getOpenOrders(symbol) {
    const params = symbol ? { symbol } : {};
    return this.request('GET', '/api/v3/openOrders', params, true);
  }

  async placeOrder(symbol, side, type, params = {}) {
    const body = {
      symbol,
      side: side.toUpperCase(),
      type: type.toUpperCase(),
      ...params,
    };
    return this.request('POST', '/api/v3/order', body, true);
  }

  async placeMarketOrder(symbol, side, quantity) {
    return this.placeOrder(symbol, side, 'MARKET', {
      quantity: quantity.toFixed(6),
    });
  }

  async placeLimitOrder(symbol, side, quantity, price) {
    return this.placeOrder(symbol, side, 'LIMIT', {
      quantity: quantity.toFixed(6),
      price: price.toFixed(8),
      timeInForce: 'GTC',
    });
  }

  async placeOCOOrder(symbol, side, quantity, price, stopPrice, stopLimitPrice) {
    return this.request(
      'POST',
      '/api/v3/order/oco',
      {
        symbol,
        side: side.toUpperCase(),
        quantity: quantity.toFixed(6),
        price: price.toFixed(8),
        stopPrice: stopPrice.toFixed(8),
        stopLimitPrice: stopLimitPrice.toFixed(8),
        stopLimitTimeInForce: 'GTC',
      },
      true
    );
  }

  async cancelOrder(symbol, orderId) {
    return this.request('DELETE', '/api/v3/order', { symbol, orderId }, true);
  }

  async getOrder(symbol, orderId) {
    return this.request('GET', '/api/v3/order', { symbol, orderId }, true);
  }

  async getAllOrders(symbol, limit = 50) {
    return this.request('GET', '/api/v3/allOrders', { symbol, limit }, true);
  }

  // ─── API VERIFICATION ────────────────────────────────────────────────────────

  async verifyCredentials() {
    try {
      await this.ping();
      const account = await this.getAccountInfo();
      const balances = account.balances.filter((b) => parseFloat(b.free) > 0 || parseFloat(b.locked) > 0);
      const usdt = account.balances.find((b) => b.asset === 'USDT');
      return {
        valid: true,
        canTrade: account.canTrade,
        canWithdraw: account.canWithdraw,
        canDeposit: account.canDeposit,
        usdtBalance: parseFloat(usdt?.free || 0),
        accountType: account.accountType || 'SPOT',
        balances: balances.slice(0, 10),
      };
    } catch (err) {
      return { valid: false, error: err.message };
    }
  }

  // ─── ACTIVE TRADING PAIRS ────────────────────────────────────────────────────

  async getActivePairs(minVolume = 1000000) {
    try {
      const [info, tickers] = await Promise.all([this.getExchangeInfo(), this.getAllTickers()]);

      const activeSymbols = new Set(
        info.symbols
          .filter(
            (s) =>
              s.status === 'TRADING' &&
              s.quoteAsset === 'USDT' &&
              s.isSpotTradingAllowed &&
              !s.symbol.includes('UP') &&
              !s.symbol.includes('DOWN') &&
              !s.symbol.includes('BEAR') &&
              !s.symbol.includes('BULL')
          )
          .map((s) => s.symbol)
      );

      return tickers
        .filter(
          (t) =>
            activeSymbols.has(t.symbol) &&
            parseFloat(t.quoteVolume) >= minVolume &&
            parseFloat(t.lastPrice) > 0
        )
        .sort((a, b) => parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume))
        .slice(0, 100)
        .map((t) => ({
          symbol: t.symbol,
          price: parseFloat(t.lastPrice),
          change: parseFloat(t.priceChangePercent),
          volume: parseFloat(t.quoteVolume),
        }));
    } catch (err) {
      logger.error('Failed to get active pairs', { err: err.message });
      return [];
    }
  }

  // ─── WEBSOCKET ───────────────────────────────────────────────────────────────

  subscribeKlines(symbol, interval, callback) {
    const stream = `${symbol.toLowerCase()}@kline_${interval}`;
    const url = `${this.wsBaseUrl}/${stream}`;
    const ws = new WebSocket(url);

    ws.on('open', () => {
      logger.debug(`WebSocket connected: ${stream}`);
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data);
        if (msg.k) callback(msg.k);
      } catch (e) {}
    });

    ws.on('error', (err) => {
      logger.warn(`WebSocket error on ${stream}`, { err: err.message });
    });

    ws.on('close', () => {
      logger.debug(`WebSocket closed: ${stream}`);
      setTimeout(() => this.subscribeKlines(symbol, interval, callback), 5000);
    });

    this.sockets[stream] = ws;
    return ws;
  }

  subscribeTicker(symbol, callback) {
    const stream = `${symbol.toLowerCase()}@ticker`;
    const url = `${this.wsBaseUrl}/${stream}`;
    const ws = new WebSocket(url);

    ws.on('message', (data) => {
      try {
        callback(JSON.parse(data));
      } catch (e) {}
    });

    ws.on('error', (err) => logger.warn(`WS ticker error ${symbol}`, { err: err.message }));
    ws.on('close', () => {
      setTimeout(() => this.subscribeTicker(symbol, callback), 5000);
    });

    this.sockets[stream] = ws;
    return ws;
  }

  closeAll() {
    Object.values(this.sockets).forEach((ws) => {
      try {
        ws.close();
      } catch (e) {}
    });
    this.sockets = {};
  }
}

// ─── PUBLIC CLIENT (no auth) ─────────────────────────────────────────────────

const publicClient = new BinanceClient('', '', 'real');

module.exports = { BinanceClient, publicClient };
