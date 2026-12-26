import {createServer} from 'node:http';
import {randomUUID, timingSafeEqual, createHash, randomBytes, createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, readFileSync, statSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mutate, initialState, today, businessName} from './inventory.mjs';
import {invoicePdf} from './invoice-pdf.mjs';
import {googleAuth} from './google-auth.mjs';
import {products, renderPage} from './site.mjs';

const filename = process.env.MEDSTOCK_DB || './data/medstock.sqlite';
mkdirSync(dirname(filename), {recursive:true});
const db = new DatabaseSync(filename);
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL)');
db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, ?)').run(JSON.stringify(initialState));
db.exec("CREATE TABLE IF NOT EXISTS enquiries (id TEXT PRIMARY KEY, kind TEXT NOT NULL, details TEXT NOT NULL, created TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0)");
const addEnquiry = db.prepare('INSERT OR IGNORE INTO enquiries (id,kind,details,created) VALUES (?,?,?,?)');
const listEnquiries = db.prepare('SELECT * FROM enquiries ORDER BY handled, created DESC LIMIT 250');
const closeEnquiry = db.prepare('UPDATE enquiries SET handled=? WHERE id=?');
const get = db.prepare('SELECT state FROM workspace WHERE id=1');
const save = db.prepare('UPDATE workspace SET state=? WHERE id=1');
db.exec('CREATE TABLE IF NOT EXISTS invoice_signing (id INTEGER PRIMARY KEY CHECK(id=1), key BLOB NOT NULL)');
db.prepare('INSERT OR IGNORE INTO invoice_signing VALUES (1, ?)').run(randomBytes(32));
const invoiceKey = db.prepare('SELECT key FROM invoice_signing WHERE id=1').get().key;
const findInvoice = id => JSON.parse(get.get().state).sales.find(invoice => invoice.id === id);
function businessLetterhead(invoice) {
  const settings = JSON.parse(get.get().state).settings;
  if (invoice.business && !['Medstock','Stockfolio','Medistra Therapeutics',settings.business].includes(invoice.business)) return invoice;
  return {...invoice,business:settings.business,
    businessAddress:invoice.businessAddress || settings.businessAddress,
    businessEmail:invoice.businessEmail || settings.businessEmail,
    businessPhone:invoice.businessPhone || settings.businessPhone};
}
const invoiceSignature = invoice => createHmac('sha256',invoiceKey)
  .update(JSON.stringify(['stockfolio-invoice-v1',invoice.id,invoice.business,invoice.customer,invoice.date,invoice.currency,invoice.lines]))
  .digest('base64url').slice(0,32);
const htmlText = value => String(value ?? '').replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[char]);

