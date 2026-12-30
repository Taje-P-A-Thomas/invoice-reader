// Tidying what Claude (or the edit form) sends for a document, and the maths checks: line items add
// up to the subtotal, subtotal plus tax to the total, dates make sense. Pure functions, no saved data.
const { DOC_TYPES, CATEGORIES } = require('./extraction-schema');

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

module.exports = { num, close, clean, checks };
