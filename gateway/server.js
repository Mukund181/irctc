/**
 * Gateway — Express SSR Server + API Proxy
 *
 * Server-side rendered frontend using EJS templates.
 * Proxies API calls to backend microservices.
 * Manages user sessions via Redis-backed sessions.
 */
const express = require('express');
const session = require('express-session');
const RedisStore = require('connect-redis').default;
const Redis = require('ioredis');
const cookieParser = require('cookie-parser');
const path = require('path');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3000;

// Service URLs
const AUTH_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
const TRAIN_URL = process.env.TRAIN_SERVICE_URL || 'http://localhost:8001';
const BOOKING_URL = process.env.BOOKING_SERVICE_URL || 'http://localhost:3002';
const PAYMENT_URL = process.env.PAYMENT_SERVICE_URL || 'http://localhost:3003';

// Redis for sessions
const redisClient = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
redisClient.on('error', (err) => console.error('[GW REDIS]', err.message));

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'templates'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use(session({
  store: new RedisStore({ client: redisClient }),
  secret: process.env.SESSION_SECRET || 'irctc-session-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false, maxAge: 3600000 },
}));

// Make session data available to all templates
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.token = req.session.token || null;
  res.locals.flash = req.session.flash || null;
  req.session.flash = null;
  next();
});

// ── API PROXY ROUTERS FOR CLIENT & SIMULATION ────────────

app.use('/api/auth', (req, res) => {
  axios({
    method: req.method,
    url: `${AUTH_URL}/api/auth${req.url}`,
    data: req.body,
    headers: { Authorization: req.headers.authorization || '' }
  })
  .then(r => res.status(r.status).json(r.data))
  .catch(e => res.status(e.response?.status || 500).json(e.response?.data || { error: e.message }));
});

app.use('/api/trains', (req, res) => {
  axios({
    method: req.method,
    url: `${TRAIN_URL}/api/trains${req.url}`,
    data: req.body,
    headers: { Authorization: req.headers.authorization || '' }
  })
  .then(r => res.status(r.status).json(r.data))
  .catch(e => res.status(e.response?.status || 500).json(e.response?.data || { error: e.message }));
});

app.use('/api/bookings', (req, res) => {
  axios({
    method: req.method,
    url: `${BOOKING_URL}/api/bookings${req.url}`,
    data: req.body,
    headers: { Authorization: req.headers.authorization || '' }
  })
  .then(r => res.status(r.status).json(r.data))
  .catch(e => res.status(e.response?.status || 500).json(e.response?.data || { error: e.message }));
});

function requireAuth(req, res, next) {
  if (!req.session.user) {
    req.session.flash = { type: 'error', message: 'Please login to continue' };
    return res.redirect('/login');
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || !req.session.user.is_admin) {
    req.session.flash = { type: 'error', message: 'Admin access required' };
    return res.redirect('/');
  }
  next();
}

// Refresh wallet balance from auth service
async function refreshWallet(req) {
  if (!req.session.token) return;
  try {
    const resp = await axios.get(`${AUTH_URL}/api/auth/wallet`, {
      headers: { Authorization: `Bearer ${req.session.token}` },
    });
    if (req.session.user) {
      req.session.user.wallet_balance = resp.data.wallet.balance;
    }
  } catch (e) { /* ignore */ }
}

// ══════════════════════════════════════════════════════════
// PAGE ROUTES (SSR)
// ══════════════════════════════════════════════════════════

// Home
app.get('/', async (req, res) => {
  // Refresh wallet balance
  if (req.session.user) await refreshWallet(req);

  let stations = [];
  try {
    const stResp = await axios.get(`${TRAIN_URL}/api/trains/stations/`);
    stations = stResp.data;
  } catch (e) { /* train service may be down */ }
  res.render('index', { title: 'IRCTC E-Ticketing', stations });
});

// Login page
app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { title: 'Login - IRCTC', error: null });
});

// Login handler
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const response = await axios.post(`${AUTH_URL}/api/auth/login`, { email, password });

    req.session.user = response.data.user;
    req.session.token = response.data.token;
    req.session.flash = { type: 'success', message: 'Login successful!' };

    // Redirect admin to admin dashboard
    if (response.data.user.is_admin) {
      return res.redirect('/admin');
    }
    res.redirect('/');
  } catch (err) {
    const msg = err.response?.data?.error || 'Login failed';
    res.render('login', { title: 'Login - IRCTC', error: msg });
  }
});

