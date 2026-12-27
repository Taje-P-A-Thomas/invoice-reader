// App 8: AI Invoice & Receipt Reader
// Upload a PDF or a photo. Claude reads it directly (PDF and vision input) and returns the
// vendor, dates, totals and line items as structured JSON. The server checks the maths, keeps a
// history, and exports everything to CSV for a spreadsheet or accounting software.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { MODEL, structured, errorHandler, useDemo, aiStatus } = require('./lib/claude');
const demo = require('./demo');
useDemo(demo);
const { createStore, dataMiddleware } = require('./lib/store');
const { rateLimit } = require('./lib/ratelimit');
const { report } = require('./lib/dashboard');
const { sample, SAMPLES } = require('./lib/samples');
const { sendCsv, itemRows, summaryRows } = require('./csv-export');
const { DOC_TYPES, CATEGORIES, SYSTEM, extractTool } = require('./extraction-schema');

const APP_ID = 'invoice-reader';
const PORT = process.env.PORT || 3008;
// Documents visitors read clear at midnight (Jamaica time); the sample documents stay.
const db = createStore('invoices', /** @type {InvoiceStoreData} */ ({ documents: [], seeded: false }), {
  daily: ['documents'],
});
const MAX_FILE_MB = 4; // Vercel accepts request bodies up to 4.5 MB
const MAX_IMAGE_MB = 5; // Claude's limit per image
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 } });

// ---------- Helpers ----------
/** The file's type from its first bytes, or null. @param {Buffer} buffer */
function sniff(buffer) {
  const head = buffer.subarray(0, 16);
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (head[0] === 0x89 && head.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  if (head.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (
    head
      .subarray(4, 12)
      .toString('latin1')
      .match(/ftyp(heic|heix|mif1|hevc)/)
  )
    return 'image/heic';
  return null;
}
/** A number rounded to cents, or null. @param {unknown} v @returns {number | null} */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
/** Equal to within half a percent (at least 1). @param {number} a @param {number} b */
const close = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);

/**
 * A document's data as Claude (or the edit form) sent it: any field may be missing or of the wrong type.
 * @typedef {{ [field: string]: unknown, vendor?: { [field: string]: unknown },
 *   customer?: { [field: string]: unknown } }} RawInvoice
 */

/**
 * The data trimmed to size, with numbers rounded, dates checked and unknown values set to defaults.
 * @param {RawInvoice} d
 * @returns {InvoiceData}
 */
function clean(d) {
  /** @param {unknown} v @param {number} [n] */
  const s = (v, n = 300) =>
    String(v ?? '')
      .trim()
      .slice(0, n);
  /** @param {unknown} v */
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(s(v)) ? s(v) : '');
  return {
    document_type:
      typeof d.document_type === 'string' && DOC_TYPES.includes(d.document_type) ? d.document_type : 'other',
    vendor: {
      name: s(d.vendor?.name, 160),
      address: s(d.vendor?.address),
      phone: s(d.vendor?.phone, 60),
      email: s(d.vendor?.email, 120),
      tax_id: s(d.vendor?.tax_id, 60),
    },
    customer: { name: s(d.customer?.name, 160), address: s(d.customer?.address) },
    document_number: s(d.document_number, 80),
    issue_date: date(d.issue_date),
    due_date: date(d.due_date),
    currency: /^[A-Z]{3}$/.test(s(d.currency).toUpperCase()) ? s(d.currency).toUpperCase() : 'JMD',
    line_items: (Array.isArray(d.line_items) ? d.line_items : []).slice(0, 200).map((li) => ({
      description: s(li.description, 300),
      quantity: num(li.quantity),
      unit_price: num(li.unit_price),
      amount: num(li.amount),
    })),
    subtotal: num(d.subtotal),
    discount: num(d.discount) === null ? null : Math.abs(/** @type {number} */ (num(d.discount))),
    tax: num(d.tax),
    tax_label: s(d.tax_label, 60),
    shipping: num(d.shipping),
    tip: num(d.tip),
    total: num(d.total),
    amount_paid: num(d.amount_paid),
    payment_method: s(d.payment_method, 80).replace(/\b(\d{4})[\d\s-]{8,}(\d{4})\b/g, '**** $2'),
    category: typeof d.category === 'string' && CATEGORIES.includes(d.category) ? d.category : 'other',
    confidence:
      typeof d.confidence === 'string' && ['high', 'medium', 'low'].includes(d.confidence) ? d.confidence : 'medium',
    unreadable: (Array.isArray(d.unreadable) ? d.unreadable : []).map((x) => s(x, 80)).slice(0, 20),
    notes: s(d.notes, 600),
  };
}

