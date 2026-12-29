import { accents, accentTokens, normalizeColor } from './theme-palette.mjs';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const notice = document.querySelector('#notice');
let workspace;
let page = 'Overview';
let noticeTimer;
const icons = {
  plane: 'm22 2-7 20-4-9-9-4Z M22 2 11 13',
  Overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  Bookings: 'M4 7h16v14H4z M9 7V4h6v3 M4 12h16',
  Customers: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  Billing: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M9 16h3',
  Settings: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
  plus: 'M12 5v14 M5 12h14',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  calendar: 'M4 6h16v15H4z M8 3v6 M16 3v6 M4 11h16',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2',
  close: 'm6 6 12 12 M18 6 6 18',
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const selected = (a, b) => a === b ? 'selected' : '';
const option = (value, label = value, current) => `<option value="${escape(value)}" ${selected(value, current)}>${escape(label)}</option>`;
const options = (items, current) => items.map(item => option(item, item, current)).join('');
const canBill = () => ['owner', 'accounts'].includes(workspace.user.role);
const canCost = () => workspace.user.role !== 'consultant';
const money = (paise, currency = workspace.config.currency) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency, minimumFractionDigits: paise % 100 ? 2 : 0,
}).format(paise / 100);
const date = value => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' })
  .format(new Date(value.length === 10 ? value + 'T12:00:00' : value)) : '—';
const minor = value => {
  const trimmed = String(value || '0').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(trimmed)) throw new Error('Enter a valid amount with up to two decimal places.');
  const [whole, decimals = ''] = trimmed.split('.');
  return Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
};
const btn = (label, action, style = '', symbol = '') =>
  `<button type="button" class="button ${style}" data-action="${action}">${symbol ? icon(symbol) : ''}${label}</button>`;
const field = (label, name, value = '', attrs = '') =>
  `<label><span>${label}</span><input name="${name}" value="${escape(value)}" ${attrs}></label>`;
const select = (label, name, content, attrs = '') =>
  `<label><span id="label-${name}">${label}</span><select aria-labelledby="label-${name}" name="${name}" ${attrs}>${content}</select></label>`;
const moneyField = (label, name, value = '') => field(label, name, value, 'inputmode="decimal" placeholder="0.00"');
const button = label => `<button class="button primary" type="submit">${label}</button>`;
const error = () => '<p class="form-error" role="status"></p>';

function applyTheme({ accent, mode } = { mode: 'system' }) {
  document.documentElement.dataset.mode = mode;
  for (const [key, value] of Object.entries(accentTokens(accent ?? accents[0].color))) {
    document.documentElement.style.setProperty(key, value);
  }
}

async function api(path, payload) {
  const upload = payload instanceof Blob;
  const request = payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': upload ? 'application/octet-stream' : 'application/json' },
    body: upload ? payload : JSON.stringify(payload),
  };
  const response = await fetch('/api/' + path, request);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}

function notify(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.classList.add('visible');
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), 4000);
}

function bindForm(form, action) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('.form-error');
    submit.disabled = true;
    error.textContent = '';
    try { await action(Object.fromEntries(new FormData(form)), form); }
    catch (failure) { error.textContent = failure.message; }
    finally { submit.disabled = false; }
  });
}

const brand = `<div class="brand"><span class="brand-mark">${icon('plane')}</span><span>Flo<span class="brand-travel">Travel</span></span></div>`;