// Register page
app.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('register', { title: 'Register - IRCTC', error: null });
});

// Register handler
app.post('/register', async (req, res) => {
  try {
    const { email, password, full_name, phone } = req.body;
    const response = await axios.post(`${AUTH_URL}/api/auth/register`, {
      email, password, full_name, phone,
    });

    req.session.user = response.data.user;
    req.session.token = response.data.token;
    req.session.flash = { type: 'success', message: `Registration successful! ₹${response.data.user.wallet_balance} credited to your wallet.` };

    if (response.data.user.is_admin) {
      return res.redirect('/admin');
    }
    res.redirect('/');
  } catch (err) {
    const msg = err.response?.data?.error || 'Registration failed';
    res.render('register', { title: 'Register - IRCTC', error: msg });
  }
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

// ── Wallet Page (User) ───────────────────────────────────

app.get('/wallet', requireAuth, async (req, res) => {
  try {
    const walletResp = await axios.get(`${AUTH_URL}/api/auth/wallet`, {
      headers: authHeaders(req),
    });

    // Update session balance
    req.session.user.wallet_balance = walletResp.data.wallet.balance;
    req.session.user.is_admin = walletResp.data.wallet.is_admin;

    res.render('wallet', {
      title: 'My Wallet - IRCTC',
      wallet: walletResp.data.wallet,
      transactions: walletResp.data.transactions,
    });
  } catch (err) {
    console.error('[GW WALLET ERROR]', err.response?.data || err.message);
    const errorMsg = err.response?.data?.error || err.message;
    req.session.flash = { type: 'error', message: `Failed to load wallet (${errorMsg})` };
    res.redirect('/');
  }
});

// ── Admin Dashboard ──────────────────────────────────────

app.get('/admin', requireAdmin, async (req, res) => {
  try {
    // Fetch admin wallet + transactions
    const walletResp = await axios.get(`${AUTH_URL}/api/auth/wallet`, {
      headers: authHeaders(req),
    });

    const txnResp = await axios.get(`${AUTH_URL}/api/auth/wallet/admin-transactions`, {
      headers: authHeaders(req),
    });

    // Update session balance
    req.session.user.wallet_balance = walletResp.data.wallet.balance;

    res.render('admin', {
      title: 'Admin Dashboard - IRCTC',
      wallet: walletResp.data.wallet,
      transactions: txnResp.data.transactions,
      stats: txnResp.data.stats,
    });
  } catch (err) {
    console.error('[GW] Admin dashboard error:', err.message);
    req.session.flash = { type: 'error', message: 'Failed to load admin dashboard' };
    res.redirect('/');
  }
});

// Search trains
app.get('/search', async (req, res) => {
  const { from, to, date, class: classType } = req.query;

  if (!from || !to) {
    let stations = [];
    try {
      const stResp = await axios.get(`${TRAIN_URL}/api/trains/stations/`);
      stations = stResp.data;
    } catch (e) {
      console.error('[GW] Failed to fetch stations:', e.message);
    }
    return res.render('search', { title: 'Search Trains - IRCTC', stations, results: null, query: {} });
  }

  try {
    let stations = [];
    try {
      const stResp = await axios.get(`${TRAIN_URL}/api/trains/stations/`);
      stations = stResp.data;
    } catch (e) { /* ignore */ }

    const params = new URLSearchParams({ from, to, date: date || '', class: classType || '' });
    const response = await axios.get(`${TRAIN_URL}/api/trains/search/?${params}`);

    res.render('search', {
      title: `Trains from ${from} to ${to} - IRCTC`,
      stations,
      results: response.data,
      query: { from, to, date, class: classType },
    });
  } catch (err) {
    let stations = [];
    try {
      const stResp = await axios.get(`${TRAIN_URL}/api/trains/stations/`);
      stations = stResp.data;
    } catch (e) { /* ignore */ }

    res.render('search', {
      title: 'Search Trains - IRCTC',
      stations,
      results: null,
      query: { from, to, date, class: classType },
      error: err.response?.data?.error || 'Search failed',
    });
  }
});

// Booking page
app.get('/book', requireAuth, async (req, res) => {
  const { train_id, class_type, from, to, date, fare } = req.query;

  if (!train_id || !class_type) {
    return res.redirect('/search');
  }

  try {
    await refreshWallet(req);
    const trainResp = await axios.get(`${TRAIN_URL}/api/trains/${train_id}/`);
    res.render('book', {
      title: 'Book Ticket - IRCTC',
      train: trainResp.data,
      query: { train_id, class_type, from, to, date, fare },
      error: null,
    });
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Failed to load train details' };
    res.redirect('/search');
  }
});

// Book handler
app.post('/book', requireAuth, async (req, res) => {
  try {
    const { train_id, class_type, journey_date, from_station, to_station } = req.body;

    const passengers = [];
    let i = 0;
    while (req.body[`passenger_name_${i}`]) {
      passengers.push({
        name: req.body[`passenger_name_${i}`],
        age: parseInt(req.body[`passenger_age_${i}`]),
        gender: req.body[`passenger_gender_${i}`] || 'other',
        berth_preference: req.body[`passenger_berth_${i}`] || '',
      });
      i++;
    }

    if (passengers.length === 0) {
      return res.render('book', {
        title: 'Book Ticket - IRCTC',
        train: {},
        query: req.body,
        error: 'At least one passenger is required',
      });
    }

    const response = await axios.post(`${BOOKING_URL}/api/bookings/`, {
      train_id, class_type, journey_date, from_station, to_station, passengers,
    }, { headers: authHeaders(req) });

    req.session.flash = { type: 'success', message: `Booking created! PNR: ${response.data.booking.pnr}. Payment processing from wallet...` };
    res.redirect(`/booking/${response.data.booking.id}`);
  } catch (err) {
    const msg = err.response?.data?.error || 'Booking failed';
    req.session.flash = { type: 'error', message: msg };
    res.redirect('/search');
  }
});

// Booking detail page
app.get('/booking/:id', requireAuth, async (req, res) => {
  try {
    await refreshWallet(req);
    const response = await axios.get(
      `${BOOKING_URL}/api/bookings/${req.params.id}`,
      { headers: authHeaders(req) }
    );
    res.render('booking_detail', {
      title: `Booking ${response.data.booking.pnr} - IRCTC`,
      booking: response.data.booking,
    });
  } catch (err) {
    req.session.flash = { type: 'error', message: 'Booking not found' };
    res.redirect('/bookings');
  }
});

// My bookings
app.get('/bookings', requireAuth, async (req, res) => {
  try {
    const response = await axios.get(`${BOOKING_URL}/api/bookings/`, {
      headers: authHeaders(req),
    });
    res.render('bookings', {
      title: 'My Bookings - IRCTC',
      bookings: response.data.bookings,
    });
  } catch (err) {
    res.render('bookings', {
      title: 'My Bookings - IRCTC',
      bookings: [],
      error: 'Failed to load bookings',
    });
  }
});

// PNR enquiry
app.get('/pnr', (req, res) => {
  res.render('pnr', { title: 'PNR Enquiry - IRCTC', booking: null, error: null });
});

app.post('/pnr', async (req, res) => {
  try {
    const { pnr } = req.body;
    const response = await axios.get(`${BOOKING_URL}/api/bookings/pnr/${pnr}`);
    res.render('pnr', {
      title: `PNR ${pnr} - IRCTC`,
      booking: response.data.booking,
      error: null,
    });
  } catch (err) {
    res.render('pnr', {
      title: 'PNR Enquiry - IRCTC',
      booking: null,
      error: err.response?.data?.error || 'PNR not found',
    });
  }
});

// Cancel booking
app.post('/booking/:id/cancel', requireAuth, async (req, res) => {
  try {
    await axios.post(
      `${BOOKING_URL}/api/bookings/${req.params.id}/cancel`,
      {},
      { headers: authHeaders(req) }
    );
    req.session.flash = { type: 'success', message: 'Booking cancelled successfully' };
  } catch (err) {
    req.session.flash = { type: 'error', message: err.response?.data?.error || 'Cancellation failed' };
  }
  res.redirect('/bookings');
});

// Health
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'gateway' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('[GW ERROR]', err.message);
  res.status(500).render('error', {
    title: 'Error - IRCTC',
    message: err.message,
  });
});

// 404
app.use((req, res) => {
  res.status(404).render('error', {
    title: '404 - IRCTC',
    message: 'Page not found',
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[GATEWAY] SSR server running on http://localhost:${PORT}`);
});

module.exports = app;