/**
 * Arithmetic checks a bookkeeper would do by hand.
 * @param {InvoiceData} d
 * @returns {MathCheck[]}
 */
function checks(d) {
  /** @type {MathCheck[]} */
  const out = [];
  const items = d.line_items.filter((li) => li.amount !== null);
  d.line_items.forEach((li, i) => {
    if (
      li.quantity !== null &&
      li.unit_price !== null &&
      li.amount !== null &&
      !close(li.quantity * li.unit_price, li.amount)
    ) {
      out.push({
        ok: false,
        label: `Line ${i + 1}: ${li.quantity} × ${li.unit_price} is ${num(li.quantity * li.unit_price)}, not ${li.amount}`,
      });
    }
  });
  // items holds only the lines with an amount, and a sum of numbers is a number.
  const lineSum = /** @type {number} */ (num(items.reduce((s, li) => s + /** @type {number} */ (li.amount), 0)));
  if (items.length && d.subtotal !== null) {
    out.push(
      close(lineSum, d.subtotal)
        ? { ok: true, label: 'Line items add up to the subtotal' }
        : { ok: false, label: `Line items add up to ${lineSum}, but the subtotal says ${d.subtotal}` },
    );
  }
  const base = d.subtotal ?? (items.length ? lineSum : null);
  if (base !== null && d.total !== null) {
    const expected = /** @type {number} */ (
      num(base - (d.discount || 0) + (d.tax || 0) + (d.shipping || 0) + (d.tip || 0))
    );
    out.push(
      close(expected, d.total)
        ? { ok: true, label: 'Subtotal, discount and tax add up to the total' }
        : { ok: false, label: `Expected a total of ${expected}, the document says ${d.total}` },
    );
  }
  if (d.subtotal && d.tax) {
    const rate = Math.round((d.tax / Math.max(1, d.subtotal - (d.discount || 0))) * 1000) / 10;
    out.push({ ok: true, info: true, label: `Tax works out to ${rate}%` });
  }
  if (d.total === null) out.push({ ok: false, label: 'No total found' });
  if (d.due_date && d.issue_date && d.due_date < d.issue_date)
    out.push({ ok: false, label: 'Due date is before the issue date' });
  return out;
}

// The same document never piles up twice in "Processed": an identical file returns the saved copy
// (no second read, so no extra AI cost), and a different file of the same document (same vendor,
// number, date and total, e.g. a re-scan) replaces the older row.
/** @param {InvoiceData} a @param {InvoiceData} b */
const sameDoc = (a, b) => {
  /** @param {InvoiceData} d */
  const key = (d) =>
    [d.vendor?.name, d.document_number, d.issue_date, d.total]
      .map((v) =>
        String(v ?? '')
          .trim()
          .toLowerCase(),
      )
      .join('|');
  return Boolean(a.vendor?.name) && key(a) === key(b);
};
/** @param {SavedDocument} doc */
function moveToTop(doc) {
  const list = db.data.documents;
  const i = list.indexOf(doc);
  if (i > 0) {
    list.splice(i, 1);
    db.push('documents', doc, 150);
  }
}

/**
 * Read a document with Claude (or return the saved copy of the same file).
 * @param {Buffer} buffer
 * @param {string} fileName
 * @returns {Promise<SavedDocument>}
 */
