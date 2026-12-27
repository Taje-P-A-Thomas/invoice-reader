// CSV export for the invoice reader: one row per document (summary) or one row per line item,
// with a byte-order mark so Excel reads the UTF-8 text correctly.
// ---------- CSV ----------
/** One CSV cell, quoted when needed. @param {unknown} v */
const cell = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** @param {unknown[][]} rows */
const toCsv = (rows) => `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

/** One row per document. @param {SavedDocument[]} docs */
function summaryRows(docs) {
  return [
    [
      'document_id',
      'file',
      'type',
      'vendor',
      'vendor_tax_id',
      'document_number',
      'issue_date',
      'due_date',
      'currency',
      'subtotal',
      'discount',
      'tax',
      'shipping',
      'tip',
      'total',
      'amount_paid',
      'payment_method',
      'category',
      'confidence',
    ],
    ...docs.map(({ id, fileName, data: d }) => [
      id,
      fileName,
      d.document_type,
      d.vendor.name,
      d.vendor.tax_id,
      d.document_number,
      d.issue_date,
      d.due_date,
      d.currency,
      d.subtotal,
      d.discount,
      d.tax,
      d.shipping,
      d.tip,
      d.total,
      d.amount_paid,
      d.payment_method,
      d.category,
      d.confidence,
    ]),
  ];
}

/** One row per line item. @param {SavedDocument[]} docs */
function itemRows(docs) {
  return [
    [
      'document_id',
      'vendor',
      'document_number',
      'issue_date',
      'currency',
      'line',
      'description',
      'quantity',
      'unit_price',
      'amount',
      'category',
    ],
    ...docs.flatMap(({ id, data: d }) =>
      d.line_items.map((li, i) => [
        id,
        d.vendor.name,
        d.document_number,
        d.issue_date,
        d.currency,
        i + 1,
        li.description,
        li.quantity,
        li.unit_price,
        li.amount,
        d.category,
      ]),
    ),
  ];
}

/** @param {ApiResponse} res @param {string} name @param {unknown[][]} rows */
function sendCsv(res, name, rows) {
  res.set('content-type', 'text/csv; charset=utf-8');
  res.set('content-disposition', `attachment; filename="${name}"`);
  res.send(toCsv(rows));
}

module.exports = { cell, toCsv, summaryRows, itemRows, sendCsv };
