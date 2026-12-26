'use strict';

const $ = selector => document.querySelector(selector);
let state;
let enquiries = null;
let files = [];
let careVisits = [];
let patients = [];
let careRequest = 0;
let careLoading = false;
let careError = "";
let careAppointments = [];
let careView = 'list';
let careDay = '';
let calendarSearch = '';
let missedCare = 0;
let selectedPatientId = '';
let careSearch = '';
let careFilter = 'All';
let patientTab = 'Visit history';
let patientPage = 0;
let patientMonth = '';
const patientsPerPage = 25;
const sessionStore = 'stockfolio-preview-session';
let tabToken = '';
try { tabToken = sessionStorage.getItem(sessionStore) || ''; } catch { /* In-memory session remains available. */ }

function setTabToken(token) {
  tabToken = token;
  try {
    if (token) sessionStorage.setItem(sessionStore,token);
    else sessionStorage.removeItem(sessionStore);
  } catch { /* Storage can be disabled in embedded browsers. */ }
}

function sessionHeaders(initial) {
  const headers = new Headers(initial);
  if (tabToken) headers.set('X-Stockfolio-Session',tabToken);
  return headers;
}
let page = 'Overview';
const sectionTabs = {
  Payments:['Invoices','Receipts']
};
const sectionFor = view => Object.keys(sectionTabs).find(section=>sectionTabs[section].includes(view)) || view;
let dashboardRange = 7;
let inventoryFilter = '';
let inventoryStatus = 'all';
let scanStream;
const recordFilters = {
  Quotations:{query:'',status:'All',choices:['All','Open','Converted']},
  Invoices:{query:'',status:'All',choices:['All','Paid','Part paid','Unpaid']}
};
let enquiryFilter = 'New';
let submitForm;

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const today = () => new Date().toLocaleDateString('sv-SE', {timeZone: 'Africa/Nairobi', year:'numeric', month:'2-digit', day:'2-digit'});
const total = doc => doc.lines.reduce((sum, line) => sum + line.qty * line.price, 0);
const receivedTotal = doc => doc.paid && !doc.payments?.length ? total(doc) :
  (doc.payments || []).reduce((sum,payment) => sum + payment.amount,0);
const balance = doc => total(doc) - receivedTotal(doc);
const paymentStatus = doc => doc.paid ? 'Paid' : receivedTotal(doc) ? 'Part paid' : 'Unpaid';
const medistraMark = '<img class="invoice-logo-mark" src="/logo-mark.png" alt="">';
const paymentModes = ['M-Pesa','Bank transfer','Cash','Card','Other'];
const money = (cents, currency = state.settings.currency) =>
  new Intl.NumberFormat('en', {style:'currency', currency, currencyDisplay:'code', minimumFractionDigits:2, maximumFractionDigits:2}).format(cents / 100);
const button = (label, action, id = '', primary = false) =>
  `<button type="button" class="${primary ? 'primary' : 'secondary'}" data-action="${action}" data-id="${escape(id)}">${label}</button>`;
const table = (heads, rows, empty) => {
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  const header = heads.map(heading => `<th scope="col" role="columnheader">${escape(heading || 'Actions')}</th>`).join('');
  const body = rows.map(row => `<tr role="row">${row.map((cell,index) =>
    `<td role="cell" data-label="${escape(heads[index] || 'Actions')}">${cell}</td>`
  ).join('')}</tr>`).join('');
  return `<div class="scroll"><table role="table"><thead role="rowgroup"><tr role="row">${header}</tr></thead><tbody role="rowgroup">${body}</tbody></table></div>`;
};
const panel = (title, body) => `<section class="panel">${title ? '<h2>' + title + '</h2>' : ''}${body}</section>`;

async function api(path, options) {
  const response = await fetch(path,{...options,headers:sessionHeaders(options?.headers)});
  const content = response.headers.get('content-type') || '';
  if (!content.includes('application/json')) {
    throw Error('The server did not respond. Check your connection and try again.');
  }
  const result = await response.json();
  if (response.status === 401 && state) throw Error('Your session has ended. Reload the page and sign in again.');
  if (!response.ok) throw Error(result.error || 'Something went wrong. Try again.');
  return result;
}

let toastTimer;
function notify(message, failed = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('failed',failed);
  toast.hidePopover?.();
  toast.showPopover?.();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>toast.hidePopover?.(),failed ? 8000 : 4000);
}

const savedMessage = {product:'Product saved.','delete-product':'Product deleted.',receive:'Stock received.','rental-start':'Rental started.',
  'rental-return':'Return recorded.',payment:'Payment recorded.',paid:'Payment recorded.','etims-reference':'eTIMS reference saved.',settings:'Settings saved.'};

async function change(action) {
  state = await api('/api/actions',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)
  });
  render();
  if (page === 'Home Care' && (action.type === 'payment' || action.type === 'paid')) {
    await loadCare();
  }
  notify(action.type === 'quote' ? 'Quotation ' + state.quotes.at(-1).id + ' saved.' :
    ['sale','convert'].includes(action.type) ? 'Invoice ' + state.sales.at(-1).id + ' created.' :
    action.type === 'import' ? action.products.length + ' products imported.' : savedMessage[action.type] || 'Saved.');
  const detail = $('#record-detail');
  if (detail.open) showRecord(detail.dataset.id,detail.dataset.kind);
}

