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
  const periodSales = sales.filter(d => d.date >= rangeStart && d.date <= date);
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
  const availability = products.length ? Math.round((products.length - attention.length) * 100 / products.length) : 0;
  const revenue = periodSales.reduce((sum,d) => sum + total(d),0);
  const dailySales = new Map();
  for (const sale of sales) dailySales.set(sale.date,(dailySales.get(sale.date) || 0) + total(sale));
  const week = Array.from({length:7},(_,index)=>dailySales.get(offsetDay(date,index-6)) || 0);
  const weekMax = Math.max(1,...week);
  const points = week.map((value,index)=>`${2+index*12},${26-value/weekMax*22}`).join(' ');
  const sparkline = `<svg class="metric-spark" viewBox="0 0 76 30" role="img" aria-label="${escape('Last seven days of sales: ' + week.map(value=>money(value)).join(', '))}"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const metrics = [
    ['Sales in period', money(revenue), periodSales.length + ' confirmed sales', 'sales', 'Sales'],
    ['Stocked items', products.length, low.length + ' at or below reorder level', 'stock', 'Inventory'],
    ['Open quotations', openQuotes.length, 'Awaiting confirmation', 'quote', 'Quotations'],
    ['Unpaid invoices', unpaid.length, money(unpaid.reduce((sum,d) => sum + balance(d),0)) + ' outstanding', 'invoice', 'Invoices']
  ];
  const cards = metrics.map(([label,value,detail,tone]) => {
    return `<article class="card metric-card metric-${tone}"><div class="metric-label">${label}</div><strong>${value}</strong><small>${detail}</small>${tone === 'sales' ? sparkline : ''}</article>`;
  }).join('');
  const bars = intervals.map((bin,index) => {
    const label = displayDay(bin.start, step === 1 ? {weekday:'short'} : {day:'numeric',month:'short'});
    const description = displayDay(bin.start,{day:'numeric',month:'short'}) +
      (step > 1 ? ' to ' + displayDay(bin.end,{day:'numeric',month:'short'}) : '') + ' · ' + money(bin.amount);
    return `<div class="bar-col" tabindex="0" aria-label="${description}"><span class="bar-tip" aria-hidden="true">${description}</span><span class="bar-slot"><span class="bar${index === intervals.length - 1 ? ' newest' : ''}" style="--bar-height:${bin.amount / max * 100}%"></span></span><span>${label}</span></div>`;
  }).join('');
  const tabs = [7,30].map(days => `<button type="button" data-action="range" data-id="${days}" aria-pressed="${dashboardRange === days}">${days} days</button>`).join('');
  const trend = `<section class="panel chart-panel"><div class="panel-heading"><div><h2>Sales activity</h2><p>${displayDay(rangeStart,{day:'numeric',month:'short'})} – ${displayDay(date,{day:'numeric',month:'short'})}</p></div><div class="segments" aria-label="Sales period">${tabs}</div></div><div class="chart-value">${money(revenue)}</div><div class="chart" aria-label="Sales totals by period">${bars}</div></section>`;
  const stockUnit = products.length && products.every(product=>product.batch) ? 'batch' : 'item';
  const stockBasis = products.length
    ? 'Based on ' + products.length + ' ' + (products.length === 1 ? stockUnit : stockUnit === 'batch' ? 'batches' : 'items')
    : 'No stock recorded yet';
  const health = `<section class="panel health-panel"><div class="panel-heading"><div><h2>Stock health</h2><p>Batch availability and expiry</p></div></div><div class="gauge" style="--gauge:${availability}%"><div><strong>${products.length ? availability + '%' : '—'}</strong><span>Healthy stock</span><small class="health-basis">${stockBasis}</small></div></div><div class="health-legend"><span>Low stock <b>${low.length}</b></span><span>Expiry review <b>${expiring.length}</b></span></div></section>`;
  const workRows = attention.sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999')).map(p => [
    '<strong>' + escape(p.name) + '</strong><small class="row-note">' + escape(p.sku) + (p.batch ? ' · ' + escape(p.batch) : '') + '</small>',
    p.qty + ' ' + escape(p.unit),
    expiring.includes(p) ? badge(p.expiry < date ? 'Expired' : p.expiry === date ? 'Expires today' :
      'Expires in ' + Math.round((Date.parse(p.expiry) - Date.parse(date))/86400000) + ' days',true) + ' ' + escape(p.expiry) : badge('Low stock',true),
    button('Review','inspect-stock',p.sku)
  ]);
  const attentionMessage = attention.length
    ? attention.length + (attention.length === 1 ? ' inventory item needs' : ' inventory items need') + ' attention.'
    : products.length ? 'Your stock levels and expiry dates are in good shape.' : 'Add a product or import your stock list to get started.';
  const primary = products.length ? button('Record sale','sale','',true) : button('Add product','product','',true);
  const secondary = products.length ? button('New quotation','quote') : button('Import CSV','import');
  const hero = `<section class="overview-lead"><div class="lead-copy"><h2>Today’s operations</h2><p>${attentionMessage}</p><div class="lead-actions">${primary}${secondary}</div></div>
    </section>`;
  const careAlert = missedCare ? `<div class="panel care-alert"><strong>${missedCare} missed care ${missedCare === 1 ? 'visit' : 'visits'}</strong>${button('Review appointments','care-missed')}</div>` : '';
  return `${hero}${careAlert}<div class="metrics">${cards}</div><div class="dashboard-grid">${trend}${health}</div><div class="dashboard-bottom">${panel('Inventory worklist', table(['Product','On hand','Priority',''],workRows,'No low-stock or expiring items to review.'))}${panel('Recent invoices',recentInvoices(sales.slice(0,4),'<p class="empty">New invoices appear here when a sale is confirmed.</p>'))}</div>`;
}
