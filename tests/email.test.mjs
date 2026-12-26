import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

test('saved quotations and invoices get the corrected business email and address', async () => {
  const directory = await mkdtemp(join(tmpdir(),'medistra-email-'));
  const file = join(directory,'email.sqlite');
  const {MEDSTOCK_PASSWORD,...env} = process.env;
  const run = async work => {
    const server = spawn(process.execPath,['backend/server.mjs'],{env:{...env,HOST:'127.0.0.1',PORT:'0',MEDSTOCK_DB:file},stdio:['ignore','pipe','inherit']});
    try {
      const [line] = await once(createInterface({input:server.stdout}),'line');
      return await work('http://127.0.0.1:' + line.match(/port (\d+)/)[1]);
    } finally { server.kill(); await once(server,'exit'); }
  };
  const read = site => fetch(site + '/api/state').then(response=>response.json());
  try {
    await run(async site => {
      const act = async action => {
        const response = await fetch(site + '/api/actions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)});
        assert.equal(response.status,200);
        return response.json();
      };
      const {products:[product]} = await act({type:'product',product:{name:'Sample',sku:'S-1',category:'Prosthetics',unit:'Piece',price:5000,cost:0,qty:5}});
      const lines = [{product:product.id,qty:1,price:5000}];
      await act({type:'sale',currency:'KES',customer:'Sample clinic',address:'Eldoret',lines});
      await act({type:'quote',currency:'KES',customer:'Sample clinic',lines});
    });
    const db = new DatabaseSync(file);
    const stored = JSON.parse(db.prepare('SELECT state FROM workspace').get().state);
    const expected = structuredClone(stored);
    const issuer = (state,businessEmail,businessAddress) => {
      for (const document of [...state.sales,...state.quotes]) Object.assign(document,{businessEmail,businessAddress});
    };
    issuer(stored,'medistratherapheuticsltd@gmail.com','Daima Towers M4, Eldoret');
    issuer(expected,'medistratherapeuticsltd@gmail.com','Kenya');
    assert.equal(expected.sales[0].address,'Eldoret');
    db.prepare('UPDATE workspace SET state=?').run(JSON.stringify(stored));
    db.exec('PRAGMA user_version=0');
    db.close();
    await run(async site => {
      const state = await read(site);
      assert.deepEqual([state.sales,state.quotes],[expected.sales,expected.quotes]);
      const pdf = await fetch(site + '/api/invoices/INV-0001/pdf');
      assert.equal(pdf.status,200);
    });
    const after = new DatabaseSync(file);
    assert.doesNotMatch(after.prepare('SELECT state FROM workspace').get().state,/therapheutics/i);
    // An address on a document issued later is kept.
    issuer(expected,'medistratherapeuticsltd@gmail.com','New Street, Nairobi');
    after.prepare('UPDATE workspace SET state=?').run(JSON.stringify(expected));
    after.close();
    await run(async site => assert.equal((await read(site)).sales[0].businessAddress,'New Street, Nairobi'));
  } finally { await rm(directory,{recursive:true,force:true}); }
});
