// Sample mode for the invoice reader: answers in place of the Claude API when no API key is set.
// respond(body) gets the exact request the app would send to messages.create() and returns
// { json } matching the document_data schema. See lib/claude.js (useDemo).
//
// - The two built-in sample PDFs are recognised from their text and get their exact, correct data.
// - Other uploads: a text PDF is scanned with simple rules (vendor, number, dates, line items,
//   totals). Anything the scan can't read (photos, scanned or compressed-font PDFs) gets a clearly
//   labelled sample extraction so the screen still shows how a result looks.
const zlib = require('zlib');

// ---------- Exact data for the built-in samples ----------
const HARDWARE = {
  document_type: 'receipt',
  vendor: {
    name: 'Harbour Street Hardware & Supply Ltd (Demo)',
    address: '48 Harbour Street, Kingston',
    phone: '876-555-0123',
    email: '',
    tax_id: 'GCT Reg No: 000-000-000 (demo)',
  },
  customer: { name: '', address: '' },
  document_number: 'HS-204871',
  issue_date: '2026-12-04',
  due_date: '',
  currency: 'JMD',
  line_items: [
    { description: 'PVC pipe 1/2in x 10ft', quantity: 4, unit_price: 850, amount: 3400 },
    { description: 'PVC elbow 1/2in', quantity: 2, unit_price: 120, amount: 240 },
    { description: 'Pipe cement 250ml', quantity: 1, unit_price: 1150, amount: 1150 },
    { description: 'Masking tape 2in', quantity: 3, unit_price: 420, amount: 1260 },
    { description: 'Paint brush set (5pc)', quantity: 1, unit_price: 2300, amount: 2300 },
  ],
  subtotal: 8350,
  discount: null,
  tax: 1252.5,
  tax_label: 'GCT 15%',
  shipping: null,
  tip: null,
  total: 9602.5,
  amount_paid: 9602.5,
  payment_method: 'Visa ending 4417',
  category: 'supplies',
  confidence: 'high',
  unreadable: [],
  notes:
    'Cash sale paid in full by Visa ****4417 on 4 Dec 2026 at 10:42 (cashier: Rohan). Goods are not returnable after 7 days, so any return must be made by 11 Dec 2026.',
};

const COFFEE = {
  document_type: 'invoice',
  vendor: {
    name: 'Blue Ridge Coffee Roasters (Demo)',
    address: 'Mavis Bank, St Andrew, Jamaica',
    phone: '876-555-0188',
    email: 'accounts@blueridge-coffee.example',
    tax_id: 'TRN: 000-000-000 (demo)',
  },
  customer: { name: 'Coral Bay Day Spa', address: '12 Main Street, Ocho Rios' },
  document_number: 'BRC-2026-0419',
  issue_date: '2026-12-01',
  due_date: '2026-12-31',
  currency: 'JMD',
  line_items: [
    { description: 'Medium roast whole bean, 1 lb bag', quantity: 12, unit_price: 2800, amount: 33600 },
    { description: 'Herbal tea assortment, box of 50', quantity: 4, unit_price: 1950, amount: 7800 },
    { description: 'Raw cane sugar sticks, case of 500', quantity: 1, unit_price: 3200, amount: 3200 },
    { description: 'Delivery to Ocho Rios', quantity: 1, unit_price: 2500, amount: 2500 },
  ],
  subtotal: 47100,
  discount: 2355,
  tax: 6711.75,
  tax_label: 'GCT (15%)',
  shipping: null,
  tip: null,
  total: 51456.75,
  amount_paid: null,
  payment_method: 'Bank transfer',
  category: 'supplies',
  confidence: 'high',
  unreadable: [],
  notes:
    'Terms Net 30: pay JMD 51,456.75 by bank transfer by 31 Dec 2026 (not yet paid). The 5% loyalty discount (2,355.00) was taken before GCT. Delivery to Ocho Rios is billed as a line item, not as separate shipping.',
};

// A third document, used only to seed the "Processed" list on the first visit.
const FUEL = {
  document_type: 'receipt',
  vendor: {
    name: 'Palisadoes Fuel Stop (Demo)',
    address: 'Norman Manley Highway, Kingston',
    phone: '876-555-0164',
    email: '',
    tax_id: 'GCT Reg No: 000-000-000 (demo)',
  },
  customer: { name: '', address: '' },
  document_number: 'PFS-88213',
  issue_date: '2026-12-09',
  due_date: '',
  currency: 'JMD',
  line_items: [
    { description: 'E10 87 gasoline (litres)', quantity: 38.5, unit_price: 196.9, amount: 7580.65 },
    { description: 'Windscreen washer fluid 1L', quantity: 1, unit_price: 650, amount: 650 },
  ],
  subtotal: 8230.65,
  discount: null,
  tax: 97.5,
  tax_label: 'GCT 15% (washer fluid only)',
  shipping: null,
  tip: null,
  total: 8328.15,
  amount_paid: 8328.15,
  payment_method: 'Mastercard ending 2290',
  category: 'fuel',
  confidence: 'high',
  unreadable: [],
  notes: 'The pump price already includes fuel taxes, so GCT is charged on the washer fluid only.',
};

