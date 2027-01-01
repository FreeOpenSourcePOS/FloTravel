// Business rules for the phone app. Nothing here knows about the screen or how records are stored.
import { autoAdjust, quoteTotals, shareProblem } from './pricing.mjs';

export const stages = ['Enquiry', 'Confirmed', 'Cancelled'];
const maxAmount = 99_999_999_999;
const sum = values => values.reduce((total, value) => total + value, 0);

export class BookError extends Error {}
function check(condition, message) {
  if (!condition) throw new BookError(message);
}

// Amounts are whole paise, so that rupees never pick up rounding errors.
export function parseAmount(text) {
  const clean = String(text ?? '').replace(/[₹,\s]/g, '');
  if (!clean) return null;
  check(/^\d+(\.\d{1,2})?$/.test(clean), 'Enter an amount like 1500 or 1,500.50.');
  const [rupees, paise = ''] = clean.split('.');
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  check(amount <= maxAmount, 'This amount is too large.');
  return amount;
}
export const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
};

const text = (value, label, max = 100, required = false) => {
  check(value == null || typeof value === 'string', `${label} must be text.`);
  const result = (value ?? '').trim();
  check(result || !required, `${label} is missing.`);
  check(result.length <= max, `${label} is too long.`);
  return result;
};
const amount = (value, label) => {
  check(Number.isSafeInteger(value) && value >= 0 && value <= maxAmount, `Enter a valid ${label}.`);
  return value;
};
const optionalAmount = (value, label) => value == null ? null : amount(value, label);
const day = (value, label, required = false) => {
  if (!value && !required) return '';
  const valid = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  check(valid, `Enter a valid ${label}.`);
  return value;
};
const oneOf = (value, choices, label) => {
  check(choices.includes(value), `Choose a valid ${label}.`);
  return value;
};
const list = (value, label, max = 50) => {
  check(Array.isArray(value) && value.length <= max, `${label} must be a list of up to ${max}.`);
  return value;
};

// Each kind of record, cleaned and checked. `find` looks up the records it points to.
const kinds = {
  agency: value => ({
    name: text(value.name, 'Agency name'), phone: text(value.phone, 'Phone', 30), address: text(value.address, 'Address', 300),
  }),
  account: value => ({
    name: text(value.name, 'Account name', 40, true), direct: value.direct === true,
    opening: amount(value.opening ?? 0, 'opening balance'),
  }),
  customer: value => ({ name: text(value.name, 'Name', 100, true), phone: text(value.phone, 'Phone', 30) }),
  vendor: value => ({ name: text(value.name, 'Name', 100, true), phone: text(value.phone, 'Phone', 30) }),
  trip(value, find) {
    const start = day(value.start, 'start date', true);
    const end = day(value.end, 'end date') || start;
    check(end >= start, 'The trip can’t end before it starts.');
    return {
      title: text(value.title, 'Trip name', 100, true), customerId: find(value.customerId, 'customer').id, start, end,
      stage: oneOf(value.stage, stages, 'stage'), price: amount(value.price, 'selling price'), notes: text(value.notes, 'Notes', 2000),
      costs: list(value.costs, 'Costs').map(cost => ({
        id: text(cost.id, 'Cost ID', 60, true), label: text(cost.label, 'Cost description', 100),
        vendorId: find(cost.vendorId, 'vendor').id, amount: amount(cost.amount, 'cost'),
      })),
    };
  },
  quote: (value, find) => ({
    title: text(value.title, 'Quote name'), customer: text(value.customer, 'Customer'), phone: text(value.phone, 'Phone', 30),
    start: day(value.start, 'start date'), end: day(value.end, 'end date'), travellers: text(value.travellers, 'Travellers', 60),
    plan: text(value.plan, 'Day plan', 5000), commissionType: oneOf(value.commissionType, ['amount', 'percent'], 'commission type'),
    commission: amount(value.commission, 'commission'), sharedAt: text(value.sharedAt, 'Shared time', 40),
    tripId: value.tripId ? find(value.tripId, 'trip').id : null,
    items: list(value.items, 'Items').map(item => ({
      id: text(item.id, 'Item ID', 60, true), label: text(item.label, 'Item'), vendor: text(item.vendor, 'Vendor'),
      cost: optionalAmount(item.cost, 'cost'), price: optionalAmount(item.price, 'price'), locked: item.locked === true,
    })),
  }),
  entry(value, find) {
    const party = value.partyId ? find(value.partyId, 'customer', 'vendor') : null;
    const trip = value.tripId ? find(value.tripId, 'trip') : null;
    check(!trip || party?.kind !== 'customer' || trip.customerId === party.id, 'This trip belongs to a different customer.');
    check(value.amount > 0, 'Enter an amount above zero.');
    return {
      direction: oneOf(value.direction, ['in', 'out'], 'direction'), amount: amount(value.amount, 'amount'),
      date: day(value.date, 'date', true), accountId: find(value.accountId, 'account').id, partyId: party?.id ?? null,
      tripId: trip?.id ?? null, note: text(value.note, 'Note', 300),
      reverses: value.reverses ? find(value.reverses, 'entry').id : null,
    };
  },
};