async function extract(buffer, fileName) {
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const seen = db.data.documents.find((d) => d.hash === hash);
  if (seen) {
    moveToTop(seen);
    return { ...seen, duplicate: true };
  }
  const type = sniff(buffer);
  if (type === 'image/heic') {
    throw Object.assign(
      new Error(
        'iPhone HEIC photos aren\'t supported yet. Take a screenshot of it, or set the camera to "Most Compatible" (JPEG).',
      ),
      { status: 415 },
    );
  }
  if (!type) {
    throw Object.assign(new Error('Upload a PDF, JPG, PNG, WebP or GIF.'), { status: 415 });
  }
  if (type !== 'application/pdf' && buffer.length > MAX_IMAGE_MB * 1024 * 1024) {
    throw Object.assign(new Error(`Photos must be under ${MAX_IMAGE_MB} MB. Try a smaller photo or a PDF.`), {
      status: 413,
    });
  }
  const data64 = buffer.toString('base64');
  /** @type {ClaudeContentBlockParam} */
  const block =
    type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: type, data: data64 } }
      : {
          type: 'image',
          source: {
            type: 'base64',
            media_type: /** @type {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'} */ (type),
            data: data64,
          },
        };
  const started = Date.now();
  const answer = await structured({
    system: SYSTEM,
    messages: [{ role: 'user', content: [block, { type: 'text', text: 'Read this document and return its data.' }] }],
    tool: extractTool,
    maxTokens: 8000,
  });
  // Structured outputs return a JSON object (matching extractTool.input_schema).
  const fields = clean(/** @type {RawInvoice} */ (answer.data));
  /** @type {SavedDocument} */
  const doc = {
    id: crypto.randomBytes(5).toString('hex'),
    fileName: String(fileName || 'document')
      .replace(/[^\w.\- ]+/g, '_')
      .slice(0, 120),
    fileType: type,
    bytes: buffer.length,
    extractedAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    data: fields,
    hash,
    checks: [],
  };
  doc.checks = checks(fields);
  const before = db.data.documents.length;
  db.data.documents = db.data.documents.filter(
    (d) => !sameDoc(d.data, fields) && !(d.sample && d.fileName === doc.fileName),
  );
  if (db.data.documents.length < before) doc.replaced = true;
  db.push('documents', doc, 150);
  report(APP_ID, 'document_extracted', {
    kind: fields.document_type,
    vendor: fields.vendor.name.slice(0, 60),
    total: fields.total,
    currency: fields.currency,
    items: fields.line_items.length,
  });
  return doc;
}

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public'))); // local only: on Vercel, public/ is served by the CDN
app.get('/api/ai-status', (req, res) => res.json(aiStatus()));
app.use(dataMiddleware());

app.get('/api/meta', (req, res) =>
  res.json({
    model: MODEL,
    maxFileMb: MAX_FILE_MB,
    maxImageMb: MAX_IMAGE_MB,
    categories: CATEGORIES,
    documentTypes: DOC_TYPES,
    samples: Object.entries(SAMPLES).map(([id, s]) => ({ id, label: s.label, name: s.name })),
  }),
);

app.get('/api/samples/:id.pdf', (req, res) => {
  const s = sample(req.params.id);
  if (!s) return res.status(404).json({ error: 'No such sample.' });
  res.set('content-type', 'application/pdf');
  res.set('content-disposition', `inline; filename="${s.name}"`);
  return res.send(s.buffer);
});

app.post('/api/extract', rateLimit({ max: Number(process.env.RATE_LIMIT_MAX || 40) }), (req, res, next) => {
  upload.single('file')(req, res, async (err) => {
    try {
      if (err?.code === 'LIMIT_FILE_SIZE')
        return res.status(413).json({ error: `Files must be under ${MAX_FILE_MB} MB.` });
      if (err) throw err;
      if (!req.file) return res.status(400).json({ error: 'Choose a PDF or photo to upload.' });
      return res.json({ document: await extract(req.file.buffer, req.file.originalname) });
    } catch (e) {
      return next(e);
    }
  });
});

app.post('/api/extract-sample', rateLimit(), async (req, res, next) => {
  try {
    const s = sample(String(req.body?.id || ''));
    if (!s) return res.status(404).json({ error: 'No such sample.' });
    res.json({ document: await extract(s.buffer, s.name) });
  } catch (err) {
    next(err);
  }
});

