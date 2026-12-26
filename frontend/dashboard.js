'use strict';

function displayDay(date, options) {
  return new Intl.DateTimeFormat('en-GB', {...options,timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
}

function offsetDay(date, days) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0,10);
}

const counted = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

function dashboard({products, sales, low, missedCare, recentInvoices}) {
  const date = today();
  const expiryLimit = offsetDay(date,30);
  const expiring = products.filter(p => p.qty > 0 && p.expiry && p.expiry <= expiryLimit);
  const unpaid = sales.filter(d => !d.paid);
  const openQuotes = state.quotes.filter(d => !d.invoice);
  const rangeStart = offsetDay(date,1 - dashboardRange);
  const currency = state.settings.currency;
  const periodSales = sales.filter(d => (d.currency || currency) === currency && d.date >= rangeStart && d.date <= date);
  const groups = new Map();
  for (const d of periodSales) groups.set(d.date, (groups.get(d.date) || 0) + total(d));
  const step = dashboardRange === 7 ? 1 : 5;
  const intervals = Array.from({length:dashboardRange / step}, (_,index) => {
    const start = offsetDay(rangeStart,index * step);
    const amount = Array.from({length:step}, (_,day) => groups.get(offsetDay(start,day)) || 0)
      .reduce((sum,value) => sum + value,0);
    return {start,amount,end:offsetDay(start,step - 1)};
  });
  const max = Math.max(1,...intervals.map(bin => bin.amount));
  const attention = products.filter(p => low.includes(p) || expiring.includes(p));
  const revenue = periodSales.reduce((sum,d) => sum + total(d),0);
  const outstanding = new Map();
  for (const doc of unpaid) {
    const code = doc.currency || currency;
    outstanding.set(code,(outstanding.get(code) || 0) + balance(doc));
  }
  const owed = [...outstanding].map(([code,amount])=>money(amount,code));
  const figures = [
    ['Invoiced today',money(groups.get(date) || 0,currency),counted(sales.filter(d=>d.date === date).length,'invoice')],
    ['Owed to you',owed.join('<br>') || money(0,currency),counted(unpaid.length,'unpaid invoice')],
    ['Open quotations',openQuotes.length,'Not yet converted to a sale'],
    ['Stock to review',attention.length,low.length + ' low, ' + expiring.length + ' expiring']
  ];
  const summary = `<dl class="figures" aria-label="Totals">${figures.map(([label,value,detail])=>
    `<div><dt>${label}</dt><dd><strong>${value}</strong><small>${detail}</small></dd></div>`).join('')}</dl>`;
  const bars = intervals.map((bin,index) => {
    const label = displayDay(bin.start, step === 1 ? {weekday:'short'} : {day:'numeric',month:'short'});
    const description = displayDay(bin.start,{day:'numeric',month:'short'}) +
      (step > 1 ? ' to ' + displayDay(bin.end,{day:'numeric',month:'short'}) : '') + ' · ' + money(bin.amount);
    return `<div class="bar-col" tabindex="0" aria-label="${description}"><span class="bar-tip" aria-hidden="true">${description}</span><span class="bar-slot"><span class="bar${index === intervals.length - 1 ? ' newest' : ''}" style="--bar-height:${bin.amount / max * 100}%"></span></span><span>${label}</span></div>`;
  }).join('');
  const tabs = [7,30].map(days => `<button type="button" data-action="range" data-id="${days}" aria-pressed="${dashboardRange === days}">${days} days</button>`).join('');
  const trend = `<section class="panel"><div class="heading">
    <div><h2>Invoiced (${escape(currency)})</h2><p>${shortDate(rangeStart)} – ${shortDate(date)}</p></div>
    <div class="filters" role="group" aria-label="Invoiced activity period">${tabs}</div></div>
    ${periodSales.length ? `<div class="chart-value">${money(revenue,currency)}</div><div class="chart" aria-label="Invoiced totals by period">${bars}</div>` :
      '<p class="empty">No invoices issued in this period.</p>'}</section>`;
  const workRows = attention.sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999')).slice(0,6).map(p => {
    const days = Math.round((Date.parse(p.expiry) - Date.parse(date))/86400000);
    return `<li><button type="button" data-action="inspect-stock" data-id="${escape(p.sku)}"><span><strong>${escape(p.name)}</strong><small>${p.qty} ${escape(p.unit)} left${p.batch ? ' · Batch ' + escape(p.batch) : ''}</small></span>
      ${expiring.includes(p) ? `<span class="status status-${days < 0 ? 'unpaid' : 'partial'}">${days < 0 ? 'Expired' : days ? 'Expires in ' + days + (days === 1 ? ' day' : ' days') : 'Expires today'}</span>` : `<span class="status status-${p.qty ? 'partial' : 'unpaid'}">${p.qty ? 'Low stock' : 'Out of stock'}</span>`}</button></li>`;
  }).join('');
  const fresh = newEnquiries();
  const enquiryRows = fresh.slice(0,4).map(({kind,details,created})=>`<li><button type="button" data-action="enquiries"><span><strong>${escape(details.subject)}</strong><small>${escape(details.name)} · ${kind === 'visit' ? 'Home visit' : 'Quote request'}</small></span><small>${shortDate(nairobiDay(created))}</small></button></li>`).join('');
  const box = (title, link, body) => `<section class="panel"><div class="heading"><h2>${title}</h2><div>${link}</div></div>${body}</section>`;
  return `<div class="dashboard">
    ${summary}
    ${missedCare ? `<div class="alert"><strong>${missedCare} missed care ${missedCare === 1 ? 'visit' : 'visits'}</strong>${button('Review','overview-care')}</div>` : ''}
    ${trend}
    ${box('New enquiries',button('View all','enquiries'),!enquiries ? '<p class="empty">Loading…</p>' : fresh.length ? '<ul class="short-list">' + enquiryRows + '</ul>' : '<p class="empty">No new enquiries.</p>')}
    ${box('Recent invoices',button('View all','invoices'),recentInvoices(sales.slice(0,5),'<p class="empty">No invoices yet.</p>'))}
    ${box('Stock to review',button('Low stock','stock-filter','low') + button('Expiring','stock-filter','expiry'),workRows ? '<ul class="short-list">' + workRows + '</ul>' + (attention.length > 6 ? `<p class="note">Showing 6 of ${attention.length}</p>` : '') : '<p class="empty">Nothing is low or about to expire.</p>')}
  </div>`;
}