/** @type {<T>(o: T) => T} */
const clone = (o) => JSON.parse(JSON.stringify(o));

// Seed records for the "Processed" list, in the app's document shape (the server adds the checks).
const SEED_DOCS = [
  {
    id: 'seed-coffee',
    fileName: 'blue-ridge-coffee-invoice.pdf',
    fileType: 'application/pdf',
    bytes: 1480,
    daysAgo: 3,
    seconds: 6.8,
    data: COFFEE,
  },
  {
    id: 'seed-fuel',
    fileName: 'fuel-receipt-dec-09.jpg',
    fileType: 'image/jpeg',
    bytes: 214330,
    daysAgo: 2,
    seconds: 5.1,
    data: FUEL,
  },
  {
    id: 'seed-hardware',
    fileName: 'harbour-street-hardware-receipt.pdf',
    fileType: 'application/pdf',
    bytes: 1395,
    daysAgo: 1,
    seconds: 4.9,
    data: HARDWARE,
  },
].map((d) => ({ ...d, data: clone(d.data) }));

// ---------- Reading text out of a PDF (good enough for simple text PDFs) ----------
/** @type {Record<string, string>} */
const PDF_ESCAPES = { n: '\n', r: '', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' };
/** @param {string} s */
function unescapePdf(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, /** @type {string} */ c) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return PDF_ESCAPES[c];
  });
}
/**
 * @param {string} content
 * @returns {string[]}
 */
function textFromContent(content) {
  const out = [];
  let line = '';
  const re = /\[((?:\\.|[^\]\\])*)\]\s*TJ|\(((?:\\.|[^)\\])*)\)\s*(Tj|'|")|(T\*|Td|TD|Tm|ET)(?=[\s\[(]|$)/g;
  let m;
  while ((m = re.exec(content))) {
    if (m[1] !== undefined) {
      for (const p of m[1].matchAll(/\(((?:\\.|[^)\\])*)\)|(-?\d+(?:\.\d+)?)/g)) {
        if (p[1] !== undefined) line += unescapePdf(p[1]);
        else if (Number(p[2]) < -200) line += ' ';
      }
    } else if (m[2] !== undefined) {
      if (m[3] !== 'Tj' && line) {
        out.push(line);
        line = '';
      }
      line += unescapePdf(m[2]);
    } else if (line) {
      out.push(line);
      line = '';
    }
  }
  if (line) out.push(line);
  return out;
}
/** @param {Buffer} buffer */
function pdfText(buffer) {
  const raw = buffer.toString('latin1');
  const lines = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  let guard = 0;
  while ((m = re.exec(raw)) && guard++ < 400) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end === -1) break;
    let data = Buffer.from(raw.slice(start, end), 'latin1');
    re.lastIndex = end;
    if (/FlateDecode/.test(m[1])) {
      try {
        data = zlib.inflateSync(data);
      } catch {
        continue;
      }
    } else if (/\/Filter/.test(m[1])) continue;
    const text = data.toString('latin1');
    if (/\bBT\b/.test(text)) lines.push(...textFromContent(text));
  }
  return lines.map((l) => l.replace(/\s+$/g, '')).filter((l) => l.trim());
}

