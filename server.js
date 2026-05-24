const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-this-miningtroll-secret';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_PATH = process.env.SQLITE_PATH || path.join(__dirname, 'data', 'miningtroll.sqlite');
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const USER = {
  id: 'alex',
  username: process.env.LOGIN_USERNAME || 'Alex Becker',
  passwordHash: process.env.LOGIN_PASSWORD_HASH || '9556373b8e8ea6f465f2d874d206979974fb591bfc06d1e443618523baf41d77'
};

let db;
if (!USE_SUPABASE) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_state (
      user_id TEXT NOT NULL,
      namespace TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, namespace)
    );
  `);
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const fallbacks = {
  btc: {
    eur: 96000,
    usd: 104000,
    change24h: 0,
    sparkline: [95800, 96020, 95910, 96200, 96110, 96340, 96000],
    fallback: true
  },
  weather: {
    current: { temp: 16, code: 3, wind: 8, label: 'Bewoelkt' },
    forecast: [
      { date: 'Heute', min: 11, max: 18, code: 3, label: 'Bewoelkt' },
      { date: 'Morgen', min: 10, max: 19, code: 2, label: 'Leicht bewoelkt' },
      { date: 'Uebermorgen', min: 12, max: 20, code: 1, label: 'Klar' }
    ],
    fallback: true
  },
  coins: [
    ['bitcoin', 'Bitcoin', 'BTC', 1, 96000, 0.8, 1900000000000],
    ['ethereum', 'Ethereum', 'ETH', 2, 3300, 1.1, 400000000000],
    ['tether', 'Tether', 'USDT', 3, 0.92, 0.0, 103000000000],
    ['monero', 'Monero', 'XMR', 28, 156, 0.0, 2950000000]
  ].map(([id, name, symbol, market_cap_rank, current_price, price_change_percentage_24h, market_cap]) => ({
    id, name, symbol, market_cap_rank, current_price, price_change_percentage_24h, market_cap, fallback: true
  }))
};

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60 }));
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  const [header, body, signature] = String(token || '').split('.');
  if (!header || !body || !signature) return null;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1))];
  }));
}

function getUser(req) {
  const auth = req.headers.authorization || '';
  const token = parseCookies(req).mt_token || auth.replace(/^Bearer\s+/i, '');
  return verifyToken(token);
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...headers
  });
  res.end(body);
}

function json(res, status, value, headers = {}) {
  send(res, status, JSON.stringify(value), { 'content-type': 'application/json; charset=utf-8', ...headers });
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function supabaseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
    ...extra
  };
}

async function supabaseRequest(pathname, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    ...options,
    headers: supabaseHeaders(options.headers || {})
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Supabase ${response.status}: ${text}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

async function stateGet(userId, namespace, fallback) {
  if (USE_SUPABASE) {
    const query = `app_state?user_id=eq.${encodeURIComponent(userId)}&namespace=eq.${encodeURIComponent(namespace)}&select=data`;
    const rows = await supabaseRequest(query, { method: 'GET' });
    return rows?.[0]?.data ?? fallback;
  }
  const row = db.prepare('SELECT data FROM app_state WHERE user_id = ? AND namespace = ?').get(userId, namespace);
  if (!row) return fallback;
  try { return JSON.parse(row.data); } catch { return fallback; }
}

async function stateSet(userId, namespace, data) {
  if (USE_SUPABASE) {
    await supabaseRequest('app_state?on_conflict=user_id,namespace', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify([{ user_id: userId, namespace, data: data ?? {}, updated_at: new Date().toISOString() }])
    });
    return;
  }
  db.prepare(`
    INSERT INTO app_state (user_id, namespace, data, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, namespace) DO UPDATE SET
      data = excluded.data,
      updated_at = CURRENT_TIMESTAMP
  `).run(userId, namespace, JSON.stringify(data ?? {}));
}

async function stateDeleteAll(userId) {
  if (USE_SUPABASE) {
    await supabaseRequest(`app_state?user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE' });
    return;
  }
  db.prepare('DELETE FROM app_state WHERE user_id = ?').run(userId);
}

function label(code) {
  return ({
    0: 'Klar', 1: 'Meist klar', 2: 'Leicht bewoelkt', 3: 'Bewoelkt',
    45: 'Nebel', 48: 'Reifnebel', 51: 'Nieselregen', 53: 'Nieselregen',
    55: 'Starker Nieselregen', 61: 'Regen', 63: 'Regen', 65: 'Starker Regen',
    71: 'Schnee', 73: 'Schnee', 75: 'Starker Schnee', 80: 'Schauer',
    81: 'Schauer', 82: 'Starke Schauer', 95: 'Gewitter'
  })[code] || 'Wetter';
}

async function fetchJson(url, fallback) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json', 'user-agent': 'miningtroll-dashboard/1.0' } });
    clearTimeout(timer);
    if (!response.ok) throw new Error(String(response.status));
    return await response.json();
  } catch {
    return fallback;
  }
}

