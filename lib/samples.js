// Two fictional sample documents, built as real PDFs at start-up, so the app needs no binary assets.
/** @param {string[]} lines */
function makePdf(lines) {
  /** @param {string} l */
  const esc = (l) => l.replace(/[()\\]/g, '\\$&');
  const content = `BT /F1 10 Tf 56 760 Td 14 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
  ];
  let pdf = '%PDF-1.4\n';
  /** @type {number[]} */
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

/** @type {Record<string, { name: string, label: string, lines: string[] }>} */
const SAMPLES = {
  'hardware-receipt': {
    name: 'harbour-street-hardware-receipt.pdf',
    label: 'Hardware store receipt',
    lines: [
      'HARBOUR STREET HARDWARE & SUPPLY LTD (DEMO)',
      '48 Harbour Street, Kingston   Tel 876-555-0123',
      'GCT Reg No: 000-000-000 (demo)',
      '',
      'CASH SALE RECEIPT        No. HS-204871',
      'Date: 2026-12-04   Time: 10:42   Cashier: Rohan',
      '------------------------------------------------',
      'QTY  ITEM                     UNIT      AMOUNT',
      '  4  PVC pipe 1/2in x 10ft     850.00    3,400.00',
      '  2  PVC elbow 1/2in           120.00      240.00',
      '  1  Pipe cement 250ml       1,150.00    1,150.00',
      '  3  Masking tape 2in          420.00    1,260.00',
      '  1  Paint brush set (5pc)   2,300.00    2,300.00',
      '------------------------------------------------',
      '                         SUBTOTAL        8,350.00',
      '                         GCT 15%         1,252.50',
      '                         TOTAL JMD       9,602.50',
      '',
      'PAID: VISA ****4417                       9,602.50',
      'Goods sold are not returnable after 7 days.',
      'Thank you for shopping with us!',
    ],
  },
  'supplier-invoice': {
    name: 'blue-ridge-coffee-invoice.pdf',
    label: 'Supplier invoice',
    lines: [
      'BLUE RIDGE COFFEE ROASTERS (DEMO)',
      'Mavis Bank, St Andrew, Jamaica',
      'accounts@blueridge-coffee.example   876-555-0188',
      'TRN: 000-000-000 (demo)',
      '',
      'TAX INVOICE',
      'Invoice No: BRC-2026-0419',
      'Invoice date: 01 Dec 2026        Due date: 31 Dec 2026',
      'Terms: Net 30',
      '',
      'Bill to: Coral Bay Day Spa, 12 Main Street, Ocho Rios',
      '',
      'Description                          Qty   Unit price      Amount',
      'Medium roast whole bean, 1 lb bag     12     2,800.00   33,600.00',
      'Herbal tea assortment, box of 50        4     1,950.00    7,800.00',
      'Raw cane sugar sticks, case of 500      1     3,200.00    3,200.00',
      'Delivery to Ocho Rios                   1     2,500.00    2,500.00',
      '',
      '                                        Subtotal          47,100.00',
      '                                        Loyalty discount   -2,355.00',
      '                                        GCT (15%)           6,711.75',
      '                                        TOTAL DUE (JMD)    51,456.75',
      '',
      'Pay by bank transfer within 30 days. Thank you for your business.',
    ],
  },
};

/** A sample document as a PDF, or null. @param {string} id */
function sample(id) {
  const s = SAMPLES[id];
  return s ? { name: s.name, label: s.label, buffer: makePdf(s.lines) } : null;
}

module.exports = { sample, SAMPLES, makePdf };
