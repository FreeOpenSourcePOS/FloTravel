import { adjustQuote, BookError, openBook, parseAmount, quoteMessage, quoteProblem, quoteSummary, stages, today, whatsappLink } from './core.mjs';
import { openStorage } from './storage.mjs';

const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rupee = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const money = paise => rupee.format(paise / 100);
const plain = paise => paise == null ? '' : String(paise / 100);
const num = (paise, style = '') => `<span class="num ${style}">${money(paise)}</span>`;
function date(value, year = true) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }) });
}
const dates = (start, end) => !end || end === start ? date(start) : `${date(start, start.slice(0, 4) !== end.slice(0, 4))} – ${date(end)}`;

const paths = {
  trips: '<path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16"/>', quotes: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
  money: '<path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4zM4 7V5h12v2M16 13.5h.01"/>', more: '<path d="M5 7h14M5 12h14M5 17h14"/>',
  add: '<path d="M12 5v14M5 12h14"/>', back: '<path d="m14 6-6 6 6 6"/>', close: '<path d="m7 7 10 10M17 7 7 17"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  plane: '<path d="m3 11 18-8-7 18-3-7z"/>', lock: '<path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
const btn = (label, action, style = '', data = '') => `<button type="button" class="btn ${style}" data-do="${action}" ${data}>${label}</button>`;
const add = (action, label) => `<button type="button" class="btn main round" data-do="${action}" aria-label="${label}">${icon('add')}</button>`;
const head = (title, extra = '') => `<div class="head"><h1>${title}</h1>${extra}</div>`;
const subhead = (title, back, extra = '') => `<div class="head sub"><a class="btn round back" href="#${back}" aria-label="Back">${icon('back')}</a><h1>${title}</h1>${extra}</div>`;
const empty = (title, body, action = '') => `<div class="card empty"><strong>${title}</strong><p>${body}</p>${action}</div>`;
const group = (title, rows) => rows.length ? `<section><h2>${title}</h2><ul class="card">${rows.map(row => `<li>${row}</li>`).join('')}</ul></section>` : '';
const item = (href, title, detail, side = '', current = false) =>
  `<a class="item" href="#${href}" ${current ? 'aria-current="true"' : ''}><span><strong>${escape(title)}</strong><small>${detail}</small></span><span>${side}</span></a>`;
const input = (label, name, value = '', attrs = '') => `<label><span>${label}</span><input name="${name}" value="${escape(value)}" autocomplete="off" ${attrs}></label>`;
const amountInput = (label, name, value, attrs = '') => input(label, name, plain(value), `inputmode="decimal" placeholder="₹0" ${attrs}`);
const area = (label, name, value, placeholder = '') => `<label><span>${label}</span><textarea name="${name}" placeholder="${escape(placeholder)}">${escape(value)}</textarea></label>`;
const choices = (label, name, options, chosen) => `<fieldset><legend>${label}</legend><div class="choices">${options.map(([value, title]) =>
  `<label><input type="radio" name="${name}" value="${escape(value)}" ${value === chosen ? 'checked' : ''}><span>${escape(title)}</span></label>`).join('')}</div></fieldset>`;
const names = (id, kind) => `<datalist id="${id}">${book.all(kind).map(party => `<option value="${escape(party.name)}">`).join('')}</datalist>`;

let book;
let accountFilter = null;
const route = () => location.hash.slice(1).split('/');
const go = path => { if (location.hash === '#' + path) render(); else location.hash = path; };
const nameOf = id => book.get(id)?.name ?? '';

// Trips
function tripsScreen([, id]) {
  const trips = book.all('trip').sort((a, b) => a.start.localeCompare(b.start));
  const row = trip => {
    const { customerDue } = book.tripTotals(trip.id);
    const side = trip.stage === 'Enquiry' ? '<span class="tag">Enquiry</span>' : customerDue > 0 ? `${num(customerDue)}<small>to collect</small>`
      : customerDue < 0 ? `${num(-customerDue)}<small>paid extra</small>` : trip.stage === 'Confirmed' ? '<span class="tag on">Paid</span>' : '';
    return item('trips/' + trip.id, trip.title, `${escape(nameOf(trip.customerId))} · ${dates(trip.start, trip.end)}`, side, trip.id === id);
  };
  const now = today();
  const upcoming = trips.filter(trip => trip.stage !== 'Cancelled' && trip.end >= now);
  const past = trips.filter(trip => trip.stage !== 'Cancelled' && trip.end < now).reverse();
  const listing = `<div>${head('Trips', add('trip', 'Add trip'))}${trips.length
    ? group('Current and upcoming', upcoming.map(row)) + group('Past', past.map(row)) + group('Cancelled', trips.filter(trip => trip.stage === 'Cancelled').map(row))
    : empty('No trips yet', 'Add a trip to track what the customer pays, what it costs and what you earn.',
      btn('Add a trip', 'trip', 'main') + (book.all('quote').length || book.all('entry').length ? '' : btn('Try it with sample data', 'sample', 'plain')))}</div>`;
  const trip = book.get(id);
  return split(listing, trip?.kind === 'trip' ? tripDetail(trip) : '', trips.length && 'Choose a trip to see its money.');
}
const split = (listing, detail, prompt) =>
  `<div class="split ${detail ? 'open' : ''}">${listing}${detail ? `<div>${detail}</div>` : prompt ? `<div class="pick"><div class="card empty"><p>${prompt}</p></div></div>` : ''}</div>`;
const due = (amount, label, extra) => amount < 0 ? [extra, -amount] : [label, amount];
const line = ([label, amount], style = '') => `<div class="${style}"><dt>${label}</dt><dd class="num">${money(amount)}</dd></div>`;

function tripDetail(trip) {
  const totals = book.tripTotals(trip.id);
  const entries = book.entries().filter(entry => entry.tripId === trip.id);
  return subhead(escape(trip.title), 'trips', btn('Edit', 'trip', 'plain', `data-id="${trip.id}"`)) + `
    <section class="card"><a class="item" href="#money/${trip.customerId}"><span><strong>${escape(nameOf(trip.customerId))}</strong><small>${dates(trip.start, trip.end)}</small></span>
      <span class="tag ${trip.stage === 'Confirmed' ? 'on' : ''}">${trip.stage}</span></a></section>
    <section class="card pad"><dl class="lines">${line(['Selling price', totals.price])}${line(['Your cost', totals.cost])}
      ${line([totals.profit < 0 ? 'Loss' : 'Profit', Math.abs(totals.profit)], 'total ' + (totals.profit < 0 ? 'out' : 'in'))}</dl></section>
    <section class="card pad"><dl class="lines">${line(['Received from customer', totals.received])}${line(due(totals.customerDue, 'Customer still owes', 'Customer paid extra'), 'total')}
      ${line(['Paid to vendors', totals.paid])}${line(due(totals.vendorDue, 'You still owe vendors', 'Vendors paid extra'), 'total')}</dl></section>
    <section class="row">${btn(icon('down') + 'Money in', 'entry', 'main', `data-way="in" data-trip="${trip.id}"`)}${btn(icon('up') + 'Money out', 'entry', '', `data-way="out" data-trip="${trip.id}"`)}</section>
    ${group('Vendors', trip.costs.map(cost => item('money/' + cost.vendorId, nameOf(cost.vendorId), escape(cost.label), num(cost.amount))))}
    ${group('Money on this trip', entries.map(entryRow))}
    ${trip.notes ? `<section><h2>Notes</h2><p class="card pad notes">${escape(trip.notes)}</p></section>` : ''}`;
}

const costLine = (cost = {}) => `<div class="line" data-cost="${escape(cost.id ?? '')}"><div class="title"><span>Vendor cost</span>${btn('Remove', 'drop-line', 'danger')}</div>
  ${input('What for', 'label', cost.label, 'placeholder="Hotel, flight, car…" maxlength="100"')}
  <div class="pair">${input('Vendor', 'vendor', nameOf(cost.vendorId), 'list="vendors" maxlength="100" required')}${amountInput('Cost', 'cost', cost.amount, 'required')}</div></div>`;
function tripSheet(trip) {
  const customer = trip && book.get(trip.customerId);
  sheet(trip ? 'Edit trip' : 'New trip', `<form data-form="trip" data-id="${trip?.id ?? ''}">${names('customers', 'customer')}${names('vendors', 'vendor')}
    ${input('Trip name', 'title', trip?.title, 'placeholder="Goa family holiday" required maxlength="100"')}
    <div class="pair">${input('Customer', 'customer', customer?.name, 'list="customers" required maxlength="100" data-fill="phone"')}${input('WhatsApp number', 'phone', customer?.phone, 'type="tel" maxlength="30"')}</div>
    <div class="pair">${input('Starts', 'start', trip?.start ?? today(), 'type="date" required')}${input('Ends', 'end', trip?.end, 'type="date"')}</div>
    ${choices('Stage', 'stage', stages.map(stage => [stage, stage]), trip?.stage ?? 'Confirmed')}
    ${amountInput('Selling price', 'price', trip?.price, 'required')}
    <div id="costs" class="stack">${(trip?.costs ?? []).map(costLine).join('')}</div>${btn(icon('add') + 'Add vendor cost', 'add-cost')}
    ${area('Notes', 'notes', trip?.notes)}${finish(trip ? 'Save trip' : 'Add trip')}
    ${trip ? btn('Delete trip', 'remove', 'danger', `data-id="${trip.id}" data-to="trips"`) : ''}</form>`);
}
const finish = label => `<p class="error" role="alert"></p><button class="btn main">${label}</button>`;

// Money
function entryRow(entry) {
  const party = nameOf(entry.partyId) || entry.note || 'Other';
  const detail = [date(entry.date), nameOf(entry.accountId), book.get(entry.tripId)?.title, entry.partyId && entry.note].filter(Boolean).map(escape).join(' · ');
  const sign = entry.direction === 'in' ? '+' : '−';
  return `<button type="button" class="item" data-do="show-entry" data-id="${entry.id}"><span><strong class="${entry.cancelled ? 'gone' : ''}">${escape(party)}</strong><small>${entry.cancelled ? 'Cancelled · ' : ''}${detail}</small></span>
    <span class="num ${entry.cancelled ? 'gone' : entry.direction}">${sign}${money(entry.amount)}</span></button>`;
}
function moneyScreen([, id]) {
  const party = book.get(id);
  if (['customer', 'vendor'].includes(party?.kind)) return partyDetail(party);
  const balances = kind => book.all(kind).map(item => ({ ...item, balance: book.partyBalance(item.id) }));
  const owing = list => list.filter(item => item.balance > 0).reduce((total, item) => total + item.balance, 0);
  const customers = balances('customer');
  const vendors = balances('vendor');
  const entries = book.entries().filter(entry => !accountFilter || entry.accountId === accountFilter);
  const direct = book.all('account').find(account => account.direct && book.accountBalance(account.id) !== 0);
  const gap = direct && book.accountBalance(direct.id);
  const unmatched = direct && book.entries().find(entry => !entry.cancelled && entry.accountId === direct.id && entry.amount === Math.abs(gap) && entry.direction === (gap > 0 ? 'in' : 'out'));
  return `<div class="narrow">${head('Money')}
    <section class="row">${btn(icon('down') + 'Money in', 'entry', 'main', 'data-way="in"')}${btn(icon('up') + 'Money out', 'entry', '', 'data-way="out"')}</section>
    ${direct ? `<div class="hint"><strong>${escape(direct.name)} isn’t back to zero</strong><span>${num(Math.abs(gap))} went ${gap > 0 ? 'in' : 'out'}. Add the matching ${gap > 0 ? 'payment to the vendor' : 'payment from the customer'}.</span>
      ${btn(gap > 0 ? 'Add money out' : 'Add money in', 'entry', '', `data-way="${gap > 0 ? 'out' : 'in'}" data-account="${direct.id}" data-amount="${Math.abs(gap)}" data-trip="${unmatched?.tripId ?? ''}"`)}</div>` : ''}
    <div class="figures">${book.all('account').map(account => `<button type="button" class="figure" data-do="filter" data-id="${account.id}" aria-pressed="${account.id === accountFilter}"><small>${escape(account.name)}</small><b>${num(book.accountBalance(account.id))}</b></button>`).join('')}</div>
    <div class="figures"><a class="figure" href="#more/customers"><small>Customers owe you</small><b>${num(owing(customers), 'in')}</b></a><a class="figure" href="#more/vendors"><small>You owe vendors</small><b>${num(owing(vendors), 'out')}</b></a></div>
    ${entries.length ? group(accountFilter ? `Entries in ${escape(nameOf(accountFilter))}` : 'Entries', entries.map(entryRow)) : empty(accountFilter ? 'Nothing in this account' : 'No money recorded yet', 'Every time money moves, add it here. Cash, bank or paid directly.')}</div>`;
}
const standing = (party, balance) => balance === 0 ? 'Settled' : party.kind === 'customer' ? (balance > 0 ? 'Owes you' : 'Paid in advance') : (balance > 0 ? 'You owe' : 'You paid in advance');
function partyDetail(party) {
  const balance = book.partyBalance(party.id);
  const trips = book.all('trip').filter(trip => trip.customerId === party.id || trip.costs.some(cost => cost.vendorId === party.id));
  const entries = book.entries().filter(entry => entry.partyId === party.id);
  return `<div class="narrow">${subhead(escape(party.name), `more/${party.kind}s`, btn('Edit', 'party', 'plain', `data-id="${party.id}"`))}
    <section class="card pad"><dl class="lines">${line([standing(party, balance), Math.abs(balance)], 'total')}</dl>${party.phone ? `<p class="muted">${escape(party.phone)}</p>` : ''}</section>
    <section class="row">${btn(icon('down') + 'Money in', 'entry', party.kind === 'customer' ? 'main' : '', `data-way="in" data-party="${party.id}"`)}${btn(icon('up') + 'Money out', 'entry', party.kind === 'vendor' ? 'main' : '', `data-way="out" data-party="${party.id}"`)}</section>
    ${group('Trips', trips.map(trip => item('trips/' + trip.id, trip.title, dates(trip.start, trip.end), `<span class="tag ${trip.stage === 'Confirmed' ? 'on' : ''}">${trip.stage}</span>`)))}
    ${group('Entries', entries.map(entryRow))}</div>`;
}

const tripOptions = (customer, chosen) => `<option value="">No trip</option>${book.all('trip').filter(trip => !customer || nameOf(trip.customerId).toLowerCase() === customer.trim().toLowerCase())
  .map(trip => `<option value="${trip.id}" ${trip.id === chosen ? 'selected' : ''}>${escape(trip.title)} · ${escape(nameOf(trip.customerId))}</option>`).join('')}`;
function entrySheet({ way, trip: tripId, party: partyId, account, amount, date: on, note }) {
  const trip = book.get(tripId);
  const vendors = [...new Set(trip?.costs.map(cost => cost.vendorId))];
  const party = book.get(partyId ?? (trip && (way === 'in' ? trip.customerId : vendors.length === 1 ? vendors[0] : null)));
  const kind = party?.kind ?? (way === 'in' ? 'customer' : 'vendor');
  const usual = account ?? book.entries()[0]?.accountId;
  const accounts = book.all('account');
  sheet(way === 'in' ? 'Money in' : 'Money out', `<form data-form="entry" data-way="${way}">${names('customer-names', 'customer')}${names('vendor-names', 'vendor')}
    <div class="amount">${amountInput('Amount', 'amount', amount && Number(amount), 'required')}</div>
    ${choices(way === 'in' ? 'From' : 'To', 'partyKind', [['customer', 'Customer'], ['vendor', 'Vendor'], ['', 'Other']], kind)}
    ${input('Name', 'party', party?.name, `list="${kind}-names" maxlength="100" required`)}
    ${choices('Account', 'accountId', accounts.map(item => [item.id, item.name]), accounts.some(item => item.id === usual && (account || !item.direct)) ? usual : accounts[0].id)}
    <p class="muted" id="direct-note" hidden>Use this when the customer pays the vendor without the money reaching you. Add one Money in and one Money out.</p>
    <label><span>Trip</span><select name="tripId">${tripOptions(kind === 'customer' ? party?.name : '', tripId)}</select></label>
    <div class="pair">${input('Date', 'date', on ?? today(), 'type="date" required')}${input('Note', 'note', note, 'maxlength="300" placeholder="UPI, receipt no."')}</div>
    ${finish(way === 'in' ? 'Save money in' : 'Save money out')}</form>`);
  entryFields($('#sheet form'));
  if (!amount) $('#sheet [name=amount]').focus();
}
function entryFields(form) {
  const kind = form.elements.partyKind.value;
  const name = form.elements.party;
  name.closest('label').hidden = name.disabled = !kind;
  name.setAttribute('list', kind + '-names');
  form.elements.tripId.innerHTML = tripOptions(kind === 'customer' ? name.value : '', form.elements.tripId.value);
  $('#direct-note').hidden = !book.get(form.elements.accountId.value)?.direct;
}
function entryInfo(id) {
  const entry = book.entries().find(item => item.id === id);
  const trip = book.get(entry.tripId);
  const facts = [['Who', nameOf(entry.partyId) || 'Other'], ['Account', nameOf(entry.accountId)], ['Date', date(entry.date)], ['Trip', trip?.title], ['Note', entry.note]].filter(([, value]) => value);
  sheet(entry.direction === 'in' ? 'Money in' : 'Money out', `<div class="body"><dl class="lines">${line(['Amount', entry.amount], entry.direction)}${facts.map(([label, value]) => `<div><dt class="muted">${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
    ${entry.cancelled ? '<p class="muted">This entry is cancelled and no longer counts.</p>' : `<p class="muted">Entries can’t be edited, so your history stays reliable. To fix one, cancel it and add it again.</p><p class="error" role="alert"></p>
      <div class="row">${btn('Fix it', 'fix-entry', 'main', `data-id="${id}"`)}${btn('Cancel entry', 'cancel-entry', 'danger', `data-id="${id}"`)}</div>`}</div>`);
}

// Quotes
function quotesScreen([, id]) {
  const quotes = book.all('quote').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const row = quote => item('quotes/' + quote.id, quote.title || 'Untitled quote', [quote.customer, quote.start && dates(quote.start, quote.end)].filter(Boolean).map(escape).join(' · ') || 'No details yet',
    `${num(quoteSummary(quote).price)}<small>${quote.tripId ? 'Accepted' : quote.sharedAt ? 'Shared' : 'Draft'}</small>`, quote.id === id);
  const listing = `<div>${head('Quotes', add('quote', 'New quote'))}${quotes.length ? group('All quotes', quotes.map(row))
    : empty('No quotes yet', 'Enter what each item costs you, add your commission, and send the price on WhatsApp.', btn('Make a quote', 'quote', 'main'))}</div>`;
  const quote = book.get(id);
  return split(listing, quote?.kind === 'quote' ? quoteDetail(quote) : '', quotes.length && 'Choose a quote to open it.');
}
function quoteDetail(quote) {
  const title = escape(quote.title || 'New quote');
  if (quote.tripId) return subhead(title, 'quotes') + `<section class="card pad stack"><p>The customer accepted this quote at ${num(quoteSummary(quote).price)}.</p><a class="btn main" href="#trips/${quote.tripId}">Open the trip</a></section>${shareButtons()}`;
  const percent = quote.commissionType === 'percent';
  return subhead(title, 'quotes') + `<form id="quote" class="stack" data-id="${quote.id}" novalidate>${names('customers', 'customer')}${names('vendors', 'vendor')}
    <div class="card pad stack">${input('Quote name', 'title', quote.title, 'placeholder="Goa, 3 nights" maxlength="100"')}
      <div class="pair">${input('Customer', 'customer', quote.customer, 'list="customers" maxlength="100" data-fill="phone"')}${input('WhatsApp number', 'phone', quote.phone, 'type="tel" maxlength="30"')}</div>
      <div class="pair">${input('Starts', 'start', quote.start, 'type="date"')}${input('Ends', 'end', quote.end, 'type="date"')}</div>
      ${input('Travellers', 'travellers', quote.travellers, 'placeholder="2 adults, 1 child" maxlength="60"')}</div>
    ${quote.items.map((entry, index) => `<div class="card pad stack" data-item="${entry.id}"><div class="title"><span>Item ${index + 1}</span>${btn('Remove', 'drop-item', 'danger', `data-item="${entry.id}"`)}</div>
      ${input('What the customer gets', 'label', entry.label, 'placeholder="3 nights at a beach hotel" maxlength="100"')}
      ${input('Vendor (only you see this)', 'vendor', entry.vendor, 'list="vendors" maxlength="100"')}
      <div class="pair">${amountInput('Your cost', 'cost', entry.cost)}${amountInput(entry.locked ? 'Price (set by you)' : 'Customer price', 'price', entry.price)}</div></div>`).join('')}
    ${btn(icon('add') + 'Add item', 'add-item')}
    <div class="card pad stack">${choices('Your commission', 'commissionType', [['amount', '₹ amount'], ['percent', '% of cost']], quote.commissionType)}
      ${input(percent ? 'Percent' : 'Amount', 'commission', plain(quote.commission), 'inputmode="decimal"')}
      ${btn('Auto adjust prices', 'adjust', 'main')}<p class="muted">Spreads your commission across the items in round figures. Prices you type yourself stay as they are.</p>
      ${quote.items.some(entry => entry.locked) ? btn('Let auto adjust change every price', 'unlock', 'plain') : ''}</div>
    <div class="card pad"><div id="quote-total"></div></div>
    ${area('Day plan and notes for the customer', 'plan', quote.plan, 'Day 1: Arrive and check in…')}<p class="error" role="alert"></p></form>
    <div class="stack quote-actions">${shareButtons()}<div class="row">${btn('Customer accepted', 'accept')}${btn('Delete', 'remove', 'danger', `data-id="${quote.id}" data-to="quotes"`)}</div></div>`;
}
const shareButtons = () => `<div class="row">${btn('Send on WhatsApp', 'whatsapp', 'main')}${btn('Print or save PDF', 'print')}</div>`;
function quoteTotal() {
  const quote = currentQuote();
  const target = $('#quote-total');
  if (!target) return;
  const { cost, price, profit, losing } = quoteSummary(quote);
  target.innerHTML = `<dl class="lines">${line(['Your cost', cost])}${profit == null ? '' : line([profit < 0 ? 'Loss' : 'Profit', Math.abs(profit)], profit < 0 ? 'out' : 'in')}${line(['Customer pays', price], 'total')}</dl>
    ${losing.length ? `<p class="error">${quote.items.filter(entry => losing.includes(entry.id)).map(entry => escape(entry.label || 'An item')).join(', ')} ${losing.length > 1 ? 'are' : 'is'} priced below cost.</p>` : ''}`;
}
const currentQuote = () => route()[0] === 'quotes' ? book.get(route()[1]) : null;
async function editQuote(change) {
  const quote = structuredClone(currentQuote());
  await book.save('quote', { ...(change(quote) ?? quote), sharedAt: '' });
}
async function quoteField(field) {
  const line = field.closest('[data-item]')?.dataset.item;
  const numeric = ['cost', 'price', 'commission'].includes(field.name);
  field.removeAttribute('aria-invalid');
  try {
    const value = numeric ? parseAmount(field.value) : field.value;
    await editQuote(quote => {
      if (!line) quote[field.name] = field.name === 'commission' ? value ?? 0 : value;
      else Object.assign(quote.items.find(entry => entry.id === line), { [field.name]: value }, field.name === 'price' && { locked: value != null });
      if (field.name === 'start' && quote.end && quote.end < quote.start) quote.end = '';
    });
  } catch (error) {
    field.setAttribute('aria-invalid', 'true');
    throw error;
  }
  if (field.name === 'commissionType') return render();
  quoteTotal();
  // Updates the open quote's name and its row in the list, leaving the form and any tap in progress alone.
  const fresh = document.createElement('template');
  fresh.innerHTML = quotesScreen(route());
  for (const part of ['.split .item[aria-current]', '.head.sub h1']) $('#screen ' + part).innerHTML = fresh.content.querySelector(part).innerHTML;
}
function printQuote(quote) {
  const agency = book.get('agency') ?? {};
  $('#paper').innerHTML = `<header><div><h1>${escape(quote.title || 'Trip quote')}</h1><p>${[quote.customer && 'For ' + quote.customer, quote.start && dates(quote.start, quote.end), quote.travellers].filter(Boolean).map(escape).join(' · ')}</p></div>
    <div><strong>${escape(agency.name)}</strong><p>${escape(agency.phone)}</p><p class="notes">${escape(agency.address)}</p></div></header>
    <h2>What’s included</h2><ul>${quote.items.filter(entry => entry.label).map(entry => `<li>${escape(entry.label)}</li>`).join('')}</ul>
    ${quote.plan ? `<h2>Plan</h2><p class="notes">${escape(quote.plan)}</p>` : ''}
    <div class="price"><span>Total</span><span>${money(quoteSummary(quote).price)}</span></div><footer>Made with FloTravel</footer>`;
  document.title = quote.title || 'Trip quote';
  window.print();
  document.title = 'FloTravel';
}

// More
function moreScreen([, page]) {
  if (page === 'customers' || page === 'vendors') return partiesScreen(page);
  const agency = book.get('agency') ?? {};
  return `<div class="narrow">${head('More')}<section><ul class="card"><li>${item('more/customers', 'Customers', 'Who they are and what they owe', book.all('customer').length)}</li><li>${item('more/vendors', 'Vendors', 'Who you buy from and what you owe', book.all('vendor').length)}</li></ul></section>
    <section><h2>Agency details</h2><form class="card pad stack" data-form="agency">${input('Agency name', 'name', agency.name, 'maxlength="100"')}${input('Phone', 'phone', agency.phone, 'type="tel" maxlength="30"')}${area('Address', 'address', agency.address)}<p class="muted">Shown on your quotes.</p>${finish('Save details')}</form></section>
    <section><div class="title"><span>Accounts</span>${btn('Add', 'account', 'plain')}</div><ul class="card">${book.all('account').map(account => `<li><button type="button" class="item" data-do="account" data-id="${account.id}"><span><strong>${escape(account.name)}</strong><small>${account.direct ? 'Customer paid the vendor directly' : `Started with ${money(account.opening)}`}</small></span>${num(book.accountBalance(account.id))}</button></li>`).join('')}</ul></section>
    <section><h2>Backup</h2><div class="card pad stack"><p class="muted">Your records are only in this browser. Save a backup file before clearing browser data.</p><div class="row">${btn('Save backup', 'backup')}${btn('Restore backup', 'restore')}</div>${btn('Erase everything', 'erase', 'danger')}<input type="file" id="restore-file" accept=".json,application/json" hidden></div></section></div>`;
}
function partiesScreen(page) {
  const kind = page.slice(0, -1);
  const people = book.all(kind).map(party => ({ ...party, balance: book.partyBalance(party.id) })).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  const title = kind === 'customer' ? 'Customers' : 'Vendors';
  return `<div class="narrow">${subhead(title, 'more', add('party-' + kind, 'Add ' + kind))}${people.length
    ? group('', people.map(party => item('money/' + party.id, party.name, escape(party.phone) || 'No phone number', party.balance ? `${num(Math.abs(party.balance))}<small>${standing(party, party.balance)}</small>` : '<small>Settled</small>')))
    : empty(`No ${page} yet`, `${title} appear here when you add them to a trip.`)}</div>`;
}
const partySheet = (kind, party) => sheet(`${party ? 'Edit' : 'New'} ${kind}`, `<form data-form="party" data-kind="${kind}" data-id="${party?.id ?? ''}">${input('Name', 'name', party?.name, 'required maxlength="100"')}${input('WhatsApp number', 'phone', party?.phone, 'type="tel" maxlength="30"')}${finish('Save')}
  ${party ? btn('Delete', 'remove', 'danger', `data-id="${party.id}" data-to="more/${kind}s"`) : ''}</form>`);
const accountSheet = account => sheet(account ? 'Edit account' : 'New account', `<form data-form="account" data-id="${account?.id ?? ''}">${input('Name', 'name', account?.name, 'required maxlength="40"')}
  ${account?.direct ? '' : amountInput('Amount in it when you started', 'opening', account?.opening)}${finish('Save account')}</form>`);

// Sheets, notices and drawing
function sheet(title, body) {
  const dialog = $('#sheet');
  dialog.innerHTML = `<div class="head"><h2 id="sheet-title">${title}</h2><button type="button" class="btn plain round" data-do="close" aria-label="Close">${icon('close')}</button></div>${body}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
let noticeTimer;
function notify(message) {
  $('#notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 3200);
}
function showError(error) {
  const known = error instanceof BookError;
  if (!known) console.error(error);
  const message = known ? error.message : 'That didn’t save. Please try again.';
  const place = $('#sheet').open ? $('#sheet .error[role=alert]') : null;
  if (place) { place.textContent = message; place.scrollIntoView({ block: 'nearest' }); } else notify(message);
}
const tabs = [['trips', 'Trips', tripsScreen], ['quotes', 'Quotes', quotesScreen], ['money', 'Money', moneyScreen], ['more', 'More', moreScreen]];
function render() {
  const parts = route();
  const [name, , view] = tabs.find(([tab]) => tab === parts[0]) ?? tabs[0];
  $('#tabs').innerHTML = `<div class="logo">${icon('plane')}</div>` + tabs.map(([tab, label]) => `<a href="#${tab}" ${tab === name ? 'aria-current="page"' : ''}>${icon(tab)}${label}</a>`).join('');
  $('#screen').innerHTML = view(parts);
  $('#screen').removeAttribute('aria-busy');
  quoteTotal();
}

const actions = {
  close: () => $('#sheet').close(),
  trip: ({ id }) => tripSheet(book.get(id)),
  'add-cost': () => { $('#costs').insertAdjacentHTML('beforeend', costLine()); $('#costs').lastElementChild.querySelector('input').focus(); },
  'drop-line': (_, button) => button.closest('.line').remove(),
  entry: data => entrySheet(data),
  'show-entry': ({ id }) => entryInfo(id),
  async 'cancel-entry'({ id }) { await book.cancelEntry(id); $('#sheet').close(); render(); notify('Entry cancelled'); },
  async 'fix-entry'({ id }) {
    const entry = book.get(id);
    await book.cancelEntry(id);
    render();
    entrySheet({ way: entry.direction, trip: entry.tripId, party: entry.partyId ?? '', account: entry.accountId, amount: entry.amount, date: entry.date, note: entry.note });
    notify('Old entry cancelled. Save the corrected one.');
  },
  filter({ id }) { accountFilter = accountFilter === id ? null : id; render(); },
  async quote() {
    const quote = await book.save('quote', { commissionType: 'amount', commission: 0, items: [blankItem()] });
    go('quotes/' + quote.id);
  },
  async 'add-item'() { await editQuote(quote => { quote.items.push(blankItem()); }); render(); $('#quote [data-item]:last-of-type input')?.focus(); },
  async 'drop-item'({ item: id }) { await editQuote(quote => { quote.items = quote.items.filter(entry => entry.id !== id); }); render(); },
  async adjust() { checkFields(); await editQuote(adjustQuote); render(); notify('Prices adjusted'); },
  async unlock() { await editQuote(quote => { for (const entry of quote.items) entry.locked = false; }); render(); },
  async accept() { checkFields(); const trip = await book.acceptQuote(currentQuote().id); go('trips/' + trip.id); notify('Trip added'); },
  async whatsapp({ tab }) {
    try {
      const quote = ready();
      const link = whatsappLink(quote.phone, quoteMessage(quote, book.get('agency'), { money, dates }));
      await shared(quote);
      if (!tab) throw new BookError('Your browser blocked WhatsApp. Allow pop-ups for this page and try again.');
      tab.location.replace(link);
    } catch (error) {
      tab?.close();
      throw error;
    }
  },
  async print() { const quote = ready(); await shared(quote); printQuote(quote); },
  party: ({ id }) => partySheet(book.get(id).kind, book.get(id)),
  'party-customer': () => partySheet('customer'),
  'party-vendor': () => partySheet('vendor'),
  account: ({ id }) => accountSheet(book.get(id)),
  async remove({ id, to }, button) {
    if (!sure(button)) return;
    await book.remove(id);
    if ($('#sheet').open) $('#sheet').close();
    go(to);
    notify('Deleted');
  },
  async erase(_, button) {
    if (!sure(button)) return;
    await book.erase();
    accountFilter = null;
    go('trips');
    notify('Everything was erased');
  },
  backup() {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(book.backup())], { type: 'application/json' })), download: `FloTravel-backup-${today()}.json` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  },
  restore: () => $('#restore-file').click(),
  sample: async () => { await addSamples(); render(); notify('Sample data added'); },
};
function sure(button) {
  if (button.dataset.sure) return true;
  button.dataset.sure = 'yes';
  button.textContent = 'Tap again to delete';
  return false;
}
const blankItem = () => ({ id: crypto.randomUUID(), label: '', vendor: '', cost: null, price: null, locked: false });
function checkFields() {
  const wrong = $('#quote [aria-invalid=true]');
  if (!wrong) return;
  wrong.focus();
  throw new BookError('Fix the highlighted box first.');
}
function ready() {
  checkFields();
  const quote = currentQuote();
  const problem = quoteProblem(quote);
  if (problem) throw new BookError(problem + '.');
  return quote;
}
async function shared(quote) {
  if (!quote.tripId) await book.save('quote', { ...quote, sharedAt: new Date().toISOString() });
}

const forms = {
  async trip(values, form) {
    const costs = [...form.querySelectorAll('[data-cost]')].map(row => {
      const value = name => row.querySelector(`[name=${name}]`).value;
      return { ...(row.dataset.cost && { id: row.dataset.cost }), label: value('label'), vendor: value('vendor'), amount: parseAmount(value('cost')) };
    });
    const { title, customer, phone, start, end, stage, price, notes } = values;
    const trip = await book.saveTrip({ ...(form.dataset.id && { id: form.dataset.id }), title, customer, phone, start, end, stage, notes, price: parseAmount(price), costs });
    return ['Trip saved', 'trips/' + trip.id];
  },
  async entry(values, form) {
    await book.addEntry({ ...values, direction: form.dataset.way, amount: parseAmount(values.amount) ?? 0 });
    return ['Saved'];
  },
  async party(values, form) {
    await book.save(form.dataset.kind, { ...values, ...(form.dataset.id && { id: form.dataset.id }) });
    return ['Saved'];
  },
  async account(values, form) {
    const before = book.get(form.dataset.id);
    await book.save('account', { ...before, name: values.name, opening: parseAmount(values.opening) ?? 0 });
    return ['Account saved'];
  },
  async agency(values) { await book.saveAgency(values); return ['Details saved']; },
};

// One change at a time, so a quick second tap can't save twice or overtake the first.
let queue = Promise.resolve();
const run = task => { queue = queue.then(task).catch(showError); return queue; };

document.addEventListener('click', event => {
  const button = event.target.closest('[data-do]');
  if (!button) return;
  const data = { ...button.dataset };
  // The tab must open during the tap, or the browser blocks it. WhatsApp loads once any edit has been saved.
  if (data.do === 'whatsapp') {
    data.tab = window.open('', '_blank');
    if (data.tab) data.tab.opener = null;
  }
  run(() => button.isConnected && actions[data.do](data, button));
});
document.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  if (!form.dataset.form || form.dataset.busy) return;
  form.dataset.busy = 'yes';
  run(async () => {
    try {
      const [message, path] = await forms[form.dataset.form](Object.fromEntries(new FormData(form)), form);
      if ($('#sheet').open) $('#sheet').close();
      if (path) go(path); else render();
      notify(message);
    } finally { delete form.dataset.busy; }
  });
});
document.addEventListener('change', event => {
  const field = event.target;
  if (field.id === 'restore-file') {
    const file = field.files[0];
    if (file) confirmRestore(file);
    return;
  }
  if (field.closest('#quote')) run(() => quoteField(field));
});
document.addEventListener('input', event => {
  const field = event.target;
  const form = field.form;
  if (form?.dataset.form === 'entry' && ['partyKind', 'party', 'accountId'].includes(field.name)) entryFields(form);
  if (field.dataset.fill) {
    const known = book.all('customer').find(party => party.name.toLowerCase() === field.value.trim().toLowerCase());
    const phone = form.elements.phone;
    if (known?.phone && !phone.value) { phone.value = known.phone; phone.dispatchEvent(new Event('change', { bubbles: true })); }
  }
});
function confirmRestore(file) {
  sheet('Restore backup?', `<div class="body"><p>This replaces everything in the app now with ${escape(file.name)}. You can’t undo it, so save a backup first if you need these records.</p><p class="error" role="alert"></p>${btn('Replace my records', 'restore-now', 'main')}</div>`);
  actions['restore-now'] = async () => {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new BookError('This file isn’t a FloTravel backup.'); }
    await book.restore(data);
    accountFilter = null;
    $('#sheet').close();
    render();
    notify('Backup restored');
  };
  $('#restore-file').value = '';
}