function serveFile(res, file) {
  const safe = path.normalize(file).replace(/^(\.\.(\\|\/|$))+/, '');
  const full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return send(res, 404, 'Not found');
  send(res, 200, fs.readFileSync(full), { 'content-type': mime[path.extname(full)] || 'application/octet-stream' });
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const user = getUser(req);

  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const body = await readBody(req);
    const hash = crypto.createHash('sha256').update(String(body.password || '')).digest('hex');
    if (String(body.username || '').trim() !== USER.username || hash !== USER.passwordHash) {
      return json(res, 401, { error: 'Login fehlgeschlagen' });
    }
    const token = signToken({ sub: USER.id, name: USER.username });
    const secureCookie = IS_PRODUCTION ? '; Secure' : '';
    return json(res, 200, { ok: true, user: { name: USER.username } }, {
      'set-cookie': `mt_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secureCookie}`
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    return json(res, 200, { ok: true }, { 'set-cookie': 'mt_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }

  if (url.pathname === '/api/auth/me') {
    if (!user) return json(res, 401, { error: 'Nicht angemeldet' });
    return json(res, 200, { ok: true, user: { name: user.name } });
  }

  if (url.pathname === '/api/market/btc') {
    const raw = await fetchJson('https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=true', null);
    if (!raw?.market_data) return json(res, 200, fallbacks.btc);
    return json(res, 200, {
      eur: raw.market_data.current_price.eur,
      usd: raw.market_data.current_price.usd,
      change24h: raw.market_data.price_change_percentage_24h || 0,
      sparkline: raw.market_data.sparkline_7d?.price?.slice(-48) || [],
      fallback: false
    });
  }

  if (url.pathname === '/api/weather/hessen') {
    const raw = await fetchJson('https://api.open-meteo.com/v1/forecast?latitude=50.1109&longitude=8.6821&current=temperature_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=3&timezone=auto', null);
    if (!raw?.current || !raw?.daily) return json(res, 200, fallbacks.weather);
    return json(res, 200, {
      current: { temp: raw.current.temperature_2m, code: raw.current.weather_code, wind: raw.current.wind_speed_10m, label: label(raw.current.weather_code) },
      forecast: raw.daily.time.map((date, index) => ({
        date,
        min: raw.daily.temperature_2m_min[index],
        max: raw.daily.temperature_2m_max[index],
        code: raw.daily.weather_code[index],
        label: label(raw.daily.weather_code[index])
      })),
      fallback: false
    });
  }

  if (!user && (url.pathname.startsWith('/api/work') || url.pathname.startsWith('/api/news') || url.pathname === '/api/market/top20' || url.pathname === '/dashboard' || url.pathname === '/work.html')) {
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'Nicht angemeldet' });
    return send(res, 302, '', { location: '/' });
  }

  if (url.pathname === '/api/market/top20') {
    const data = await fetchJson('https://api.coingecko.com/api/v3/coins/markets?vs_currency=eur&ids=bitcoin,ethereum,tether,ripple,binancecoin,solana,usd-coin,dogecoin,cardano,tron,chainlink,avalanche-2,wrapped-bitcoin,stellar,shiba-inu,bitcoin-cash,polkadot,uniswap,litecoin,monero&order=market_cap_desc&per_page=20&page=1&sparkline=false&price_change_percentage=24h', fallbacks.coins);
    return json(res, 200, Array.isArray(data) ? data : fallbacks.coins);
  }

  if (url.pathname.startsWith('/api/news/')) {
    const scope = url.pathname.endsWith('/global') ? 'global' : 'de';
    const query = scope === 'global' ? 'bitcoin crypto finance when:7d' : 'bitcoin krypto finanzen deutschland when:7d';
    const newsUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${scope === 'global' ? 'en-US' : 'de'}&gl=${scope === 'global' ? 'US' : 'DE'}&ceid=${scope === 'global' ? 'US:en' : 'DE:de'}`;
    try {
      const response = await fetch(newsUrl, { headers: { 'user-agent': 'miningtroll-dashboard/1.0' } });
      const xml = await response.text();
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map(match => {
        const item = match[1];
        const pick = tag => (item.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`))?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '');
        return { title: pick('title'), link: pick('link'), source: pick('source'), date: pick('pubDate') };
      });
      return json(res, 200, { items, fallback: false });
    } catch {
      return json(res, 200, { fallback: true, items: [{ title: 'Live-News temporaer nicht verfuegbar', link: '#', source: 'Fallback', date: new Date().toISOString() }] });
    }
  }

  if (url.pathname === '/api/work/state' && req.method === 'GET') {
    return json(res, 200, {
      workData: await stateGet(user.sub, 'workData', {}),
      settings: await stateGet(user.sub, 'settings', { vacTotal: 40.5 }),
      lohn: await stateGet(user.sub, 'lohn', { grundlohn: 17.50, bohrZuschlag: 1.50, sollWoStunden: 40, ueberStundenPct: 25 }),
      bib: await stateGet(user.sub, 'bib', [])
    });
  }

  if (url.pathname.startsWith('/api/work/state/') && req.method === 'PUT') {
    const namespace = url.pathname.split('/').pop();
    if (!['workData', 'settings', 'lohn', 'bib'].includes(namespace)) return json(res, 400, { error: 'Ungueltiger Bereich' });
    const body = await readBody(req);
    await stateSet(user.sub, namespace, body.data);
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/work/state' && req.method === 'DELETE') {
    await stateDeleteAll(user.sub);
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/dashboard') return serveFile(res, 'dashboard.html');
  if (url.pathname === '/work.html') return serveFile(res, 'work.html');
  if (url.pathname === '/') return serveFile(res, 'index.html');
  if (!path.extname(url.pathname)) return serveFile(res, 'index.html');
  return serveFile(res, url.pathname.slice(1));
}

http.createServer((req, res) => {
  route(req, res).catch(error => {
    console.error(error);
    json(res, 500, { error: 'Serverfehler' });
  });
}).listen(PORT, () => {
  console.log(`MiningTroll laeuft auf http://localhost:${PORT}`);
});