function animateChange(element, keyframes, duration) {
  if (!element || !element.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  element.animate(keyframes, {duration, easing:'cubic-bezier(.22,.61,.36,1)'});
}

function render(motion) {
  const section = sectionFor(page);
  const tabs = sectionTabs[section];
  $('#title').textContent = section;
  $('#workspace-date').textContent = displayDay(today(), {weekday:'short', day:'numeric', month:'long', year:'numeric'});
  for (const item of document.querySelectorAll('[data-page]')) {
    if (item.dataset.page === section) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  const controls = {
    Overview: state.products.length
      ? button('New quotation','quote') + button('Record sale','sale','',true)
      : button('Import CSV','import') + button('Add product','product','',true),
    Enquiries: button('Refresh','refresh-enquiries'),
    Inventory: button('Export CSV','export','Inventory') + button('Import CSV','import') + button('Add product','product','',true),
    Quotations: button('Export CSV','export','Quotations') + button('New quotation','quote','',true),
    Invoices: button('Export CSV','export','Invoices') + button('Record sale','sale','',true),
    Receipts: button('Export CSV','export','Receipts'),
    Clients: button('Add client','patient-new','',true),
    'Home Care': selectedPatientId ? '' : careView === 'calendar' ? button('Schedule visit','care-schedule','',true) : button('Add patient','patient-new','',true),
    Files: button('Upload file','upload','',true),
    Settings: ''
  };
  const carePage = page === 'Home Care' || page === 'Clients';
  $('#actions').innerHTML = carePage && (careLoading || careError) ? '' : controls[page];
  const products = state.products;
  const sales = [...state.sales].reverse();
  const low = products.filter(isLow);
  const expiryAlerts = products.filter(p=>p.qty > 0 && p.expiry && p.expiry <= offsetDay(today(),30)).length;
  setCount('[data-expiry-count]',expiryAlerts,'expiring within 30 days');
  const views = {
    Enquiries: () => enquiryPanel(),
    Overview: () => dashboard({products, sales, low, missedCare, recentInvoices:(docs,empty)=>recordRows('Invoices',docs,empty,true)}),
    Inventory: () => `<section class="register" aria-label="Product register">
      <div class="register-tools">
        <label class="register-search"><span class="visually-hidden">Search inventory</span><input id="inventory-search" type="search" placeholder="Search name, SKU, barcode or batch" value="${escape(inventoryFilter)}"></label>
        ${button('Scan','scan-stock')}
        <label class="inventory-filter"><span class="visually-hidden">Filter stock</span><select id="inventory-status">${[['all','All stock'],['low','Low stock'],['expiry','Expiring soon'],['rentals','Active rentals']].map(([value,label])=>`<option value="${value}"${inventoryStatus === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      </div>
      <div id="inventory-results" aria-live="polite">${inventoryResults()}</div>
    </section>`,
    Quotations: () => recordRegister('Quotations'),
    Invoices: () => recordRegister('Invoices'),
    Receipts: () => receiptsRegister(),
    Clients: () => clientsView(),
    'Home Care': () => homeCareView(),
    Files: () => panel('', table(['File','Size','Added',''],files.map(file => [
      escape(file.name),Math.max(1,Math.ceil(file.size / 1024)) + ' KB',shortDate(file.date),
      button('Download','download-file',file.id)
    ]),'Upload supplier documents, receipts, or stock spreadsheets.')),
    Settings: () => {
      const s = state.settings;
      const b = s.billing || {};
      const facts = rows => '<dl class="facts">' + rows.map(([label,value])=>`<dt>${label}</dt><dd>${value ? escape(value) : '<span class="unset">Not set</span>'}</dd>`).join('') + '</dl>';
      return '<div class="settings">' + panel('Business details',facts([['Name',s.business],['Address',s.businessAddress],['Email',s.businessEmail],['Phone',s.businessPhone]]) +
        '<p class="note">These details are printed on quotations and invoices. They are set on the server.</p>') +
      panel('Invoices',facts([['Currency',s.currency],['Payment instructions',s.paymentInstructions]]) + button('Edit invoice settings','settings')) +
      panel('Payments and tax',facts([
        ['M-Pesa',b.mpesaType && b.mpesaType + ' ' + b.mpesaNumber],
        ['Bank',b.bankAccountNumber && [b.bankName,b.bankAccountName,b.bankAccountNumber,b.bankBranch].filter(Boolean).join(', ')],
        ['KRA PIN',b.kraPin]]) + button('Edit payment and tax details','billing') +
        '<p class="note">To record a KRA eTIMS reference, open the invoice and choose eTIMS reference.</p>') + '</div>';
    }
  };
  const previousChart = motion === 'chart' ? [...document.querySelectorAll('.bar')].map(bar => bar.offsetHeight) : [];
  const toggle = tabs ? `<div class="section-tabs" role="group" aria-label="${section} views">${tabs.map(tab=>
    `<button type="button" data-view="${tab}" aria-pressed="${tab === page}">${tab}</button>`
  ).join('')}</div>` : '';
  const careStatus = carePage && (careLoading
    ? '<p class="panel" role="status">Loading client and visit records…</p>'
    : careError && `<section class="panel"><p role="alert">${escape(careError)}</p>${button('Retry','care-retry')}</section>`);
  $('#content').innerHTML = toggle + (careStatus || views[page]());
  if (motion === 'page') animateChange($('#content'), [
    {opacity:.68, transform:'translateY(5px)'}, {opacity:1, transform:'translateY(0)'}
  ], 190);
  if (motion === 'chart') {
    animateChange($('.chart-value'), [{opacity:.58}, {opacity:1}], 190);
    document.querySelectorAll('.bar').forEach((bar,index) => {
      const prior = previousChart[index] || 2;
      animateChange(bar, [{height:prior + 'px'}, {height:bar.offsetHeight + 'px'}], 250);
    });
  }
  $('#calendar-search')?.addEventListener('input',event=>{
    calendarSearch = event.target.value;
    $('#calendar-results').innerHTML = careCalendar();
  });
  $('#care-search')?.addEventListener('input',event=>{
    careSearch = event.target.value;
    patientPage = 0;
    $('#care-results').innerHTML = careRows();
  });
  $('#record-search')?.addEventListener('input',event=>{
    recordFilters[page].query = event.target.value;
    updateRecordResults();
  });
  $('#inventory-status')?.addEventListener('change',event=>{
    inventoryStatus = event.target.value;
    $('#inventory-results').innerHTML = inventoryResults();
  });
  $('#inventory-search')?.addEventListener('input', event => {
    inventoryFilter = event.target.value;
    $('#inventory-results').innerHTML = inventoryResults();
  });
}

const shortDate = date => displayDay(date,{day:'2-digit',month:'short',year:'numeric'});
const recordStatus = doc => doc.id.startsWith('Q-') ? (doc.invoice ? 'Converted' : 'Open') : paymentStatus(doc);
const recordTone = {'Paid':'positive','Converted':'positive','Part paid':'partial','Unpaid':'unpaid','Open':'neutral'};
const statusPill = status => `<span class="status status-${recordTone[status]}">${status}</span>`;

const cell = (label, content, kind = '') => `<span class="cell ${kind}"><span class="cell-label">${label}</span>${content}</span>`;
const listHead = labels => `<div class="list-head" aria-hidden="true">${labels.map(label=>`<span${/^(Total|Balance|Amount|Price)$/.test(label) ? ' class="num"' : ''}>${label}</span>`).join('')}</div>`;
const chevron = '<span class="chevron" aria-hidden="true">›</span>';

function recordRows(kind, docs, empty, compact = false) {
  if (!docs.length) return empty;
  const invoices = kind === 'Invoices';
  const layout = compact ? 'compact' : invoices ? 'invoices' : 'quotations';
  return `<div class="list list-${layout}">${compact ? '' : listHead(['Number','Customer','Date','Status','Total',...(invoices ? ['Balance'] : []),''])}
  <ul aria-label="${compact ? 'Recent invoices' : kind}">${docs.map(doc=>`<li><button type="button" class="list-row" data-action="record-detail" data-id="${escape(doc.id)}" data-kind="${kind}">
      ${cell('Number',escape(doc.id),'id')}${cell('Customer',escape(doc.customer),'main')}${cell('Date',shortDate(doc.date),'date')}
      ${cell('Status',statusPill(recordStatus(doc)),'state')}${cell('Total',money(total(doc),doc.currency),'num total')}
      ${invoices && !compact ? cell('Balance',balance(doc) ? money(balance(doc),doc.currency) : '–','num balance' + (balance(doc) ? '' : ' settled')) : ''}${chevron}
    </button></li>`).join('')}</ul></div>`;
}

function recordRegister(kind) {
  const {query,choices,status} = recordFilters[kind];
  const filters = choices.map(choice=>`<button type="button" data-action="record-filter" data-id="${choice}" aria-pressed="${choice === status}">${choice}</button>`).join('');
  return `<section class="record-register" aria-label="${kind} register">
    <div class="record-tools"><label class="register-search"><span class="visually-hidden">Search ${kind.toLowerCase()}</span><input id="record-search" type="search" value="${escape(query)}" placeholder="Search customer or number"></label>
    <div class="filters" role="group" aria-label="Filter ${kind.toLowerCase()}">${filters}</div></div>
    <div id="record-results">${filteredRecordRows(kind)}</div>
  </section>`;
}

function receiptRows() {
  const receiptDate = payment => {
    const date = String(payment.date || '').slice(0,10);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) ? date : '';
  };
  return [...state.sales].reverse().flatMap(doc =>
    [...(doc.payments || [])].reverse().filter(Boolean).map(payment=>({doc,payment,date:receiptDate(payment)}))
  ).sort((a,b)=>b.date.localeCompare(a.date));
}

function receiptsRegister() {
  const receipts = receiptRows();
  if (!receipts.length) return '<div class="blank"><p>No payments yet. Payments you record on invoices appear here.</p></div>';
  return `<div class="list list-receipts">${listHead(['Date','Customer','Invoice','Method','Reference','Amount',''])}<ul aria-label="Recorded payments">${receipts.map(({doc,payment,date})=>`
    <li><button type="button" class="list-row" data-action="record-detail" data-id="${escape(doc.id)}" data-kind="Invoices">
      ${cell('Date',date ? shortDate(date) : 'No date','date')}${cell('Customer',escape(doc.customer),'main')}${cell('Invoice',escape(doc.id),'id')}
      ${cell('Method',escape(payment.mode),'state')}${cell('Reference',escape(payment.reference || '–'),'reference')}${cell('Amount',money(payment.amount,doc.currency),'num total')}${chevron}
    </button></li>`).join('')}</ul></div>`;
}

function filteredRecordRows(kind) {
  const docs = [...(kind === 'Quotations' ? state.quotes : state.sales)].reverse();
  const {query,status} = recordFilters[kind];
  const search = query.trim().toLowerCase();
  const results = docs.filter(doc=>[doc.customer,doc.id].some(value=>value.toLowerCase().includes(search)) &&
    (status === 'All' || recordStatus(doc) === status));
  const firstActions = {
    Quotations: ['Create your first quotation','quote','New quotation'],
    Invoices: ['Invoices appear after a sale is recorded','sale','Record sale']
  };
  const [message,action,label] = firstActions[kind];
  const filtered = search || status !== 'All';
  const empty = `<div class="blank"><p>${filtered ? 'No records match this search or filter.' : message}</p>
    ${filtered ? button('Clear filters','record-clear') : button(label,action,'',true)}</div>`;
  return recordRows(kind,results,empty);
}

function updateRecordResults() {
  $('#record-results').innerHTML = filteredRecordRows(page);
}

function showRecord(id, kind) {
  const doc = (kind === 'Quotations' ? state.quotes : state.sales).find(item=>item.id === id);
  if (!doc) return;
  const detail = $('#record-detail');
  const isQuote = kind === 'Quotations';
  const linkedInvoice = isQuote ? doc.invoice : doc.id;
  $('#record-title').textContent = isQuote ? 'Quotation details' : 'Invoice details';
  const previewLabel = isQuote ? 'Preview quotation' : 'Preview invoice';
  const actions = isQuote
    ? (linkedInvoice ? button('View invoice','print',linkedInvoice) : button('Convert to sale','convert',id))
    : kind === 'Invoices' ? (doc.paid ? '' : button('Record payment','paid',id)) + button('eTIMS reference','etims',id) : '';
  $('#record-body').innerHTML = `<div class="record-detail-summary"><div><strong>${escape(doc.customer)}</strong><small>${escape(doc.id)} · ${shortDate(doc.date)}</small></div>
    <div><strong>${money(total(doc),doc.currency)}</strong>${statusPill(recordStatus(doc))}</div></div>
    <ul class="record-line-items" aria-label="Line items">${doc.lines.map(line=>`<li><div><strong>${escape(line.name)}</strong><small>${line.qty} ${escape(line.unit)} at ${money(line.price,doc.currency)} · SKU ${escape(line.sku)}${line.batch ? ' · Batch ' + escape(line.batch) : line.serial ? ' · Serial ' + escape(line.serial) : ''}</small></div><strong>${money(line.qty*line.price,doc.currency)}</strong></li>`).join('')}</ul>
    ${kind === 'Invoices' ? `<dl class="facts"><dt>Received</dt><dd>${money(receivedTotal(doc),doc.currency)}</dd><dt>Balance due</dt><dd><strong>${money(balance(doc),doc.currency)}</strong></dd>${doc.etimsReference ? '<dt>eTIMS reference</dt><dd>' + escape(doc.etimsReference) + '</dd>' : ''}</dl>` : ''}
    <div class="record-detail-actions">${button(previewLabel,'print',id,true)}${actions}</div>`;
  detail.dataset.id = id;
  detail.dataset.kind = kind;
  if (!detail.open) detail.showModal();
}

const careStatus = {unbilled:'Completed, unbilled',paid:'Completed and paid',scheduled:'Scheduled','follow-up':'Completed, payment due',missed:'Missed'};
const weekdays = ['Mo','Tu','We','Th','Fr','Sa','Su'];

function shiftedMonth(date,change) {
  const first = new Date(date.slice(0,7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth()+change);
  return first.toISOString().slice(0,10);
}

function calendarGrid(date,appointments,mini = false) {
  const first = shiftedMonth(date,0);
  const offset = (new Date(first + 'T00:00:00Z').getUTCDay()+6)%7;
  const days = Number(offsetDay(shiftedMonth(first,1),-1).slice(-2));
  const dates = Array.from({length:days},(_,index)=>{
    const day = offsetDay(first,index);
    const statuses = [...new Set(appointments.filter(item=>item.date === day).map(item=>item.status))];
    const description = displayDay(day,{dateStyle:'full'}) + (statuses.length ? ', ' + statuses.map(status=>careStatus[status]).join(', ') : '');
    const dots = statuses.map(status=>'<i class="care-dot dot-' + status + '"></i>').join('');
    const content = `<span class="care-day-number">${index+1}</span><span class="care-dots" aria-hidden="true">${dots}</span>`;
    return mini ? `<span class="care-day" ${day === today() ? 'aria-current="date"' : ''} title="${escape(description)}">${content}</span>` :
      `<button type="button" class="care-day" data-action="care-day" data-id="${day}" aria-label="${escape(description)}" aria-pressed="${day === date}" ${day === today() ? 'aria-current="date"' : ''}>${content}</button>`;
  }).join('');
  return `<div class="care-grid${mini ? ' care-mini' : ''}">${weekdays.map(day=>'<small>'+day+'</small>').join('')}${'<span aria-hidden="true"></span>'.repeat(offset)}${dates}</div>`;
}

const careTime = time => String(time || '').match(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)?.[0].slice(0,5) || '';
const careLegend = '<div class="care-legend">' + Object.entries(careStatus).map(([status,label])=>'<span><i class="care-dot dot-' + status + '"></i>' + label + '</span>').join('') + '</div>';

function monthArrow(action, direction) {
  const previous = direction < 0;
  return `<button type="button" class="care-month-arrow" data-action="${action}" data-id="${direction}" aria-label="${previous ? 'Previous' : 'Next'} month"><span aria-hidden="true">${previous ? '‹' : '›'}</span></button>`;
}

const clinicalText = value => String(value || '').replace(/(?:^|\s+)Sign in to continue\.\s*$/i,'').trim();

function careCalendar() {
  const date = careDay || today();
  const query = calendarSearch.trim().toLowerCase();
  const matches = careAppointments.filter(item=>[item.patient,item.service].some(value=>value.toLowerCase().includes(query)));
  const agenda = matches.filter(item=>item.date === date);
  const heading = displayDay(date,{month:'long',year:'numeric'});
  return `<div class="care-calendar-layout"><section class="panel care-calendar"><div class="heading"><h2>${heading}</h2><div class="care-month-controls">
    ${monthArrow('care-month',-1)}${button('Today','care-day',today())}${monthArrow('care-month',1)}</div></div>
    ${calendarGrid(date,matches)}${careLegend}</section>
    <section class="panel"><h2>Agenda · ${shortDate(date)}</h2>
    ${agenda.length ? agenda.map(item=>`<article class="care-agenda-item"><div><strong>${item.time ? careTime(item.time) + ' · ' : ''}${escape(item.patient)}</strong><small>${escape(item.service)} · ${careStatus[item.status]}</small></div>
      <div>${item.visit_id ? button('Patient history','patient-profile',item.patient_id) :
        button('Log visit','scheduled-log',item.id,true) + button('Reschedule','care-reschedule',item.id)}</div></article>`).join('') :
      '<p class="empty">No visits on this date.</p>' + button('Schedule a visit','care-schedule','',true)}</section></div>`;
}

function repeatOptions(value = 0) {
  return '<label>Repeat<select name="recurrence" aria-label="Repeat">' + [[0,'None'],[7,'Weekly'],[14,'Every two weeks']].map(([days,label])=>
    '<option value="' + days + '"' + (Number(value) === days ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>';
}

function scheduleEditor(patientId = '',appointmentId = '') {
  const prior = careAppointments.find(item=>item.id === appointmentId);
  if (!patients.length) return patientEditor();
  const selected = prior?.patient_id || patientId;
  const options = patients.map(patient=>`<option value="${escape(patient.id)}"${patient.id === selected ? ' selected' : ''}>${escape(patient.name)}</option>`).join('');
  openEditor(prior ? 'Reschedule visit' : 'Schedule visit',grid(
    '<label>Patient<select name="patientId" aria-label="Patient" required><option value="">Choose a patient</option>' + options + '</select></label>',
    input('Date','date','date',prior?.date || careDay || today()),
    input('Time','time','time',prior?.time || ''),
    input('Planned service','service','text',prior?.service,'required maxlength="240"'),
    repeatOptions(prior?.recurrence)
  ),prior ? 'Save new time' : 'Schedule visit',async data=>{
    careAppointments = await api('/api/care/schedule',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...Object.fromEntries(data),id:appointmentId})});
    careDay = data.get('date');
    careView = 'calendar';
    selectedPatientId = '';
    render();
  });
}

function homeCareView() {
  if (selectedPatientId) return patientProfile(selectedPatientId);
  const toggle = `<div class="filters care-switch" role="group" aria-label="Home Care view">
    <button type="button" data-action="care-view" data-id="list" aria-pressed="${careView === 'list'}">Patient list</button>
    <button type="button" data-action="care-view" data-id="calendar" aria-pressed="${careView === 'calendar'}">Calendar</button></div>`;
  if (careView === 'calendar') return toggle + `<div class="record-tools"><label class="register-search"><span class="visually-hidden">Search appointments</span><input id="calendar-search" type="search" placeholder="Search patient or service" value="${escape(calendarSearch)}"></label></div><div id="calendar-results">${careCalendar()}</div>`;
  return toggle + clientRegister();
}

function clientsView() {
  const hasProfile = patients.some(patient => patient.id === selectedPatientId);
  return `<div class="clients-layout ${hasProfile ? 'has-profile' : ''}">${clientRegister()}${hasProfile ? patientProfile(selectedPatientId) : ''}</div>`;
}

function clientRegister() {
  const label = page === 'Clients' ? 'clients' : 'patients';
  return `<section class="record-register" aria-label="${label}"><div class="record-tools">
    <label class="register-search"><span class="visually-hidden">Search ${label}</span><input id="care-search" type="search" placeholder="Search name, phone or condition" value="${escape(careSearch)}"></label></div>
    <div class="filters" role="group" aria-label="Filter patients">${['All','Upcoming','Overdue','Unbilled visits'].map(filter=>
    `<button type="button" data-action="care-filter" data-id="${filter}" aria-pressed="${careFilter === filter}">${filter}</button>`).join('')}</div><div id="care-results">${careRows()}</div></section>`;
}
function careRows() {
  const query = careSearch.trim().toLowerCase();
  const nextByPatient = new Map();
  const overdue = new Set();
  for (const appointment of careAppointments) {
    if (appointment.status === 'scheduled' && !nextByPatient.has(appointment.patient_id)) nextByPatient.set(appointment.patient_id,appointment);
    if (appointment.status === 'missed') overdue.add(appointment.patient_id);
  }
  const matches = patients.filter(patient=>{
    if (![patient.name,patient.phone,patient.primary_condition].some(value=>String(value || '').toLowerCase().includes(query))) return false;
    return careFilter === 'All' || (careFilter === 'Upcoming' && nextByPatient.has(patient.id)) ||
      (careFilter === 'Overdue' && overdue.has(patient.id)) || (careFilter === 'Unbilled visits' && patient.visits.some(visit=>!visit.invoice_id));
  });
  if (!matches.length) return '<div class="blank"><p>' +
    (query || careFilter !== 'All' ? 'No patients match this search or filter.' : 'No patients recorded yet.') + '</p></div>';
  const lastPage = Math.ceil(matches.length / patientsPerPage) - 1;
  patientPage = Math.min(patientPage,lastPage);
  const start = patientPage * patientsPerPage;
  const pagination = lastPage ? `<div class="patient-pagination" aria-label="Patient pages">
    <button type="button" class="secondary" data-action="patient-page" data-id="-1" ${patientPage === 0 ? 'disabled' : ''}>Previous</button>
    <span>${start + 1}–${Math.min(start + patientsPerPage,matches.length)} of ${matches.length}</span>
    <button type="button" class="secondary" data-action="patient-page" data-id="1" ${patientPage === lastPage ? 'disabled' : ''}>Next</button>
  </div>` : '';
  return `<div class="list list-patients">${listHead(['Name','Condition','Phone','Next visit','Last visit','Balance',''])}<ul aria-label="Patients">${matches.slice(start,start + patientsPerPage).map(patient=>{
    const next = nextByPatient.get(patient.id);
    return `<li><button type="button" class="list-row" data-action="patient-profile" data-id="${escape(patient.id)}">
      ${cell('Name','<strong>' + escape(patient.name) + '</strong><small>' + patient.age + ' yrs · ' + escape(patient.gender) + '</small>','main')}
      ${cell('Condition',escape(clinicalText(patient.primary_condition) || '–'),'condition')}${cell('Phone',escape(patient.phone || '–'),'phone')}
      ${cell('Next visit',overdue.has(patient.id) ? '<span class="status status-unpaid">Missed</span>' : next ? shortDate(next.date) : '–','date')}
      ${cell('Last visit',patient.visits[0] ? shortDate(patient.visits[0].date) : 'None yet','last')}
      ${cell('Balance',patient.unpaid ? money(patient.unpaid) : '–','num balance' + (patient.unpaid ? '' : ' settled'))}${chevron}
    </button></li>`;}).join('')}</ul></div>${pagination}`;
}
function patientProfile(id) {
  const patient = patients.find(item=>item.id === id);
  if (!patient) { selectedPatientId=''; return homeCareView(); }
  const appointments = careAppointments.filter(item=>item.patient_id === id);
  const next = appointments.find(item=>item.status === 'scheduled');
  const month = patientMonth || today();
  const history = patient.visits.filter(visit=>!appointments.some(item=>item.visit_id === visit.id)).map(visit=>({
    date:visit.date,status:!visit.invoice_id ? 'unbilled' : state.sales.find(invoice=>invoice.id === visit.invoice_id)?.paid ? 'paid' : 'follow-up'
  }));
  const patientCalendar = `<section class="panel care-calendar"><div class="heading">
    <h4>${displayDay(month,{month:'long',year:'numeric'})}</h4><div class="care-month-controls">
    ${monthArrow('patient-month',-1)}${monthArrow('patient-month',1)}</div></div>
    ${calendarGrid(month,[...appointments,...history],true)}${careLegend}</section>`;
  const timeline = patient.visits.map(visit=>{
    const products = visitProducts(visit);
    return `<article class="care-timeline-item">
      <div class="visit-date"><strong>${shortDate(visit.date)}</strong><span class="visit-state">${visit.invoice_id ? 'Billed' : 'Unbilled'}</span></div>
      <div class="visit-service"><strong>${escape(visit.service)}</strong>${visit.invoice_id ? `<button type="button" class="invoice-link" data-action="print" data-id="${escape(visit.invoice_id)}">${escape(visit.invoice_id)}</button>` : ''}</div>
      ${products.length ? `<p><span>Products</span>${products.map(product=>escape(product.name) + ' × ' + product.qty).join(', ')}</p>` : ''}
      <p class="visit-charge"><span>Charges</span><strong>${money(visitTotal(visit,products),visit.currency)}</strong></p>
      <details><summary>Clinical notes</summary><p><span>Diagnosis</span>${escape(clinicalText(visit.diagnosis) || 'Not recorded')}</p>
      <p><span>Notes</span>${escape(clinicalText(visit.notes) || 'Not recorded')}</p></details>
    </article>`;
  }).join('') || '<p class="empty">No visits yet.</p>';
  const tabs = `<div class="section-tabs" aria-label="Patient record">${['Visit history','Billing'].map(tab=>
    `<button type="button" data-action="patient-tab" data-id="${tab}" aria-pressed="${patientTab === tab}">${tab}</button>`).join('')}</div>`;
  return `<section class="patient-profile"><button type="button" class="secondary" data-action="patient-back">‹ All ${page === 'Clients' ? 'clients' : 'patients'}</button><header><div><h2 tabindex="-1">${escape(patient.name)}</h2><p>${patient.age} yrs · ${escape(patient.gender)}${patient.phone ? ' · ' + escape(patient.phone) : ''}</p><p>Next visit: <strong>${next ? shortDate(next.date) + (careTime(next.time) ? ' · ' + careTime(next.time) : '') : 'None scheduled'}</strong></p><p class="primary-condition"><span>Primary condition</span><strong>${escape(clinicalText(patient.primary_condition) || 'Not recorded')}</strong></p></div><div class="patient-actions">${button('Log visit','patient-visit',patient.id,true)}<div class="patient-secondary-actions">${button('Schedule visit','care-schedule',patient.id)}${button('Edit patient','patient-edit',patient.id)}${button('Delete patient','delete-patient',patient.id)}</div></div></header>${tabs}${patientTab === 'Billing' ? patientBilling(patient) : `<h3>Visit calendar</h3>${patientCalendar}<h3>Visit timeline</h3><div class="care-timeline">${timeline}</div>`}</section>`;
}
function visitProducts(visit) {
  return JSON.parse(visit.products || '[]').map(product=>{
    if (product.name) return product;
    const line = state.sales.find(invoice=>invoice.id === visit.invoice_id)?.lines.find(line=>
      line.product === product.id && (line.batch || '') === (product.batch || '') && (line.serial || '') === (product.serial || ''));
    return {...product,name:line?.name || state.products.find(item=>item.id === product.id)?.name || 'Product',price:line?.price || 0};
  });
}

const visitTotal = (visit,products = visitProducts(visit)) =>
  visit.charges + (visit.additional || 0) + products.reduce((sum,product)=>sum + product.qty * product.price,0);

function patientBilling(patient) {
  const unbilled = patient.visits.filter(visit=>!visit.invoice_id);
  const ids = new Set(patient.visits.map(visit=>visit.invoice_id).filter(Boolean));
  const invoices = [...state.sales].reverse().filter(invoice=>ids.has(invoice.id));
  return `<section class="panel"><h3>Unbilled visits</h3>
    ${unbilled.length ? `<form id="care-billing" data-patient="${escape(patient.id)}">
      <p>Select the visits to include on one invoice.</p>
      <div class="care-billing-list">${unbilled.map(visit=>`<label>
        <input type="checkbox" name="visit" value="${escape(visit.id)}">
        <span><strong>${escape(visit.service)}</strong><small>${shortDate(visit.date)}</small></span>
        <strong>${money(visitTotal(visit),visit.currency)}</strong>
      </label>`).join('')}</div>
      <p id="care-billing-error" role="alert"></p><button type="submit" class="primary">Create invoice</button>
    </form>` : '<p class="empty">No unbilled visits.</p>'}
  </section><section class="panel"><h3>Invoices</h3>${recordRows('Invoices',invoices,'<p class="empty">No invoices yet.</p>')}</section>`;
}

document.addEventListener('submit',async event=>{
  const form = event.target;
  if (form.id !== 'care-billing') return;
  event.preventDefault();
  const visitIds = new FormData(form).getAll('visit');
  const message = form.querySelector('[role=alert]');
  if (!visitIds.length) { message.textContent = 'Select at least one visit.'; return; }
  const submit = form.querySelector('button[type=submit]');
  submit.disabled = true;
  message.textContent = '';
  try {
    const result = await api('/api/care/invoices',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({patientId:form.dataset.patient,visitIds})});
    patients = result.patients;
    state = result.state;
    careAppointments = result.schedule;
    render();
    if (page === 'Home Care' && selectedPatientId === form.dataset.patient) showRecord(result.invoice.id,'Invoices');
  } catch (error) {
    message.textContent = error.message;
  } finally { submit.disabled = false; }
});

function patientEditor(id) {
  const patient = patients.find(item=>item.id === id);
  const newClient = page === 'Clients' && !patient;
  const patientFields = '<div class="patient-form-grid">' +
    input(newClient ? 'Client name' : 'Patient name','name','text',patient?.name,'required maxlength="160"') +
    input('Phone (optional)','phone','tel',patient?.phone,'maxlength="48"') +
    input('Email (optional)','email','email',patient?.email,'maxlength="240"') +
    input('Age in years','age','number',patient?.age,'required min="0" max="130" step="1"') +
    '<label>Gender<select name="gender">' + ['Not specified','Female','Male','Other'].map(option=>
      '<option' + (option === patient?.gender ? ' selected' : '') + '>' + option + '</option>'
    ).join('') + '</select></label></div>' +
    '<label class="field-full">Primary condition<textarea name="primaryCondition" rows="3" maxlength="2000" placeholder="Diagnosis or ongoing clinical condition">' +
    escape(patient?.primary_condition || '') + '</textarea></label>';
  const initialVisit = patient || newClient ? '' : '<fieldset class="initial-visit"><legend>Initial home care visit</legend><p class="form-intro">Record the first clinical visit now. The patient profile and visit note will be created together.</p>' + grid(
    input('Visit date','visitDate','date',today(),'required max="' + today() + '"'),
    serviceSelect(),
    input('Service charges (' + escape(state.settings.currency) + ')','charges','number','','required min="0.01" step="0.01"'),
    input('Additional charges (' + escape(state.settings.currency) + ')','additional','number',0,'required min="0" step="0.01"')
  ) + '<label>Diagnosis / clinical details<textarea name="diagnosis" rows="3" maxlength="2000" placeholder="Clinical assessment for this visit"></textarea></label><label>Additional notes<textarea name="notes" rows="3" maxlength="2000" placeholder="Care notes, observations, or follow-up instructions"></textarea></label></fieldset>';
  const fields = patient || newClient ? patientFields : '<div class="intake-tabs" role="tablist" aria-label="Patient intake sections"><button type="button" role="tab" aria-selected="true" aria-controls="intake-patient" data-intake-tab="patient">Patient details</button><button type="button" role="tab" aria-selected="false" aria-controls="intake-visit" data-intake-tab="visit">Initial home care</button></div><section id="intake-patient" class="patient-intake-pane" role="tabpanel">' + patientFields + '</section><section id="intake-visit" class="patient-intake-pane" role="tabpanel" hidden>' + initialVisit + '</section>';
  openEditor(patient ? 'Edit patient' : newClient ? 'Add client' : 'Add patient & initial visit',fields,patient ? 'Save patient' : newClient ? 'Save client' : 'Save patient & visit',async data=>{
    const values = Object.fromEntries(data);
    if (!patient && !newClient) values.initialVisit = {date:data.get('visitDate'),service:data.get('service'),charges:Math.round(Number(data.get('charges')) * 100),additional:Math.round(Number(data.get('additional')) * 100),diagnosis:data.get('diagnosis'),notes:data.get('notes'),products:[]};
    const result = await api(patient ? '/api/patients/' + encodeURIComponent(patient.id) : '/api/patients',{
      method:patient ? 'PATCH' : 'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...values,age:Number(data.get('age'))})
    });
    patients = result.patients;
    if (result.state) state = result.state;
    if (result.schedule) { careAppointments = result.schedule; missedCare = careAppointments.filter(item=>item.status === 'missed').length; }
    selectedPatientId = result.patient.id;
    if (!patient && page !== 'Clients') page = 'Home Care';
    render();
  });
  if (!patient && !newClient) {
    $('#fields').addEventListener('click',event=>{
      const tab = event.target.closest('[data-intake-tab]');
      if (!tab) return;
      const visit = tab.dataset.intakeTab === 'visit';
      for (const button of document.querySelectorAll('[data-intake-tab]')) button.setAttribute('aria-selected',String(button === tab));
      $('#intake-patient').hidden = visit;
      $('#intake-visit').hidden = !visit;
    });
  }
}
function careEditor(patientId,appointmentId = '') {
  const patient = patients.find(item=>item.id === patientId);
  if (!patient) return patientEditor();
  const appointment = careAppointments.find(item=>item.id === appointmentId);
  const repeat = appointment?.recurrence || 0;
  const currency = state.settings.currency;
  const available = state.products.filter(product=>product.qty > 0 && product.assetType !== 'Rental' && (!product.expiry || product.expiry >= today()));
  const options = available.map(product=>'<option value="' + escape(product.id) + '">' + escape(product.name) + ' · ' + escape(product.batch || product.sku) + ' (' + product.qty + ' available)</option>').join('');
  openEditor('Log new home care visit',grid(
    input('Visit date','date','date',appointment?.date || today(),'required max="' + today() + '"'),
    serviceSelect(appointment?.service),
    input('Service charges (' + escape(currency) + ')','charges','number','','required min="0" step="0.01"'),
    input('Additional charges (' + escape(currency) + ')','additional','number',0,'required min="0" step="0.01"')
  ) + '<label>Diagnosis / clinical details<textarea name="diagnosis" rows="3" maxlength="2000"></textarea></label><label>Additional notes<textarea name="notes" rows="3" maxlength="2000"></textarea></label>' +
    '<fieldset><legend>Products used</legend><div id="care-products"></div>' + (options ? button('Add product used','add-care-product') + button('Scan product','scan-care') : '<p class="empty">No sellable stock is available.</p>') + '</fieldset><fieldset><legend>Schedule next visit</legend>' + grid(
      input('Next date','nextDate','date',repeat ? offsetDay(today(),repeat) : '',''),
      input('Next time','nextTime','time',repeat ? appointment.time : '',''),
      repeatOptions(repeat)
    ) + '</fieldset><p class="form-total">Visit total <strong id="care-total">' + money(0,currency) + '</strong></p>',
  repeat ? 'Save & schedule next' : 'Save visit',async data=>{
    const products = [...document.querySelectorAll('#care-products .line')].map(row=>({id:row.querySelector('[name=care-product]').value,qty:Number(row.querySelector('[name=care-qty]').value)}));
    const result = await api('/api/care',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...Object.fromEntries(data),patientId,appointmentId,charges:Math.round(Number(data.get('charges'))*100),additional:Math.round(Number(data.get('additional'))*100),products})});
    patients = result.patients; state = result.state; careAppointments = result.schedule;
    missedCare = careAppointments.filter(item=>item.status === 'missed').length;
    page = 'Home Care';
    if (data.get('nextDate')) {
      careDay = data.get('nextDate'); careView = 'calendar'; selectedPatientId = '';
    } else selectedPatientId = patientId;
    render();
  });
  $('[name=nextDate]').addEventListener('input',event=>{
    $('#submit').textContent = event.target.value ? 'Save & schedule next' : 'Save visit';
  });
  window.careProductOptions = options;
  updateCareTotal();
}

function addCareProduct(productId = '') {
  const row = document.createElement('div'); row.className = 'line';
  row.innerHTML = '<label>Product<select name="care-product" required><option value="">Select a product</option>' + window.careProductOptions + '</select></label>' + input('Quantity','care-qty','number',1,'required min="1" step="1"') + button('Remove','remove-care-product');
  $('#care-products').append(row);
  if (productId) row.querySelector('[name=care-product]').value = productId;
  updateCareTotal();
}
function updateCareTotal() { const service = Number($('[name=charges]')?.value || 0), extra = Number($('[name=additional]')?.value || 0); const stock = [...document.querySelectorAll('#care-products .line')].reduce((sum,row)=>{const product=state.products.find(item=>item.id===row.querySelector('[name=care-product]')?.value);return sum+(product ? product.price*Number(row.querySelector('[name=care-qty]').value||0)/100 : 0);},0); const target=$('#care-total'); if(target) target.textContent=money(Math.round((service+extra+stock)*100)); }

function registerMenu(label, actions) {
  return `<details class="register-menu"><summary aria-label="${escape(label)}"><span aria-hidden="true">⋮</span></summary><div class="register-menu-options">${actions}</div></details>`;
}

const categoryNames = ['Uncategorized','Equipment','Consumable','Dressing','Orthopedic','Wound care','Prosthetics','Diagnostics','Orthopaedics','Prosthetic component'];

// A serial-numbered item is a single unit, so it only needs attention once it has gone.
const isLow = product => product.assetType !== 'Rental' && (product.serial ? product.qty === 0 : product.qty <= (product.reorder ?? 5));

function inventoryResults() {
  if (inventoryStatus === 'rentals') {
    const rentals = (state.rentals || []).filter(r=>!r.returned &&
      [r.name,r.serial,r.renter].some(value=>value.toLowerCase().includes(inventoryFilter.trim().toLowerCase())));
    return panel('Active rentals',table(['Equipment','Serial','With','Due','Daily rate',''],rentals.map(r=>[
      escape(r.name),escape(r.serial),escape(r.renter),shortDate(r.due),money(r.rate),button('Record return','rental-return',r.id)
    ]),'No active rentals match.'));
  }
  return stockRegister(matchStock(state.products));
}

function inventoryRow(product) {
  const expiring = product.expiry && product.expiry <= offsetDay(today(),30);
  const tracking = [product.batch && 'Batch ' + escape(product.batch), product.expiry && `<span${expiring ? ' class="soon"' : ''}>${product.expiry < today() ? 'Expired' : 'Expires'} ${shortDate(product.expiry)}</span>`,
    product.serial && 'Serial ' + escape(product.serial), product.maintenance && 'Service due ' + shortDate(product.maintenance)].filter(Boolean);
  const rental = product.assetType === 'Rental';
  const level = product.qty === 0 ? 'out' : isLow(product) ? 'low' : 'healthy';
  const stockLabel = rental ? (product.qty ? 'For rent' : 'On rental') : {out:'Out of stock',low:'Low stock',healthy:'In stock'}[level];
  const actions = (rental && product.qty ? button('Start rental','rental-start',product.id) : '') + button('Receive stock','receive',product.id) +
    button('Edit product','product',product.id) + button('Stock receipts','receipts',product.id) +
    (product.serial ? '' : button('Add variant','variant',product.id)) + button('Delete product','delete-product',product.id);
  const image = product.imageId ? `<img src="/api/product-images/${encodeURIComponent(product.imageId)}" alt="" loading="lazy">` : '';
  const tone = rental ? (product.qty ? 'positive' : 'neutral') : {out:'unpaid',low:'partial',healthy:'positive'}[level];
  return `<li class="list-row" data-variant="${escape(product.variant || '')}">
    ${cell('Product',image + '<span><strong>' + escape(product.name) + (product.variant ? ', ' + escape(product.variant) : '') + '</strong><small>' + escape(product.sku) + '</small></span>','main')}
    ${cell('Category',escape(product.category || 'Uncategorized'),'category')}${cell('Tracking',tracking.join('<br>') || '–','tracking')}
    ${cell('In stock',product.qty + ' ' + escape(product.unit),'qty')}${cell('Status',`<span class="status status-${tone}">${stockLabel}</span>`,'state')}
    ${cell('Price',money(product.price) + (rental ? '<small>per day</small>' : ''),'num total')}
    ${registerMenu('Actions for ' + product.name + (product.variant ? ' ' + product.variant : ''),actions)}</li>`;
}

function stockRegister(products) {
  if (!products.length) return `<p class="blank">${inventoryFilter.trim() || inventoryStatus !== 'all' ? 'No products match.' : 'Add a product or import your stock list to get started.'}</p>`;
  const groups = new Map();
  for (const product of products) {
    const key = product.variant ? (product.category || '') + '|' + product.name.toLowerCase() : product.id;
    const items = groups.get(key) || [];
    items.push(product);
    groups.set(key,items);
  }
  return `<div class="list list-stock">${listHead(['Product','Category','Batch and expiry','In stock','Status','Price',''])}<ul aria-label="Products">${[...groups.values()].map(items=>{
    if (items.length === 1) return inventoryRow(items[0]);
    const variants = [...new Set(items.map(item=>item.variant))];
    return `<li class="variant-group"><div class="heading"><strong>${escape(items[0].name)}</strong>
      <label>Variant<select data-variant-picker><option value="">All variants</option>${variants.map(variant=>`<option>${escape(variant)}</option>`).join('')}</select></label></div>
      <ul>${items.map(inventoryRow).join('')}</ul></li>`;
  }).join('')}</ul></div>`;
}

function matchStock(products) {
  const query = inventoryFilter.trim().toLowerCase();
  const date = today();
  return products.filter(product => {
    if (inventoryStatus === 'low' && !isLow(product)) return false;
    if (inventoryStatus === 'expiry' && (!product.qty || !product.expiry || product.expiry > offsetDay(date,30))) return false;
    return [product.name,product.sku,product.batch,product.variant,product.category,product.serial,product.barcode]
      .some(value => (value || '').toLowerCase().includes(query));
  });
}
document.addEventListener('change',event=>{
  const select = event.target.closest('[data-variant-picker]');
  if (!select) return;
  for (const row of select.closest('.variant-group').querySelectorAll('[data-variant]')) {
    row.hidden = Boolean(select.value && row.dataset.variant !== select.value);
  }
});

function serviceSelect(selected = '') {
  const services = ['Initial assessment','Wound dressing','VAC therapy / dressing change','VAC machine management','Post-operative care','Pressure ulcer care','Prosthetic care','General nursing visit','Other clinical service'];
  return '<label>Service provided<select name="service" required><option value=""' + (selected ? '' : ' selected') + ' disabled>Select a service</option>' + services.map(service=>'<option value="' + escape(service) + '"' + (service === selected ? ' selected' : '') + '>' + escape(service) + '</option>').join('') + '</select></label>';
}
function input(label, name, type = 'text', value = '', rules = 'required') {
  return `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}" ${rules}></label>`;
}
const priceRules = 'required min="0" max="100000000" step="0.01"';
const qtyRules = 'required min="0" max="100000000" step="1"';
const grid = (...fields) => `<div class="grid">${fields.join('')}</div>`;
const requiredText = (data, field, label) => {
  const value = data.get(field).trim();
  if (!value) throw Error('Enter ' + label + '.');
  return value;
};

function openEditor(title, fields, label, handler, danger = false) {
  $('#submit').className = danger ? 'danger' : 'primary';
  $('#dialogTitle').textContent = title;
  $('#fields').innerHTML = fields;
  $('#submit').textContent = label;
  $('#submit').disabled = false;
  $('#error').textContent = '';
  submitForm = handler;
  $('#editor').showModal();
}

const confirmDelete = (title, message, handler) =>
  openEditor(title,'<p>' + message + ' This cannot be undone.</p>',title,handler,true);

function setCount(selector, count, meaning) {
  for (const badge of document.querySelectorAll(selector)) {
    badge.hidden = !count;
    badge.textContent = count || '';
    badge.setAttribute('aria-label',count + ' ' + meaning);
  }
}

function exportCsv(kind) {
  const amount = cents => (cents / 100).toFixed(2);
  const documents = docs => [...docs].reverse().map(d=>[d.id,d.date,d.customer,recordStatus(d),d.currency || state.settings.currency,amount(total(d)),
    ...(kind === 'Invoices' ? [amount(receivedTotal(d)),amount(balance(d)),d.etimsReference || ''] : [d.invoice || ''])]);
  const [heads,rows] = {
    Inventory:()=>[['name','sku','category','variant','unit','quantity','price','batch','expiry','serial','reorder','barcode'],
      state.products.map(p=>[p.name,p.sku,p.category,p.variant,p.unit,p.qty,amount(p.price),p.batch,p.expiry,p.serial,p.reorder ?? 5,p.barcode])],
    Quotations:()=>[['number','date','customer','status','currency','total','invoice'],documents(state.quotes)],
    Invoices:()=>[['number','date','customer','status','currency','total','received','balance','etims_reference'],documents(state.sales)],
    Receipts:()=>[['date','customer','invoice','method','reference','currency','amount'],
      receiptRows().map(({doc,payment,date})=>[date,doc.customer,doc.id,payment.mode,payment.reference,doc.currency || state.settings.currency,amount(payment.amount)])]
  }[kind]();
  if (!rows.length) return notify('There is nothing to export yet.');
  // A leading apostrophe stops spreadsheets from running text as a formula.
  const field = value => '"' + String(value ?? '').replace(/^(?=[=+@\t\r]|-(?!\d+(\.\d+)?$))/,"'").replace(/"/g,'""') + '"';
  const csv = '\ufeff' + [heads,...rows].map(row=>row.map(field).join(',')).join('\r\n');
  downloadFile(new File([csv],'medistra-' + kind.toLowerCase() + '-' + today() + '.csv',{type:'text/csv'}));
}

function productEditor(id, variantOf = '') {
  const p = state.products.find(item=>item.id === (id || variantOf)) || {};
  const select = (label,name,options,value) => `<label>${label}<select name="${name}" aria-label="${label}">${options.map(option=>
    `<option${option === value ? ' selected' : ''}>${escape(option)}</option>`).join('')}</select></label>`;
  openEditor(id ? 'Edit product' : variantOf ? 'Add variant' : 'Add product',
    '<fieldset><legend>Product</legend>' + grid(input('Product name','name','text',p.name),
      select('Category','category',categoryNames.filter(name=>name !== 'Orthopedic' || p.category === name),p.category || 'Uncategorized'),
      input('Product code / SKU','sku','text',variantOf ? '' : p.sku),
      input('Variant / size','variant','text',variantOf ? '' : p.variant,variantOf ? 'required' : ''),
      input('Unit of measure','unit','text',p.unit || 'Box','required list="stock-units"'),
      input('Barcode or QR value','barcode','text',variantOf ? '' : p.barcode,'')
    ) + '<datalist id="stock-units"><option>Box</option><option>Roll</option><option>Piece</option><option>Machine</option></datalist></fieldset>' +
    '<fieldset><legend>Product image</legend><p class="empty">PNG, JPEG or WebP, up to 5 MB.</p>' +
    '<label>Image<input name="product-image" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
    (p.imageId ? `<img class="product-image-preview" src="/api/product-images/${encodeURIComponent(p.imageId)}" alt="Current product image">` : '') +
    '<p class="empty">A product with an image is shown on the public website. Without one it stays internal.</p></fieldset>' +
    '<fieldset><legend>Website description</legend><label>Description for website visitors (optional)<textarea name="description" maxlength="1000" rows="4" placeholder="What it is and what it is used for">' + escape(p.description || '') + '</textarea></label></fieldset>' +
    '<fieldset><legend>Stock tracking</legend>' + grid(
      id ? '' : input('Opening quantity','qty','number',0,qtyRules),
      input('Reorder level','reorder','number',p.reorder ?? 5,qtyRules),
      input('Batch number','batch','text',variantOf ? '' : p.batch,''),
      input('Expiry date','expiry','date',variantOf ? '' : p.expiry,'')
    ) + '<div id="equipment-fields">' + grid(
      input('Serial number','serial','text',p.serial,''),
      select('Asset type','assetType',['Sale','Rental'],p.assetType || 'Sale'),
      input('Maintenance due','maintenance','date',p.maintenance,'')
    ) + '</div></fieldset><fieldset><legend>Pricing</legend>' + grid(
      input('Cost price','cost','number',(p.cost ?? 0)/100,priceRules),
      input('Selling price or daily rental rate','price','number',p.price == null ? '' : p.price/100,priceRules)
    ) + '</fieldset>', 'Save product',async data=>{
      const file = data.get('product-image');
      const values = Object.fromEntries(data);
      delete values['product-image'];
      let imageId = p.imageId || '';
      if (file?.size) {
        if (file.size > 5 * 1024 * 1024) throw Error('Choose an image up to 5 MB.');
        const uploaded = await api('/api/product-images',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:file.name,type:file.type,data:await readFileBase64(file)})});
        imageId = uploaded.id;
      }
      return change({type:'product',product:{
        ...values,id,imageId,qty:Number(data.get('qty')),reorder:Number(data.get('reorder')),
        cost:Math.round(Number(data.get('cost'))*100),price:Math.round(Number(data.get('price'))*100)
      }});
    });
  function applyCategory() {
    const category = $('[name=category]').value;
    const equipment = category === 'Equipment';
    $('#equipment-fields').hidden = !equipment;
    $('[name=serial]').required = equipment;
    const tracksBatch = ['Consumable','Dressing'].includes(category);
    for(const name of ['batch','expiry']) $('[name='+name+']').required = tracksBatch;
  }
  $('[name=category]').addEventListener('change',applyCategory);
  applyCategory();
}

function receiveEditor(id) {
  const product = state.products.find(item => item.id === id);
  if (!product) return;
  const tracked = ['Consumable','Dressing'].includes(product.category);
  openEditor('Receive stock', '<p><strong>' + escape(product.name) + '</strong> · ' + product.qty + ' on hand</p>' + grid(
    input('Quantity received','qty','number',1,'required min="1" max="100000000" step="1"'),
    product.serial ? '' : input('Batch number','batch','text',product.batch,tracked?'required':''),
    product.serial ? '' : input('Expiry date','expiry','date',product.expiry,tracked?'required':'')
  ),'Receive stock', data => change({type:'receive',...Object.fromEntries(data),id,qty:Number(data.get('qty'))}));
}

function receiptsEditor(id) {
  const product = state.products.find(item=>item.id === id);
  openEditor('Stock receipts',table(['Date','Batch','Expiry','Quantity'],(state.receipts || []).filter(receipt=>receipt.sku === product.sku).slice().reverse().map(r=>[
     shortDate(r.date),escape(r.batch || '—'),r.expiry ? shortDate(r.expiry) : '—',r.qty
  ]),'No receipts logged for this SKU.'),'Done',()=>{});
}

function rentalEditor(id, returning = false) {
  if (returning) {
    openEditor('Record return','<p>Confirm that the machine is back in stock.</p>','Record return',()=>change({type:'rental-return',id}));
    return;
  }
  openEditor('Start rental',grid(input('Patient or renter','renter'),input('Return due','due','date',today())),
    'Start rental',data=>change({type:'rental-start',id,...Object.fromEntries(data)}));
}

function scanInventory(care) {
  const dialog = $('#inventory-scan');
  const control = $('#scan-code');
  const message = $('#scan-message');
  const video = $('#scan-video');
  control.value = '';
  message.textContent = '';
  video.hidden = true;
  dialog.showModal();
  function selected(value) {
    const code = value.trim().toLowerCase();
    if (!code) return;
    const matches = state.products.filter(p=>[p.barcode,p.sku,p.serial].some(field=>(field || '').toLowerCase() === code));
    const match = matches.filter(p=>p.assetType !== 'Rental' && p.qty > 0 && (!p.expiry || p.expiry >= today()))
      .sort((a,b)=>(a.expiry || '9999').localeCompare(b.expiry || '9999'))[0];
    if (!matches.length || (care && !match)) {
      message.textContent = care ? 'No sellable stock matches that code.' : 'No product matches that code.';
      return;
    }
    dialog.close();
    if (care) addCareProduct(match.id);
    else {inventoryStatus = 'all'; inventoryFilter = value.trim(); render();}
  }
  $('#scan-form').onsubmit = event=>{event.preventDefault();selected(control.value);};
  $('#scan-camera').onclick = async()=>{
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
      message.textContent = 'Camera scanning is unavailable in this browser. Enter the code below.'; return;
    }
    const startButton = $('#scan-camera');
    startButton.disabled = true;
    let stream;
    try {
      const detector = new BarcodeDetector();
      stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (!dialog.open) return;
      scanStream = stream;
      video.srcObject = stream; video.hidden = false; await video.play();
      while (dialog.open && scanStream === stream) {
        const codes = await detector.detect(video);
        if (codes[0]?.rawValue) {selected(codes[0].rawValue); break;}
        await new Promise(resolve=>setTimeout(resolve,180));
      }
    } catch {
      if (dialog.open) message.textContent = 'Camera unavailable. Enter the code below.';
    } finally {
      stream?.getTracks().forEach(track=>track.stop());
      if (scanStream === stream) scanStream = undefined;
      startButton.disabled = false;
      video.hidden = true;
    }
  };
}
$('#scan-close').addEventListener('click',()=>$('#inventory-scan').close());
$('#inventory-scan').addEventListener('close',()=>{
  scanStream?.getTracks().forEach(track=>track.stop());
  scanStream = undefined;
  $('#scan-video').srcObject = null;
});

