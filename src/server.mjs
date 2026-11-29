import { createServer } from 'node:http';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { normalizeColor } from '../public/theme-palette.mjs';
import { openStore } from './store.mjs';
import { evaluateTax, taxModules } from './tax/index.mjs';

export const desktopAccessHeader = 'x-flotravel-desktop-access';
const deriveKey = promisify(scrypt);
const defaultJurisdiction = 'IN';
const roles = ['owner', 'consultant', 'operations', 'accounts'];
const stages = ['Enquiry', 'Quoted', 'Confirmed', 'Cancelled'];
const services = ['Flight', 'Hotel', 'Rail', 'Transfer', 'Tour package', 'Other'];
const markets = ['Domestic', 'International'];
const methods = ['Bank transfer', 'UPI', 'Card', 'Cash', 'Other'];
const modes = ['system', 'light', 'dark'];
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/theme-palette.mjs', ['theme-palette.mjs', 'text/javascript; charset=utf-8']],
].map(([path, [file, type]]) => [path, [readFileSync(new URL('../public/' + file, import.meta.url)), type]]));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireValue(condition, message, status = 400) {
  if (!condition) throw new RequestError(status, message);
}
function field(value, label, max, required = false) {
  requireValue(value == null || typeof value === 'string', label + ' must be text.');
  const result = (value ?? '').trim();
  requireValue(result.length <= max && (!required || result), label + ' is missing or too long.');
  return result;
}
function choice(value, choices, label) {
  requireValue(choices.includes(value), 'Select a valid ' + label + '.');
  return value;
}
function id(value, label) {
  requireValue(Number.isSafeInteger(value) && value > 0, 'Select a valid ' + label + '.');
  return value;
}
function money(value, label) {
  requireValue(Number.isSafeInteger(value) && value >= 0 && value <= 99999999999, 'Enter a valid ' + label + '.');
  return value;
}
function emailAddress(value, required = false) {
  const email = field(value, 'Email', 160, required).toLowerCase();
  requireValue(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Enter a valid email address.');
  return email;
}
async function hashPassword(password) {
  requireValue(typeof password === 'string' && password.length >= 10 && password.length <= 128,
    'Use a password with 10 to 128 characters.');
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await deriveKey(password, salt, 64)).toString('hex');
}
async function passwordMatches(password, hash) {
  const [salt, digest] = (hash ?? '00000000000000000000000000000000:' + '0'.repeat(128)).split(':');
  const input = typeof password === 'string' && password.length <= 128 ? password : '';
  return timingSafeEqual(await deriveKey(input, salt, 64), Buffer.from(digest, 'hex')) && Boolean(hash);
}
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const timestamp = () => new Date().toISOString();
function localDate(timeZone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone }).format();
}
function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readJson(req) {
  requireValue(req.headers['content-type']?.split(';')[0] === 'application/json', 'Send JSON.', 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    requireValue(size <= 24000, 'Request is too large.', 413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Invalid JSON.'); }
  requireValue(value && typeof value === 'object' && !Array.isArray(value), 'Send a JSON object.');
  return value;
}

export function createApp({
  dbFile = resolve('data/flotravel.sqlite'),
  publicHost = process.env.FLOTRAVEL_PUBLIC_HOST,
  desktopAccessToken,
} = {}) {
  const db = openStore(dbFile);
  const attempts = new Map();
  const audit = (user, action, subject) =>
    db.run('INSERT INTO activity (staff_id, action, subject, created_at) VALUES (?,?,?,?)',
      user.id, action, String(subject), timestamp());
  const agency = () => db.get('SELECT * FROM agency WHERE id = 1');
  const canPost = user => ['owner', 'accounts'].includes(user.role);
  const canSeeCosts = user => ['owner', 'accounts', 'operations'].includes(user.role);
  const withoutCosts = (booking, user) => {
    if (canSeeCosts(user)) return booking;
    const { supplier, supplier_ref, supplier_cost, ...shared } = booking;
    return shared;
  };
  const profile = user => {
    if (!user) return null;
    const { password, ...safe } = user;
    return safe;
  };
  const getBooking = value => {
    const booking = db.get('SELECT * FROM bookings WHERE id = ?', id(value, 'booking'));
    requireValue(booking, 'Booking not found.', 404);
    return booking;
  };
  const invoiceFromRow = row => ({
    ...row, snapshot: JSON.parse(row.snapshot), balance: row.total - row.paid,
  });
  const invoiceQuery = `SELECT i.*, COALESCE(
    (SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id), 0) AS paid FROM invoices i`;

  function session(req, res, userId) {
    const token = randomBytes(32).toString('hex');
    const maxAge = 60 * 60 * 12;
    const flags = '; Path=/; HttpOnly; SameSite=Strict' + (req.socket.encrypted ? '; Secure' : '');
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions VALUES (?,?,?)', tokenHash(token), userId, Date.now() + maxAge * 1000);
    res.setHeader('Set-Cookie', `flo_session=${token}; Max-Age=${maxAge}${flags}`);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (desktopAccessToken) {
        const access = Buffer.from(req.headers[desktopAccessHeader] ?? '');
        const expected = Buffer.from(desktopAccessToken);
        requireValue(access.length === expected.length && timingSafeEqual(access, expected),
          'Open the FloTravel desktop app to continue.', 403);
      }
      const host = new URL('http://' + req.headers.host);
      const hostname = host.hostname.replace(/^\[|\]$/g, '');
      requireValue(hostname === 'localhost' || isIP(hostname) || hostname === publicHost,
        'This hostname is not configured for FloTravel.', 403);
      const path = new URL(req.url, host).pathname;
      if (req.method === 'GET' && publicFiles.has(path)) {
        const [content, type] = publicFiles.get(path);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        return res.end(content);
      }
      requireValue(path.startsWith('/api/'), 'Page not found.', 404);

      const token = req.headers.cookie?.match(/(?:^|; *)flo_session=([a-f0-9]{64})(?:;|$)/)?.[1];
      const user = token && db.get(`SELECT s.* FROM sessions a JOIN staff s ON s.id = a.staff_id
        WHERE a.token = ? AND a.expires > ?`, tokenHash(token), Date.now());
      const business = agency();
      if (req.method === 'GET' && path === '/api/session') {
        return send(res, 200, { needsSetup: !business, user: profile(user),
          setupRegistrationLabel: taxModules[defaultJurisdiction].registrationLabel });
      }

      let body;
      if (req.method === 'POST') {
        if (req.headers.origin) {
          const scheme = req.socket.encrypted ? 'https://' : 'http://';
          requireValue(req.headers.origin === scheme + req.headers.host, 'Cross-origin request rejected.', 403);
        }
        body = await readJson(req);
      }

      if (req.method === 'POST' && path === '/api/setup') {
        requireValue(!business, 'This workspace is already set up.', 409);
        const address = field(body.address, 'Agency address', 300, true);
        const name = field(body.agency, 'Agency name', 100, true);
        const owner = field(body.name, 'Your name', 100, true);
        const email = emailAddress(body.email, true);
        const jurisdiction = choice(body.jurisdiction ?? defaultJurisdiction, Object.keys(taxModules), 'jurisdiction');
        const module = taxModules[jurisdiction];
        const registration = field(body.registration, module.registrationLabel, 30).toUpperCase();
        requireValue(module.validRegistration(registration), 'Enter a valid ' + module.registrationLabel + '.');
        const password = await hashPassword(body.password);
        const staffId = db.transaction(() => {
          requireValue(!agency(), 'This workspace is already set up.', 409);
          db.run('INSERT INTO agency VALUES (1,?,?,?,?)', name, jurisdiction, registration, address);
          return db.run("INSERT INTO staff (name,email,password,role) VALUES (?,?,?,'owner')",
            owner, email, password).lastInsertRowid;
        });
        session(req, res, staffId);
        return send(res, 201, { ok: true });
      }
      if (req.method === 'POST' && path === '/api/login') {
        const email = emailAddress(body.email, true);
        const now = Date.now();
        for (const [key, state] of attempts) if (state.until <= now) attempts.delete(key);
        const key = req.socket.remoteAddress;
        const limit = attempts.get(key) ?? { count: 0, until: now + 60_000 };
        requireValue(limit.count < 12, 'Too many sign-in attempts. Try again in a minute.', 429);
        attempts.set(key, { ...limit, count: limit.count + 1 });
        const account = db.get('SELECT * FROM staff WHERE email = ?', email);
        requireValue(await passwordMatches(body.password, account?.password), 'Invalid email or password.', 401);
        attempts.delete(key);
        session(req, res, account.id);
        return send(res, 200, { ok: true });
      }

      requireValue(user, 'Sign in to continue.', 401);
      const tax = taxModules[business.jurisdiction];
      if (req.method === 'GET' && path === '/api/workspace') {
        const bookings = db.all(`SELECT b.*, c.name AS customer, s.name AS assignee_name, i.number AS invoice_number
          FROM bookings b JOIN customers c ON c.id = b.customer_id
          LEFT JOIN staff s ON s.id = b.assignee LEFT JOIN invoices i ON i.booking_id = b.id
          ORDER BY b.id DESC`).map(booking => withoutCosts(booking, user));
        const invoices = canPost(user) ? db.all(invoiceQuery + ' ORDER BY i.id DESC').map(invoiceFromRow) : [];
        const activity = db.all(`SELECT a.action, a.subject, a.created_at, s.name
          FROM activity a JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT 8`);
        return send(res, 200, {
          business, user: profile(user), bookings, invoices,
          customers: db.all('SELECT * FROM customers ORDER BY name'),
          staff: db.all('SELECT id, name, role FROM staff ORDER BY name'), activity,
          config: { stages, roles, services, markets, methods, currency: tax.currency,
            registrationLabel: tax.registrationLabel, jurisdictionLabel: tax.label, taxPreview: tax.preview },
        });
      }
      requireValue(req.method === 'POST', 'Route not found.', 404);
      if (path === '/api/logout') {
        db.run('DELETE FROM sessions WHERE token = ?', tokenHash(token));
        res.setHeader('Set-Cookie', 'flo_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict');
      } else if (path === '/api/theme') {
        const accent = body.accent === null ? null : normalizeColor(body.accent);
        requireValue(body.accent === null || accent, 'Enter a six-digit hex color.');
        db.run('UPDATE staff SET accent = ?, mode = ? WHERE id = ?', accent, choice(body.mode, modes, 'mode'), user.id);
      } else if (path === '/api/agency' || path === '/api/staff') {
        requireValue(user.role === 'owner', 'Only the owner can make this change.', 403);
        if (path === '/api/agency') {
          const registration = field(body.registration, tax.registrationLabel, 30).toUpperCase();
          requireValue(tax.validRegistration(registration), 'Enter a valid ' + tax.registrationLabel + '.');
          db.transaction(() => {
            db.run('UPDATE agency SET registration = ? WHERE id = 1', registration);
            audit(user, 'Updated tax registration', 'Agency settings');
          });
        } else {
          const name = field(body.name, 'Name', 100, true);
          const email = emailAddress(body.email, true);
          const role = choice(body.role, roles.slice(1), 'role');
          const password = await hashPassword(body.password);
          db.transaction(() => {
            requireValue(!db.get('SELECT id FROM staff WHERE email = ?', email), 'That staff email already exists.', 409);
            db.run('INSERT INTO staff (name,email,password,role) VALUES (?,?,?,?)', name, email, password, role);
            audit(user, 'Added staff account', name);
          });
        }
      } else if (path === '/api/customers') {
        const name = field(body.name, 'Name', 100, true);
        const email = emailAddress(body.email);
        const phone = field(body.phone, 'Phone', 35);
        const address = field(body.address, 'Address', 300);
        db.transaction(() => {
          db.run('INSERT INTO customers (name,email,phone,address) VALUES (?,?,?,?)', name, email, phone, address);
          audit(user, 'Added customer', name);
        });
      } else if (path === '/api/bookings') {
        const current = body.id ? getBooking(body.id) : null;
        const customer = id(body.customer, 'customer');
        const assignee = body.assignee == null ? null : id(body.assignee, 'staff member');
        requireValue(db.get('SELECT 1 FROM customers WHERE id = ?', customer), 'Customer not found.');
        requireValue(!assignee || db.get('SELECT 1 FROM staff WHERE id = ?', assignee), 'Staff member not found.');
        const stage = choice(body.stage, stages, 'stage');
        const service = choice(body.service, services, 'service');
        const market = choice(body.market, markets, 'market');
        const route = field(body.route, 'Trip or route', 120, true);
        const departure = field(body.departure, 'Departure date', 10);
        requireValue(!departure || (/^\d{4}-\d{2}-\d{2}$/.test(departure) &&
          !Number.isNaN(Date.parse(departure)) && new Date(departure).toISOString().startsWith(departure)), 'Enter a valid departure date.');
        const passengers = field(body.passengers, 'Passengers', 500);
        const reference = field(body.reference, 'Booking reference', 100);
        const supplier = canSeeCosts(user) ? field(body.supplier, 'Supplier', 100) : current?.supplier ?? '';
        const supplierRef = canSeeCosts(user) ? field(body.supplierRef, 'Supplier reference', 100) : current?.supplier_ref ?? '';
        const supplierCost = canSeeCosts(user) ? money(body.supplierCost, 'supplier cost') : current?.supplier_cost ?? 0;
        const values = [customer, assignee, stage, service, market, route, departure, passengers, reference, supplier, supplierRef, supplierCost];
        db.transaction(() => {
          if (current) {
            const issued = db.get('SELECT id FROM invoices WHERE booking_id = ?', current.id);
            requireValue(!issued || customer === current.customer_id, 'The customer cannot change after invoicing.', 409);
            const result = db.run(`UPDATE bookings SET customer_id=?,assignee=?,stage=?,service=?,market=?,route=?,departure=?,
              passengers=?,reference=?,supplier=?,supplier_ref=?,supplier_cost=?,version=version+1 WHERE id=? AND version=?`,
              ...values, current.id, id(body.version, 'record version'));
            requireValue(result.changes, 'Another staff member updated this booking. Reopen it to continue.', 409);
          } else {
            db.run(`INSERT INTO bookings (customer_id,assignee,stage,service,market,route,departure,passengers,reference,
              supplier,supplier_ref,supplier_cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ...values);
          }
          audit(user, current ? 'Updated booking' : 'Created booking', route);
        });
      } else if (path === '/api/tax-preview' || path === '/api/invoices') {
        requireValue(canPost(user), 'Only accounts and the owner can access billing.', 403);
        const booking = getBooking(body.booking);
        const fare = money(body.fare, 'travel charge');
        const fee = money(body.fee, 'service fee');
        requireValue(fare + fee > 0, 'Enter a travel charge or service fee.');
        const issuedOn = localDate(tax.timeZone);
        const result = evaluateTax(business.jurisdiction, {
          registration: business.registration, date: issuedOn, currency: tax.currency,
          market: booking.market, service: booking.service, supplierRef: booking.supplier_ref, supplierCost: booking.supplier_cost,
          fare, fee, options: body.options,
        });
        if (path === '/api/tax-preview') return send(res, 200, result);
        const number = db.transaction(() => {
          const existing = db.get('SELECT number FROM invoices WHERE booking_id = ?', booking.id);
          requireValue(!existing, 'This booking already has an invoice.', 409);
          requireValue(booking.stage === 'Confirmed', 'Confirm the booking before issuing an invoice.');
          requireValue(result.canIssue, result.warning ?? 'This document cannot be issued.');
          const period = tax.period(issuedOn);
          const { value } = db.get(`INSERT INTO sequences VALUES (?,1) ON CONFLICT(period)
            DO UPDATE SET value=value+1 RETURNING value`, period);
          const invoiceNumber = period + '/INV/' + String(value).padStart(4, '0');
          const customer = db.get('SELECT * FROM customers WHERE id = ?', booking.customer_id);
          const snapshot = { seller: { name: business.name, address: business.address, registration: business.registration },
            customer, trip: { route: booking.route, reference: booking.reference, service: booking.service },
            lines: [{ label: 'Travel charge', amount: fare }, { label: 'Service fee', amount: fee }].filter(line => line.amount),
            tax: result };
          db.run('INSERT INTO invoices (booking_id,number,issued_on,currency,snapshot,total) VALUES (?,?,?,?,?,?)',
            booking.id, invoiceNumber, issuedOn, tax.currency, JSON.stringify(snapshot), result.total);
          audit(user, 'Issued invoice', invoiceNumber);
          return invoiceNumber;
        });
        return send(res, 201, { number });
      } else if (path === '/api/payments') {
        requireValue(canPost(user), 'Only accounts and the owner can record payments.', 403);
        const invoiceId = id(body.invoice, 'invoice');
        const amount = money(body.amount, 'payment amount');
        requireValue(amount > 0, 'Enter a payment amount above zero.');
        const method = choice(body.method, methods, 'payment method');
        const reference = field(body.reference, 'Payment reference', 100);
        const requestId = field(body.requestId, 'Request ID', 80, true);
        db.transaction(() => {
          const existing = db.get('SELECT * FROM payments WHERE request_id = ?', requestId);
          if (existing) {
            requireValue(existing.invoice_id === invoiceId && existing.amount === amount &&
              existing.method === method && existing.reference === reference, 'This payment request was already used.', 409);
            return;
          }
          const invoice = db.get(invoiceQuery + ' WHERE i.id = ?', invoiceId);
          requireValue(invoice, 'Invoice not found.', 404);
          requireValue(amount <= invoice.total - invoice.paid, 'The payment exceeds the remaining balance.', 409);
          db.run('INSERT INTO payments (invoice_id,amount,method,reference,request_id,created_at) VALUES (?,?,?,?,?,?)',
            invoiceId, amount, method, reference, requestId, timestamp());
          audit(user, 'Recorded payment', invoice.number);
        });
      } else {
        throw new RequestError(404, 'Route not found.');
      }
      return send(res, 200, { ok: true });
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(error);
      if (!res.destroyed) send(res, error.status ?? 500, { error: error.status ? error.message : 'Unexpected server error.' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const host = process.env.FLOTRAVEL_HOST ?? '127.0.0.1';
  const port = Number(process.env.FLOTRAVEL_PORT ?? 3080);
  createApp({ dbFile: process.env.FLOTRAVEL_DB }).listen(port, host, () => {
    console.log(`FloTravel is ready at http://${host}:${port}`);
  });
}
