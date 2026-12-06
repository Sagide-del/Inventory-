import PDFDocument from 'pdfkit';

const blue = '#0056D2';
const ink = '#172033';
const line = '#DCE5EF';

export async function invoicePdf(invoice, billing, logo) {
  const pdf = new PDFDocument({size:'A4',margin:44,info:{Title:'Invoice ' + invoice.id}});
  const chunks = [];
  const output = new Promise((resolve,reject)=>{
    pdf.on('data',chunk=>chunks.push(chunk));
    pdf.on('end',()=>resolve(Buffer.concat(chunks)));
    pdf.on('error',reject);
  });
  const left = pdf.page.margins.left;
  const width = pdf.page.width - left - pdf.page.margins.right;
  const amount = value => invoice.currency + ' ' + (value / 100).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
  const total = invoice.lines.reduce((sum,item)=>sum + item.qty * item.price,0);
  const payments = (invoice.payments || []).filter(Boolean);
  const received = invoice.paid && !payments.length ? total : payments.reduce((sum,item)=>sum + item.amount,0);
  const balance = total - received;
  const paragraph = (value,size=10,color=ink,bold=false) =>
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color).text(String(value || ''),left,pdf.y,{width});
  const rule = () => pdf.strokeColor(line).moveTo(left,pdf.y).lineTo(left+width,pdf.y).stroke();
  const ensureSpace = height => {
    if (pdf.y + height > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
  };

  pdf.image(logo,left,40,{fit:[75,53]});
  pdf.font('Helvetica-Bold').fontSize(28).fillColor(blue).text('Invoice',left,52,{width,align:'right'});
  pdf.fontSize(11).fillColor(ink).text(invoice.id,{width,align:'right'});
  pdf.y = 105;
  paragraph(invoice.business,15,ink,true);
  for (const value of [invoice.businessAddress,invoice.businessEmail,invoice.businessPhone,billing.kraPin && 'KRA PIN ' + billing.kraPin].filter(Boolean)) paragraph(value);
  pdf.moveDown();
  rule();
  pdf.moveDown();
  paragraph('Issued ' + invoice.date + '  |  ' + (invoice.paid ? 'Paid' : received ? 'Part paid' : 'Unpaid'),10,blue,true);
  pdf.moveDown();
  paragraph('Billed to',9,blue,true);
  paragraph(invoice.customer,13,ink,true);
  if (invoice.address) paragraph(invoice.address);
  pdf.moveDown();

  const columns = [width-229,42,92,95];
  function row(values, header = false) {
    pdf.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(header ? 9 : 10);
    const height = Math.max(...values.map((value,i)=>pdf.heightOfString(String(value),{width:columns[i]-12}))) + 15;
    if (!header && pdf.y + height > pdf.page.height - pdf.page.margins.bottom) {
      pdf.addPage();
      row(['Description','Qty','Rate','Amount'],true);
      pdf.font('Helvetica').fontSize(10);
    }
    const y = pdf.y;
    if (header) pdf.rect(left,y,width,height).fill('#EDF5FF');
    let x = left;
    values.forEach((value,i)=>{
      pdf.fillColor(header ? blue : ink).text(String(value),x+6,y+7,{width:columns[i]-12,align:i ? 'right' : 'left'});
      x += columns[i];
    });
    pdf.y = y+height;
    rule();
  }
  ensureSpace(44);
  row(['Description','Qty','Rate','Amount'],true);
  let visitId;
  for (const item of invoice.lines) {
    if (item.visitDate && item.visitId !== visitId) {
      ensureSpace(75);
      row(['Visit: ' + item.visitDate,'','',''],true);
      visitId = item.visitId;
    }
    const detail = [item.unit,item.sku,item.batch || item.serial].filter(Boolean).join(' / ');
    row([detail ? item.name + '\n' + detail : item.name,item.qty,amount(item.price),amount(item.qty*item.price)]);
  }
  ensureSpace(90);
  pdf.moveDown();
  for (const [label,value] of [['Invoice total',total],['Amount received',received],['Balance due',balance]]) {
    pdf.font('Helvetica-Bold').fontSize(11).fillColor(label === 'Balance due' ? blue : ink)
      .text(label + '   ' + amount(value),left,pdf.y,{width,align:'right'});
    pdf.moveDown(.45);
  }
  if (invoice.etimsReference) paragraph('eTIMS reference: ' + invoice.etimsReference);
  if (payments.length) {
    ensureSpace(45);
    pdf.moveDown();
    paragraph('Payments received',12,blue,true);
    for (const payment of payments) paragraph([payment.date,payment.mode,payment.reference,amount(payment.amount)].filter(Boolean).join('  |  '));
  }
  if (balance > 0) {
    const details = [
      billing.mpesaType && ['M-Pesa ' + billing.mpesaType,billing.mpesaNumber,billing.mpesaType === 'Paybill' && 'Account ' + (billing.mpesaAccount || invoice.id)].filter(Boolean).join('  |  '),
      billing.bankAccountNumber && ['Bank transfer',billing.bankName,billing.bankAccountName,'Account ' + billing.bankAccountNumber,billing.bankBranch].filter(Boolean).join('  |  '),
      invoice.paymentInstructions
    ].filter(Boolean);
    if (details.length) {
      ensureSpace(42);
      pdf.moveDown();
      paragraph('How to pay',12,blue,true);
      for (const detail of details) paragraph(detail);
    }
  }
  pdf.end();
  return output;
}