function addLine() {
  const groups = new Map();
  for (const p of state.products.filter(item=>item.assetType !== 'Rental')) {
    const key = JSON.stringify([p.sku.toLowerCase(),p.unit.toLowerCase(),p.serial || '']);
    const group = groups.get(key) || {product:p,qty:0};
    if (!p.expiry || p.expiry >= today()) group.qty += p.qty;
    groups.set(key,group);
  }
  const catalogue = [...groups.values()].sort((a,b)=>
    String(a.product.category || 'Other').localeCompare(String(b.product.category || 'Other')) ||
    a.product.name.localeCompare(b.product.name) || String(a.product.variant || '').localeCompare(String(b.product.variant || ''))
  );
  const categories = new Map();
  for (const item of catalogue) {
    const category = item.product.category || 'Other products';
    if (!categories.has(category)) categories.set(category,[]);
    categories.get(category).push(item);
  }
  const options = [...categories].map(([category,items]) => '<optgroup label="' + escape(category) + '">' + items.map(({product:p,qty}) =>
    `<option value="${escape(p.id)}">${escape(p.name)}${p.variant ? ' · ' + escape(p.variant) : ''} · ${escape(p.sku)} · ${escape(p.unit)} (${qty} available)</option>`
  ).join('') + '</optgroup>').join('');
  const row = document.createElement('div');
  row.className = 'line';
  row.innerHTML = `<label>Product<select name="product" required><option value="">Select a product</option>${options}</select></label>` +
    input('Quantity','qty','number',1,'required min="1" max="1000000" step="1"') +
    input('Unit price','price','number','',priceRules) + button('Remove','remove-line');
  row.querySelector('select').addEventListener('change', event => {
    const p = state.products.find(item => item.id === event.target.value);
    row.querySelector('[name=price]').value = p ? p.price / 100 : '';
    updateTotal();
  });
  $('#lines').append(row);
}