function auth(setup, registrationLabel) {
  applyTheme();
  app.innerHTML = `<main class="auth-shell"><div class="auth-frame">
    <div class="auth-intro">${brand}<h1>Run your travel agency from one place.</h1>
    <p>Manage enquiries, confirm trips, and keep track of what customers owe.</p></div>
    <div class="auth-card"><h2>${setup ? 'Set up your workspace' : 'Sign in to FloTravel'}</h2>
    <form id="auth-form" class="form-stack">
      ${setup ? field('Agency name', 'agency', '', 'required maxlength="100" autocomplete="organization"') +
        field('Agency address', 'address', '', 'required maxlength="300" autocomplete="street-address"') +
        field(escape(registrationLabel) + ' (optional)', 'registration', '', 'maxlength="30"') +
        field('Your name', 'name', '', 'required maxlength="100" autocomplete="name"') : ''}
      ${field('Email', 'email', '', 'required type="email" autocomplete="username"')}
      ${field('Password', 'password', '', `required type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="10"' : ''}`)}
      ${error()}${button(setup ? 'Create workspace' : 'Sign in')}
    </form>${setup ? `<div class="auth-alternative"><p>Moving from another computer?</p>${btn('Restore from a backup', 'restore', 'quiet')}</div>` : ''}</div></div></main>`;
  bindForm(document.querySelector('#auth-form'), async data => {
    await api(setup ? 'setup' : 'login', data);
    await refresh();
  });
}

const descriptions = {
  Overview: 'Track enquiries, confirmed trips, and payments across your agency.',
  Bookings: 'Manage enquiries and hand confirmed trips over to operations.',
  Customers: 'Keep the contact and billing details for your customers in one place.',
  Billing: 'Issue invoices and track payments against each booking.',
  Settings: 'Manage your appearance preferences and workspace settings.',
};

async function refresh() {
  workspace = await api('workspace');
  applyTheme(workspace.user);
  render();
}
function render() {
  const { business, user } = workspace;
  const navigation = ['Overview', 'Bookings', 'Customers', ...(canBill() ? ['Billing'] : []), 'Settings'];
  const content = { Overview: overview, Bookings: bookingsView, Customers: customersView, Billing: billingView, Settings: settingsView };
  const actions = {
    Overview: btn('New booking', 'booking', 'primary', 'plus'),
    Bookings: btn('New booking', 'booking', 'primary', 'plus'),
    Customers: btn('New customer', 'customer', 'primary', 'plus'),
    Billing: btn('New invoice', 'invoice', 'primary', 'plus'),
  };
  app.innerHTML = `<div class="workspace">
    <aside class="sidebar">${brand}
      <div class="agency"><span class="avatar">${escape(business.name.slice(0, 2).toUpperCase())}</span><span><strong>${escape(business.name)}</strong><small>Agency workspace</small></span></div>
      <nav aria-label="Workspace">${navigation.map(item => `<button type="button" class="nav-item" data-page="${item}" ${item === page ? 'aria-current="page"' : ''}>${icon(item)}${item}</button>`).join('')}</nav>
      <div class="sidebar-footer"><div class="user"><span class="avatar soft">${escape(user.name.slice(0, 2).toUpperCase())}</span><span><strong>${escape(user.name)}</strong><small class="capitalize">${escape(user.role)}</small></span></div>${btn('Sign out', 'logout', 'quiet')}</div>
    </aside>
    <div class="main-shell"><header class="topbar"><span>Workspace <span class="crumb-divider">/</span> <strong>${page}</strong></span><span class="date-chip">${icon('calendar')}${date(new Date().toISOString())}</span></header>
      <main class="content"><div class="heading"><div><h1>${page}</h1><p>${descriptions[page]}</p></div>${actions[page] ?? ''}</div>${content[page]()}</main></div>
  </div>`;
  wireSettings();
}

const empty = (title, text, action = '') => `<div class="empty"><span class="empty-icon">${icon('Bookings')}</span><strong>${title}</strong><p>${text}</p>${action}</div>`;
const heading = (title, subtitle) => `<div class="panel-heading"><div><h2>${title}</h2><p>${subtitle}</p></div></div>`;
function table(headers, rows) {
  return `<div class="table-scroll"><table><thead><tr>${headers.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const stageBadge = stage => `<span class="badge" data-stage="${escape(stage)}">${escape(stage)}</span>`;
function bookingTable(bookings) {
  return table(['Trip', 'Customer', 'Stage', 'Assigned to', 'Departure', ''], bookings.map(b => [
    `<strong>${escape(b.route)}</strong><small>${escape(b.service)} · ${escape(b.market)}</small>`, escape(b.customer), stageBadge(b.stage),
    escape(b.assignee_name || 'Unassigned'), date(b.departure), btn('Open', 'booking:' + b.id, 'quiet'),
  ]));
}
function overview() {
  const { bookings, invoices, activity } = workspace;
  const summary = [
    ['Open enquiries', bookings.filter(b => ['Enquiry', 'Quoted'].includes(b.stage)).length, 'Bookings'],
    ['Confirmed trips', bookings.filter(b => b.stage === 'Confirmed').length, 'calendar'],
    ['Customers', workspace.customers.length, 'Customers'],
  ];
  if (canBill()) summary.push(['Outstanding', money(invoices.reduce((sum, invoice) => sum + Math.max(0, invoice.balance), 0)), 'Billing']);
  return `<div class="summary">${summary.map(([label, value, symbol]) => `<div class="metric"><span class="metric-icon">${icon(symbol)}</span><p>${label}</p><strong>${value}</strong></div>`).join('')}</div>
    <div class="dashboard-grid"><section class="panel">${heading('Recent bookings', 'The latest trips added to your agency.')}
    ${bookings.length ? bookingTable(bookings.slice(0, 5)) : empty('No bookings yet', 'Start with a customer enquiry or a trip you’ve already confirmed.', btn('Add a booking', 'booking', '', 'plus'))}</section>
    <section class="panel activity">${heading('Activity', 'Recent changes by your team.')}
    ${activity.length ? `<ul>${activity.map(a => `<li><span class="activity-dot"></span><div><strong>${escape(a.action)}</strong><span>${escape(a.subject)}</span><small>${escape(a.name)} · ${date(a.created_at)}</small></div></li>`).join('')}</ul>` : '<div class="activity-empty">Team activity appears here as you work.</div>'}</section></div>`;
}
function bookingsView() {
  return `<section class="panel">${workspace.bookings.length ? bookingTable(workspace.bookings) :
    empty('No bookings yet', 'Add your first enquiry to start tracking a trip.', btn('Add a booking', 'booking', '', 'plus'))}</section>`;
}
function customersView() {
  return `<section class="panel">${workspace.customers.length ? table(['Customer', 'Email', 'Phone', 'Address', ''], workspace.customers.map(c => [
    `<strong>${escape(c.name)}</strong>`, escape(c.email || '—'), escape(c.phone || '—'), escape(c.address || '—'),
    btn('Edit', 'customer:' + c.id, 'quiet'),
  ])) : empty('No customers yet', 'Add a customer before you create their first booking.', btn('Add a customer', 'customer', '', 'plus'))}</section>`;
}
function billingView() {
  return `<section class="panel">${workspace.invoices.length ? table(['Invoice', 'Trip', 'Issued', 'Total', 'Balance', ''], workspace.invoices.map(i => [
    `<strong>${escape(i.number)}</strong><small>${escape(i.snapshot.customer.name)}</small>`, escape(i.snapshot.trip.route), date(i.issued_on),
    money(i.total, i.currency), invoiceStatus(i), btn('View', 'document:' + i.id, 'quiet'),
  ])) : empty('No invoices yet', 'Confirm a booking before issuing its first invoice.', btn('New invoice', 'invoice', '', 'plus'))}</section>`;
}

function settingsView() {
  const { user, business, staff, config } = workspace;
  const accent = user.accent ?? accents[0].color;
  return `<div class="settings-grid"><section class="panel settings-panel"><h2>Appearance</h2><p>Your accent and display mode follow your FloTravel account.</p>
    <form id="theme-form" class="form-stack">
      <fieldset><legend>Preset colors</legend><div class="swatches">${accents.map(({ name, color }) =>
        `<button type="button" class="swatch" data-accent="${color}" aria-pressed="${color === accent}"><span style="--swatch:${color}"></span>${name}</button>`).join('')}</div></fieldset>
      <div class="theme-fields"><label><span>Custom color</span><input name="picker" type="color" value="${accent}"></label>
        ${field('Hex color', 'accent', accent, 'required pattern="#[0-9a-fA-F]{6}" maxlength="7" spellcheck="false"')}
        ${select('Display mode', 'mode', ['system', 'light', 'dark'].map(mode => option(mode, mode[0].toUpperCase() + mode.slice(1), user.mode)).join(''))}
      </div>${error()}<div class="form-actions">${button('Save appearance')}${btn('Reset to Blue', 'reset-accent', 'quiet')}</div>
    </form></section>
    <section class="panel settings-panel"><h2>Your password</h2><p>Changing it signs you out everywhere else.</p><form id="password-form" class="form-stack">
      ${field('Current password', 'current', '', 'type="password" required autocomplete="current-password"')}
      ${field('New password', 'password', '', 'type="password" required minlength="10" maxlength="128" autocomplete="new-password"')}
      ${error()}<div class="form-actions">${button('Change password')}</div></form></section>
    ${user.role === 'owner' ? `<section class="panel settings-panel"><h2>Agency details</h2><p>Used on new invoices. Issued invoices don’t change.</p><form id="details-form" class="form-stack">
      ${field('Agency name', 'name', business.name, 'required maxlength="100"')}
      ${field('Agency address', 'address', business.address, 'required maxlength="300"')}
      ${error()}<div class="form-actions">${button('Save agency details')}</div></form></section>
      <section class="panel settings-panel"><h2>Tax profile</h2><p>${config.jurisdictionLabel} · ${business.registration ? 'Registered' : 'No registration on file'}</p><form id="agency-form" class="form-stack">
      ${field(config.registrationLabel + ' (optional)', 'registration', business.registration, 'maxlength="30"')}
      ${error()}<div class="form-actions">${button('Save tax profile')}</div></form></section>
      <section class="panel settings-panel"><div class="heading compact"><div><h2>Team</h2><p>Give each staff member their own account.</p></div>${btn('Add staff', 'staff', '', 'plus')}</div>
      ${table(['Name', 'Role', ''], staff.map(person => [
        `<strong>${escape(person.name)}</strong><small>${escape(person.email)}</small>`,
        `<span class="capitalize">${escape(person.role)}</span>${person.active ? '' : '<small>Inactive</small>'}`,
        btn('Edit', 'staff:' + person.id, 'quiet'),
      ]))}</section>
      <section class="panel settings-panel"><h2>Backup and restore</h2><p>A backup holds all customer, booking, billing, and staff records. The file isn’t encrypted, so keep it somewhere private.</p>
      <div class="form-actions backup-actions">${btn('Create backup', 'backup', 'primary')}${btn('Restore a backup', 'restore')}</div></section>` : ''}
    </div>`;
}
function wireSettings() {
  const theme = document.querySelector('#theme-form');
  if (!theme) return;
  const { picker, accent, mode } = theme.elements;
  const preview = value => {
    const color = normalizeColor(value);
    if (!color) return;
    picker.value = color;
    accent.value = color;
    for (const item of theme.querySelectorAll('[data-accent]')) {
      item.setAttribute('aria-pressed', String(item.dataset.accent === color));
    }
    applyTheme({ accent: color, mode: mode.value });
  };
  theme.addEventListener('click', event => {
    const preset = event.target.closest('[data-accent]');
    if (preset) preview(preset.dataset.accent);
    if (event.target.closest('[data-action=reset-accent]')) preview(accents[0].color);
  });
  picker.addEventListener('input', () => preview(picker.value));
  accent.addEventListener('input', () => preview(accent.value));
  mode.addEventListener('change', () => preview(accent.value));
  bindForm(theme, async data => {
    const choice = normalizeColor(data.accent);
    await api('theme', { accent: choice === accents[0].color ? null : choice, mode: data.mode });
    await refresh();
    notify('Appearance saved');
  });
  bindForm(document.querySelector('#password-form'), async data => {
    await api('password', data);
    await refresh();
    notify('Password changed');
  });
  const details = document.querySelector('#details-form');
  if (details) bindForm(details, async data => {
    await api('agency', data);
    await refresh();
    notify('Agency details saved');
  });
  const agency = document.querySelector('#agency-form');
  if (agency) bindForm(agency, async data => {
    await api('agency', data);
    await refresh();
    notify('Tax profile saved');
  });
}

function openDialog(title, body, onSubmit) {
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" data-action="close" aria-label="Close">${icon('close')}</button></div>${body}`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  if (!dialog.open) dialog.showModal();
  if (onSubmit) bindForm(dialog.querySelector('form'), onSubmit);
}
function form(body, label, dismiss = 'Cancel') {
  return `<form class="form-stack dialog-form">${body}${error()}<div class="form-actions">${button(label)}${btn(dismiss, 'close', 'quiet')}</div></form>`;
}
async function save(path, payload, message) {
  await api(path, payload);
  dialog.close();
  await refresh();
  notify(message);
}
function customerDialog(customer, after) {
  openDialog(customer ? 'Edit customer' : 'New customer', form(
    (customer ? '<p>Changes apply to new invoices. Issued invoices keep their original details.</p>' : '') +
    field('Customer name', 'name', customer?.name, 'required maxlength="100"') +
    field('Email', 'email', customer?.email, 'type="email" maxlength="160"') +
    field('Phone', 'phone', customer?.phone, 'type="tel" maxlength="35"') +
    field('Billing address', 'address', customer?.address, 'maxlength="300"'), 'Save customer'), async data => {
      await save('customers', { ...data, id: customer?.id, version: customer?.version }, customer ? 'Customer saved' : 'Customer added');
      if (after) bookingDialog();
    });
}
function bookingDialog(booking) {
  if (!workspace.customers.length) return customerDialog(undefined, true);
  const { config, customers, staff } = workspace;
  const customerOptions = option('', 'Select customer') + customers.map(c => option(c.id, c.name, booking?.customer_id)).join('');
  const staffOptions = option('', 'Unassigned') + staff
    .filter(s => s.active || s.id === booking?.assignee)
    .map(s => option(s.id, s.active ? s.name : s.name + ' (inactive)', booking?.assignee)).join('');
  const supplier = canCost() ? `<div class="field-grid">
    ${field('Supplier', 'supplier', booking?.supplier, 'maxlength="100"')}
    ${field('Supplier invoice reference', 'supplierRef', booking?.supplier_ref, 'maxlength="100"')}
    ${moneyField('Supplier cost', 'supplierCost', booking?.supplier_cost ? booking.supplier_cost / 100 : '')}</div>` : '';
  openDialog(booking ? 'Booking details' : 'New booking', form(
    `<div class="field-grid">${select('Customer', 'customer', customerOptions, 'required')}${select('Assigned to', 'assignee', staffOptions)}
    ${field('Trip or route', 'route', booking?.route, 'required maxlength="120" placeholder="Delhi → Goa"')}
    ${field('Departure date', 'departure', booking?.departure, 'type="date"')}
    ${select('Stage', 'stage', options(config.stages, booking?.stage))}${select('Service', 'service', options(config.services, booking?.service))}
    ${select('Market', 'market', options(config.markets, booking?.market))}${field('PNR or booking reference', 'reference', booking?.reference, 'maxlength="100"')}</div>
    ${field('Passenger names', 'passengers', booking?.passengers, 'maxlength="500"')}${supplier}`, 'Save booking'), data =>
      save('bookings', { ...data, id: booking?.id, version: booking?.version, customer: Number(data.customer),
        assignee: data.assignee ? Number(data.assignee) : null, supplierCost: minor(data.supplierCost) }, 'Booking saved'));
}

function invoiceDialog() {
  const available = workspace.bookings.filter(b => b.stage === 'Confirmed' && !b.invoice_number);
  if (!available.length) {
    openDialog('New invoice', `<div class="dialog-form"><p>Confirm a booking that hasn’t been invoiced yet.</p>${btn('Close', 'close', 'primary')}</div>`);
    return;
  }
  const registered = Boolean(workspace.business.registration);
  const preview = workspace.config.taxPreview;
  const previewInputs = registered ? select(escape(preview.treatmentLabel), 'supply',
    option('', 'Select treatment') + preview.treatments.map(([key, label]) => option(key, label)).join('')) +
    `<label class="check"><input type="checkbox" name="reimbursement"><span>${escape(preview.reimbursementLabel)}</span></label>` : '';
  openDialog(registered ? escape(preview.title) : 'New commercial invoice', form(
    select('Booking', 'booking', available.map(b => option(b.id, b.route + ' · ' + b.customer)).join('')) +
    `<div class="field-grid">${moneyField('Travel charge', 'fare')}${moneyField('Service fee', 'fee')}</div>${previewInputs}
    <div class="tax-result" role="status"></div>`, registered ? 'Calculate estimate' : 'Issue invoice'), async (data, currentForm) => {
      const payload = { booking: Number(data.booking), fare: minor(data.fare), fee: minor(data.fee),
        options: { supply: data.supply, reimbursementConfirmed: data.reimbursement === 'on' } };
      if (!registered) return save('invoices', payload, 'Invoice issued');
      const estimate = await api('tax-preview', payload);
      currentForm.querySelector('.tax-result').innerHTML = estimate.components.length
        ? `<dl>${estimate.components.map(c => `<div><dt>${escape(c.code)} ${c.rate}%</dt><dd>${money(c.amount)}</dd></div>`).join('')}
          <div><dt>Estimated total</dt><dd>${money(estimate.total)}</dd></div></dl><p>${escape(estimate.warning)}</p>`
        : `<p>${escape(estimate.warning)}</p>`;
    });
}

const invoiceStatus = invoice => invoice.cancelled_at ? '<span class="badge">Cancelled</span>'
  : invoice.balance < 0 ? `${money(-invoice.balance, invoice.currency)}<small>Refund due</small>` : money(invoice.balance, invoice.currency);
function documentHeader(invoice, title, number, issued) {
  const { seller, customer, trip } = invoice.snapshot;
  return `<div class="invoice-head"><div><h3>${escape(seller.name)}</h3><p>${escape(seller.address)}</p></div><div><strong>${title}</strong><p>${escape(number)} · ${date(issued)}</p></div></div>
    <h4>Bill to</h4><p>${escape(customer.name)}<br>${escape(customer.address)}</p><p>${escape(trip.route)} ${escape(trip.reference)}</p>`;
}
function documentDialog(invoice) {
  const payments = workspace.payments.filter(payment => payment.invoice_id === invoice.id);
  const credits = workspace.credits.filter(credit => credit.invoice_id === invoice.id);
  const total = (label, amount) => `<div><dt>${label}</dt><dd>${money(amount, invoice.currency)}</dd></div>`;
  openDialog('Invoice ' + escape(invoice.number), `<article class="dialog-form print-document">
    ${documentHeader(invoice, invoice.cancelled_at ? 'Cancelled invoice' : 'Commercial invoice', invoice.number, invoice.issued_on)}
    ${invoice.cancelled_at ? `<p>Cancelled on ${date(invoice.cancelled_at)}: ${escape(invoice.cancel_reason)}</p>` : ''}
    ${table(['Description', 'Amount'], invoice.snapshot.lines.map(line => [escape(line.label), money(line.amount, invoice.currency)]))}
    <dl class="invoice-totals">${total('Total', invoice.total)}${invoice.credited ? total('Credited', -invoice.credited) : ''}
    ${total('Payments recorded', invoice.paid)}${total(invoice.balance < 0 ? 'Refund due' : 'Balance due', Math.abs(invoice.balance))}</dl>
    ${credits.length ? `<section class="no-print"><h4>Credit notes</h4>${table(['Credit note', 'Amount', ''], credits.map(credit => [
      `<strong>${escape(credit.number)}</strong><small>${escape(credit.reason)}</small>`, money(credit.amount, invoice.currency), btn('View', 'credit-document:' + credit.id, 'quiet'),
    ]))}</section>` : ''}
    ${payments.length ? `<section class="no-print"><h4>Payments</h4>${table(['Payment', 'Amount', ''], payments.map(payment => [
      `<strong>${escape(payment.method)}</strong><small>${date(payment.created_at)}${payment.reference ? ' · ' + escape(payment.reference) : ''}</small>`,
      money(payment.amount, invoice.currency) + (payment.reversed ? `<small>${money(payment.reversed, invoice.currency)} reversed</small>` : ''),
      payment.reversed < payment.amount ? btn('Reverse', 'reverse:' + payment.id, 'quiet') : '',
    ]))}</section>` : ''}
    <div class="form-actions">${invoice.balance > 0 ? btn('Record payment', 'payment:' + invoice.id, 'primary') : ''}${btn('Print invoice', 'print')}
    ${!invoice.cancelled_at && invoice.credited < invoice.total ? btn('Issue credit note', 'credit:' + invoice.id) : ''}
    ${!invoice.cancelled_at && !invoice.credited ? btn('Cancel invoice', 'cancel-invoice:' + invoice.id, 'quiet') : ''}</div>
    </article>`);
}
function creditDocumentDialog(credit) {
  const invoice = workspace.invoices.find(item => item.id === credit.invoice_id);
  openDialog('Credit note ' + escape(credit.number), `<article class="dialog-form print-document">
    ${documentHeader(invoice, 'Credit note', credit.number, credit.issued_on)}
    <p>Against invoice ${escape(invoice.number)} · ${date(invoice.issued_on)}</p>
    ${table(['Reason', 'Amount credited'], [[escape(credit.reason), money(credit.amount, invoice.currency)]])}
    <div class="form-actions">${btn('Print credit note', 'print', 'primary')}${btn('Back to invoice', 'document:' + invoice.id, 'quiet')}</div></article>`);
}
const newRequestId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
const reasonField = () => field('Reason', 'reason', '', 'required maxlength="200"');
function cancelInvoiceDialog(invoice) {
  if (invoice.paid) {
    openDialog('Cancel invoice', `<div class="dialog-form"><p>Reverse the payments on this invoice before cancelling it, or issue a credit note instead.</p>${btn('Back to invoice', 'document:' + invoice.id, 'primary')}</div>`);
    return;
  }
  openDialog('Cancel invoice', form(`<p>${escape(invoice.number)} stays on record as cancelled, and its number isn’t reused. You can then invoice the booking again. This can’t be undone.</p>` +
    reasonField(), 'Cancel this invoice', 'Keep invoice'), data =>
    save('invoice-cancel', { ...data, invoice: invoice.id }, 'Invoice cancelled'));
}
function creditDialog(invoice) {
  const requestId = newRequestId();
  const available = invoice.total - invoice.credited;
  openDialog('Issue credit note', form(`<p>Up to ${money(available, invoice.currency)} can be credited on ${escape(invoice.number)}. A credit note can’t be undone.</p>` +
    moneyField('Amount', 'amount', available / 100) + reasonField(), 'Issue credit note'), data =>
    save('credit-notes', { ...data, amount: minor(data.amount), invoice: invoice.id, requestId }, 'Credit note issued'));
}
function reverseDialog(payment) {
  const requestId = newRequestId();
  const available = payment.amount - payment.reversed;
  openDialog('Reverse payment', form(`<p>Use this for a payment recorded by mistake or money returned to the customer. FloTravel only updates the record; it doesn’t send money.</p>` +
    moneyField('Amount', 'amount', available / 100) + reasonField(), 'Reverse payment'), data =>
    save('reversals', { ...data, amount: minor(data.amount), payment: payment.id, requestId }, 'Payment reversed'));
}
function paymentDialog(invoice) {
  const requestId = newRequestId();
  openDialog('Record payment', form(`<p>${escape(invoice.number)} · ${money(invoice.balance, invoice.currency)} outstanding</p>` +
    moneyField('Amount', 'amount') + select('Payment method', 'method', options(workspace.config.methods)) +
    field('Payment reference (optional)', 'reference', '', 'maxlength="100"'), 'Record payment'), data =>
    save('payments', { ...data, amount: minor(data.amount), invoice: invoice.id, requestId }, 'Payment recorded'));
}
function staffDialog(person) {
  const isOwner = person?.role === 'owner';
  openDialog(person ? 'Edit staff' : 'Add staff', form(field('Name', 'name', person?.name, 'required maxlength="100"') +
    field('Email', 'email', person?.email, 'type="email" required maxlength="160"') +
    (isOwner ? '' : select('Role', 'role', workspace.config.roles.filter(role => role !== 'owner').map(role =>
      option(role, role[0].toUpperCase() + role.slice(1), person?.role)).join('')) +
    (person ? select('Account status', 'status', option('active', 'Active') +
      option('inactive', 'Inactive, cannot sign in', person.active ? 'active' : 'inactive')) : '') +
    field(person ? 'New password (leave blank to keep the current one)' : 'Password', 'password', '',
      `type="password" ${person ? '' : 'required'} minlength="10" maxlength="128" autocomplete="new-password"`)),
  person ? 'Save staff account' : 'Create staff account'),
  ({ status, ...data }) => save('staff', person ? { ...data, id: person.id, active: status !== 'inactive' } : data,
    person ? 'Staff account saved' : 'Staff account created'));
}

async function createBackup() {
  const response = await fetch('/api/backup');
  if (!response.ok) throw new Error((await response.json()).error);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = `FloTravel-backup-${new Intl.DateTimeFormat('sv-SE').format()}.sqlite`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  notify('Backup ready to save');
}
function restoreDialog() {
  const replacing = Boolean(workspace);
  openDialog('Restore a backup', form(`<p>${replacing
    ? 'This replaces every record in this workspace and signs everyone out. FloTravel saves a copy of the current records first.'
    : 'This loads the agency, staff accounts, and records from your backup.'} You’ll sign in with an account from the backup.</p>` +
    field('Backup file', 'file', '', 'type="file" required accept=".sqlite"'),
  replacing ? 'Replace records' : 'Restore backup'), async data => {
    const { previous } = await api('restore', data.file);
    workspace = undefined;
    page = 'Overview';
    auth(false);
    openDialog('Backup restored', `<div class="dialog-form"><p>Sign in with an account from the backup.</p>
      ${previous ? `<p>Your previous records were saved to:</p><p class="file-path">${escape(previous)}</p>` : ''}
      ${btn('Continue', 'close', 'primary')}</div>`);
  });
}

document.addEventListener('click', async event => {
  const target = event.target.closest('[data-page],[data-action]');
  if (!target) return;
  try {
    if (target.dataset.page) {
      applyTheme(workspace.user);
      page = target.dataset.page;
      await refresh();
      return;
    }
    const [action, id] = target.dataset.action.split(':');
    if (action === 'logout') {
      await api('logout', {});
      page = 'Overview';
      workspace = undefined;
      auth(false);
    }
    if (action === 'customer') customerDialog(workspace.customers.find(customer => customer.id === Number(id)));
    if (action === 'booking') bookingDialog(workspace.bookings.find(booking => booking.id === Number(id)));
    if (action === 'invoice') invoiceDialog();
    if (action === 'document') documentDialog(workspace.invoices.find(invoice => invoice.id === Number(id)));
    if (action === 'payment') paymentDialog(workspace.invoices.find(invoice => invoice.id === Number(id)));
    if (action === 'credit-document') creditDocumentDialog(workspace.credits.find(credit => credit.id === Number(id)));
    if (action === 'cancel-invoice') cancelInvoiceDialog(workspace.invoices.find(invoice => invoice.id === Number(id)));
    if (action === 'credit') creditDialog(workspace.invoices.find(invoice => invoice.id === Number(id)));
    if (action === 'reverse') reverseDialog(workspace.payments.find(payment => payment.id === Number(id)));
    if (action === 'staff') staffDialog(workspace.staff.find(person => person.id === Number(id)));
    if (action === 'backup') await createBackup();
    if (action === 'restore') restoreDialog();
    if (action === 'close') dialog.close();
    if (action === 'print') window.print();
  } catch (failure) { notify(failure.message); }
});
async function start() {
  const state = await api('session');
  if (state.user) await refresh();
  else auth(state.needsSetup, state.setupRegistrationLabel);
}
start().catch(failure => {
  app.textContent = 'Could not open FloTravel. ' + failure.message;
}).finally(() => app.setAttribute('aria-busy', 'false'));
