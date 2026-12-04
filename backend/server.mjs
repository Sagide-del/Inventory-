import {createServer} from 'node:http';
import {randomUUID, timingSafeEqual, createHash, randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mutate, initialState, today} from './inventory.mjs';

const filename = process.env.MEDSTOCK_DB || './data/medstock.sqlite';
mkdirSync(dirname(filename), {recursive:true});
const db = new DatabaseSync(filename);
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL)');
db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, ?)').run(JSON.stringify(initialState));
const get = db.prepare('SELECT state FROM workspace WHERE id=1');
const save = db.prepare('UPDATE workspace SET state=? WHERE id=1');
const password = process.env.MEDSTOCK_PASSWORD;
const host = process.env.HOST || '127.0.0.1';
if ((host !== '127.0.0.1' && host !== '::1') && !password) throw Error('Set MEDSTOCK_PASSWORD before binding to a network interface.');
const hash = text => createHash('sha256').update(text).digest();
const user = process.env.MEDSTOCK_USER || 'medstock';
const sessions = new Map();
const tabSessions = process.env.MEDSTOCK_TAB_SESSIONS === '1';
let failures = 0;
let resetFailures = 0;
const cookieName = 'medstock_session';
const sessionKey = req => /(?:^|; *)medstock_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
const sessionCookie = (value, age) => cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
  (process.env.MEDSTOCK_SECURE_COOKIE === '1' ? '; Secure' : '');
db.exec('CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, date TEXT NOT NULL, data BLOB NOT NULL)');
const listFiles = db.prepare('SELECT id,name,size,date FROM files ORDER BY date DESC,rowid DESC');
const findFile = db.prepare('SELECT * FROM files WHERE id=?');
const insertFile = db.prepare('INSERT INTO files VALUES (?,?,?,?,?)');
const fileBytes = db.prepare('SELECT COALESCE(SUM(size),0) AS size FROM files');
const frontend = fileURLToPath(new URL('../frontend', import.meta.url));
const assets = new Map([
  ['/', ['index.html','text/html; charset=utf-8']], ['/app.js',['app.js','text/javascript']],
  ['/dashboard.js',['dashboard.js','text/javascript']], ['/import.js',['import.js','text/javascript']],
  ['/style.css',['style.css','text/css']], ['/inventory-template.csv',['inventory-template.csv','text/csv']],
  ['/inventory-still-life.webp',['inventory-still-life.webp','image/webp']],
  ['/playfair.woff2',['playfair.woff2','font/woff2']], ['/outfit.woff2',['outfit.woff2','font/woff2']], ['/dm-sans.woff2',['dm-sans.woff2','font/woff2']]
]);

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
  const json = (status, data) => res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
  const path = (req.url || '').split('?')[0];
  const headerToken = req.headers['x-stockfolio-session'];
  const token = tabSessions && typeof headerToken === 'string' && /^[a-f0-9]{64}$/.test(headerToken) ? headerToken : sessionKey(req);
  const signedIn = !password || (sessions.get(token) || 0) > Date.now();
  if (req.method === 'GET' && path === '/api/session') return json(200,{signedIn,local:!password});
  if (req.method === 'POST' && path === '/api/login') {
    try {
      const now = Date.now();
      if (now > resetFailures) { failures = 0; resetFailures = now + 60000; }
      if (failures >= 8) return json(429,{error:'Too many attempts. Try again in one minute.'});
      const credentials = await body(req,8192);
      if (!password || !timingSafeEqual(hash(String(credentials.password || '')),hash(password)) || String(credentials.username || '').trim().toLowerCase() !== user.toLowerCase()) {
        failures++;
        return json(401,{error:'Check your username and password.'});
      }
      failures = 0;
      for (const [key,expiry] of sessions) if (expiry <= now || key === token) sessions.delete(key);
      const next = randomBytes(32).toString('hex');
      sessions.set(next,now + 12 * 60 * 60 * 1000);
      res.setHeader('Set-Cookie',sessionCookie(next,43200));
      return json(200,{signedIn:true,...(tabSessions ? {tabToken:next} : {})});
    } catch {
      return json(400,{error:'Could not sign in.'});
    }
  }
  if (req.method === 'POST' && path === '/api/logout') {
    sessions.delete(token);
    res.setHeader('Set-Cookie',sessionCookie('',0));
    return json(200,{signedIn:false});
  }
  if (path.startsWith('/api/') && !signedIn) return json(401,{error:'Sign in to continue.'});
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
  if (req.method === 'GET' && path === '/api/state') return json(200,JSON.parse(get.get().state));
  if (req.method === 'POST' && path === '/api/actions') {
    try {
      const action = await body(req);
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = JSON.parse(get.get().state);
        const next = mutate(current,action,today(),randomUUID);
        save.run(JSON.stringify(next));
        db.exec('COMMIT');
        return json(200,next);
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
    return res.writeHead(200,{'Content-Type':type}).end(readFileSync(resolve(frontend,file)));
  }
  return json(404,{error:'Page not found.'});
});

server.listen(Number(process.env.PORT || 8080),host,() => {
  console.log('Stockfolio listening on port ' + server.address().port);
});