function updateTotal() {
  const rows = [...document.querySelectorAll('#lines .line')];
  const cents = rows.reduce((sum, row) => sum + Number(row.querySelector('[name=qty]').value) *
    Math.round(Number(row.querySelector('[name=price]').value) * 100), 0);
  $('#draft-total').textContent = money(cents);
}

function documentEditor(isQuote, customerDetails = {}) {
  if (!state.products.length) {
    productEditor('');
    $('#error').textContent = 'Add a product before creating a quotation or sale.';
    return;
  }
  const {currency} = state.settings;
  const customers = new Map([...state.quotes, ...state.sales].map(document => [document.customer, document.address]));
  openEditor(isQuote ? 'New quotation' : 'Record sale',
    grid(input('Customer / organization','customer','text',customerDetails.organization || customerDetails.name,'required list="saved-customers"'),input('Customer address (optional)','address','text','',''),
      input('Customer phone (optional)','customerPhone','tel',customerDetails.phone,'maxlength="240"'),
      input('Customer email (optional)','customerEmail','email',customerDetails.email,'maxlength="240"')) +
    '<datalist id="saved-customers">' + [...customers.keys()].sort().map(customer => '<option value="' + escape(customer) + '"></option>').join('') + '</datalist>' +
    '<div id="lines"></div>' + button('Add another product','add-line') + '<p class="form-total">Total <strong id="draft-total"></strong></p>',
    isQuote ? 'Save quotation' : 'Confirm sale', data => {
      const ids = data.getAll('product');
      const quantities = data.getAll('qty');
      const prices = data.getAll('price');
      const customer = requiredText(data,'customer','a customer name');
      if (!ids.length) throw Error('Add at least one product.');
      const lines = ids.map((product,index) => ({
        product,qty:Number(quantities[index]),price:Math.round(Number(prices[index]) * 100)
      }));
      return change({type:isQuote ? 'quote' : 'sale',currency,customer,address:data.get('address'),customerPhone:data.get('customerPhone'),customerEmail:data.get('customerEmail'),lines});
    });
  $('[name=customer]').addEventListener('change', event => {
    const address = $('[name=address]');
    if (!address.value && customers.has(event.target.value)) address.value = customers.get(event.target.value);
  });
  addLine();
  updateTotal();
}

