export const businessName = 'Medistra Therapeutics Ltd';
export const initialState = {products:[],quotes:[],sales:[],settings:{business:businessName,currency:'KES'}};
export const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Africa/Nairobi'});
const integer = (value, max = 100000000) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const number = (prefix, length) => prefix + '-' + String(length + 1).padStart(4,'0');
const fail = message => { throw Error(message); };
const text = (value, label, optional = false) => {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((!result && !optional) || result.length > 240) fail('Check ' + label + '.');
  return result;
};
const key = (sku,batch) => JSON.stringify([sku.toLowerCase(),batch.toLowerCase()]);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;

function saveProducts(state, records, idFactory, importing) {
  if (!Array.isArray(records) || records.length < 1 || records.length > 1000) fail('Add between 1 and 1,000 inventory rows.');
  const products = state.products.slice();
  const keys = new Set(products.map(p => key(p.sku,p.batch)));
  records.forEach((record,index) => {
    try {
      const {id,price,qty} = record;
      const sku = text(record.sku,'SKU');
      const batch = text(record.batch,'batch',true);
      const expiry = text(record.expiry,'expiry',true);
      const name = text(record.name,'name');
      const unit = text(record.unit,'unit');
      if (!integer(price,10000000000) || !integer(qty)) fail('Enter a valid price and whole quantity.');
      if (expiry && !validDate(expiry)) fail('Use YYYY-MM-DD for expiry.');
      if (importing && id) fail('Imported rows must be new batches or products.');
      const position = id ? products.findIndex(product => product.id === id) : -1;
      if (id && position < 0) fail('Product no longer exists.');
      const previous = products[position];
      if (previous) keys.delete(key(previous.sku,previous.batch));
      const inventoryKey = key(sku,batch);
      if (keys.has(inventoryKey)) fail('That SKU and batch already exist. Use Receive stock to add units.');
      keys.add(inventoryKey);
      const count = (previous?.qty || 0) + qty;
      if (!integer(count)) fail('Stock quantity is too high.');
      const product = {id:id || idFactory(),sku,batch,expiry,name,unit,price,qty:count};
      if (previous) products[position] = product;
      else products.push(product);
    } catch (error) {
      if (importing) fail('Row ' + (index + 2) + ' — ' + error.message);
      throw error;
    }
  });
  return {...state,products};
}

function recordSale(state, document, date, quoteId) {
  const products = state.products.map(p => ({...p}));
  const lines = [];
  for (const line of document.lines) {
    const candidates = products.filter(p => p.sku.toLowerCase() === line.sku.toLowerCase() &&
      p.unit.toLowerCase() === line.unit.toLowerCase() && p.qty > 0 && (!p.expiry || p.expiry >= date));
    candidates.sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'));
    let remaining = line.qty;
    for (const batch of candidates) {
      const qty = Math.min(remaining,batch.qty);
      lines.push({...line,product:batch.id,batch:batch.batch,qty});
      batch.qty -= qty;
      remaining -= qty;
      if (!remaining) break;
    }
    if (remaining) fail('Insufficient sellable stock for ' + line.name + '.');
  }
  const invoice = {...document,lines,id:number('INV',state.sales.length),date,quote:quoteId || '',paid:false,payments:[]};
  return {...state,products,sales:[...state.sales,invoice],
    quotes:state.quotes.map(quote => quote.id === quoteId ? {...quote,invoice:invoice.id} : quote)};
}