function clean(record, records) {
  const rule = Object.hasOwn(kinds, record?.kind) ? kinds[record.kind] : null;
  check(rule, 'This record isn’t recognised.');
  check(typeof record.id === 'string' && record.id && record.id.length <= 60, 'This record has no ID.');
  const find = (id, ...allowed) => {
    const found = records.get(id);
    check(found && allowed.includes(found.kind), `Choose a valid ${allowed[0]}.`);
    return found;
  };
  return { id: record.id, kind: record.kind, createdAt: text(record.createdAt, 'Created time', 40, true),
    updatedAt: text(record.updatedAt, 'Updated time', 40, true), ...rule(record, find) };
}

// `storage` needs load(), save(records, removedIds) and replace(records). Each must apply fully or not at all.
export async function openBook(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  let records = new Map((await storage.load()).map(record => [record.id, record]));
  const get = id => records.get(id) ?? null;
  const all = kind => [...records.values()].filter(record => record.kind === kind).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // Records saved in the same millisecond still keep their order.
  let last = '';
  const stamp = () => {
    const time = now();
    last = time > last ? time : new Date(Date.parse(last) + 1).toISOString();
    return last;
  };

  async function commit(changes) {
    const next = new Map(records);
    const saved = changes.map(change => {
      const before = next.get(change.id);
      check(before?.kind !== 'entry', 'Money entries can’t be edited. Cancel the entry and add a new one.');
      const time = stamp();
      const record = clean({ ...before, ...change, id: change.id ?? newId(), createdAt: before?.createdAt ?? time, updatedAt: time }, next);
      next.set(record.id, record);
      return record;
    });
    await storage.save(saved, []);
    records = next;
    return saved.at(-1);
  }

  const draft = (kind, values) => ({ ...values, kind, id: newId() });
  const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  // Typing a name is enough: a known name is reused and a new one is added with the record that needs it.
  function party(kind, name, phone = '', pending = []) {
    const clean = text(name, kind === 'customer' ? 'Customer' : 'Vendor', 100, true);
    const known = [...all(kind), ...pending.filter(item => item.kind === kind)].find(item => sameName(item.name, clean));
    if (!known) {
      const added = draft(kind, { name: clean, phone });
      pending.push(added);
      return added.id;
    }
    if (phone.trim() && phone.trim() !== known.phone) pending.push({ ...known, phone });
    return known.id;
  }

  const cancelled = () => new Set(all('entry').map(entry => entry.reverses).filter(Boolean));
  const entries = () => {
    const gone = cancelled();
    return all('entry').filter(entry => !entry.reverses).map(entry => ({ ...entry, cancelled: gone.has(entry.id) }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  };
  const net = (test, direction) => sum(all('entry').filter(test)
    .map(entry => entry.direction === direction ? entry.amount : -entry.amount));
  const confirmed = () => all('trip').filter(trip => trip.stage === 'Confirmed');

  const addAccounts = () => commit([draft('account', { name: 'Cash' }), draft('account', { name: 'Bank' }), draft('account', { name: 'Direct', direct: true })]);

  const book = {
    get, all, entries,
    save: (kind, values) => commit([values.id ? { ...values, kind } : draft(kind, values)]),
    saveAgency: values => commit([{ ...values, kind: 'agency', id: 'agency' }]),

    async saveTrip({ customer, phone, costs, ...trip }) {
      const pending = [];
      const customerId = party('customer', customer, phone, pending);
      const lines = costs.map(({ vendor, ...cost }) => ({ ...cost, id: cost.id ?? newId(), vendorId: party('vendor', vendor, '', pending) }));
      const before = trip.id && get(trip.id);
      check(!before || before.customerId === customerId || !all('entry').some(entry => entry.tripId === trip.id),
        'Money is already recorded on this trip, so its customer can’t be changed.');
      return commit([...pending, { ...trip, id: trip.id ?? newId(), kind: 'trip', customerId, costs: lines }]);
    },

    async addEntry({ partyKind, party: name, ...entry }) {
      const pending = [];
      const partyId = partyKind ? party(partyKind, name, '', pending) : null;
      return commit([...pending, draft('entry', { ...entry, partyId })]);
    },
    // A cancelled entry stays in the book, with an opposite entry that undoes it.
    async cancelEntry(id) {
      const entry = get(id);
      check(entry?.kind === 'entry' && !entry.reverses, 'Entry not found.');
      check(!cancelled().has(id), 'This entry is already cancelled.');
      return commit([draft('entry', { ...entry, direction: entry.direction === 'in' ? 'out' : 'in', reverses: id })]);
    },

    accountBalance: id => get(id).opening + net(entry => entry.accountId === id, 'in'),
    // Customers: what they owe the agency. Vendors: what the agency owes them. Negative means paid in advance.
    partyBalance(id) {
      const { kind } = get(id);
      const owed = confirmed().flatMap(trip => kind === 'customer'
        ? (trip.customerId === id ? [trip.price] : [])
        : trip.costs.filter(cost => cost.vendorId === id).map(cost => cost.amount));
      return sum(owed) - net(entry => entry.partyId === id, kind === 'customer' ? 'in' : 'out');
    },
    tripTotals(id) {
      const trip = get(id);
      const cost = sum(trip.costs.map(line => line.amount));
      const on = (kind, direction) => net(entry => entry.tripId === id && get(entry.partyId)?.kind === kind, direction);
      const received = on('customer', 'in');
      const paid = on('vendor', 'out');
      const live = trip.stage === 'Confirmed';
      return { price: trip.price, cost, profit: trip.price - cost, received, paid,
        customerDue: (live ? trip.price : 0) - received, vendorDue: (live ? cost : 0) - paid };
    },

    async acceptQuote(id) {
      const quote = get(id);
      check(quote?.kind === 'quote', 'Quote not found.');
      check(!quote.tripId, 'This quote is already a trip.');
      const problem = quoteProblem(quote);
      check(!problem, problem);
      check(quote.customer, 'Add the customer’s name first.');
      check(quote.start, 'Add the start date first.');
      const pending = [];
      const customerId = party('customer', quote.customer, quote.phone, pending);
      const costs = quote.items.map(item => {
        check(item.vendor || !item.cost, `Add the vendor for ${item.label || 'every item'} first.`);
        return item.vendor && { id: newId(), label: item.label, vendorId: party('vendor', item.vendor, '', pending), amount: item.cost };
      }).filter(Boolean);
      const trip = draft('trip', { title: quote.title || 'Trip', customerId, start: quote.start, end: quote.end, stage: 'Confirmed',
        price: quoteSummary(quote).price, costs, notes: quote.plan.slice(0, 2000) });
      await commit([...pending, trip, { ...quote, tripId: trip.id }]);
      return get(trip.id);
    },

    async remove(id) {
      const used = [...records.values()].some(record => record.id !== id &&
        ([record.customerId, record.partyId, record.tripId, record.accountId].includes(id) || record.costs?.some(cost => cost.vendorId === id)));
      const record = get(id);
      check(record && record.kind !== 'entry', 'This can’t be deleted.');
      check(!used, record.kind === 'trip' ? 'Money or a quote is linked to this trip. Mark it as cancelled instead.' : 'This is used in your records, so it can’t be deleted.');
      await storage.save([], [id]);
      records.delete(id);
    },

    async erase() {
      await storage.replace([]);
      records = new Map();
      await addAccounts();
    },
    backup: () => ({ app: 'FloTravel', format: 1, savedAt: now(), records: [...records.values()] }),
    async restore(data) {
      check(data?.app === 'FloTravel' && Array.isArray(data.records), 'This file isn’t a FloTravel backup.');
      check(data.format === 1, 'This backup was made by a newer version of FloTravel.');
      const incoming = new Map(data.records.map(record => [record?.id, record]));
      check(incoming.size === data.records.length, 'This backup is damaged and can’t be restored.');
      const checked = data.records.map(record => clean(record, incoming));
      check(checked.some(record => record.kind === 'account'), 'This backup is damaged and can’t be restored.');
      await storage.replace(checked);
      records = new Map(checked.map(record => [record.id, record]));
    },
  };

  if (!all('account').length) await addAccounts();
  return book;
}

// The pricing rules allow several vendor options per item. The phone app keeps one for now.
const priced = quote => quote.items.map(item => ({ ...item, chosen: 'only', options: item.cost == null ? [] : [{ id: 'only', cost: item.cost }] }));
export const quoteSummary = quote => quoteTotals(priced(quote));
export const quoteProblem = quote => shareProblem(priced(quote))?.message ?? null;
export function adjustQuote(quote) {
  try {
    const items = autoAdjust(priced(quote), { type: quote.commissionType, value: quote.commission });
    return { ...quote, items: items.map(({ chosen, options, ...item }) => item) };
  } catch (error) {
    throw new BookError(error.message + '.');
  }
}

export function quoteMessage(quote, agency, { money, dates }) {
  return [
    `*${quote.title || 'Trip quote'}*`,
    [quote.start && dates(quote.start, quote.end), quote.travellers].filter(Boolean).join(' · '),
    '\n' + quote.items.filter(item => item.label).map(item => '• ' + item.label).join('\n'),
    quote.plan && '\n' + quote.plan,
    `\n*Total: ${money(quoteSummary(quote).price)}*`,
    agency?.name && '\n' + [agency.name, agency.phone].filter(Boolean).join(' · '),
  ].filter(part => part?.trim()).join('\n');
}
export function whatsappLink(phone, message) {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  const number = digits.length === 10 ? '91' + digits : digits;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
