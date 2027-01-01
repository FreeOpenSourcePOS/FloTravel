import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustQuote, openBook, parseAmount, quoteMessage, quoteProblem, quoteSummary, whatsappLink } from '../app/core.mjs';

const rupees = value => value * 100;
function memory() {
  let records = new Map();
  return {
    fail: false,
    load: async () => structuredClone([...records.values()]),
    async save(changed, removed) {
      if (this.fail) throw new Error('disk full');
      for (const record of changed) records.set(record.id, structuredClone(record));
      for (const id of removed) records.delete(id);
    },
    async replace(next) { records = new Map(next.map(record => [record.id, structuredClone(record)])); },
  };
}
const goa = { title: 'Goa', customer: 'Asha', phone: '', start: '2027-02-01', end: '2027-02-04', stage: 'Confirmed',
  price: rupees(50000), costs: [{ label: 'Hotel', vendor: 'Sea View', amount: rupees(44000) }] };
const account = (book, name) => book.all('account').find(item => item.name === name).id;
const named = (book, kind, name) => book.all(kind).find(item => item.name === name);

test('a new book starts with its accounts in order', async () => {
  const storage = memory();
  const now = () => '2027-01-05T10:00:00.000Z';
  assert.deepEqual((await openBook(storage, { now })).all('account').map(item => item.name), ['Cash', 'Bank', 'Direct']);
  assert.deepEqual((await openBook(storage, { now })).all('account').length, 3);
});

test('amounts are read as whole paise', () => {
  assert.equal(parseAmount('₹1,50,000.5'), 15000050);
  assert.equal(parseAmount('19.99'), 1999);
  assert.equal(parseAmount(' '), null);
  for (const bad of ['12.345', '-5', 'abc', '1e5']) assert.throws(() => parseAmount(bad), /amount/);
});

test('a direct customer-to-vendor payment settles both sides and leaves accounts alone', async () => {
  const book = await openBook(memory());
  const trip = await book.saveTrip(goa);
  const entry = { date: '2027-01-05', tripId: trip.id, note: '' };
  const direct = account(book, 'Direct');
  await book.addEntry({ ...entry, direction: 'in', amount: rupees(44000), accountId: direct, partyKind: 'customer', party: 'asha' });
  await book.addEntry({ ...entry, direction: 'out', amount: rupees(44000), accountId: direct, partyKind: 'vendor', party: 'Sea View' });
  await book.addEntry({ ...entry, direction: 'in', amount: rupees(6000), accountId: account(book, 'Cash'), partyKind: 'customer', party: 'Asha' });
  assert.equal(book.accountBalance(direct), 0);
  assert.equal(book.accountBalance(account(book, 'Cash')), rupees(6000));
  assert.equal(book.partyBalance(named(book, 'customer', 'Asha').id), 0);
  assert.equal(book.partyBalance(named(book, 'vendor', 'Sea View').id), 0);
  const totals = book.tripTotals(trip.id);
  assert.deepEqual([totals.profit, totals.customerDue, totals.vendorDue], [rupees(6000), 0, 0]);
  assert.equal(book.all('customer').length, 1);
});

test('entries are never edited, and cancelling one undoes it once', async () => {
  const book = await openBook(memory());
  const cash = account(book, 'Cash');
  const entry = await book.addEntry({ direction: 'out', amount: rupees(500), date: '2027-01-05', accountId: cash, note: 'Tea' });
  await assert.rejects(book.save('entry', { ...entry, amount: 1 }), /can’t be edited/);
  await book.cancelEntry(entry.id);
  assert.equal(book.accountBalance(cash), 0);
  assert.deepEqual(book.entries().map(item => item.cancelled), [true]);
  await assert.rejects(book.cancelEntry(entry.id), /already cancelled/);
  await assert.rejects(book.addEntry({ direction: 'in', amount: 0, date: '2027-01-05', accountId: cash }), /above zero/);
});

