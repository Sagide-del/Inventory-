'use strict';

function csvRecords(source) {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  const input = source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for (let i = 0; i <= input.length; i++) {
    const char = input[i] ?? '\n';
    if (quoted) {
      if (char === '"' && input[i+1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === ',' || char === '\n') {
      row.push(field.trim()); field = ''; closed = false;
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (char === '"' && !field && !closed) quoted = true;
    else if (char === '"' || closed) throw Error('CSV contains an invalid quoted field.');
    else field += char;
  }
  if (quoted) throw Error('CSV contains an unclosed quoted field.');
  return rows;
}

function previewInventory(source) {
  const [headers,...rows] = csvRecords(source);
  const required = ['name','sku','unit','price','quantity'];
  const keys = (headers || []).map(item => item.toLowerCase());
  if (!required.every(item => keys.includes(item))) throw Error('Use the template columns: ' + required.join(', ') + '.');
  if (new Set(keys).size !== keys.length || rows.length < 1 || rows.length > 1000) throw Error('Use unique headers and 1 to 1,000 data rows.');
  const key = (sku,batch,serial = '') => JSON.stringify([sku.toLowerCase(),batch.toLowerCase(),serial.toLowerCase()]);
  const seen = new Set(state.products.map(p => key(p.sku,p.batch,p.serial)));
  return rows.map((row,index) => {
    const value = name => row[keys.indexOf(name)] || '';
    const sku = value('sku'), batch = value('batch'), expiry = value('expiry');
    const rawPrice = value('price'), rawQuantity = value('quantity');
    const category = categoryNames.find(item=>item.toLowerCase() === value('category').toLowerCase()) || value('category') || 'Uncategorized';
    const product = {name:value('name'),sku,batch,expiry,unit:value('unit'),
      price:Math.round(Number(rawPrice)*100),qty:Number(rawQuantity),category,variant:value('variant'),
      barcode:value('barcode'),serial:value('serial'),assetType:value('asset_type') || 'Sale',maintenance:value('maintenance'),
      cost:Math.round(Number(value('cost'))*100),reorder:value('reorder') === '' ? 5 : Number(value('reorder'))};
    const recordKey = key(sku,batch,product.serial);
    let issue = '';
    if (row.length !== keys.length) issue = 'Column count differs from the header.';
    else if (!sku || !product.name || !product.unit) issue = 'Name, SKU and unit are required.';
    else if (!/^\d+(\.\d{1,2})?$/.test(rawPrice) || Number(rawPrice) > 100000000 || !/^\d+$/.test(rawQuantity) || product.qty > 100000000) issue = 'Check price and whole quantity.';
    else if (expiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(Date.parse(expiry)) || new Date(expiry).toISOString().slice(0,10) !== expiry)) issue = 'Use a valid expiry date in YYYY-MM-DD.';
    else if (!categoryNames.includes(category)) issue = 'Unknown category.';
    else if (['Consumable','Dressing'].includes(category) && (!batch || !expiry)) issue = 'Batch and expiry are required.';
    else if (category === 'Equipment' && (!product.serial || product.qty > 1)) issue = 'Enter one unit per equipment serial number.';
    else if (seen.has(recordKey)) issue = 'Duplicate SKU, batch or serial combination.';
    seen.add(recordKey);
    return {row:index+2,product,issue};
  });
}

function importEditor() {
  let selected = [];
  const form = '<div class="import-picker"><label>Choose a CSV file<input name="inventory" type="file" accept=".csv,text/csv"></label>' +
    '<a href="/inventory-template.csv" download>Download CSV template</a></div>' +
    '<p>In Excel or Google Sheets, save your sheet as CSV. Each row adds a new product or batch.</p><div id="import-preview" aria-live="polite"></div>';
  openEditor('Import inventory',form,'Import products',() => {
    if (!selected.length || selected.some(record => record.issue)) throw Error('Fix the flagged rows before importing.');
    return change({type:'import',products:selected.map(record => record.product)});
  });
  const control = $('[name=inventory]');
  $('#submit').disabled = true;
  control.addEventListener('change', async () => {
    const file = control.files[0];
    selected = [];
    $('#submit').disabled = true;
    $('#error').textContent = '';
    $('#import-preview').textContent = '';
    if (!file) return;
    try {
      if (file.size > 480000) throw Error('CSV files must be smaller than 480 KB.');
      const records = previewInventory(await file.text());
      if (control !== $('[name=inventory]') || file !== control.files[0]) return;
      selected = records;
      const issues = records.filter(item => item.issue).length;
      $('#import-preview').innerHTML = '<h3>' + records.length + ' rows · ' + issues + ' to fix</h3>' +
        table(['Row','Product','SKU','Qty','Check'],records.map(r => [
          r.row,escape(r.product.name),escape(r.product.sku),escape(r.product.qty),escape(r.issue || 'Ready')
        ]),'No rows found.');
      $('#submit').disabled = issues > 0;
    } catch (error) {
      if (control === $('[name=inventory]') && file === control.files[0]) $('#error').textContent = error.message;
    }
  });
}