function verificationPage(invoice) {
  let result = '<h1>Invoice could not be verified</h1><p>Check the link or ask the issuing business for a fresh copy.</p>';
  if (invoice) {
    const issuer = businessLetterhead(invoice);
    const amount = invoice.lines.reduce((sum,line)=>sum + line.qty * line.price,0);
    const formatted = new Intl.NumberFormat('en',{style:'currency',currency:invoice.currency,currencyDisplay:'code',
      minimumFractionDigits:2,maximumFractionDigits:2}).format(amount/100);
    const fields = [['Invoice number',invoice.id],['Issuing business',issuer.business],
      ['Business address',issuer.businessAddress],['Business email',issuer.businessEmail],['Business phone',issuer.businessPhone],['Date issued',invoice.date],
      ['Invoice total',formatted],['eTIMS reference',invoice.etimsReference]].filter(([,value])=>value);
    result = '<h1>Invoice verified</h1><p>This invoice number and the details below match the Medistra Therapeutics record.</p><dl>' +
      fields.map(([label,value])=>'<dt>' + label + '</dt><dd>' + htmlText(value) + '</dd>').join('') +
      '</dl><p>Confirm payment instructions with the issuing business before sending money.</p>';
  }
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Invoice verification | Medistra Therapeutics</title><style>body{margin:0;background:#f9fafb;color:#111827;font:1rem system-ui,sans-serif;padding:20px}main{max-width:530px;margin:8vh auto;padding:26px;background:#fff;border:1px solid #dbe3ef;border-radius:18px;box-shadow:0 8px 30px #0056d214}strong{color:#0056d2;font-family:system-ui,sans-serif;font-size:1.3rem}h1{font-size:1.75rem}p{line-height:1.5}dl{display:grid;gap:10px;grid-template-columns:1fr 1fr;border-block:1px solid #dbe3ef;padding:15px 0}dt{color:#4b5563}dd{margin:0;text-align:right;font-weight:700;overflow-wrap:anywhere}</style>' +
    '<main><strong>Medistra Therapeutics</strong>' + result + '</main></html>';
}

const password = process.env.MEDSTOCK_PASSWORD;
const google = googleAuth(process.env);
const local = !password && !google;
const host = process.env.HOST || '127.0.0.1';
if ((host !== '127.0.0.1' && host !== '::1') && !password) throw Error('Set MEDSTOCK_PASSWORD before binding to a network interface.');
const hash = text => createHash('sha256').update(text).digest();
const user = process.env.MEDSTOCK_USER || 'medstock';
db.exec('CREATE TABLE IF NOT EXISTS auth_sessions (token_hash BLOB PRIMARY KEY, expires INTEGER NOT NULL)');
const readSession = db.prepare('SELECT expires FROM auth_sessions WHERE token_hash=?');
const addSession = db.prepare('INSERT INTO auth_sessions VALUES (?,?)');
const revokeSession = db.prepare('DELETE FROM auth_sessions WHERE token_hash=?');
const pruneSessions = db.prepare('DELETE FROM auth_sessions WHERE expires<=?');
const authConfiguration = hash(JSON.stringify([user,password,process.env.STOCKFOLIO_GOOGLE_CLIENT_ID,
  process.env.STOCKFOLIO_GOOGLE_CLIENT_SECRET,process.env.STOCKFOLIO_GOOGLE_ALLOWED_EMAILS,process.env.STOCKFOLIO_PUBLIC_ORIGIN]));
const tokenHash = token => createHmac('sha256',authConfiguration).update(token).digest();
const tabSessions = process.env.MEDSTOCK_TAB_SESSIONS === '1';
// Failed sign-ins are counted per visitor, so one person guessing cannot lock out everyone else.
const failures = new Map();
let resetFailures = 0;
const visitorOf = req => req.headers['x-real-ip'] || req.socket.remoteAddress;
const cookieName = 'medstock_session';
const sessionKey = req => /(?:^|; *)medstock_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
const sessionCookie = (value, age) => cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
  (process.env.MEDSTOCK_SECURE_COOKIE === '1' ? '; Secure' : '');
function createSession(previous) {
  const now = Date.now();
  pruneSessions.run(now);
  if (previous) revokeSession.run(tokenHash(previous));
  const next = randomBytes(32).toString('hex');
  addSession.run(tokenHash(next),now + 12 * 60 * 60 * 1000);
  return next;
}
db.exec('CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, date TEXT NOT NULL, data BLOB NOT NULL)');
const listFiles = db.prepare('SELECT id,name,size,date FROM files ORDER BY date DESC,rowid DESC');
const findFile = db.prepare('SELECT * FROM files WHERE id=?');
const insertFile = db.prepare('INSERT INTO files VALUES (?,?,?,?,?)');
const fileBytes = db.prepare('SELECT COALESCE(SUM(size),0) AS size FROM files');
db.exec('CREATE TABLE IF NOT EXISTS product_images (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL)');
const findProductImage = db.prepare('SELECT * FROM product_images WHERE id=?');
const insertProductImage = db.prepare('INSERT INTO product_images VALUES (?,?,?,?,?)');
function initializeBusiness() {
  const address = process.env.STOCKFOLIO_BUSINESS_ADDRESS?.trim() || 'Kenya';
  const email = process.env.STOCKFOLIO_BUSINESS_EMAIL?.trim() || 'medistratherapeuticsltd@gmail.com';
  const phone = process.env.STOCKFOLIO_BUSINESS_PHONE?.trim() || '+254 716 548 182';
  const encodedLogo = process.env.STOCKFOLIO_BUSINESS_LOGO_BASE64?.trim();
  const logo = encodedLogo ? Buffer.from(encodedLogo,'base64') : readFileSync(new URL('./assets/medistra-logo.png',import.meta.url));
  const png = logo?.subarray(0,8).toString('hex') === '89504e470d0a1a0a';
  const jpeg = logo?.subarray(0,3).toString('hex') === 'ffd8ff';
  if (logo && (logo.length > 512 * 1024 || (!png && !jpeg))) throw Error('Configure a PNG or JPEG company logo up to 512 KB.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = get.get().state;
    const state = JSON.parse(current);
    const settings = state.settings;
    settings.business = businessName;
    if (address) settings.businessAddress = address;
    if (email) settings.businessEmail = email;
    settings.businessPhone = phone;
    if (encodedLogo || !settings.businessLogoId || !findFile.get(settings.businessLogoId)) {
      const id = createHash('sha256').update(logo).digest('hex');
      if (!findFile.get(id)) {
        if (fileBytes.get().size + logo.length > 100 * 1024 * 1024) throw Error('Workspace file storage cannot fit the company logo.');
        insertFile.run(id,png ? 'Company logo.png' : 'Company logo.jpg',logo.length,today(),logo);
      }
      settings.businessLogoId = id;
    }
    // Documents keep the issuer details from their issue date, so earlier ones still held a misspelled email.
    for (const document of [...state.quotes,...state.sales]) {
      for (const field of ['businessEmail','paymentInstructions']) {
        if (document[field]) document[field] = document[field].replace(/medistratherapheuticsltd@/gi,'medistratherapeuticsltd@');
      }
    }
    // Runs once: earlier documents move to the current business location. Later addresses are left as issued.
    if (db.prepare('PRAGMA user_version').get().user_version < 1) {
      for (const document of [...state.quotes,...state.sales]) if (document.businessAddress) document.businessAddress = 'Kenya';
      db.exec('PRAGMA user_version=1');
    }
    const next = JSON.stringify(state);
    if (next !== current) save.run(next);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
initializeBusiness();
db.exec(`CREATE TABLE IF NOT EXISTS care_visits (
  id TEXT PRIMARY KEY, patient TEXT NOT NULL, age INTEGER NOT NULL, gender TEXT NOT NULL,
  service TEXT NOT NULL, charges INTEGER NOT NULL, currency TEXT NOT NULL, notes TEXT NOT NULL, date TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', diagnosis TEXT NOT NULL DEFAULT '', additional INTEGER NOT NULL DEFAULT 0,
  products TEXT NOT NULL DEFAULT '[]', invoice_id TEXT NOT NULL DEFAULT ''
)`);
for (const column of [
  "phone TEXT NOT NULL DEFAULT ''", "diagnosis TEXT NOT NULL DEFAULT ''", "additional INTEGER NOT NULL DEFAULT 0",
  "products TEXT NOT NULL DEFAULT '[]'", "invoice_id TEXT NOT NULL DEFAULT ''", "patient_id TEXT NOT NULL DEFAULT ''"
]) { try { db.exec('ALTER TABLE care_visits ADD COLUMN ' + column); } catch {} }
db.exec(`CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, age INTEGER NOT NULL, gender TEXT NOT NULL,
  primary_condition TEXT NOT NULL DEFAULT '', created TEXT NOT NULL
)`);
const listCare = db.prepare('SELECT * FROM care_visits ORDER BY date DESC,rowid DESC');
const listCareForPatient = db.prepare('SELECT * FROM care_visits WHERE patient_id=? ORDER BY date DESC,rowid DESC');
const addCare = db.prepare('INSERT INTO care_visits (id,patient,age,gender,service,charges,currency,notes,date,phone,diagnosis,additional,products,invoice_id,patient_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
const listPatients = db.prepare('SELECT * FROM patients ORDER BY name COLLATE NOCASE');
const findPatient = db.prepare('SELECT * FROM patients WHERE id=?');
if (!db.prepare('PRAGMA table_info(patients)').all().some(column=>column.name === 'email')) {
  db.exec("ALTER TABLE patients ADD COLUMN email TEXT NOT NULL DEFAULT ''");
}
const addPatient = db.prepare('INSERT INTO patients (id,name,phone,age,gender,primary_condition,created,email) VALUES (?,?,?,?,?,?,?,?)');
const savedVisitPhone = db.prepare('SELECT phone FROM care_visits WHERE id=?');
function invoiceCustomer(invoice) {
  if (!invoice.careVisit || invoice.customerPhone != null) return invoice;
  return {...invoice,customerPhone:savedVisitPhone.get(invoice.careVisit)?.phone || ''};
}
const updateCarePatient = db.prepare('UPDATE care_visits SET patient_id=? WHERE id=?');

const stateForClient = current => ({...current,sales:current.sales.map(invoiceCustomer)});

function checkCare(input) {
  const clean = (key,max,required = true) => {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    if ((required && !value) || value.length > max) throw Error('Check the ' + key + ' field.');
    return value;
  };
  if (!Number.isInteger(input.age) || input.age < 0 || input.age > 130) throw Error('Enter age in whole years from 0 to 130.');
  if (!Number.isSafeInteger(input.charges) || input.charges < 0 || input.charges > 10000000000 || !Number.isSafeInteger(input.additional) || input.additional < 0 || input.additional > 10000000000) throw Error('Enter valid charges.');
  const gender = clean('gender',32);
  if (!['Female','Male','Other','Not specified'].includes(gender)) throw Error('Select a valid gender option.');
  return {patient:clean('patient',160),age:input.age,gender,service:clean('service',240),charges:input.charges,
    additional:input.additional,notes:clean('notes',2000,false),phone:clean('phone',48,false),diagnosis:clean('diagnosis',2000,false)};
}

function checkPatient(input) {
  const clean = (key,max,required = true) => {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    if ((required && !value) || value.length > max) throw Error('Check the ' + key + ' field.');
    return value;
  };
  const age = Number(input.age);
  if (!Number.isInteger(age) || age < 0 || age > 130) throw Error('Enter age in whole years from 0 to 130.');
  const gender = clean('gender',32);
  if (!['Female','Male','Other','Not specified'].includes(gender)) throw Error('Select a valid gender option.');
  return {name:clean('name',160),phone:clean('phone',48,false),email:clean('email',240,false),age,gender,primaryCondition:clean('primaryCondition',2000,false)};
}

function migrateCarePatients() {
  const known = new Map(listPatients.all().map(patient=>[(patient.name + '\u0000' + patient.phone).toLowerCase(),patient]));
  for (const visit of listCare.all()) {
    if (visit.patient_id) continue;
    const key = (visit.patient + '\u0000' + (visit.phone || '')).toLowerCase();
    let patient = known.get(key);
    if (!patient) { patient = {id:randomUUID(),name:visit.patient,phone:visit.phone || '',age:visit.age,gender:visit.gender,primaryCondition:'',created:visit.date}; addPatient.run(patient.id,patient.name,patient.phone,patient.age,patient.gender,patient.primaryCondition,patient.created,''); known.set(key,patient); }
    updateCarePatient.run(patient.id,visit.id);
  }
}
migrateCarePatients();

function patientProfiles() {
  const workspace = JSON.parse(get.get().state);
  return listPatients.all().map(patient => {
    const visits = listCareForPatient.all(patient.id);
    const invoiceIds = new Set(visits.map(visit=>visit.invoice_id).filter(Boolean));
    const unpaid = workspace.sales.filter(invoice=>invoiceIds.has(invoice.id) && !invoice.paid).reduce((sum,invoice)=>
      sum + invoice.lines.reduce((total,line)=>total + line.qty * line.price,0) -
      (invoice.payments || []).reduce((total,payment)=>total + payment.amount,0),0);
    return {...patient,visits,unpaid};
  });
}

db.exec(`CREATE TABLE IF NOT EXISTS care_appointments (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
  service TEXT NOT NULL, recurrence INTEGER NOT NULL DEFAULT 0, visit_id TEXT NOT NULL DEFAULT ''
)`);
const allAppointments = db.prepare('SELECT a.*, p.name AS patient, v.invoice_id FROM care_appointments a JOIN patients p ON p.id=a.patient_id LEFT JOIN care_visits v ON v.id=a.visit_id ORDER BY a.date,a.time,a.id');
const unscheduledVisits = db.prepare(`SELECT v.id AS visit_id,v.patient_id,v.date,v.service,v.patient,v.invoice_id
  FROM care_visits v WHERE v.patient_id != '' AND NOT EXISTS (SELECT 1 FROM care_appointments a WHERE a.visit_id=v.id)`);
const findAppointment = db.prepare('SELECT * FROM care_appointments WHERE id=?');
const addAppointment = db.prepare('INSERT INTO care_appointments (id,patient_id,date,time,service,recurrence) VALUES (?,?,?,?,?,?)');
const moveAppointment = db.prepare("UPDATE care_appointments SET date=?,time=?,service=?,recurrence=? WHERE id=? AND visit_id=''");
const closeAppointment = db.prepare("UPDATE care_appointments SET visit_id=? WHERE id=? AND visit_id=''");
const nairobiTime = () => new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());

function appointmentData(input) {
  const date = String(input.date || '');
  const time = String(input.time || '');
  const service = typeof input.service === 'string' ? input.service.trim() : '';
  const recurrence = Number(input.recurrence || 0);
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) throw Error('Choose a valid appointment date.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Choose a valid appointment time.');
  if (date + time <= today() + nairobiTime()) throw Error('Choose a time in the future.');
  if (!service || service.length > 240 || ![0,7,14].includes(recurrence)) throw Error('Check the service and repeat option.');
  return [date,time,service,recurrence];
}

function careSchedule() {
  const workspace = JSON.parse(get.get().state);
  const invoices = new Map(workspace.sales.map(invoice=>[invoice.id,invoice]));
  const now = today() + nairobiTime();
  return [...allAppointments.all(),...unscheduledVisits.all()].sort((a,b)=>a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '')).map(row=>{
    const status = row.visit_id ? (!row.invoice_id ? 'unbilled' : invoices.get(row.invoice_id)?.paid ? 'paid' : 'follow-up')
      : row.date + row.time < now ? 'missed' : 'scheduled';
    return {...row,status};
  });
}

function createCareVisit(input) {
  const patient = findPatient.get(String(input.patientId || ''));
  if (!patient) throw Error('Choose a patient before logging a visit.');
  const appointment = input.appointmentId ? findAppointment.get(String(input.appointmentId)) : null;
  if (input.appointmentId && (!appointment || appointment.patient_id !== patient.id || appointment.visit_id)) throw Error('This appointment is unavailable or has already been logged.');
  const nextAppointment = input.nextDate ? appointmentData({date:input.nextDate,time:input.nextTime,service:input.service,recurrence:input.recurrence}) : null;
  if (!input.nextDate && input.nextTime) throw Error('Choose a date for the next visit.');
  const care = checkCare({...input,patient:patient.name,age:patient.age,gender:patient.gender,phone:patient.phone});
  const requested = Array.isArray(input.products) ? input.products : [];
  if (requested.length > 50) throw Error('Use up to 50 products per visit.');
  db.exec('BEGIN IMMEDIATE');
  let current;
  try {
    current = JSON.parse(get.get().state);
    const lines = [];
    const products = current.products.map(product=>({...product}));
    for (const item of requested) {
      const product = products.find(value=>value.id === item.id);
      const qty = item.qty;
      if (!product || product.assetType === 'Rental' || !Number.isSafeInteger(qty) || qty < 1 || qty > 1000000) throw Error('Check each product used.');
      if (product.expiry && product.expiry < today()) throw Error(product.name + ' is expired and cannot be used.');
      if (product.qty < qty) throw Error('Insufficient stock for ' + product.name + '.');
      product.qty -= qty;
      lines.push({product:product.id,name:product.variant ? product.name + ' · ' + product.variant : product.name,sku:product.sku,unit:product.unit,batch:product.batch || '',serial:product.serial || '',qty,price:product.price});
    }
    const serviceTotal = care.charges + care.additional;
    if (serviceTotal) lines.unshift({product:'',name:care.service,sku:'CARE',unit:'Visit',batch:'',qty:1,price:serviceTotal});
    if (!lines.length) throw Error('Enter a service charge, additional charge, or product used.');
    const id = randomUUID();
    const date = input.date || appointment?.date || today();
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || date > today()) {
      throw Error('Choose a valid visit date up to today.');
    }
    if (!Number.isSafeInteger(lines.reduce((sum,line)=>sum + line.qty * line.price,0))) throw Error('Visit total is too high.');
    current.products = products;
    save.run(JSON.stringify(current));
    addCare.run(id,care.patient,care.age,care.gender,care.service,care.charges,current.settings.currency,care.notes,date,care.phone,care.diagnosis,care.additional,JSON.stringify(lines.filter(line=>line.product)),'',patient.id);
    if (appointment && !closeAppointment.run(id,appointment.id).changes) throw Error('This appointment has already been logged.');
    if (nextAppointment) addAppointment.run(randomUUID(),patient.id,...nextAppointment);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return {patients:patientProfiles(),state:stateForClient(current),schedule:careSchedule()};
}

const markVisitBilled = db.prepare("UPDATE care_visits SET invoice_id=? WHERE id=? AND invoice_id=''");
function billCareVisits(input) {
  const {patientId,visitIds} = input;
  if (!Array.isArray(visitIds) || !visitIds.length || visitIds.length > 100 || new Set(visitIds).size !== visitIds.length) throw Error('Select 1 to 100 different visits.');
  db.exec('BEGIN IMMEDIATE');
  let current;
  let invoice;
  try {
    const patient = findPatient.get(String(patientId || ''));
    if (!patient) throw Error('Patient not found.');
    const visits = listCareForPatient.all(patient.id).filter(visit=>visitIds.includes(visit.id)).reverse();
    if (visits.length !== visitIds.length || visits.some(visit=>visit.invoice_id)) throw Error('Some selected visits are already billed or unavailable. Reopen billing and try again.');
    const currency = visits[0].currency;
    if (visits.some(visit=>visit.currency !== currency)) throw Error('Select visits recorded in the same currency.');
    const lines = visits.flatMap(visit=>{
      const products = JSON.parse(visit.products);
      if (products.some(product=>!product.name || !Number.isSafeInteger(product.price))) throw Error('A legacy visit has incomplete product prices.');
      return [{product:'',name:visit.service,sku:'CARE',unit:'Visit',qty:1,price:visit.charges},
        ...(visit.additional ? [{product:'',name:'Additional charges',sku:'CARE',unit:'Visit',qty:1,price:visit.additional}] : []),
        ...products].map(line=>({...line,visitDate:visit.date,visitId:visit.id}));
    });
    if (!Number.isSafeInteger(lines.reduce((sum,line)=>sum + line.qty * line.price,0))) throw Error('Invoice total is too high.');
    current = JSON.parse(get.get().state);
    invoice = {...current.settings,id:'INV-' + String((current.numberOffsets?.sales || 0) + current.sales.length + 1).padStart(4,'0'),
      date:today(),customer:patient.name,address:'',customerPhone:patient.phone,customerEmail:patient.email,lines,currency,quote:'',paid:false,payments:[],careVisit:visits[0].id};
    current.sales.push(invoice);
    for (const visit of visits) markVisitBilled.run(invoice.id,visit.id);
    save.run(JSON.stringify(current));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return {invoice,state:stateForClient(current),patients:patientProfiles(),schedule:careSchedule()};
}

const frontend = fileURLToPath(new URL('../frontend', import.meta.url));
const assets = new Map([
  ['/favicon.png', ['favicon.png', 'image/png']],
  ['/robots.txt', ['robots.txt', 'text/plain']],
  ['/sitemap.xml', ['sitemap.xml', 'application/xml']],
  ['/blog/home-nursing-care-kenya', ['home-nursing-care-kenya.html', 'text/html; charset=utf-8']],
  ['/blog/wound-care-supplies-kenya', ['wound-care-supplies-kenya.html', 'text/html; charset=utf-8']],
  ['/blog/prosthetic-components-kenya', ['prosthetic-components-kenya.html', 'text/html; charset=utf-8']],
  ['/blog/medical-equipment-quotation-kenya', ['medical-equipment-quotation-kenya.html', 'text/html; charset=utf-8']],
  ['/blog/home-care-eldoret', ['home-care-eldoret.html', 'text/html; charset=utf-8']],
  ['/blog/wound-care-supplies-eldoret', ['wound-care-supplies-eldoret.html', 'text/html; charset=utf-8']],
  ['/blog/mobility-equipment-eldoret', ['mobility-equipment-eldoret.html', 'text/html; charset=utf-8']],
  ['/blog/safe-equipment-enquiries', ['safe-equipment-enquiries.html', 'text/html; charset=utf-8']],
  ['/manifest.webmanifest',['manifest.webmanifest','application/manifest+json']],
  ['/sw.js',['sw.js','text/javascript']],
  ['/icon-180.png',['icon-180.png','image/png']],
  ['/icon-192.png',['icon-192.png','image/png']],
  ['/icon-512.png',['icon-512.png','image/png']],
  ['/google9c2cc643b1b10eac.html',['google9c2cc643b1b10eac.html','text/html; charset=utf-8']],
  ['/', ['home.html','text/html; charset=utf-8']], ['/staff',['staff.html','text/html; charset=utf-8']],
  ['/blog',['guides.html','text/html; charset=utf-8']], ['/privacy',['privacy.html','text/html; charset=utf-8']],
  ['/site.css',['site.css','text/css']], ['/site.js',['site.js','text/javascript']],
  ['/logo-mark.png',['logo-mark.png','image/png']], ['/share.jpg',['share.jpg','image/jpeg']],
  ['/hero-ultrasound.webp',['hero-ultrasound.webp','image/webp']], ['/hero-pump.webp',['hero-pump.webp','image/webp']], ['/home-visit.webp',['home-visit.webp','image/webp']],
  ...products.filter(product=>product.image).map(({image})=>[`/products/${image}.webp`,[`products/${image}.webp`,'image/webp']]),
  ['/staff.css',['staff.css','text/css']], ['/app.js',['app.js','text/javascript']],
  ['/vendor/qrcode-generator.js',['vendor/qrcode-generator.js','text/javascript']],
  ['/dashboard.js',['dashboard.js','text/javascript']], ['/import.js',['import.js','text/javascript']],
  ['/inventory-template.csv',['inventory-template.csv','text/csv']],
  ['/dm-sans.woff2',['dm-sans.woff2','font/woff2']]
]);

// Styles and scripts are linked with a version, so browsers fetch them again after each release.
const assetVersion = createHash('sha256').update(['site.css','staff.css','site.js','app.js','dashboard.js','import.js']
  .map(file=>readFileSync(resolve(frontend,file),'utf8')).join('')).digest('hex').slice(0,10);
const versioned = html => html.replace(/((?:href|src)="\/(?:site|staff|app|dashboard|import)\.(?:css|js))"/g,'$1?v=' + assetVersion + '"');

const pages = new Map();
// Text files are rendered and compressed once per change on disk.
function textAsset(file, type) {
  const path = resolve(frontend,file);
  const modified = statSync(path).mtimeMs;
  let page = pages.get(file);
  if (page?.modified !== modified) {
    const source = readFileSync(path,'utf8');
    const plain = Buffer.from(type.startsWith('text/html') ? versioned(renderPage(source)) : source);
    page = {modified,plain,zipped:gzipSync(plain)};
    pages.set(file,page);
  }
  return page;
}
function sendText(req, res, status, file, type, headers = {}) {
  const page = textAsset(file,type);
  const zip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  return res.writeHead(status,{'Content-Type':type,Vary:'Accept-Encoding',...headers,...(zip ? {'Content-Encoding':'gzip'} : {})}).end(zip ? page.zipped : page.plain);
}

// Limits website enquiries to 5 per visitor and 100 overall in each 10 minute window.
const enquiryCounts = new Map();
let enquiryReset = 0;
function enquiryAllowed(req) {
  const now = Date.now();
  if (now > enquiryReset) { enquiryCounts.clear(); enquiryReset = now + 600000; }
  const visitor = visitorOf(req);
  const [mine,total] = [enquiryCounts.get(visitor) || 0,enquiryCounts.get('total') || 0];
  if (mine >= 5 || total >= 100) return false;
  enquiryCounts.set(visitor,mine + 1);
  enquiryCounts.set('total',total + 1);
  return true;
}

async function body(request, limit = 512000) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw Error('Send JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Error('Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

const server = createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  if (!tabSessions) res.setHeader('X-Frame-Options','SAMEORIGIN');
  if (process.env.MEDSTOCK_SECURE_COOKIE === '1') res.setHeader('Strict-Transport-Security','max-age=15552000');
  const json = (status, data) => res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
  const path = (req.url || '').split('?')[0];
  const verification = /^\/verify\/invoice\/(INV-\d+)\/([A-Za-z0-9_-]{32})$/.exec(path);
  if (req.method === 'GET' && path.startsWith('/verify/invoice/')) {
    const invoice = verification && findInvoice(verification[1]);
    const valid = invoice && timingSafeEqual(Buffer.from(invoiceSignature(invoice)),Buffer.from(verification[2]));
    return res.writeHead(valid ? 200 : 404,{
      'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'
    }).end(verificationPage(valid ? invoice : null));
  }
  const headerToken = req.headers['x-stockfolio-session'];
  const token = tabSessions && typeof headerToken === 'string' && /^[a-f0-9]{64}$/.test(headerToken) ? headerToken : sessionKey(req);
  const signedIn = local || Boolean(token && (readSession.get(tokenHash(token))?.expires || 0) > Date.now());
  if (req.method === 'GET' && path === '/api/session') return json(200,{signedIn,local,googleEnabled:Boolean(google),...(signedIn ? {accountName:local ? 'Local workspace' : user} : {})});
  if (req.method === 'GET' && google && path === '/api/auth/google') {
    const {location,cookie} = google.start();
    if (cookie) res.setHeader('Set-Cookie',cookie);
    return res.writeHead(303,{Location:location,'Referrer-Policy':'no-referrer'}).end();
  }
  if (req.method === 'GET' && google && path === '/api/auth/google/callback') {
    const query = new URLSearchParams(req.url.split('?').slice(1).join('?'));
    const status = await google.complete(query,req.headers.cookie);
    const cookies = [google.clearCookie];
    if (status === 'ok') cookies.push(sessionCookie(createSession(token),43200));
    return res.writeHead(303,{
      Location:status === 'ok' ? '/staff' : '/staff?google_signin=' + status,
      'Set-Cookie':cookies,'Referrer-Policy':'no-referrer'
    }).end();
  }
  if (req.method === 'POST' && path === '/api/login') {
    try {
      const now = Date.now();
      if (now > resetFailures) { failures.clear(); resetFailures = now + 60000; }
      const visitor = visitorOf(req);
      const [mine,everyone] = [failures.get(visitor) || 0,failures.get('total') || 0];
      if (mine >= 8 || everyone >= 100) return json(429,{error:'Too many attempts. Try again in one minute.'});
      const credentials = await body(req,8192);
      if (!password || !timingSafeEqual(hash(String(credentials.password || '')),hash(password)) || String(credentials.username || '').trim().toLowerCase() !== user.toLowerCase()) {
        failures.set(visitor,mine + 1);
        failures.set('total',everyone + 1);
        return json(401,{error:'Check your username and password.'});
      }
      failures.delete(visitor);
      const next = createSession(token);
      res.setHeader('Set-Cookie',sessionCookie(next,43200));
      return json(200,{signedIn:true,...(tabSessions ? {tabToken:next} : {})});
    } catch {
      return json(400,{error:'Could not sign in.'});
    }
  }
  if (req.method === 'POST' && path === '/api/logout') {
    if (token) revokeSession.run(tokenHash(token));
    res.setHeader('Set-Cookie',sessionCookie('',0));
    return json(200,{signedIn:false});
  }
  if (path === '/api/enquiries' && req.method === 'POST') {
    try {
      const input = await body(req,6000);
      if (!['quote','visit'].includes(input.kind)) throw Error('Choose a request type.');
      if (input.website) return json(201,{saved:true}); // Hidden field: only bots fill it in.
      const fields = {};
      for (const [key,max] of Object.entries({name:100,phone:30,organization:120,email:150,subject:240,date:10,notes:300})) {
        fields[key] = typeof input[key] === 'string' ? input[key].trim() : '';
        if (fields[key].length > max) throw Error('Check the length of your enquiry.');
      }
      if (!fields.name || !fields.subject || !/^\+?[0-9 ()-]{7,30}$/.test(fields.phone) || fields.phone.replace(/\D/g,'').length < 7) throw Error('Enter a name, valid phone number and request.');
      if (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id)) throw Error('Invalid request identifier.');
      if (!enquiryAllowed(req)) return json(429,{error:'Too many requests. Please call or WhatsApp us on 0716 548 182.'});
      addEnquiry.run(input.id,input.kind,JSON.stringify(fields),new Date().toISOString());
      return json(201,{saved:true});
    } catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'GET' && path === '/api/catalogue') {
    const current = JSON.parse(get.get().state);
    return json(200,current.products.filter(product => product.imageId).map(product => ({
      id:product.id,name:product.name,category:product.category || 'Products',variant:product.variant || '',description:/[a-z]/i.test(product.description || '') ? product.description : '',
      image:'/api/product-images/' + encodeURIComponent(product.imageId)
    })));
  }
  if (req.method === 'GET' && /^\/api\/product-images\/[a-f0-9-]+$/.test(path)) {
    const image = findProductImage.get(path.split('/').at(-1));
    if (!image) return json(404,{error:'Product image not found.'});
    return res.writeHead(200,{'Content-Type':image.type,'Content-Length':image.size,'Cache-Control':'public, max-age=3600'}).end(image.data);
  }
  if (path.startsWith('/api/') && !signedIn) return json(401,{error:'Sign in to continue.'});
  if (req.method === 'POST' && path === '/api/product-images') {
    try {
      const item = await body(req,7200000);
      const name = String(item.name || '').trim();
      if (!name || name.length > 180 || /[\x00-\x1f\x7f/\\]/.test(name)) throw Error('Check the image name.');
      const type = String(item.type || '').toLowerCase();
      if (!['image/png','image/jpeg','image/webp'].includes(type)) throw Error('Choose a PNG, JPEG or WebP image.');
      const data = Buffer.from(String(item.data || ''),'base64');
      if (!data.length || data.length > 5 * 1024 * 1024) throw Error('Choose an image up to 5 MB.');
      const id = randomUUID();
      insertProductImage.run(id,name,type,data.length,data);
      return json(201,{id});
    } catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'GET' && path === '/api/files') return json(200,listFiles.all());
  if (req.method === 'GET' && /^\/api\/files\/[a-f0-9-]+$/.test(path)) {
    const file = findFile.get(path.split('/').at(-1));
    if (!file) return json(404,{error:'File not found.'});
    return res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''" + encodeURIComponent(file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}).end(file.data);
  }
  if (req.method === 'POST' && path === '/api/files') {
    try {
      const item = await body(req,7200000);
      const name = String(item.name || '').trim();
      if (!name || name.length > 180 || /[\x00-\x1f\x7f/\\]/.test(name)) throw Error('Check the file name.');
      if (!/\.(pdf|png|jpe?g|csv|xlsx)$/i.test(name)) throw Error('Choose a PDF, image, CSV or XLSX file.');
      const data = Buffer.from(String(item.data || ''),'base64');
      if (!data.length || data.length > 5 * 1024 * 1024) throw Error('Choose a file up to 5 MB.');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (fileBytes.get().size + data.length > 100 * 1024 * 1024) throw Error('Workspace file storage is full.');
        insertFile.run(randomUUID(),name,data.length,today(),data);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(201,listFiles.all());
    } catch (error) {
      return json(400,{error:error.message});
    }
  }
  if (path === '/api/enquiries' && req.method === 'GET') {
    return json(200,listEnquiries.all().map(row=>({...row,details:JSON.parse(row.details)})));
  }
  const enquiryRequest = /^\/api\/enquiries\/([a-f0-9-]{36})$/.exec(path);
  if (enquiryRequest && req.method === 'PATCH') {
    try {
      const handled = req.headers['content-type'] ? (await body(req,200)).handled !== false : true;
      closeEnquiry.run(handled ? 1 : 0,enquiryRequest[1]);
      return json(200,{saved:true});
    } catch (error) { return json(400,{error:error.message}); }
  }
  const pdfRequest = /^\/api\/invoices\/(INV-\d+|Q-\d+)\/pdf$/.exec(path);
  if (req.method === 'GET' && pdfRequest) {
    const id = pdfRequest[1];
    const invoice = id.startsWith('Q-') ? JSON.parse(get.get().state).quotes.find(quote=>quote.id === id) : findInvoice(id);
    if (!invoice) return json(404,{error:'Invoice not found.'});
    try {
      const billing = invoice.billing || JSON.parse(get.get().state).settings.billing || {};
      const pdf = await invoicePdf(businessLetterhead(invoiceCustomer(invoice)),billing,fileURLToPath(new URL('./assets/medistra-logo.png',import.meta.url)));
      return res.writeHead(200,{'Content-Type':'application/pdf',
        'Content-Disposition':'attachment; filename="Medistra-' + invoice.id + '.pdf"',
        'Content-Length':pdf.length}).end(pdf);
    } catch (error) {
      console.error('Invoice PDF generation failed',error);
      return json(500,{error:'Could not generate the invoice PDF. Please try again.'});
    }
  }
  const verificationRequest = /^\/api\/invoices\/(INV-\d+)\/verification$/.exec(path);
  if (req.method === 'GET' && verificationRequest) {
    const invoice = findInvoice(verificationRequest[1]);
    if (!invoice) return json(404,{error:'Invoice not found.'});
    return json(200,{path:'/verify/invoice/' + invoice.id + '/' + invoiceSignature(invoice)});
  }
  if (req.method === 'GET' && path === '/api/care/summary') return json(200,{missed:careSchedule().filter(item=>item.status === 'missed').length});
  if (req.method === 'GET' && path === '/api/care/schedule') return json(200,careSchedule());
  if (req.method === 'POST' && path === '/api/care/schedule') {
    try {
      const input = await body(req,10000);
      const values = appointmentData(input);
      if (input.id) {
        if (!moveAppointment.run(...values,String(input.id)).changes) return json(404,{error:'This appointment cannot be rescheduled.'});
      } else {
        const patient = findPatient.get(String(input.patientId || ''));
        if (!patient) throw Error('Choose an existing patient.');
        addAppointment.run(randomUUID(),patient.id,...values);
      }
      return json(200,careSchedule());
    } catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'GET' && path === '/api/patients') return json(200,patientProfiles());
  if (req.method === 'POST' && path === '/api/patients') {
    try {
      const input = await body(req,20000);
      const patient = checkPatient(input);
      const id = randomUUID();
      addPatient.run(id,patient.name,patient.phone,patient.age,patient.gender,patient.primaryCondition,today(),patient.email);
      if (input.initialVisit) {
        const visit = input.initialVisit;
        const result = createCareVisit({...visit,patientId:id});
        return json(201,{...result,patient:{id,...patient}});
      }
      return json(201,{patient:{id,...patient},patients:patientProfiles()});
    } catch (error) { return json(400,{error:error.message}); }
  }
  const patientPath = path.match(/^\/api\/patients\/([a-f0-9-]+)$/);
  if (req.method === 'PATCH' && patientPath) {
    try {
      const id = patientPath[1];
      const input = await body(req,20000);
      const patient = checkPatient(input);
      const result = db.prepare('UPDATE patients SET name=?,phone=?,age=?,gender=?,primary_condition=?,email=COALESCE(?,email) WHERE id=?')
        .run(patient.name,patient.phone,patient.age,patient.gender,patient.primaryCondition,input.email == null ? null : patient.email,id);
      if (!result.changes) return json(404,{error:'Patient not found.'});
      return json(200,{patient:{id,...patient},patients:patientProfiles()});
    } catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'DELETE' && patientPath) {
    try {
      const id = patientPath[1];
      if (!findPatient.get(id)) return json(404,{error:'Patient not found.'});
      const invoiced = db.prepare("SELECT 1 FROM care_visits WHERE patient_id=? AND invoice_id<>'' LIMIT 1").get(id);
      if (invoiced) throw Error('This patient has an issued invoice and cannot be deleted.');
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM care_appointments WHERE patient_id=?').run(id);
        db.prepare('DELETE FROM care_visits WHERE patient_id=?').run(id);
        db.prepare('DELETE FROM patients WHERE id=?').run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(200,{patients:patientProfiles(),schedule:careSchedule()});
    } catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'POST' && path === '/api/care/invoices') {
    try { return json(201,billCareVisits(await body(req,16000))); }
    catch (error) { return json(400,{error:error.message}); }
  }
  if (req.method === 'GET' && path === '/api/care') return json(200,patientProfiles());
  if (req.method === 'POST' && path === '/api/care') {
    try {
      const input = await body(req,20000);
      if (input.id) return json(400,{error:'Completed visits are immutable. Record a new visit for follow-up care.'});
      return json(201,createCareVisit(input));
    } catch (error) {
      return json(400,{error:error.message});
    }
  }
  if (req.method === 'GET' && path === '/api/state') {
    const current = JSON.parse(get.get().state);
    return json(200,stateForClient(current));
  }
  if (req.method === 'POST' && path === '/api/actions') {
    try {
      const action = await body(req);
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = JSON.parse(get.get().state);
        if (action.type === 'product' && action.product?.imageId && !findProductImage.get(action.product.imageId)) throw Error('Upload a valid product image.');
        const next = mutate(current,action,today(),randomUUID);
        save.run(JSON.stringify(next));
        db.exec('COMMIT');
        return json(200,stateForClient(next));
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      return json(400,{error:error.message});
    }
  }
  if (req.method === 'GET' && assets.has(path)) {
    const [file,type] = assets.get(path);
    if (path === '/staff') res.setHeader('X-Robots-Tag','noindex');
    const cache = type.startsWith('text/html') ? 'no-cache' :
      (type.startsWith('text/') || type.includes('javascript') || type.includes('manifest')) ? 'public, max-age=3600' : 'public, max-age=604800';
    if (/^text\/|manifest|xml/.test(type)) return sendText(req,res,200,file,type,{'Cache-Control':cache});
    return res.writeHead(200,{'Content-Type':type,'Cache-Control':cache}).end(readFileSync(resolve(frontend,file)));
  }
  if (req.method === 'GET' && !path.startsWith('/api/') && /text\/html/.test(req.headers.accept || '')) return sendText(req,res,404,'404.html','text/html; charset=utf-8');
  return json(404,{error:'Page not found.'});
});

server.listen(Number(process.env.PORT || 8080),host,() => {
  console.log('Medistra Therapeutics listening on port ' + server.address().port);
});
