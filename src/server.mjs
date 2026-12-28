import { createServer } from 'node:http';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { normalizeColor } from '../public/theme-palette.mjs';
import { checkBackup, openStore } from './store.mjs';
import { evaluateTax, taxModules } from './tax/index.mjs';

export const desktopAccessHeader = 'x-flotravel-desktop-access';
const deriveKey = promisify(scrypt);
const defaultJurisdiction = 'IN';
const roles = ['owner', 'consultant', 'operations', 'accounts'];
const stages = ['Enquiry', 'Quoted', 'Confirmed', 'Cancelled'];
const services = ['Flight', 'Hotel', 'Rail', 'Transfer', 'Tour package', 'Other'];
const markets = ['Domestic', 'International'];
const methods = ['Bank transfer', 'UPI', 'Card', 'Cash', 'Other'];
const maxBackupSize = 1024 ** 3;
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

async function saveUpload(req, file) {
  requireValue(req.headers['content-type'] === 'application/octet-stream', 'Send a backup file.', 415);
  const handle = await open(file, 'wx', 0o600);
  try {
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      requireValue(size <= maxBackupSize, 'This backup file is too large.', 413);
      await handle.writeFile(chunk);
    }
  } finally { await handle.close(); }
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
    ...row, snapshot: JSON.parse(row.snapshot),
    // A negative balance is money the agency owes back to the customer.
    balance: row.cancelled_at ? 0 : row.total - row.credited - row.paid,
  });
  const invoiceQuery = `SELECT i.*,
    COALESCE((SELECT SUM(c.amount) FROM credit_notes c WHERE c.invoice_id = i.id), 0) AS credited,
    COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id), 0) -
    COALESCE((SELECT SUM(r.amount) FROM reversals r JOIN payments p ON p.id = r.payment_id
      WHERE p.invoice_id = i.id), 0) AS paid FROM invoices i`;
  const paymentQuery = `SELECT p.id, p.invoice_id, p.amount, p.method, p.reference, p.created_at,
    COALESCE((SELECT SUM(r.amount) FROM reversals r WHERE r.payment_id = p.id), 0) AS reversed FROM payments p`;
  const activeInvoice = value => {
    const row = db.get(invoiceQuery + ' WHERE i.id = ?', id(value, 'invoice'));
    requireValue(row, 'Invoice not found.', 404);
    requireValue(!row.cancelled_at, 'This invoice is cancelled.', 409);
    return invoiceFromRow(row);
  };
  const nextNumber = (period, type) => {
    // Invoices keep the bare period as their key so that existing sequences continue.
    const { value } = db.get(`INSERT INTO sequences VALUES (?,1) ON CONFLICT(period)
      DO UPDATE SET value=value+1 RETURNING value`, type === 'INV' ? period : period + '/' + type);
    return period + '/' + type + '/' + String(value).padStart(4, '0');
  };

  const sessionUser = token => token && db.get(`SELECT s.* FROM sessions a JOIN staff s ON s.id = a.staff_id
    WHERE a.token = ? AND a.expires > ? AND s.active = 1`, tokenHash(token), Date.now());
  // A new installation has no accounts yet, so it can restore a backup instead of being set up.
  const requireRestoreAccess = token => {
    if (!agency()) return;
    const user = sessionUser(token);
    requireValue(user, 'Sign in to continue.', 401);
    requireValue(user.role === 'owner', 'Only the owner can restore a backup.', 403);
  };

  async function restoreBackup(req, token) {
    requireRestoreAccess(token);
    const folder = mkdtempSync(join(tmpdir(), 'flotravel-'));
    try {
      const upload = join(folder, 'restore.sqlite');
      await saveUpload(req, upload);
      const problem = checkBackup(upload, Object.keys(taxModules));
      requireValue(!problem, problem);
      requireRestoreAccess(token);
      let previous = null;
      if (agency() && dbFile !== ':memory:') {
        const backups = join(dirname(resolve(dbFile)), 'backups');
        mkdirSync(backups, { recursive: true, mode: 0o700 });
        previous = join(backups, 'before-restore-' + timestamp().replace(/[:.]/g, '-') + '.sqlite');
        db.backup(previous);
      }
      db.restore(upload);
      return previous;
    } finally { rmSync(folder, { recursive: true, force: true }); }
  }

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
      let body;
      if (req.method === 'POST') {
        if (req.headers.origin) {
          const scheme = req.socket.encrypted ? 'https://' : 'http://';
          requireValue(req.headers.origin === scheme + req.headers.host, 'Cross-origin request rejected.', 403);
        }
        if (path === '/api/restore') return send(res, 200, { previous: await restoreBackup(req, token) });
        body = await readJson(req);
      }

      const user = sessionUser(token);
      const business = agency();
      if (req.method === 'GET' && path === '/api/session') {
        return send(res, 200, { needsSetup: !business, user: profile(user),
          setupRegistrationLabel: taxModules[defaultJurisdiction].registrationLabel });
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
        const account = db.get('SELECT * FROM staff WHERE email = ? AND active = 1', email);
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
          LEFT JOIN staff s ON s.id = b.assignee LEFT JOIN invoices i ON i.booking_id = b.id AND i.cancelled_at IS NULL
          ORDER BY b.id DESC`).map(booking => withoutCosts(booking, user));
        const invoices = canPost(user) ? db.all(invoiceQuery + ' ORDER BY i.id DESC').map(invoiceFromRow) : [];
        const payments = canPost(user) ? db.all(paymentQuery + ' ORDER BY p.id') : [];
        const credits = canPost(user) ? db.all('SELECT id, invoice_id, number, issued_on, amount, reason FROM credit_notes ORDER BY id') : [];
        const activity = db.all(`SELECT a.action, a.subject, a.created_at, s.name
          FROM activity a JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT 8`);
        return send(res, 200, {
          business, user: profile(user), bookings, invoices, payments, credits,
          customers: db.all('SELECT * FROM customers ORDER BY name'),
          staff: db.all(`SELECT id, name, role, active${user.role === 'owner' ? ', email' : ''} FROM staff ORDER BY name`), activity,
          config: { stages, roles, services, markets, methods, currency: tax.currency,
            registrationLabel: tax.registrationLabel, jurisdictionLabel: tax.label, taxPreview: tax.preview },
        });
      }
      if (req.method === 'GET' && path === '/api/backup') {
        requireValue(user.role === 'owner', 'Only the owner can create a backup.', 403);
        const folder = mkdtempSync(join(tmpdir(), 'flotravel-'));
        let content;
        try {
          const file = join(folder, 'backup.sqlite');
          db.backup(file);
          content = readFileSync(file);
        } finally { rmSync(folder, { recursive: true, force: true }); }
        audit(user, 'Created backup', 'Workspace');
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="FloTravel-backup.sqlite"', 'Content-Length': content.length });
        return res.end(content);
      }
      requireValue(req.method === 'POST', 'Route not found.', 404);
      if (path === '/api/logout') {
        db.run('DELETE FROM sessions WHERE token = ?', tokenHash(token));
        res.setHeader('Set-Cookie', 'flo_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict');
      } else if (path === '/api/theme') {
        const accent = body.accent === null ? null : normalizeColor(body.accent);
        requireValue(body.accent === null || accent, 'Enter a six-digit hex color.');
        db.run('UPDATE staff SET accent = ?, mode = ? WHERE id = ?', accent, choice(body.mode, modes, 'mode'), user.id);
      } else if (path === '/api/password') {
        requireValue(await passwordMatches(body.current, user.password), 'Your current password is incorrect.', 403);
        const password = await hashPassword(body.password);
        db.transaction(() => {
          const result = db.run('UPDATE staff SET password = ? WHERE id = ? AND password = ?', password, user.id, user.password);
          requireValue(result.changes, 'Your password was changed elsewhere. Sign in again.', 409);
          db.run('DELETE FROM sessions WHERE staff_id = ? AND token <> ?', user.id, tokenHash(token));
          audit(user, 'Changed password', user.name);
        });
      } else if (path === '/api/agency' || path === '/api/staff') {
        requireValue(user.role === 'owner', 'Only the owner can make this change.', 403);
        if (path === '/api/agency' && body.registration === undefined) {
          const name = field(body.name, 'Agency name', 100, true);
          const address = field(body.address, 'Agency address', 300, true);
          db.transaction(() => {
            db.run('UPDATE agency SET name = ?, address = ? WHERE id = 1', name, address);
            audit(user, 'Updated agency details', name);
          });
        } else if (path === '/api/agency') {
          const registration = field(body.registration, tax.registrationLabel, 30).toUpperCase();
          requireValue(tax.validRegistration(registration), 'Enter a valid ' + tax.registrationLabel + '.');
          db.transaction(() => {
            db.run('UPDATE agency SET registration = ? WHERE id = 1', registration);
            audit(user, 'Updated tax registration', 'Agency settings');
          });
        } else {
          const name = field(body.name, 'Name', 100, true);
          const email = emailAddress(body.email, true);
          const current = body.id == null ? null : db.get('SELECT * FROM staff WHERE id = ?', id(body.id, 'staff member'));
          requireValue(body.id == null || current, 'Staff member not found.', 404);
          const isOwner = current?.role === 'owner';
          const role = isOwner ? 'owner' : choice(body.role, roles.slice(1), 'role');
          const active = isOwner || !current ? true : choice(body.active, [true, false], 'account status');
          requireValue(!isOwner || !body.password, 'Change your own password under Your password.');
          const password = current && !body.password ? null : await hashPassword(body.password);
          db.transaction(() => {
            const duplicate = db.get('SELECT id FROM staff WHERE email = ?', email);
            requireValue(!duplicate || duplicate.id === current?.id, 'That staff email already exists.', 409);
            if (current) {
              db.run('UPDATE staff SET name=?,email=?,role=?,active=?,password=COALESCE(?,password) WHERE id=?',
                name, email, role, Number(active), password, current.id);
              if (!active || password) db.run('DELETE FROM sessions WHERE staff_id = ?', current.id);
            } else {
              db.run('INSERT INTO staff (name,email,password,role) VALUES (?,?,?,?)', name, email, password, role);
            }
            const action = !current ? 'Added staff account' : Boolean(current.active) === active ? 'Updated staff account'
              : active ? 'Reactivated staff account' : 'Deactivated staff account';
            audit(user, action, name);
          });
        }
      } else if (path === '/api/customers') {
        const name = field(body.name, 'Name', 100, true);
        const email = emailAddress(body.email);
        const phone = field(body.phone, 'Phone', 35);
        const address = field(body.address, 'Address', 300);
        db.transaction(() => {
          if (body.id == null) {
            db.run('INSERT INTO customers (name,email,phone,address) VALUES (?,?,?,?)', name, email, phone, address);
          } else {
            const customer = id(body.id, 'customer');
            requireValue(db.get('SELECT 1 FROM customers WHERE id = ?', customer), 'Customer not found.', 404);
            const result = db.run(`UPDATE customers SET name=?,email=?,phone=?,address=?,version=version+1
              WHERE id=? AND version=?`, name, email, phone, address, customer, id(body.version, 'record version'));
            requireValue(result.changes, 'Another staff member updated this customer. Reopen it to continue.', 409);
          }
          audit(user, body.id == null ? 'Added customer' : 'Updated customer', name);
        });
      } else if (path === '/api/bookings') {
        const current = body.id ? getBooking(body.id) : null;
        const customer = id(body.customer, 'customer');
        const assignee = body.assignee == null ? null : id(body.assignee, 'staff member');
        requireValue(db.get('SELECT 1 FROM customers WHERE id = ?', customer), 'Customer not found.');
        const member = assignee && db.get('SELECT active FROM staff WHERE id = ?', assignee);
        requireValue(!assignee || member, 'Staff member not found.');
        requireValue(!member || member.active || assignee === current?.assignee, 'That staff account is inactive.');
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
            const issued = db.get('SELECT id FROM invoices WHERE booking_id = ? AND cancelled_at IS NULL', current.id);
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
          const existing = db.get('SELECT number FROM invoices WHERE booking_id = ? AND cancelled_at IS NULL', booking.id);
          requireValue(!existing, 'This booking already has an invoice.', 409);
          requireValue(booking.stage === 'Confirmed', 'Confirm the booking before issuing an invoice.');
          requireValue(result.canIssue, result.warning ?? 'This document cannot be issued.');
          const invoiceNumber = nextNumber(tax.period(issuedOn), 'INV');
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
          const invoice = activeInvoice(invoiceId);
          requireValue(amount <= invoice.balance, 'The payment exceeds the remaining balance.', 409);
          db.run('INSERT INTO payments (invoice_id,amount,method,reference,request_id,created_at) VALUES (?,?,?,?,?,?)',
            invoiceId, amount, method, reference, requestId, timestamp());
          audit(user, 'Recorded payment', invoice.number);
        });
      } else if (path === '/api/invoice-cancel') {
        requireValue(canPost(user), 'Only accounts and the owner can cancel invoices.', 403);
        const reason = field(body.reason, 'Reason', 200, true);
        db.transaction(() => {
          const invoice = activeInvoice(body.invoice);
          requireValue(invoice.paid === 0, 'Reverse the payments on this invoice before cancelling it.', 409);
          requireValue(invoice.credited === 0, 'An invoice with a credit note cannot be cancelled.', 409);
          db.run('UPDATE invoices SET cancelled_at = ?, cancel_reason = ? WHERE id = ?', timestamp(), reason, invoice.id);
          audit(user, 'Cancelled invoice', invoice.number);
        });
      } else if (path === '/api/credit-notes' || path === '/api/reversals') {
        requireValue(canPost(user), 'Only accounts and the owner can correct billing.', 403);
        const credit = path === '/api/credit-notes';
        const target = id(credit ? body.invoice : body.payment, credit ? 'invoice' : 'payment');
        const amount = money(body.amount, 'amount');
        requireValue(amount > 0, 'Enter an amount above zero.');
        const reason = field(body.reason, 'Reason', 200, true);
        const requestId = field(body.requestId, 'Request ID', 80, true);
        db.transaction(() => {
          const existing = db.get(credit ? 'SELECT *, invoice_id AS target FROM credit_notes WHERE request_id = ?'
            : 'SELECT *, payment_id AS target FROM reversals WHERE request_id = ?', requestId);
          if (existing) {
            requireValue(existing.target === target && existing.amount === amount && existing.reason === reason,
              'This request was already used.', 409);
            return;
          }
          if (credit) {
            const invoice = activeInvoice(target);
            requireValue(amount <= invoice.total - invoice.credited, 'The credit exceeds the amount left on the invoice.', 409);
            const issuedOn = localDate(tax.timeZone);
            const number = nextNumber(tax.period(issuedOn), 'CN');
            db.run('INSERT INTO credit_notes (invoice_id,number,issued_on,amount,reason,request_id) VALUES (?,?,?,?,?,?)',
              invoice.id, number, issuedOn, amount, reason, requestId);
            audit(user, 'Issued credit note', number);
          } else {
            const payment = db.get(paymentQuery + ' WHERE p.id = ?', target);
            requireValue(payment, 'Payment not found.', 404);
            const invoice = activeInvoice(payment.invoice_id);
            requireValue(amount <= payment.amount - payment.reversed, 'The reversal exceeds the amount left on the payment.', 409);
            db.run('INSERT INTO reversals (payment_id,amount,reason,request_id,created_at) VALUES (?,?,?,?,?)',
              payment.id, amount, reason, requestId, timestamp());
            audit(user, 'Reversed payment', invoice.number);
          }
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
