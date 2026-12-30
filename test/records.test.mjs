import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/server.mjs';

const password = 'preview-password';
const setup = { agency: 'Example Travel', name: 'Owner', address: 'Delhi', email: 'owner@example.test', password };

// Servers must stop before folders are removed: Windows cannot delete a database that is still open.
const cleanups = new WeakMap();
function cleanup(context) {
  if (!cleanups.has(context)) {
    const pending = { servers: [], folders: [] };
    cleanups.set(context, pending);
    context.after(async () => {
      await Promise.all(pending.servers.map(server => new Promise(resolve => server.close(resolve))));
      for (const path of pending.folders) rmSync(path, { recursive: true, force: true });
    });
  }
  return cleanups.get(context);
}
function folder(context) {
  const path = mkdtempSync(join(tmpdir(), 'flotravel-test-'));
  cleanup(context).folders.push(path);
  return path;
}
async function launch(context, dbFile = ':memory:') {
  const server = createApp({ dbFile }).listen(0, '127.0.0.1');
  cleanup(context).servers.push(server);
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  return () => {
    let cookie;
    return async (path, payload, status = 200) => {
      const headers = { Connection: 'close', ...(cookie ? { Cookie: cookie } : {}) };
      const raw = Buffer.isBuffer(payload);
      const response = await fetch(base + path, payload ? { method: 'POST',
        headers: { ...headers, 'Content-Type': raw ? 'application/octet-stream' : 'application/json' },
        body: raw ? payload : JSON.stringify(payload) } : { headers });
      const json = response.headers.get('Content-Type').includes('json');
      const data = json ? await response.json() : Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, status, path + ' ' + (json ? JSON.stringify(data) : 'binary'));
      if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0];
      return data;
    };
  };
}
async function addInvoice(owner) {
  const { customers: [customer] } = await owner('workspace');
  await owner('bookings', { customer: customer.id, stage: 'Confirmed', route: 'DEL–GOI', market: 'Domestic',
    service: 'Flight', supplierCost: 0 });
  const { bookings: [booking] } = await owner('workspace');
  await owner('invoices', { booking: booking.id, fare: 20000, fee: 5000 }, 201);
  return { booking, invoice: (await owner('workspace')).invoices[0] };
}

test('customer and agency edits detect conflicts and leave issued invoices alone', async context => {
  const client = await launch(context);
  const owner = client();
  await owner('setup', setup, 201);
  await owner('customers', { name: 'Before' });
  await addInvoice(owner);
  const { customers: [customer] } = await owner('workspace');
  const edit = { id: customer.id, version: customer.version, name: 'After', phone: '123' };
  await owner('customers', edit);
  await owner('customers', edit, 409);
  await owner('customers', { ...edit, id: 99 }, 404);
  await owner('agency', { name: 'New Name', address: 'Mumbai' });
  await owner('agency', { name: '', address: 'Mumbai' }, 400);
  const state = await owner('workspace');
  assert.deepEqual([state.customers.length, state.customers[0].name, state.customers[0].phone], [1, 'After', '123']);
  assert.deepEqual([state.business.name, state.business.address], ['New Name', 'Mumbai']);
  assert.equal(state.invoices[0].snapshot.customer.name, 'Before');
  assert.equal(state.invoices[0].snapshot.seller.name, 'Example Travel');
});

test('staff edits, deactivation, and password changes control access', async context => {
  const client = await launch(context);
  const owner = client();
  await owner('setup', setup, 201);
  const person = { name: 'Asha', email: 'asha@example.test', role: 'consultant' };
  await owner('staff', { ...person, password });
  const login = { email: person.email, password };
  const staff = client();
  const elsewhere = client();
  await staff('login', login);
  await elsewhere('login', login);
  const list = (await owner('workspace')).staff;
  const target = list.find(item => item.name === 'Asha');
  assert.equal(target.email, person.email);
  assert.equal('email' in (await staff('workspace')).staff[0], false);

  await staff('staff', { ...person, id: target.id, role: 'accounts', active: true }, 403);
  await owner('staff', { ...person, id: target.id, email: setup.email, active: true }, 409);
  await owner('staff', { ...person, id: target.id, role: 'owner', active: true }, 400);
  await owner('staff', { ...person, id: target.id, role: 'accounts', active: true });
  assert.equal((await staff('session')).user.role, 'accounts');

  await staff('password', { current: 'wrong-password', password: 'another-password' }, 403);
  await staff('password', { current: password, password: 'another-password' });
  await staff('workspace');
  await elsewhere('workspace', undefined, 401);
  await elsewhere('login', login, 401);

  await owner('customers', { name: 'Customer' });
  const booking = { customer: 1, assignee: target.id, stage: 'Enquiry', route: 'A–B', market: 'Domestic', service: 'Rail', supplierCost: 0 };
  await owner('bookings', booking);
  await owner('staff', { ...person, id: target.id, active: false });
  await staff('workspace', undefined, 401);
  await staff('login', { ...login, password: 'another-password' }, 401);
  await owner('bookings', booking, 400);
  await owner('bookings', { ...booking, id: 1, version: 1 });
  await owner('staff', { ...person, id: target.id, active: true, password: 'reset-password' });
  await staff('login', { ...login, password: 'reset-password' });

  const self = list.find(item => item.role === 'owner');
  await owner('staff', { id: self.id, name: 'Renamed', email: setup.email, role: 'consultant', active: false });
  const { user } = await owner('session');
  assert.deepEqual([user.name, user.role, user.active], ['Renamed', 'owner', 1]);
});