// ---------- Simple rules for other text documents ----------
/** @param {string | number} s */
const amt = (s) => Number(String(s).replace(/,/g, ''));
const MONEY = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{2})?|\\d+\\.\\d{2})';
/** @type {Record<string, number>} */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** @param {string | number} n */
const pad = (n) => String(n).padStart(2, '0');
/** @param {string} s */
function parseDate(s) {
  let m = s.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/\b(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ ,-]+(20\d{2})\b/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  m = s.match(/\b([A-Za-z]{3})[A-Za-z]* (\d{1,2}),? (20\d{2})\b/);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(m[2])}`;
  m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/); // day/month, as in Jamaica
  if (m && Number(m[2]) <= 12 && Number(m[1]) <= 31) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return '';
}
/** @param {string} line */
function lastMoney(line) {
  const all = [...line.matchAll(new RegExp(MONEY, 'g'))];
  return all.length ? amt(all[all.length - 1][1]) : null;
}

/** @param {string[]} lines */
function scanText(lines) {
  const text = lines.join('\n');
  const find = (/** @type {RegExp} */ re) => {
    for (const l of lines)
      if (re.test(l)) {
        const v = lastMoney(l);
        if (v !== null) return v;
      }
    return null;
  };
  const findLast = (/** @type {RegExp} */ re) => {
    let v = null;
    for (const l of lines)
      if (re.test(l)) {
        const x = lastMoney(l);
        if (x !== null) v = x;
      }
    return v;
  };
  const total = findLast(/\b(grand\s+total|total\s+due|amount\s+due|balance\s+due|total)\b/i);
  if (total === null) return null;
  const subtotal = find(/\bsub-?\s?total\b/i);
  const taxLine = lines.find(
    (l) => /\b(gct|vat|tax|hst|gst)\b/i.test(l) && lastMoney(l) !== null && !/\breg\b|\btrn\b|\bno[:.]/i.test(l),
  );
  const discountLine = lines.find((l) => /discount|\bless\b/i.test(l) && lastMoney(l) !== null);
  const shipping = find(/\b(shipping|freight)\b/i);
  const tip = find(/\b(tip|gratuity|service charge)\b/i);
  const paid = find(/\b(paid|tendered|amount paid)\b/i);

  const items = [];
  for (const l of lines) {
    if (/total|gct|vat|\btax\b|discount|paid|balance|change due/i.test(l)) continue;
    let m = l.match(new RegExp(`^\\s*(\\d+(?:\\.\\d+)?)\\s+(.+?)\\s+${MONEY}\\s+${MONEY}\\s*$`));
    if (m && /[a-z]/i.test(m[2])) {
      items.push({ description: m[2].trim(), quantity: Number(m[1]), unit_price: amt(m[3]), amount: amt(m[4]) });
      continue;
    }
    m = l.match(new RegExp(`^\\s*(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s+${MONEY}\\s+${MONEY}\\s*$`));
    if (m && /[a-z]/i.test(m[1])) {
      items.push({ description: m[1].trim(), quantity: Number(m[2]), unit_price: amt(m[3]), amount: amt(m[4]) });
      continue;
    }
    m = l.match(new RegExp(`^\\s*([A-Za-z].{2,}?)\\s{2,}${MONEY}\\s*$`));
    if (m) items.push({ description: m[1].trim(), quantity: 1, unit_price: amt(m[2]), amount: amt(m[2]) });
  }

  const vendorLine = lines.find((l) => /[A-Za-z]{3}/.test(l) && !/invoice|receipt|\btax\b|date|bill to/i.test(l)) || '';
  const numM = text.match(
    /\b(?:invoice|receipt|inv|bill|ref)\b[^\n]{0,14}?(?:no\.?|number|#)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,})/i,
  );
  const issueLine = lines.find((l) => /date/i.test(l) && parseDate(l)) || lines.find((l) => parseDate(l)) || '';
  const dueAt = (/** @type {string} */ l) => l.slice(l.search(/\bdue\b/i));
  const dueLine = lines.find((l) => /\bdue\b/i.test(l) && parseDate(dueAt(l)));
  const phone = (text.match(/\(?\d{3}\)?[ -]\d{3}-\d{4}/) || [''])[0];
  const email = (text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [''])[0];
  const taxId = (lines.find((l) => /\b(trn|gct reg|vat no|tax id|tin)\b/i.test(l)) || '')
    .replace(/^.*?\b(trn|gct reg(?: no)?|vat no|tax id|tin)\s*[:.]?\s*/i, '')
    .trim();
  const card = text.match(/\b(visa|mastercard|amex|debit)\b[^\n]*?(\d{4})\b/i);
  const currency = /US\$|\bUSD\b/.test(text)
    ? 'USD'
    : /\bTTD\b|TT\$/.test(text)
      ? 'TTD'
      : /\bEUR\b|€/.test(text)
        ? 'EUR'
        : /\bGBP\b|£/.test(text)
          ? 'GBP'
          : /\bCAD\b/.test(text)
            ? 'CAD'
            : 'JMD';
  const lower = text.toLowerCase();
  const category = /\bfuel\b|gasoline|diesel|petrol/.test(lower)
    ? 'fuel'
    : /restaurant|\bmeal|lunch|dinner|\bcafe\b/.test(lower)
      ? 'meals'
      : /electric|internet|light & power|utility/.test(lower)
        ? 'utilities'
        : /\brent\b|\blease\b/.test(lower)
          ? 'rent'
          : /hotel|flight|airline|taxi|travel/.test(lower)
            ? 'travel'
            : /advert|marketing|printing|flyer/.test(lower)
              ? 'marketing'
              : /consult|service|labour|repair|design/.test(lower)
                ? 'services'
                : /hardware|suppl|stationery|office/.test(lower)
                  ? 'supplies'
                  : 'other';
  const discount = discountLine ? Math.abs(Number(lastMoney(discountLine))) : null;
  const tax = taxLine ? lastMoney(taxLine) : null;
  const label = taxLine
    ? (taxLine.match(/\b(GCT|VAT|tax|HST|GST)\b(?:\s*\(?\d+(?:\.\d+)?\s?%\)?)?/i) || [''])[0].trim()
    : '';
  return {
    document_type: /invoice/i.test(text)
      ? 'invoice'
      : /receipt/i.test(text)
        ? 'receipt'
        : /quote|estimate/i.test(text)
          ? 'quote'
          : /\bbill\b/i.test(text)
            ? 'bill'
            : 'other',
    vendor: { name: vendorLine.trim().slice(0, 120), address: '', phone, email, tax_id: taxId.slice(0, 60) },
    customer: { name: ((text.match(/bill(?:ed)? to[:\s]+([^,\n]+)/i) || [])[1] || '').trim(), address: '' },
    document_number: numM ? numM[1] : '',
    issue_date: parseDate(issueLine),
    due_date: dueLine ? parseDate(dueAt(dueLine)) : '',
    currency,
    line_items: items.slice(0, 60),
    subtotal,
    discount,
    tax,
    tax_label: label,
    shipping,
    tip,
    total,
    amount_paid: paid,
    payment_method: card
      ? `${card[1][0].toUpperCase()}${card[1].slice(1).toLowerCase()} ending ${card[2]}`
      : /\bcash\b/i.test(text)
        ? 'Cash'
        : /bank transfer|\bwire\b/i.test(text)
          ? 'Bank transfer'
          : '',
    category,
    confidence: 'low',
    unreadable: [],
    notes:
      'Sample mode: this demo is running without a Claude API key, so this file was read with a simple text scan instead of Claude. Check every field before you rely on it.',
  };
}

// A clearly labelled stand-in when the demo can't read the file at all (photos, scans).
/** @param {string} kind */
function genericSample(kind) {
  return {
    document_type: 'receipt',
    vendor: {
      name: 'Sample result: Island Office Supplies (Demo)',
      address: '15 Constant Spring Road, Kingston 10',
      phone: '876-555-0177',
      email: 'sales@islandoffice.example',
      tax_id: 'GCT Reg No: 000-000-000 (demo)',
    },
    customer: { name: '', address: '' },
    document_number: 'SAMPLE-1042',
    issue_date: '2026-12-15',
    due_date: '',
    currency: 'JMD',
    line_items: [
      { description: 'Printer paper A4, ream of 500', quantity: 5, unit_price: 1250, amount: 6250 },
      { description: 'Black ink cartridge', quantity: 2, unit_price: 3400, amount: 6800 },
      { description: 'Ballpoint pens, box of 12', quantity: 1, unit_price: 720, amount: 720 },
    ],
    subtotal: 13770,
    discount: null,
    tax: 2065.5,
    tax_label: 'GCT 15%',
    shipping: null,
    tip: null,
    total: 15835.5,
    amount_paid: 15835.5,
    payment_method: 'Cash',
    category: 'supplies',
    confidence: 'low',
    unreadable: [],
    notes: `SAMPLE RESULT, not read from your ${kind}. This demo is running without a Claude API key, so it can't read uploaded files; these values only show how a reading looks. Try the two built-in samples for real results.`,
  };
}

/**
 * @param {ClaudeRequest} body
 * @returns {SampleOutput}
 */
function respond(body) {
  const content = body.messages?.[0]?.content;
  const block = Array.isArray(content) ? content.find((b) => b && (b.type === 'document' || b.type === 'image')) : null;
  if (!block) return { json: genericSample('file') };
  if (block.type === 'image') return { json: genericSample('photo') };
  /** @type {string[]} */
  let lines = [];
  try {
    const pdf = /** @type {{ source?: { data?: string } }} */ (block);
    lines = pdfText(Buffer.from(pdf.source?.data || '', 'base64'));
  } catch {
    lines = [];
  }
  const text = lines.join('\n');
  if (text.includes('HS-204871') && /HARBOUR STREET HARDWARE/i.test(text)) return { json: clone(HARDWARE) };
  if (text.includes('BRC-2026-0419') && /BLUE RIDGE COFFEE/i.test(text)) return { json: clone(COFFEE) };
  let scanned = null;
  try {
    scanned = lines.length ? scanText(lines) : null;
  } catch {
    scanned = null;
  }
  return { json: scanned || genericSample('PDF') };
}

module.exports = { respond, SEED_DOCS };