test('only confirmed trips are owed, and money on a cancelled trip becomes credit', async () => {
  const book = await openBook(memory());
  const trip = await book.saveTrip({ ...goa, stage: 'Enquiry' });
  const asha = named(book, 'customer', 'Asha').id;
  assert.equal(book.partyBalance(asha), 0);
  await book.saveTrip({ ...goa, id: trip.id });
  await book.addEntry({ direction: 'in', amount: rupees(10000), date: '2027-01-05', accountId: account(book, 'Bank'), partyKind: 'customer', party: 'Asha', tripId: trip.id });
  assert.equal(book.partyBalance(asha), rupees(40000));
  await book.saveTrip({ ...goa, id: trip.id, stage: 'Cancelled' });
  assert.equal(book.partyBalance(asha), rupees(-10000));
  assert.equal(book.tripTotals(trip.id).customerDue, rupees(-10000));
  await assert.rejects(book.remove(trip.id), /cancelled instead/);
  await assert.rejects(book.saveTrip({ ...goa, id: trip.id, customer: 'Ravi' }), /can’t be changed/);
  await assert.rejects(book.addEntry({ direction: 'in', amount: 100, date: '2027-01-05', accountId: account(book, 'Bank'),
    partyKind: 'customer', party: 'Ravi', tripId: trip.id }), /different customer/);
  assert.equal(named(book, 'customer', 'Ravi'), undefined);
});

test('quotes spread commission, refuse losses and become trips', async () => {
  const book = await openBook(memory());
  const item = (id, cost, price = null) => ({ id, label: id, vendor: 'Sea View', cost: rupees(cost), price: price == null ? null : rupees(price), locked: false });
  const values = { title: 'Goa', customer: 'Asha', phone: '98765 43210', start: '2027-02-01', end: '2027-02-04', travellers: '2 adults',
    plan: '', commissionType: 'amount', commission: rupees(2000), items: [item('Hotel', 30000), item('Car', 10000)] };
  assert.match(quoteProblem({ ...values, items: [item('Hotel', 300, 200)] }), /below/);
  const quote = await book.save('quote', adjustQuote(values));
  assert.deepEqual(quoteSummary(quote).price, rupees(42000));
  const message = quoteMessage(quote, { name: 'Flo' }, { money: value => '₹' + value / 100, dates: () => '1–4 Feb' });
  assert.match(message, /Total: ₹42000/);
  assert.doesNotMatch(message, /Sea View|30000|40000/);
  const trip = await book.acceptQuote(quote.id);
  assert.deepEqual([trip.price, trip.stage, book.tripTotals(trip.id).profit], [rupees(42000), 'Confirmed', rupees(2000)]);
  assert.equal(book.all('vendor').length, 1);
  assert.equal(named(book, 'customer', 'Asha').phone, '98765 43210');
  await assert.rejects(book.acceptQuote(quote.id), /already a trip/);
});

test('a failed save changes nothing', async () => {
  const storage = memory();
  const book = await openBook(storage);
  storage.fail = true;
  await assert.rejects(book.saveTrip(goa), /disk full/);
  assert.deepEqual([book.all('trip').length, book.all('customer').length], [0, 0]);
});

test('backups restore everything, and damaged ones are refused', async () => {
  const book = await openBook(memory());
  const trip = await book.saveTrip(goa);
  const entry = await book.addEntry({ direction: 'in', amount: 100, date: '2027-01-05', accountId: account(book, 'Cash'), partyKind: 'customer', party: 'Asha', tripId: trip.id });
  await book.cancelEntry(entry.id);
  const backup = JSON.parse(JSON.stringify(book.backup()));
  const storage = memory();
  const other = await openBook(storage);
  await other.restore(backup);
  assert.deepEqual(other.backup().records, backup.records);
  assert.deepEqual((await openBook(storage)).backup().records, backup.records);
  await assert.rejects(other.restore({ app: 'Else' }), /isn’t a FloTravel backup/);
  await assert.rejects(other.restore({ ...backup, records: backup.records.filter(record => record.kind !== 'customer') }), /valid customer/);
  assert.deepEqual(other.backup().records, backup.records);
  await other.erase();
  assert.deepEqual([other.all('trip').length, other.all('account').length, (await openBook(storage)).all('account').length], [0, 3, 3]);
});

test('WhatsApp links add India’s code to ten-digit numbers', () => {
  assert.equal(whatsappLink('098765 43210', 'a & b'), 'https://wa.me/919876543210?text=a%20%26%20b');
  assert.equal(whatsappLink('+971 50 123 4567', 'x'), 'https://wa.me/971501234567?text=x');
  assert.equal(whatsappLink('', 'x'), 'https://wa.me/?text=x');
});