function convert(id) {
  const quote = state.quotes.find(d => d.id === id);
  openEditor('Convert ' + id, `<p>Confirm the sale to ${escape(quote.customer)} for <strong>${money(total(quote), quote.currency)}</strong>. This deducts the quantities from stock and generates a numbered invoice.</p>`, 'Confirm sale', () =>
    change({type:'convert',id}));
}

function invoicePaymentDetails(billing, id, instructions) {
  const details = [];
  if (billing.mpesaType) details.push([
    'M-Pesa ' + billing.mpesaType,
    ['Number ' + billing.mpesaNumber, ...(billing.mpesaType === 'Paybill' ? ['Account ' + (billing.mpesaAccount || id)] : [])]
  ]);
  if (billing.bankAccountNumber) details.push(['Bank transfer',[
    billing.bankName, billing.bankAccountName, 'Account ' + billing.bankAccountNumber,
    billing.bankBranch && 'Branch ' + billing.bankBranch
  ]]);
  if (!details.length && !instructions) return '';
  return '<section class="invoice-payment"><h2>How to pay</h2><div class="invoice-payment-grid">' +
    details.map(([label,lines])=>'<div><strong>' + escape(label) + '</strong><div>' +
      lines.filter(Boolean).map(escape).join('<br>') + '</div></div>').join('') +
    '</div>' + (instructions ? '<p>' + escape(instructions) + '</p>' : '') + '</section>';
}