async function addSamples() {
  const soon = days => { const d = new Date(); d.setDate(d.getDate() + days); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
  const account = name => book.all('account').find(item => item.name === name).id;
  const goa = await book.saveTrip({ title: 'Goa family holiday (sample)', customer: 'Asha Mehta', phone: '', start: soon(12), end: soon(16), stage: 'Confirmed', price: 5000000, notes: '',
    costs: [{ label: 'Beach resort, 4 nights', vendor: 'Sea View Hotels', amount: 4400000 }] });
  await book.saveTrip({ title: 'Manali honeymoon (sample)', customer: 'Rohan Iyer', phone: '', start: soon(30), end: soon(35), stage: 'Confirmed', price: 6200000, notes: '',
    costs: [{ label: 'Hotel, 5 nights', vendor: 'Pine Valley Stays', amount: 3600000 }, { label: 'Private cab', vendor: 'Himalaya Cabs', amount: 1750000 }] });
  const entry = { date: today(), note: '', tripId: goa.id };
  await book.addEntry({ ...entry, direction: 'in', amount: 4400000, accountId: account('Direct'), partyKind: 'customer', party: 'Asha Mehta' });
  await book.addEntry({ ...entry, direction: 'out', amount: 4400000, accountId: account('Direct'), partyKind: 'vendor', party: 'Sea View Hotels' });
  await book.addEntry({ ...entry, direction: 'in', amount: 300000, accountId: account('Cash'), partyKind: 'customer', party: 'Asha Mehta', note: 'Advance' });
  await book.save('quote', adjustQuote({ title: 'Kerala backwaters, 4 nights (sample)', customer: 'Neha Shah', phone: '', start: soon(45), end: soon(49), travellers: '2 adults', commissionType: 'amount', commission: 200000,
    plan: 'Day 1: Arrive in Kochi and drive to Munnar\nDay 2: Tea gardens and viewpoints\nDay 3: Drive to Alleppey and board the houseboat\nDay 4: Village walk and sunset cruise\nDay 5: Return to Kochi',
    items: [['2 nights in Munnar', 'Green Hills Resort', 1000000], ['1 night on a houseboat', 'Lake Boats', 2200000], ['Private car for 5 days', 'Kochi Cabs', 800000]].map(([label, vendor, cost]) => ({ ...blankItem(), label, vendor, cost })) }));
}

addEventListener('hashchange', () => { if ($('#sheet').open) $('#sheet').close(); render(); scrollTo(0, 0); });
try {
  book = await openBook(await openStorage());
  render();
} catch (error) {
  console.error(error);
  $('#screen').innerHTML = empty('FloTravel couldn’t open', 'This browser blocked its storage. Private windows often do this. Try a normal window.');
}