// The "Processed" list always shows the sample documents (sample: true), so a first visit never lands
// on an empty list. Fixed ids keep it safe when several instances add them at the same moment. A sample
// that a visitor has read live (same file name) is not added twice. SAMPLE_DATA=0 turns this off.
function ensureSeed() {
  if (process.env.SAMPLE_DATA === '0') return;
  const now = Date.now();
  for (const s of demo.SEED_DOCS) {
    if (db.data.documents.some((d) => d.id === s.id || d.fileName === s.fileName)) continue;
    const data = clean(s.data);
    db.data.documents.push({
      id: s.id,
      fileName: s.fileName,
      fileType: s.fileType,
      bytes: s.bytes,
      seconds: s.seconds,
      extractedAt: new Date(now - s.daysAgo * 86400000).toISOString(),
      data,
      checks: checks(data),
      sample: true,
    });
  }
}
app.use('/api/documents', (req, res, next) => {
  if (req.method === 'GET') ensureSeed();
  next();
});

/** @param {string} id */
const find = (id) => db.data.documents.find((d) => d.id === id);
// A sample a visitor removes stays hidden for 12 hours instead of coming straight back.
/** @param {SavedDocument} d */
const shown = (d) => !(d.hiddenUntil && Date.parse(d.hiddenUntil) > Date.now());
app.get('/api/documents', (req, res) =>
  res.json({
    documents: db.data.documents
      .filter(shown)
      .sort((a, b) => String(b.extractedAt).localeCompare(String(a.extractedAt)))
      .map(({ id, fileName, extractedAt, data, checks: c }) => ({
        id,
        fileName,
        extractedAt,
        vendor: data.vendor.name,
        total: data.total,
        currency: data.currency,
        type: data.document_type,
        issues: c.filter((x) => !x.ok).length,
      })),
  }),
);
app.get('/api/documents.csv', (req, res) =>
  sendCsv(
    res,
    req.query.view === 'items' ? 'line-items.csv' : 'documents.csv',
    req.query.view === 'items'
      ? itemRows(db.data.documents.filter(shown))
      : summaryRows(db.data.documents.filter(shown)),
  ),
);
app.get('/api/documents/:id.csv', (req, res) => {
  const doc = find(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Not found.' });
  return sendCsv(
    res,
    `${doc.data.vendor.name || 'document'}-${doc.data.document_number || doc.id}.csv`.replace(/[^\w.\-]+/g, '-'),
    itemRows([doc]),
  );
});
app.get('/api/documents/:id', (req, res) => {
  const doc = find(req.params.id);
  return doc ? res.json({ document: doc }) : res.status(404).json({ error: 'Not found.' });
});

// Save corrections made in the table, then re-run the checks.
app.put('/api/documents/:id', (req, res) => {
  const doc = find(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Not found.' });
  if (!req.body?.data || typeof req.body.data !== 'object')
    return res.status(400).json({ error: 'Send the corrected data.' });
  doc.data = clean({
    ...doc.data,
    ...req.body.data,
    vendor: { ...doc.data.vendor, ...req.body.data.vendor },
    customer: { ...doc.data.customer, ...req.body.data.customer },
  });
  doc.checks = checks(doc.data);
  doc.editedAt = new Date().toISOString();
  db.save();
  return res.json({ document: doc });
});

app.delete('/api/documents/:id', (req, res) => {
  const i = db.data.documents.findIndex((d) => d.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Not found.' });
  const doc = db.data.documents[i];
  if (doc.sample) doc.hiddenUntil = new Date(Date.now() + 12 * 3600e3).toISOString();
  else db.data.documents.splice(i, 1);
  db.save();
  return res.json({ ok: true });
});

app.get('/health', (req, res) => res.json({ ok: true, app: APP_ID }));
app.use(require('./lib/pages').notFound);
app.use(errorHandler);

// On Vercel the exported app is the function. Locally, `npm start` listens on PORT.
module.exports = app;
if (!process.env.VERCEL) app.listen(PORT, () => console.log(`Invoice reader running on http://localhost:${PORT}`));