const invoiceContactIcons = {
  Location:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  Phone:'<path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2a13 13 0 0 1-7-7l2-2Z"/>',
  Email:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 7 9-7"/>'
};
function invoiceContacts(details) {
  return details.filter(([,value])=>value).map(([label,value])=>
    `<div class="invoice-contact-line"><svg viewBox="0 0 24 24" aria-hidden="true">${invoiceContactIcons[label]}</svg><span><span class="visually-hidden">${label}: </span>${escape(value)}</span></div>`
  ).join('');
}

async function printDocument(id) {
  const d = [...state.quotes, ...state.sales].find(item => item.id === id);
  if (!d) return;
  const billing = d.billing || state.settings.billing || {};
  const isQuote = id.startsWith('Q-');
  const title = isQuote ? 'Quotation' : 'Invoice';
  const defaults = !d.business || ['Medstock','Stockfolio','Medistra Therapeutics',state.settings.business].includes(d.business) ? state.settings : {};
  const issuer = defaults.business || d.business;
  const contact = invoiceContacts([['Location',d.businessAddress || defaults.businessAddress],['Phone',d.businessPhone || defaults.businessPhone],['Email',d.businessEmail || defaults.businessEmail]]);
  const customerContact = invoiceContacts([['Location',d.address],['Phone',d.customerPhone],['Email',d.customerEmail]]);
  const payments = d.payments || [];
  const status = paymentStatus(d);
  const download = $('#preview-download');
  download.hidden = false;
  $('#preview-whatsapp').hidden = !isQuote;
  $('#preview-whatsapp').dataset.id = id;
  download.dataset.id = id;
  $('#preview-error').textContent = '';
  $('#paper').innerHTML = `<div class="invoice-heading"><div class="invoice-supplier"><div class="brand invoice-brand">${medistraMark} ${escape(issuer)}</div><div class="invoice-contact">${contact}</div>${billing.kraPin ? '<div class="invoice-contact">KRA PIN ' + escape(billing.kraPin) + '</div>' : ''}</div>
    <div class="invoice-document"><h1>${title}</h1><strong class="invoice-number">${escape(id)}</strong><div class="invoice-document-meta"><span>Issue date <b>${shortDate(d.date)}</b></span>${isQuote ? '' : '<span>Status ' + statusPill(status) + '</span>'}</div></div></div>
    <div class="invoice-billed"><small>${isQuote ? 'Prepared for' : 'Billed to'}</small><strong>${escape(d.customer)}</strong><div class="invoice-contact">${customerContact}</div></div>` +
    table(['Description','SKU and batch','Qty','Rate','Amount'], d.lines.flatMap((line,index) => [
      ...(line.visitDate && line.visitId !== d.lines[index-1]?.visitId ? [[
        '<strong>Visit · ' + shortDate(line.visitDate) + '</strong>','','','',''
      ]] : []),[
      '<strong>' + escape(line.name) + '</strong><small class="row-note">' + escape(line.unit) + '</small>',
      escape(line.sku) + (line.batch || line.serial ? ' / ' + escape(line.batch || line.serial) : ''),line.qty,
      money(line.price,d.currency),money(line.qty * line.price,d.currency)
    ]]),'') + `<dl class="invoice-totals"><dt>${title} total</dt><dd>${money(total(d),d.currency)}</dd>
    ${isQuote ? '' : '<dt>Amount received</dt><dd>' + money(receivedTotal(d),d.currency) + '</dd><dt>Balance due</dt><dd>' + money(balance(d),d.currency) + '</dd>'}</dl>` +
    (payments.length ? '<h2>Payments received</h2>' + table(['Date','Method','Reference','Amount'],payments.map(p=>[
      p.date ? shortDate(String(p.date).slice(0,10)) : '–',escape(p.mode),escape(p.reference || '—'),money(p.amount,d.currency)]),'') : '') +
    (!isQuote && balance(d) > 0 ? invoicePaymentDetails(billing,id,d.paymentInstructions) : '');
  $('#document-preview').showModal();
  previewPdf = null;
  if (!isQuote) return;
  const share = $('#preview-whatsapp');
  const shareStatus = $('#preview-error');
  share.disabled = true;
  const pending = {id};
  previewPdf = pending;
  fetchDocumentPdf(id).then(file => {
    if (previewPdf !== pending) return;
    pending.file = file;
    share.disabled = false;
    if (!shareStatus.textContent && navigator.canShare?.({files:[file]})) shareStatus.textContent = 'Choose WhatsApp and select the client in your phone’s share menu.';
  }).catch(() => {
    if (previewPdf === pending && !shareStatus.textContent) shareStatus.textContent = 'The PDF could not be prepared for sharing. Use Download PDF to retry, then attach it in WhatsApp.';
  });
}

