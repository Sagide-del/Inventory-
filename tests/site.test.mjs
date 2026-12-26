import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {products} from '../backend/site.mjs';

test('public pages, links and enquiry limits', async () => {
  const directory = await mkdtemp(join(tmpdir(),'medistra-site-'));
  const server = spawn(process.execPath,['backend/server.mjs'],{
    env:{...process.env,HOST:'127.0.0.1',PORT:'0',MEDSTOCK_DB:join(directory,'site.sqlite'),MEDSTOCK_PASSWORD:'test-only'},
    stdio:['ignore','pipe','inherit']
  });
  try {
    const [line] = await once(createInterface({input:server.stdout}),'line');
    const site = 'http://127.0.0.1:' + line.match(/port (\d+)/)[1];
    const seen = new Set(['/']);
    for (const path of seen) {
      const response = await fetch(site + path,{headers:{Accept:'text/html'}});
      assert.equal(response.status,200,path);
      if (!response.headers.get('content-type').startsWith('text/html') || path === '/staff') continue;
      const html = await response.text();
      assert.doesNotMatch(html,/<!--\w+-->|\{\{/,path);
      for (const [,link] of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) seen.add(link);
    }
    assert.ok(seen.has('/staff') && seen.has('/privacy') && seen.has('/blog'));
    const home = await (await fetch(site + '/')).text();
    for (const product of products) assert.ok(home.includes(`data-quote="${product.name}"`),product.name);
    assert.equal((home.match(/<h1/g) || []).length,1);

    const missing = await fetch(site + '/no-such-page',{headers:{Accept:'text/html'}});
    assert.equal(missing.status,404);
    assert.match(await missing.text(),/could not find that page/);

    const enquire = extra => fetch(site + '/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:randomUUID(),kind:'quote',name:'Sample',phone:'0700000000',subject:'Inadine',...extra})});
    for (let count = 0; count < 5; count++) assert.equal((await enquire()).status,201);
    assert.equal((await enquire()).status,429);

    const staff = await fetch(site + '/staff');
    assert.equal(staff.headers.get('x-frame-options'),'SAMEORIGIN');
    assert.match(await staff.text(),/staff\.css\?v=[a-f0-9]{10}"/);

    // Failed sign-ins block only the visitor who made them.
    const signIn = (visitor,password) => fetch(site + '/api/login',{method:'POST',headers:{'Content-Type':'application/json','X-Real-IP':visitor},
      body:JSON.stringify({username:'medstock',password})});
    for (let count = 0; count < 8; count++) assert.equal((await signIn('192.0.2.1','wrong')).status,401);
    assert.equal((await signIn('192.0.2.1','test-only')).status,429);
    const session = await signIn('192.0.2.2','test-only');
    assert.equal(session.status,200);

    const cookie = session.headers.get('set-cookie').split(';')[0];
    const listed = async () => (await fetch(site + '/api/enquiries',{headers:{cookie}})).json();
    const [{id}] = await listed();
    const mark = (handled,headers = {cookie}) => fetch(site + '/api/enquiries/' + id,{method:'PATCH',
      headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({handled})});
    assert.equal((await mark(true,{})).status,401);
    for (const handled of [true,false]) {
      assert.equal((await mark(handled)).status,200);
      assert.equal(Boolean((await listed()).find(item=>item.id === id).handled),handled);
    }
  } finally {
    server.kill();
    await once(server,'exit');
    await rm(directory,{recursive:true,force:true});
  }
});
