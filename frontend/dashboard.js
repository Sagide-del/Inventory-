'use strict';

function displayDay(date, options) {
  return new Intl.DateTimeFormat('en-GB', {...options,timeZone:'UTC'}).format(new Date(date + 'T00:00:00Z'));
}

function offsetDay(date, days) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0,10);
}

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
  const figures = [
    ['Invoiced today',money(groups.get(date) || 0,currency),currency],
    ['Outstanding invoices',unpaid.length,[...outstanding].map(([code,amount])=>money(amount,code)).join(' · ') || 'No balance due'],
    ['Open quotations',openQuotes.length,'Awaiting confirmation'],
    ['Stock items',products.length,attention.length + ' need review']
  ];
  const summary = `<dl class="operations-summary" aria-label="Operations totals">${figures.map(([label,value,detail])=>
    `<div><dt>${label}</dt><dd><strong>${value}</strong><small>${detail}</small></dd></div>`).join('')}</dl>`;
  const bars = intervals.map((bin,index) => {
    const label = displayDay(bin.start, step === 1 ? {weekday:'short'} : {day:'numeric',month:'short'});
    const description = displayDay(bin.start,{day:'numeric',month:'short'}) +
      (step > 1 ? ' to ' + displayDay(bin.end,{day:'numeric',month:'short'}) : '') + ' · ' + money(bin.amount);
    return `<div class="bar-col" tabindex="0" aria-label="${description}"><span class="bar-tip" aria-hidden="true">${description}</span><span class="bar-slot"><span class="bar${index === intervals.length - 1 ? ' newest' : ''}" style="--bar-height:${bin.amount / max * 100}%"></span></span><span>${label}</span></div>`;
  }).join('');
  const tabs = [7,30].map(days => `<button type="button" data-action="range" data-id="${days}" aria-pressed="${dashboardRange === days}">${days} days</button>`).join('');
  const trend = `<section class="panel chart-panel operations-trend"><div class="panel-heading">
    <div><h2>Invoiced activity · ${escape(currency)}</h2><p>${shortDate(rangeStart)} – ${shortDate(date)}</p></div>
    <div class="segments" aria-label="Invoiced activity period">${tabs}</div></div>
    ${periodSales.length ? `<div class="chart-value">${money(revenue,currency)}</div><div class="chart" aria-label="Invoiced totals by period">${bars}</div>` :
      '<p class="empty">No invoices issued in this period.</p>'}</section>`;
  const workRows = attention.sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999')).map(p => [
    '<strong>' + escape(p.name) + '</strong><small class="row-note">' + escape(p.sku) + (p.batch ? ' · ' + escape(p.batch) : '') + '</small>',
    p.qty + ' ' + escape(p.unit),
    expiring.includes(p) ? badge(p.expiry < date ? 'Expired' : p.expiry === date ? 'Expires today' :
      'Expires in ' + Math.round((Date.parse(p.expiry) - Date.parse(date))/86400000) + ' days',true) + ' ' + escape(p.expiry) : badge('Low stock',true),
    button('Review','inspect-stock',p.sku)
  ]);
  const careAlert = missedCare ? `<div class="operations-care-alert"><strong>${missedCare} missed care ${missedCare === 1 ? 'visit' : 'visits'}</strong>
    ${button('Review missed visits','overview-care')}</div>` : '';
  return `<div class="operations-dashboard">
    ${summary}
    ${careAlert}
    <div class="operations-registers">
      <section class="panel operations-stock"><div class="panel-heading"><h2>Inventory worklist</h2></div>
        ${table(['Product','On hand','Priority',''],workRows,products.length ? 'No low-stock or expiring items.' : 'No inventory recorded.')}
      </section>
      <section class="panel operations-invoices"><div class="panel-heading"><h2>Recent invoices</h2>${button('View invoices','invoices')}</div>
        ${recentInvoices(sales.slice(0,5),'<p class="empty">No invoices issued yet.</p>')}
      </section>
    </div>
    ${trend}
  </div>`;
}