test('invoices can be cancelled, credited, and have payments reversed', async context => {
  const client = await launch(context);
  const owner = client();
  await owner('setup', setup, 201);
  await owner('customers', { name: 'Customer' });
  const { booking, invoice } = await addInvoice(owner);
  await owner('staff', { name: 'C', email: 'c@example.test', role: 'consultant', password });
  const consultant = client();
  await consultant('login', { email: 'c@example.test', password });
  for (const path of ['invoice-cancel', 'credit-notes', 'reversals']) await consultant(path, { reason: 'x' }, 403);
  assert.deepEqual((await consultant('workspace')).payments, []);

  await owner('payments', { invoice: invoice.id, amount: 10000, method: 'UPI', requestId: 'p1' });
  await owner('invoice-cancel', { invoice: invoice.id, reason: 'Mistake' }, 409);
  const reversal = { payment: 1, amount: 4000, reason: 'Mistake', requestId: 'r1' };
  await owner('reversals', reversal);
  await owner('reversals', reversal);
  await owner('reversals', { ...reversal, amount: 6001, requestId: 'r2' }, 409);
  assert.equal((await owner('workspace')).invoices[0].balance, 19000);
  await owner('reversals', { ...reversal, amount: 6000, requestId: 'r2' });
  await owner('invoice-cancel', { invoice: invoice.id }, 400);
  await owner('invoice-cancel', { invoice: invoice.id, reason: 'Mistake' });
  await owner('invoice-cancel', { invoice: invoice.id, reason: 'Mistake' }, 409);
  await owner('payments', { invoice: invoice.id, amount: 1, method: 'UPI', requestId: 'p2' }, 409);

  const { number } = await owner('invoices', { booking: booking.id, fare: 0, fee: 5000 }, 201);
  assert.match(number, /INV\/0002$/);
  await owner('invoices', { booking: booking.id, fare: 0, fee: 5000 }, 409);
  let state = await owner('workspace');
  assert.equal(state.bookings.length, 1);
  assert.equal(state.bookings[0].invoice_number, number);
  assert.equal(state.invoices[1].balance, 0);
  const second = state.invoices[0].id;
  await owner('payments', { invoice: second, amount: 5000, method: 'Cash', requestId: 'p3' });
  const credit = { invoice: second, amount: 2000, reason: 'Discount', requestId: 'c1' };
  await owner('credit-notes', credit);
  await owner('credit-notes', credit);
  await owner('credit-notes', { ...credit, amount: 3001, requestId: 'c2' }, 409);
  state = await owner('workspace');
  assert.equal(state.credits.length, 1);
  assert.match(state.credits[0].number, /^\d{4}\/CN\/0001$/);
  assert.equal(state.invoices[0].balance, -2000);
  await owner('reversals', { payment: 2, amount: 2000, reason: 'Refund', requestId: 'r3' });
  assert.equal((await owner('workspace')).invoices[0].balance, 0);
});