async function loadCompanyLogo(slot,id,business) {
  const response = await fetch('/api/files/' + encodeURIComponent(id),{headers:sessionHeaders()});
  if (!response.ok) throw Error('Could not load the company logo.');
  const file = await response.blob();
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.className = 'company-document-logo';
    image.alt = business + ' logo';
    image.src = url;
    await image.decode();
    if (slot.isConnected) {
      // Retain a decoded copy in the document so browser printing needs no further request.
      const canvas = document.createElement('canvas');
      const scale = Math.min(1,600 / Math.max(image.naturalWidth,image.naturalHeight));
      canvas.width = Math.max(1,Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1,Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      image.src = canvas.toDataURL('image/png');
      await image.decode();
      if (slot.isConnected) slot.append(image);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readFileBase64(file) {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

function settingsEditor() {
  const s = state.settings;
  openEditor('Invoice preferences', grid(
    input('Currency (ISO code)','currency','text',s.currency,'required pattern="[A-Za-z]{3}" maxlength="3"'),
    input('Invoice payment instructions','paymentInstructions','text',s.paymentInstructions,'maxlength="240"')
  ), 'Save settings', data => change({type:'settings',...s.billing,...Object.fromEntries(data)}));
}

function billingEditor() {
  const s = state.settings;
  const b = s.billing || {};
  openEditor('Payments & tax',
    '<fieldset><legend>M-Pesa</legend>' + grid(
      '<label>Payment option<select name="mpesaType"><option value="">Disabled</option>' +
        ['Paybill','Till'].map(type=>'<option' + (b.mpesaType === type ? ' selected' : '') + '>' + type + '</option>').join('') + '</select></label>',
      input('Paybill or Till number','mpesaNumber','text',b.mpesaNumber,'inputmode="numeric"'),
      input('Paybill account reference','mpesaAccount','text',b.mpesaAccount,'placeholder="Defaults to invoice number"')
    ) + '</fieldset><fieldset><legend>Bank transfer</legend>' + grid(
      input('Bank name','bankName','text',b.bankName,''),
      input('Account name','bankAccountName','text',b.bankAccountName,''),
      input('Account number','bankAccountNumber','text',b.bankAccountNumber,''),
      input('Branch (optional)','bankBranch','text',b.bankBranch,'')
    ) + '</fieldset><fieldset><legend>KRA eTIMS</legend>' + grid(
      input('Business KRA PIN (optional)','kraPin','text',b.kraPin,'maxlength="11"')
    ) + '<p class="empty">Issue the tax invoice in eTIMS, then record its reference on the matching invoice here.</p></fieldset>',
    'Save payments & tax', data => change({type:'settings',...s,...Object.fromEntries(data)}));
}

function etimsEditor(id) {
  const invoice = state.sales.find(item=>item.id === id);
  openEditor('eTIMS invoice reference',
    '<p>Enter the reference from the tax invoice issued in KRA eTIMS for ' + escape(id) + '.</p>' +
    input('eTIMS reference','reference','text',invoice.etimsReference,'maxlength="240"'),
    'Save reference',data=>change({type:'etims-reference',id,reference:data.get('reference')}));
}

function paymentEditor(id) {
  const invoice = state.sales.find(item=>item.id === id);
  openEditor('Record payment', '<p>Balance due <strong>' + money(balance(invoice),invoice.currency) + '</strong></p>' + grid(
    input('Amount received','amount','number',balance(invoice)/100,`required min="0" max="${balance(invoice)/100}" step="0.01"`),
    '<label>Payment method<select name="mode" required><option value="">Choose a method</option>' +
      paymentModes.map(mode=>'<option>' + mode + '</option>').join('') + '</select></label>',
    input('Transaction reference (optional)','reference','text','','maxlength="240"')
  ), 'Save payment', data => change({type:'payment',id,amount:Math.round(Number(data.get('amount'))*100),mode:data.get('mode'),reference:data.get('reference')}));
}

function fileEditor() {
  openEditor('Upload business file','<p>PDF, PNG, JPEG, CSV or XLSX. Up to 5 MB per file.</p>' +
    '<label>File<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx" required></label>','Upload file',async data => {
    const file = data.get('file');
    if (!file.size || file.size > 5 * 1024 * 1024) throw Error('Choose a file up to 5 MB.');
    const encoded = await readFileBase64(file);
    files = await api('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:file.name,data:encoded})});
    render();
  });
}

$('#record-close').addEventListener('click',()=>$('#record-detail').close());
$('#preview-close').addEventListener('click',()=>$('#document-preview').close());
let previewPdf;

async function fetchDocumentPdf(id) {
  const response = await fetch('/api/invoices/' + encodeURIComponent(id) + '/pdf',{headers:sessionHeaders()});
  if (!response.ok) throw Error(response.status === 401 ? 'Sign in again to download this document.' : 'Could not download the document. Please try again.');
  return new File([await response.blob()], 'Medistra-' + id + '.pdf', {type:'application/pdf'});
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

$('#preview-download').addEventListener('click',async event=>{
  const control = event.currentTarget;
  const {id} = control.dataset;
  control.disabled = true;
  $('#preview-error').textContent = '';
  try {
    downloadFile(await fetchDocumentPdf(id));
  } catch (error) {
    $('#preview-error').textContent = error.message;
  } finally {
    control.disabled = false;
  }
});

$('#preview-whatsapp').addEventListener('click',async event=>{
  const control = event.currentTarget;
  const quote = state.quotes.find(item=>item.id === control.dataset.id);
  const file = previewPdf?.file;
  if (!quote || previewPdf?.id !== quote.id || !file) return;
  const status = $('#preview-error');
  const shareData = {files:[file]};
  if (navigator.share && navigator.canShare?.(shareData)) {
    try {
      status.textContent = '';
      await navigator.share(shareData);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  const phone = whatsappPhone(quote.customerPhone);
  const message = 'Hello, please find your Medistra Therapeutics quotation ' + quote.id + ' attached.';
  downloadFile(file);
  status.innerHTML = `PDF downloaded. <a href="${escape(whatsappLink(phone,message))}" target="_blank" rel="noopener noreferrer">Open WhatsApp</a>, then attach ${escape(file.name)} and send it.`;
});
$('#preview-print').addEventListener('click',()=>window.print());

$('#close').addEventListener('click', () => $('#editor').close());
$('#cancel').addEventListener('click', () => $('#editor').close());
$('#form').addEventListener('input', () => { if ($('#draft-total')) updateTotal(); if ($('#care-total')) updateCareTotal(); });
$('#form').addEventListener('submit', async event => {
  event.preventDefault();
  $('#submit').disabled = true;
  $('#error').textContent = '';
  try {
    await submitForm(new FormData(event.currentTarget));
    $('#editor').close();
  } catch (error) {
    $('#error').textContent = error.message;
  } finally {
    $('#submit').disabled = false;
  }
});

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || !state) return;
  const {page: selected, view, action, id} = target.dataset;
  if (view) {
    if (view === page) return;
    page = view;
    render('page');
    $(`[data-view="${view}"]`).focus();
    return;
  }
  if (selected) {
    workspaceMenu.close();
    // A workspace destination can contain subtabs.  The sidebar must still
    // take the user to its default view when they are currently on a sibling.
    const destination = selected === 'Payments' ? 'Invoices' : selected;
    const careDestination = destination === 'Clients' || destination === 'Home Care';
    if (page === destination && !careDestination) return;
    if (careDestination) {
      careFilter = 'All';
      patientPage = 0;
      careSearch = '';
      selectedPatientId = '';
      if (destination === 'Home Care') careView = 'list';
    }
    page = destination;
    if (careDestination) loadCare();
    else render('page');
    window.scrollTo(0,0);
    $('#title').focus({preventScroll:true});
    if (page === 'Overview') loadCareSummary();
    if (page === 'Overview' || page === 'Enquiries') loadEnquiries();
    if (page === 'Files') api('/api/files').then(result=>{files=result;if(page==='Files') render();}).catch(error=>notify(error.message,true));
    return;
  }
  const actions = {
    'care-retry': () => loadCare(),
    'care-edit': () => patientEditor(),
    'patient-new': () => patientEditor(),
    'patient-edit': () => patientEditor(id),
    'care-view': () => { careView = id; render(); },
    'care-month': () => { careDay = shiftedMonth(careDay || today(),Number(id)); render(); },
    'care-day': () => { careDay = id; render(); },
    'care-schedule': () => scheduleEditor(id),
    'care-reschedule': () => scheduleEditor('',id),
    'scheduled-log': () => {
      const appointment = careAppointments.find(item=>item.id === id);
      if (appointment) careEditor(appointment.patient_id,id);
    },
    'care-missed': () => { page = 'Home Care'; careView = 'calendar'; selectedPatientId = ''; loadCare(true); },
    'care-filter': () => { careFilter = id; patientPage = 0; render(); $('[data-action="care-filter"][data-id="' + id + '"]').focus(); },
    'patient-tab': () => { patientTab = id; render(); $('[data-action="patient-tab"][data-id="' + id + '"]').focus(); },
    'patient-profile': () => { selectedPatientId = id; patientTab = 'Visit history'; patientMonth = ''; render('page'); $('.patient-profile h2')?.focus(); },
    'patient-month': () => {
      patientMonth = shiftedMonth(patientMonth || today(),Number(id));
      render();
      $(`[data-action="patient-month"][data-id="${id}"]`).focus();
    },
    'patient-page': () => {
      patientPage = Math.max(0,patientPage + Number(id));
      $('#care-results').innerHTML = careRows();
      $('#care-search').focus();
    },
    'patient-visit': () => careEditor(id),
    'patient-back': () => { selectedPatientId = ''; careView = 'list'; render('page'); },
    'delete-patient': () => confirmDelete('Delete patient','Delete <strong>' + escape(patients.find(item=>item.id === id)?.name) + '</strong>, with their unbilled visits and scheduled appointments?',async()=>{
      const result = await api('/api/patients/' + encodeURIComponent(id),{method:'DELETE'});
      patients = result.patients;
      careAppointments = result.schedule;
      selectedPatientId = '';
      render('page');
      notify('Patient deleted.');
    }),
    'add-care-product': addCareProduct,
    'remove-care-product': () => { target.closest('.line').remove(); updateCareTotal(); },
    product: () => productEditor(id),
    'delete-product': () => {
      const product = state.products.find(item => item.id === id);
      if (product) confirmDelete('Delete product','Delete <strong>' + escape(product.name) + '</strong> from inventory?',()=>change({type:'delete-product',id}));
    },
    variant: () => productEditor('',id),
    receipts: () => receiptsEditor(id),
    'rental-start': () => rentalEditor(id),
    'rental-return': () => rentalEditor(id,true),
    'scan-stock': () => scanInventory(false),
    'scan-care': () => scanInventory(true),
    receive: () => receiveEditor(id),
    import: importEditor,
    quote: () => documentEditor(true),
    sale: () => documentEditor(false),
    'refresh-enquiries': async () => { await loadEnquiries(); notify('Enquiries are up to date.'); },
    'enquiry-quote': () => documentEditor(true,enquiries.find(item=>item.id === id)?.details),
    'handle-enquiry': () => markEnquiry(id,true),
    'reopen-enquiry': () => markEnquiry(id,false),
    'enquiry-filter': () => { enquiryFilter = id; render(); $('[data-action="enquiry-filter"][data-id="' + id + '"]').focus(); },
    enquiries: () => { page = 'Enquiries'; render('page'); $('#title').focus(); loadEnquiries(); },
    'stock-filter': () => { inventoryFilter = ''; inventoryStatus = id; page = 'Inventory'; render('page'); $('#title').focus(); },
    export: () => exportCsv(id),
    convert: () => convert(id),
    print: () => printDocument(id),
    'record-detail': () => showRecord(id,target.dataset.kind),
    'record-filter': () => {
      recordFilters[page].status = id;
      for (const filter of document.querySelectorAll('.filters button')) filter.setAttribute('aria-pressed',String(filter.dataset.id === id));
      updateRecordResults();
    },
    'record-clear': () => {
      recordFilters[page].query = '';
      recordFilters[page].status = 'All';
      render();
      $('#record-search').focus();
    },
    paid: () => paymentEditor(id),
    upload: fileEditor,
    'download-file': async () => {
      try {
        const file = files.find(item=>item.id === id);
        const response = await fetch('/api/files/' + encodeURIComponent(id),{headers:sessionHeaders()});
        if (!response.ok) throw Error('Could not download the file. Sign in and try again.');
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      } catch(error) {
        notify(error.message,true);
      }
    },
    settings: settingsEditor,
    billing: billingEditor,
    etims: () => etimsEditor(id),
    range: () => {
      if (dashboardRange === Number(id)) return;
      dashboardRange = Number(id);
      render('chart');
      $('[data-action=range][data-id="' + id + '"]').focus();
    },
    'inspect-stock': () => { inventoryFilter = id; inventoryStatus = 'all'; page = 'Inventory'; render('page'); $('#inventory-search').focus(); },
    'overview-care': () => { page = 'Home Care'; careView = 'list'; careFilter = 'Overdue'; patientPage = 0; selectedPatientId = ''; loadCare(); },
    invoices: () => { page = 'Invoices'; render('page'); $('#title').focus(); },
    'add-line': addLine,
    'remove-line': () => { target.closest('.line').remove(); updateTotal(); }
  };
  actions[action]?.();
});
async function loadCare(showMissed = false) {
  const request = ++careRequest;
  const onCarePage = () => page === 'Home Care' || page === 'Clients';
  careLoading = true;
  careError = '';
  if (onCarePage()) render();
  try {
    const [records, appointments] = await Promise.all([api('/api/patients'),api('/api/care/schedule')]);
    if (request !== careRequest) return;
    patients = records;
    careAppointments = appointments;
    if (showMissed && page === 'Home Care') careDay = careAppointments.find(item=>item.status === 'missed')?.date || today();
  } catch (error) {
    if (request === careRequest) careError = error.message;
  } finally {
    if (request === careRequest) {
      careLoading = false;
      if (onCarePage()) render();
    }
  }
}

async function loadCareSummary() {
  try {
    const result = await api('/api/care/summary');
    missedCare = result.missed;
    if (page === 'Overview') render();
  } catch { /* The operations dashboard remains available independently. */ }
}

function whatsappPhone(value) {
  let phone = String(value || '').replace(/\D/g,'').replace(/^0(?=\d{9}$)/,'254');
  if (/^[17]\d{8}$/.test(phone)) phone = '254' + phone;
  return /^[1-9]\d{9,14}$/.test(phone) ? phone : '';
}

function whatsappLink(phone, message) {
  const url = new URL('https://wa.me/' + phone);
  url.searchParams.set('text',message);
  return url.href;
}

function enquiryReply(kind, details) {
  const phone = whatsappPhone(details.phone);
  const message = kind === 'visit'
    ? 'Hello, this is Medistra Therapeutics. Thank you for requesting a home visit. When is a good time for us to call to discuss availability?'
    : 'Hello, this is Medistra Therapeutics. Thank you for requesting a quotation. We are following up on your enquiry.';
  return phone ? `<a class="secondary" href="${escape(whatsappLink(phone,message))}" target="_blank" rel="noopener noreferrer">Reply via WhatsApp</a>
    <a class="secondary" href="tel:+${phone}">Call client</a>` : '';
}

function enquiryPanel() {
  if (!enquiries) return '<p role="status">Loading enquiries…</p>';
  const shown = enquiries.filter(item=>enquiryFilter === 'All' || Boolean(item.handled) === (enquiryFilter === 'Handled'));
  return `<div class="filters" role="group" aria-label="Filter enquiries">${['New','Handled','All'].map(name=>
    `<button type="button" data-action="enquiry-filter" data-id="${name}" aria-pressed="${enquiryFilter === name}">${name}${name === 'New' ? ' (' + newEnquiries().length + ')' : ''}</button>`).join('')}</div>
  ${shown.length ? `<ul class="enquiries">${shown.map(({id,kind,details,created,handled})=>`<li class="panel">
      <header><div><h2>${escape(details.subject)}</h2><p>${kind === 'visit' ? 'Home visit' : 'Quote request'} · ${shortDate(nairobiDay(created))}</p></div>
        <span class="status status-${handled ? 'neutral' : 'partial'}">${handled ? 'Handled' : 'New'}</span></header>
      <dl class="facts">${Object.entries({Name:details.name,Phone:details.phone,Organization:details.organization,Email:details.email,'Preferred date':details.date,Notes:details.notes}).filter(([,value])=>value).map(([label,value])=>`<dt>${label}</dt><dd>${escape(value)}</dd>`).join('')}</dl>
      <div class="actions">${kind === 'quote' ? button('Prepare quotation','enquiry-quote',id,true) : ''}${enquiryReply(kind,details)}${handled ? button('Mark as new','reopen-enquiry',id) : button('Mark handled','handle-enquiry',id)}</div>
    </li>`).join('')}</ul>` : `<div class="blank"><p>${enquiryFilter === 'New' ? 'No new enquiries. Requests from the website appear here.' : 'No enquiries here yet.'}</p></div>`}`;
}

const nairobiDay = moment => new Date(moment).toLocaleDateString('sv-SE',{timeZone:'Africa/Nairobi'});
const newEnquiries = () => (enquiries || []).filter(item=>!item.handled);

async function markEnquiry(id, handled) {
  try {
    await api('/api/enquiries/' + encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({handled})});
    await loadEnquiries();
    notify(handled ? 'Enquiry marked as handled.' : 'Enquiry marked as new.');
  } catch (error) { notify(error.message,true); }
}

async function loadEnquiries(quiet = false) {
  try {
    const latest = await api('/api/enquiries');
    const changed = JSON.stringify(latest) !== JSON.stringify(enquiries);
    enquiries = latest;
    setCount('[data-enquiry-count]',newEnquiries().length,'new enquiries');
    if (changed && (page === 'Overview' || page === 'Enquiries')) render();
  } catch (error) {
    if (!quiet) notify(error.message,true);
  }
}
// Pick up new website enquiries while the workspace is open.
setInterval(()=>{ if (state && !document.hidden) loadEnquiries(true); },120000);

async function loadWorkspace(session) {
  const accountName = session.accountName || 'Workspace account';
  $('#sidebar-account-name').textContent = accountName;
  $('.sidebar-avatar').textContent = Array.from(accountName.trim())[0]?.toUpperCase() || '';
  for (const button of document.querySelectorAll('[data-logout]')) button.hidden = session.local;
  state = await api('/api/state');
  $('#login').hidden = true;
  $('.shell').hidden = false;
  render();
  loadCareSummary();
  loadEnquiries();
}

$('#login-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('.primary');
  $('#login-error').textContent = '';
  submit.disabled = true;
  submit.textContent = 'Signing in…';
  try {
    setTabToken('');
    const login = await api('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    let session = await api('/api/session');
    if (!session.signedIn && login.tabToken) {
      setTabToken(login.tabToken);
      session = await api('/api/session');
    }
    if (!session.signedIn) {
      setTabToken('');
      throw Error('Could not sign you in. Reload this page and try again.');
    }
    form.reset();
    await loadWorkspace(session);
  } catch(error) {
    $('#login-error').textContent = error.message;
  } finally {
    submit.disabled = false;
    submit.textContent = 'Sign in';
  }
});
document.addEventListener('click',event=>{
  for (const menu of document.querySelectorAll('.register-menu[open]')) {
    if (!menu.contains(event.target) || event.target.closest('[data-action]')) menu.open = false;
  }
},true);
document.addEventListener('keydown',event=>{
  if (event.key !== 'Escape') return;
  const menu = event.target.closest('.register-menu[open]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
async function logout() {
  try {
    await api('/api/logout',{method:'POST'});
    setTabToken('');
    window.location.assign('/');
  } catch(error) {
    notify(error.message,true);
  }
}
for (const button of document.querySelectorAll('[data-logout]')) button.addEventListener('click',logout);
function openStaff() {
  $('#login').hidden = false;
  $('#login-form [name=username]').focus();
}
$('#show-password').addEventListener('change',event=>{ $('#login-form [name=password]').type = event.target.checked ? 'text' : 'password'; });
const workspaceMenu = $('#workspace-menu');
$('.menu-trigger').addEventListener('click',()=>workspaceMenu.showModal());
workspaceMenu.addEventListener('click',event=>{
  if (event.target === workspaceMenu || event.target.closest('[data-close-panel]')) workspaceMenu.close();
});

api('/api/session').then(session=>{
  $('#google-option').hidden = !session.googleEnabled;
  if (session.signedIn) return loadWorkspace(session);
  if (!session.signedIn) setTabToken('');
  const status = new URLSearchParams(window.location.search).get('google_signin');
  if (status) {
    $('#login-error').textContent = status === 'denied'
      ? 'This Google account does not have access to this workspace.'
      : 'Google sign-in could not finish. Please try again.';
    history.replaceState(null,'',window.location.pathname);
  }
  openStaff();
}).catch(error=>{
  $('#login-error').textContent = error.message;
  openStaff();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error=>console.warn('Medistra Therapeutics install support could not start.',error));
}
