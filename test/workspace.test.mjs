import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { accents, accentTokens } from '../public/theme-palette.mjs';
import { createApp, desktopAccessHeader } from '../src/server.mjs';
import { indiaTax } from '../src/tax/india.mjs';

test('team handoff, sequential invoicing, payment retry, and personal themes', async context => {
  const server = createApp({ dbFile: ':memory:' }).listen(0, '127.0.0.1');
  context.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const client = () => {
    let cookie;
    return async (path, payload, status = 200) => {
      const headers = cookie ? { Cookie: cookie } : {};
      const init = payload ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) } : { headers };
      const response = await fetch(base + path, init);
      const data = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(data));
      if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0];
      return data;
    };
  };
  const owner = client();
  const consultant = client();
  const accounts = client();
  const password = 'preview-password';
  await owner('setup', { agency: 'Example Travel', name: 'Owner', address: 'Delhi',
    email: 'owner@example.test', password }, 201);
  await owner('staff', { name: 'Consultant', email: 'consultant@example.test', role: 'consultant', password });
  await owner('staff', { name: 'Accounts', email: 'accounts@example.test', role: 'accounts', password });
  await consultant('login', { email: 'consultant@example.test', password });
  await accounts('login', { email: 'accounts@example.test', password });

  await consultant('theme', { accent: '#d63c85', mode: 'dark' });
  assert.equal((await consultant('session')).user.accent, '#D63C85');
  assert.equal((await owner('session')).user.accent, null);
  await consultant('customers', { name: 'Example Customer' });
  const { customers, staff } = await consultant('workspace');
  const bookingInput = { customer: customers[0].id, assignee: staff.find(user => user.role === 'accounts').id,
    stage: 'Confirmed', route: 'DEL–GOI', market: 'Domestic', service: 'Flight', supplierCost: 20000 };
  await consultant('bookings', bookingInput);
  const { bookings: [booking] } = await accounts('workspace');
  assert.equal(booking.assignee_name, 'Accounts');
  assert.equal(booking.supplier_cost, 0);
  await accounts('bookings', { ...bookingInput, id: booking.id, version: booking.version });
  assert.equal('supplier_cost' in (await consultant('workspace')).bookings[0], false);
  await accounts('bookings', { ...bookingInput, id: booking.id, version: booking.version }, 409);
  const invoiceInput = { booking: booking.id, fare: 20000, fee: 5000 };
  await consultant('invoices', invoiceInput, 403);
  const { number } = await accounts('invoices', invoiceInput, 201);
  assert.match(number, /^\d{4}\/INV\/0001$/);
  await accounts('invoices', invoiceInput, 409);
  const { invoices: [invoice] } = await accounts('workspace');
  const payment = { invoice: invoice.id, amount: 10000, method: 'UPI', requestId: 'payment-1' };
  await accounts('payments', payment);
  await accounts('payments', payment);
  await accounts('payments', { ...payment, amount: 16000, requestId: 'payment-2' }, 409);
  assert.equal((await accounts('workspace')).invoices[0].balance, 15000);
  assert.deepEqual((await consultant('workspace')).invoices, []);

  await accounts('bookings', bookingInput);
  const second = (await accounts('workspace')).bookings[0].id;
  await owner('agency', { registration: '07AAECS1234F1Z5' });
  const estimate = await accounts('tax-preview', { booking: second, fare: 0, fee: 5000, options: { supply: 'state' } });
  assert.deepEqual(estimate.components.map(item => item.amount), [450, 450]);
  assert.equal(estimate.canIssue, false);
  await accounts('invoices', { booking: second, fare: 0, fee: 5000 }, 400);
  assert.equal((await accounts('workspace')).invoices[0].snapshot.tax.document, 'Commercial invoice');
});

test('India rules preserve reimbursement evidence and fiscal-year boundaries', () => {
  const input = { fare: 15000, fee: 10000, market: 'Domestic', service: 'Flight',
    registration: '07AAECS1234F1Z5', options: { supply: 'interstate', reimbursementConfirmed: true } };
  assert.deepEqual(indiaTax.evaluate(input).components, []);
  const estimate = indiaTax.evaluate({ ...input, supplierCost: input.fare, supplierRef: 'ABC' });
  assert.deepEqual(estimate.components, [{ code: 'IGST', rate: 18, basis: 10000, amount: 1800 }]);
  assert.equal(indiaTax.evaluate({ ...input, registration: '', market: 'International' }).canIssue, false);
  assert.equal(indiaTax.period('2027-03-31'), '2627');
  assert.equal(indiaTax.period('2027-04-01'), '2728');
});

test('the palette accepts custom hex, keeps blue as default, and shades very light accents', () => {
  assert.equal(accents[0].color, '#3248FF');
  assert.equal(accentTokens('#abcdef')['--flo-accent-source'], '#ABCDEF');
  assert.notEqual(accentTokens('#ffffff')['--flo-accent-solid'], '#ffffff');
  assert.equal(accentTokens('red; }'), null);
});


test('desktop backend serves UI and API only to the desktop session', async context => {
  const desktopAccessToken = 'test-desktop-session';
  const server = createApp({ dbFile: ':memory:', desktopAccessToken }).listen(0, '127.0.0.1');
  context.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(origin)).status, 403);
  assert.equal((await fetch(origin + '/api/session', {
    headers: { [desktopAccessHeader]: 'invalid-desktop-key' },
  })).status, 403);
  const headers = { [desktopAccessHeader]: desktopAccessToken };
  assert.match(await (await fetch(origin, { headers })).text(), /FloTravel/);
  const state = await (await fetch(origin + '/api/session', { headers })).json();
  assert.equal(state.needsSetup, true);
});