export function mutate(state,action,date,idFactory) {
  switch (action.type) {
    case 'product': return saveProducts(state,[action.product],idFactory,false);
    case 'import': return saveProducts(state,action.products,idFactory,true);
    case 'receive': {
      if (!integer(action.qty) || !action.qty) fail('Enter a whole quantity greater than zero.');
      const product = state.products.find(p => p.id === action.id);
      if (!product || !integer(product.qty + action.qty)) fail('Could not receive stock for this product.');
      return {...state,products:state.products.map(p => p === product ? {...p,qty:p.qty + action.qty} : p)};
    }
    case 'quote':
    case 'sale': {
      if (action.currency !== state.settings.currency) fail('Currency changed. Reopen the form.');
      if (!Array.isArray(action.lines) || !action.lines.length || action.lines.length > 100) fail('Add between 1 and 100 lines.');
      const lines = action.lines.map(line => {
        const p = state.products.find(p => p.id === line.product);
        if (!p || !integer(line.qty,1000000) || !line.qty || !integer(line.price,10000000000)) fail('Check the product, quantity and price on each line.');
        return {product:p.id,name:p.name,sku:p.sku,unit:p.unit,batch:'',qty:line.qty,price:line.price};
      });
      if (!Number.isSafeInteger(lines.reduce((sum,line) => sum + line.qty * line.price,0))) fail('Document total is too high.');
      const doc = {...state.settings,customer:text(action.customer,'customer'),address:text(action.address,'address',true),lines};
      if (action.type === 'sale') return recordSale(state,doc,date);
      return {...state,quotes:[...state.quotes,{...doc,id:number('Q',state.quotes.length),date,invoice:''}]};
    }
    case 'convert': {
      const quote = state.quotes.find(quote => quote.id === action.id);
      if (!quote || quote.invoice) fail('This quotation is unavailable or already converted.');
      const {business,businessAddress,businessEmail,businessPhone,businessLogoId,billing,paymentInstructions} = state.settings;
      return recordSale(state,{...quote,business,businessAddress,businessEmail,businessPhone,businessLogoId,billing:billing || {},paymentInstructions:paymentInstructions || ''},date,quote.id);
    }
    case 'paid':
    case 'payment': {
      const invoice = state.sales.find(invoice => invoice.id === action.id);
      if (!invoice) fail('Invoice was not found.');
      const total = invoice.lines.reduce((sum,line) => sum + line.qty * line.price,0);
      const payments = invoice.payments || [];
      const previous = invoice.paid && !payments.length ? total : payments.reduce((sum,payment) => sum + payment.amount,0);
      const amount = action.type === 'paid' ? total - previous : action.amount;
      const mode = action.type === 'paid' ? 'Other' : action.mode;
      if (invoice.paid || !Number.isSafeInteger(amount) || amount < 0 || amount > total - previous || (!amount && total > 0)) fail('Enter an amount within the current balance.');
      if (!['M-Pesa','Bank transfer','Cash','Card','Other'].includes(mode)) fail('Select a payment method.');
      const payment = {amount,mode,date,reference:text(action.reference,'payment reference',true)};
      const updated = {...invoice,payments:[...payments,payment],paid:previous + amount === total};
      return {...state,sales:state.sales.map(d => d.id === invoice.id ? updated : d)};
    }
    case 'etims-reference': {
      if (!state.sales.some(invoice => invoice.id === action.id)) fail('Invoice was not found.');
      const etimsReference = text(action.reference,'eTIMS invoice reference',true);
      return {...state,sales:state.sales.map(invoice => invoice.id === action.id ? {...invoice,etimsReference} : invoice)};
    }
    case 'settings': {
      const currency = text(action.currency,'currency').toUpperCase();
      if (!Intl.supportedValuesOf('currency').includes(currency)) fail('Enter a valid currency such as KES.');
      if (state.products.length && currency !== state.settings.currency) fail('Set the currency before adding products.');
      const mpesaType = action.mpesaType || '';
      if (!['','Paybill','Till'].includes(mpesaType)) fail('Select Paybill or Till.');
      const mpesaNumber = text(action.mpesaNumber,'M-Pesa number',true);
      if (mpesaType && !/^\d{4,12}$/.test(mpesaNumber)) fail('Enter the numeric Paybill or Till number.');
      const billing = {
        mpesaType, mpesaNumber:mpesaType ? mpesaNumber : '',
        mpesaAccount:mpesaType === 'Paybill' ? text(action.mpesaAccount,'M-Pesa account reference',true) : '',
        bankName:text(action.bankName,'bank name',true),
        bankAccountName:text(action.bankAccountName,'bank account name',true),
        bankAccountNumber:text(action.bankAccountNumber,'bank account number',true),
        bankBranch:text(action.bankBranch,'bank branch',true),
        kraPin:text(action.kraPin,'KRA PIN',true).toUpperCase()
      };
      if (billing.bankName || billing.bankAccountName || billing.bankAccountNumber || billing.bankBranch) {
        if (!billing.bankName || !billing.bankAccountName || !billing.bankAccountNumber) fail('Enter the bank name, account name and account number together.');
      }
      if (billing.kraPin && !/^[A-Z]\d{9}[A-Z]$/.test(billing.kraPin)) fail('Enter a valid KRA PIN format or leave it blank.');
      return {...state,settings:{
        ...state.settings,currency,paymentInstructions:text(action.paymentInstructions,'payment instructions',true),billing
      }};
    }
    default: return fail('Unknown inventory action.');
  }
}
