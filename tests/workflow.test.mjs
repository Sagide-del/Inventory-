import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

test('inventory import, quotations, sale allocation, restart and invoice payment', async () => {
  const directory = await mkdtemp(join(tmpdir(),'medstock-'));
  let server;
  try {
    async function boot() {
      server = spawn(process.execPath,['backend/server.mjs'],{
        env:{...process.env,HOST:'127.0.0.1',PORT:'0',MEDSTOCK_DB:join(directory,'workspace.sqlite'),MEDSTOCK_PASSWORD:''},
        stdio:['ignore','pipe','inherit']
      });
      const output = createInterface({input:server.stdout});
      const [line] = await once(output,'line');
      return 'http://127.0.0.1:' + line.match(/port (\d+)/)[1];
    }
    async function stop() {
      if (!server || server.exitCode !== null || server.signalCode) return;
      const exit = once(server,'exit');
      server.kill();
      await exit;
    }
    let site = await boot();
    async function action(value, status = 200) {
      const response = await fetch(site + '/api/actions',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)
      });
      assert.equal(response.status,status);
      return response.json();
    }
    const imageResponse = await fetch(site + '/api/product-images',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'gloves.png',type:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9JQ0YAAAAASUVORK5CYII='})
    });
    assert.equal(imageResponse.status,201);
    const image = await imageResponse.json();
    const pictured = await action({type:'product',product:{name:'Featured gloves',sku:'PIC-GLV',unit:'Box',price:5000,qty:2,
      imageId:image.id,description:'Sterile gloves for clinical use.'}});
    assert.equal(pictured.products.find(product=>product.sku === 'PIC-GLV').imageId,image.id);
    const catalogue = await (await fetch(site + '/api/catalogue')).json();
    assert.equal(catalogue[0].name,'Featured gloves');
    assert.equal(catalogue[0].description,'Sterile gloves for clinical use.');
    assert.equal((await fetch(site + catalogue[0].image)).headers.get('content-type'),'image/png');
    const deletedProduct = await action({type:'delete-product',id:pictured.products.find(product=>product.sku === 'PIC-GLV').id});
    assert.equal(deletedProduct.products.some(product=>product.sku === 'PIC-GLV'),false);
    const item = {name:'Exam gloves',sku:'GLV',unit:'Box',price:5000,qty:3};
    const early = {...item,batch:'EARLY',expiry:'2099-01-01'};
    const late = {...item,batch:'LATE',expiry:'2099-02-01'};
    const expired = {...item,batch:'OLD',expiry:'2000-01-01',qty:20};
    const imported = await action({type:'import',products:[late,early,expired]});
    assert.equal(imported.products.length,3);
    const rejected = await action({type:'import',products:[{...item,batch:'NEW'},early]},400);
    assert.match(rejected.error,/Row 3/);
    const client = {currency:'KES',customer:'Sample Clinic',address:'Sample Road'};
    const lines = [{product:imported.products[0].id,price:4700,qty:5}];
    const quote = await action({type:'quote',...client,lines});
    assert.equal(quote.products[1].qty,3);
    assert.equal(quote.products.length,3);
    await action({type:'settings',currency:'KES',business:'Example Supplier',mpesaType:'Paybill',mpesaNumber:'123456',
      bankName:'Example Bank',bankAccountName:'Example Supplier',bankAccountNumber:'000123',kraPin:'P123456789A'});
    const sale = await action({type:'convert',id:quote.quotes[0].id});
    assert.equal(sale.sales[0].billing.mpesaNumber,'123456');
    assert.equal(sale.sales[0].billing.bankAccountNumber,'000123');
    const referenced = await action({type:'etims-reference',id:sale.sales[0].id,reference:'TEST-ETIMS-001'});
    assert.equal(referenced.sales[0].etimsReference,'TEST-ETIMS-001');
    assert.deepEqual(sale.sales[0].lines.map(({batch,qty,price})=>[batch,qty,price]),[['EARLY',3,4700],['LATE',2,4700]]);
    assert.equal(sale.products[2].qty,20);
    const duplicate = await action({type:'convert',id:quote.quotes[0].id},400);
    assert.match(duplicate.error,/already converted/);
    const tooMany = await action({type:'sale',...client,lines},400);
    assert.match(tooMany.error,/Insufficient/);
    const received = await action({type:'receive',id:sale.products[0].id,qty:2});
    assert.equal(received.products[0].qty,3);
    const partial = await action({type:'payment',id:sale.sales[0].id,amount:5000,mode:'M-Pesa',reference:'TEST-01'});
    assert.equal(partial.sales[0].paid,false);
    assert.equal(partial.sales[0].payments[0].reference,'TEST-01');
    await action({type:'payment',id:sale.sales[0].id,amount:23500,mode:'Cash'},400);
    const paid = await action({type:'payment',id:sale.sales[0].id,amount:18500,mode:'Bank transfer'});
    assert.equal(paid.sales[0].paid,true);
    await stop();
    site = await boot();
    const restored = await (await fetch(site + '/api/state')).json();
    assert.deepEqual(restored,paid);
    for (const path of ['/','/app.js','/dashboard.js','/style.css','/import.js','/outfit.woff2','/dm-sans.woff2','/inventory-template.csv',
      '/blog/wound-care-supplies-kenya','/blog/home-nursing-care-kenya','/blog/prosthetic-components-kenya','/blog/medical-equipment-quotation-kenya']) {
      assert.equal((await fetch(site+path)).status,200);
    }
    await stop();
  } finally {
    server?.kill();
    await rm(directory,{recursive:true,force:true});
  }
});