test('a backup restores into a used workspace and a new installation', async context => {
  const dir = folder(context);
  const client = await launch(context, join(dir, 'main', 'flotravel.sqlite'));
  const owner = client();
  await owner('setup', setup, 201);
  await owner('customers', { name: 'In backup' });
  const { invoice } = await addInvoice(owner);
  await owner('payments', { invoice: invoice.id, amount: 10000, method: 'UPI', requestId: 'p1' });
  await owner('reversals', { payment: 1, amount: 1000, reason: 'Refund', requestId: 'r1' });
  await owner('credit-notes', { invoice: invoice.id, amount: 500, reason: 'Discount', requestId: 'c1' });
  await owner('staff', { name: 'C', email: 'c@example.test', role: 'consultant', password });
  const consultant = client();
  await consultant('login', { email: 'c@example.test', password });
  await consultant('backup', undefined, 403);
  const backup = await owner('backup');
  const copy = join(dir, 'copy.sqlite');
  writeFileSync(copy, backup);
  const saved = new DatabaseSync(copy);
  assert.equal(saved.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
  saved.exec('PRAGMA user_version = 999');
  saved.close();

  await owner('customers', { name: 'After backup' });
  await consultant('restore', backup, 403);
  await client()('restore', backup, 401);
  await owner('restore', Buffer.from('not a database'), 400);
  assert.match((await owner('restore', readFileSync(copy), 400)).error, /newer version/);
  assert.equal((await owner('workspace')).customers.length, 2);

  const { previous } = await owner('restore', backup);
  assert.equal(existsSync(previous), true);
  await owner('workspace', undefined, 401);
  await owner('login', { email: setup.email, password });
  const state = await owner('workspace');
  assert.deepEqual(state.customers.map(item => item.name), ['In backup']);
  assert.equal(state.invoices[0].balance, 15500);
  await owner('restore', readFileSync(previous));
  await owner('login', { email: setup.email, password });
  assert.equal((await owner('workspace')).customers.length, 2);

  const fresh = (await launch(context, join(dir, 'fresh', 'flotravel.sqlite')))();
  assert.equal((await fresh('restore', backup)).previous, null);
  await fresh('login', { email: setup.email, password });
  assert.equal((await fresh('workspace')).invoices[0].balance, 15500);
});

test('version 0.1.1 databases upgrade in place and restore as backups', async context => {
  const dir = folder(context);
  const file = join(dir, 'flotravel.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE agency (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, jurisdiction TEXT NOT NULL, registration TEXT NOT NULL, address TEXT NOT NULL);
    CREATE TABLE staff (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, role TEXT NOT NULL, accent TEXT, mode TEXT NOT NULL DEFAULT 'system');
    CREATE TABLE sessions (token TEXT PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), expires INTEGER NOT NULL);
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL);
    CREATE TABLE bookings (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), assignee INTEGER REFERENCES staff(id), stage TEXT NOT NULL, service TEXT NOT NULL, market TEXT NOT NULL, route TEXT NOT NULL, departure TEXT NOT NULL, passengers TEXT NOT NULL, reference TEXT NOT NULL, supplier TEXT NOT NULL, supplier_ref TEXT NOT NULL, supplier_cost INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE invoices (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id), number TEXT NOT NULL UNIQUE, issued_on TEXT NOT NULL, currency TEXT NOT NULL, snapshot TEXT NOT NULL, total INTEGER NOT NULL CHECK (total > 0));
    CREATE TABLE sequences (period TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount INTEGER NOT NULL CHECK (amount > 0), method TEXT NOT NULL, reference TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
    CREATE TABLE activity (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), action TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL);
    INSERT INTO agency VALUES (1,'Old Agency','IN','','Delhi');
    INSERT INTO staff (name,email,password,role) VALUES ('Owner','owner@example.test','placeholder','owner');
    INSERT INTO customers VALUES (1,'Old Customer','','','');
    INSERT INTO bookings VALUES (1,1,1,'Confirmed','Flight','Domestic','A–B','','','','','',0,1);
    INSERT INTO invoices VALUES (1,1,'2627/INV/0001','2026-11-30','INR','{}',5000);
    INSERT INTO sequences VALUES ('2627',1);
    INSERT INTO payments VALUES (1,1,2000,'UPI','','old','2026-11-30T00:00:00.000Z');
  `);
  // Reuse a real password hash so the upgraded account can sign in.
  const donorFile = join(dir, 'donor', 'flotravel.sqlite');
  await (await launch(context, donorFile))()('setup', setup, 201);
  const donor = new DatabaseSync(donorFile);
  old.prepare('UPDATE staff SET password = ?').run(donor.prepare('SELECT password FROM staff').get().password);
  donor.close();
  old.close();
  const original = readFileSync(file);

  const check = async client => {
    await client('login', { email: setup.email, password });
    const state = await client('workspace');
    assert.equal(state.business.name, 'Old Agency');
    assert.equal(state.invoices[0].balance, 3000);
    await client('reversals', { payment: 1, amount: 2000, reason: 'Mistake', requestId: 'r' });
    await client('invoice-cancel', { invoice: 1, reason: 'Mistake' });
    const { number } = await client('invoices', { booking: 1, fare: 0, fee: 5000 }, 201);
    assert.match(number, /^\d{4}\/INV\/\d{4}$/);
  };
  await check((await launch(context, file))());
  const restored = (await launch(context))();
  await restored('restore', original);
  await check(restored);
});
