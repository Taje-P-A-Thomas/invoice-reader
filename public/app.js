/**
 * Looks up an element of this page by id (every id used here is in the page).
 * @param {string} id
 * @returns {HTMLElement}
 */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** The same for an <input>. @param {string} id */
const $input = (id) => /** @type {HTMLInputElement} */ ($(id));
/** The same for a <button>. @param {string} id */
const $button = (id) => /** @type {HTMLButtonElement} */ ($(id));
/** @param {unknown} s */
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
/** @param {string} iso */
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1
    ? 'just now'
    : m < 60
      ? `${m}m ago`
      : m < 1440
        ? `${Math.round(m / 60)}h ago`
        : `${Math.round(m / 1440)}d ago`;
};
/**
 * @param {number | null | undefined} n
 * @param {string} [cur]
 */
const fmt = (n, cur) =>
  n === null || n === undefined
    ? '-'
    : `${cur ? `${cur} ` : ''}${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** @param {unknown} v */
const numOrNull = (v) => {
  const s = String(v).replace(/[^\d.\-]/g, '');
  return s === '' || Number.isNaN(Number(s)) ? null : Number(s);
};

/**
 * What /api/meta sends (the size limits arrive with it).
 * @typedef {{ categories: string[], documentTypes: string[], samples: { id: string, label: string, name: string }[], model?: string, maxFileMb?: number, maxImageMb?: number }} Meta
 * A document on screen: the saved one plus where its original can be viewed.
 * @typedef {SavedDocument & { preview?: { url: string, pdf: boolean } }} ShownDocument
 * One row of the "Processed" list (/api/documents).
 * @typedef {{ id: string, fileName: string, extractedAt: string, vendor: string, total: number | null, currency: string, type: string, issues: number }} DocRow
 */

/** @type {Meta} */
let meta = { categories: [], documentTypes: [], samples: [] };
/** @type {ShownDocument | null} */
let current = null; // full document
/** @type {string | null} */
let previewUrl = null;
let busy = false;

/**
 * @template T  the answer's shape (from the type on the variable it is saved in)
 * @param {string} url
 * @param {RequestInit} [opts]
 * @returns {Promise<T>}
 */
async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---------- Upload ----------
const drop = $('drop');
const fileInput = $input('file');
$button('pick').addEventListener('click', (e) => {
  e.stopPropagation();
  fileInput.click();
});
drop.addEventListener('click', () => fileInput.click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
['dragenter', 'dragover'].forEach((t) =>
  drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  }),
);
['dragleave', 'drop'].forEach((t) =>
  drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.remove('over');
  }),
);
drop.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files[0];
  if (f) handleFile(f);
});
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (f) handleFile(f);
  fileInput.value = '';
});

/** @param {string} name */
function showLoading(name) {
  $('result').innerHTML = `<div class="loading">
    <div class="msg"><span class="spinner dark"></span> Reading ${esc(name)}…</div>
    <div class="skeleton" style="height:34px;width:60%"></div>
    <div class="skeleton" style="height:64px"></div>
    <div class="skeleton" style="height:180px"></div>
    <p class="muted small">Claude looks at the whole page, so a long invoice can take 20 seconds or so.</p></div>`;
}
/** @param {string} msg */
function showError(msg) {
  $('result').innerHTML = `<div class="error-banner">⚠️ ${esc(msg)}</div>`;
}
/** @param {boolean} on */
function setBusy(on) {
  busy = on;
  drop.classList.toggle('busy', on);
  document.querySelectorAll('.sample button').forEach((b) => {
    /** @type {HTMLButtonElement} */ (b).disabled = on;
  });
}

/** @param {File} file */
async function handleFile(file) {
  if (busy) return;
  if (file.size > (meta?.maxFileMb || 4) * 1024 * 1024) {
    showError(`Files must be under ${meta?.maxFileMb || 4} MB.`);
    return;
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  setBusy(true);
  showLoading(file.name);
  try {
    const fd = new FormData();
    fd.append('file', file);
    /** @type {{ document: ShownDocument }} */
    const { document } = await api('/api/extract', { method: 'POST', body: fd });
    current = document;
    current.preview = { url: previewUrl, pdf: isPdf };
    if (document.duplicate) toastSaved();
    render();
    loadDocs();
  } catch (e) {
    showError(/** @type {Error} */ (e).message);
  } finally {
    setBusy(false);
  }
}

// Same file again: the server hands back the saved copy instead of adding a duplicate row.
function toastSaved() {
  if (window.uiToast) window.uiToast('Already read: showing the saved copy, no duplicate added.');
}

/** @param {string} id */
async function runSample(id) {
  if (busy) return;
  const s = meta.samples.find((x) => x.id === id);
  setBusy(true);
  showLoading(s?.name || 'sample');
  try {
    /** @type {{ document: ShownDocument }} */
    const { document } = await api('/api/extract-sample', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    current = document;
    current.preview = { url: `/api/samples/${encodeURIComponent(id)}.pdf`, pdf: true };
    if (document.duplicate) toastSaved();
    render();
    loadDocs();
  } catch (e) {
    showError(/** @type {Error} */ (e).message);
  } finally {
    setBusy(false);
  }
}

// ---------- Result ----------
/** @type {Record<string, string>} */
const TYPE = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  bill: 'Bill',
  credit_note: 'Credit note',
  quote: 'Quote',
  other: 'Document',
};
function render() {
  const doc = /** @type {ShownDocument} */ (current);
  const d = doc.data;
  const cur = d.currency;
  /**
   * @param {string} key
   * @param {string} label
   * @param {string} value
   */
  const fact = (key, label, value, type = 'text', wide = false) =>
    `<div class="fact${wide ? ' wide' : ''}"><label for="f-${key}">${label}</label><input id="f-${key}" data-k="${key}" type="${type}" value="${esc(value)}" title="${esc(value)}" /></div>`;
  /**
   * @param {string[]} list
   * @param {string} v
   */
  const opts = (list, v) =>
    list.map((x) => `<option value="${x}" ${x === v ? 'selected' : ''}>${esc(x.replace(/_/g, ' '))}</option>`).join('');
  /**
   * @param {'subtotal' | 'discount' | 'tax' | 'shipping' | 'tip' | 'total'} key
   * @param {string} label
   */
  const total = (key, label, cls = '') =>
    `<span class="${cls}">${label}</span><input class="${cls}" data-t="${key}" inputmode="decimal" value="${d[key] ?? ''}" placeholder="-" />`;
  $('result').innerHTML = `
    <div class="result-head">
      <div>
        <div class="muted small">${esc(TYPE[d.document_type] || 'Document')} · ${esc(doc.fileName)} · read in ${doc.seconds}s</div>
        <h2>${esc(d.vendor.name || 'Unknown vendor')}</h2>
        <div class="muted small">${esc([d.vendor.address, d.vendor.phone, d.vendor.email].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="total-box"><span class="lbl">Total</span><b id="grand">${fmt(d.total, cur)}</b>
        <span class="pill ${d.confidence === 'high' ? 'ok' : d.confidence === 'low' ? 'bad' : 'warn'}">${esc(d.confidence)} confidence</span></div>
    </div>
    <div class="facts">
      ${fact('vendor.name', 'Vendor', d.vendor.name, 'text', true)}
      ${fact('document_number', 'Number', d.document_number)}
      ${fact('issue_date', 'Date', d.issue_date, 'date')}
      ${fact('due_date', 'Due', d.due_date, 'date')}
      ${fact('vendor.tax_id', 'Tax number', d.vendor.tax_id)}
      ${fact('currency', 'Currency', d.currency)}
      ${fact('payment_method', 'Paid with', d.payment_method)}
      <div class="fact"><label for="f-category">Category</label><select id="f-category" data-k="category">${opts(meta.categories, d.category)}</select></div>
    </div>
    <div class="checks">${(doc.checks || []).map((c) => `<span class="pill ${c.info ? 'info' : c.ok ? 'ok' : 'bad'}">${c.info ? 'ℹ️' : c.ok ? '✓' : '⚠️'} ${esc(c.label)}</span>`).join('')}
      ${d.unreadable.length ? `<span class="pill warn">Hard to read: ${esc(d.unreadable.join(', '))}</span>` : ''}</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th><th></th></tr></thead>
      <tbody id="items">${d.line_items.map(rowHtml).join('')}</tbody>
    </table></div>
    <button class="btn small secondary" id="addRow" style="margin-top:10px">＋ Add line</button>
    <div class="totals">
      ${total('subtotal', 'Subtotal')}${total('discount', 'Discount')}${total('tax', esc(d.tax_label || 'Tax'))}${total('shipping', 'Shipping')}${total('tip', 'Tip / service')}${total('total', `Total (${esc(cur)})`, 'grand')}
    </div>
    ${d.notes ? `<div class="notes">📝 ${esc(d.notes)}</div>` : ''}
    <div class="actions">
      <button class="btn" id="save">Save corrections</button>
      <a class="btn secondary" href="/api/documents/${encodeURIComponent(doc.id)}.csv">⬇ Line items CSV</a>
      <button class="btn secondary" id="copyTable">Copy table</button>
      <span class="spacer"></span>
      <span class="muted small" id="saveStatus"></span>
      <button class="btn small secondary" id="del">Delete</button>
    </div>
    ${doc.preview ? `<details class="preview" open><summary>Original document</summary>${doc.preview.pdf ? `<iframe src="${esc(doc.preview.url)}" title="Original document"></iframe>` : `<img src="${esc(doc.preview.url)}" alt="Uploaded receipt" />`}</details>` : ''}`;
  document
    .querySelectorAll('.docs li')
    .forEach((li) => li.classList.toggle('active', /** @type {HTMLElement} */ (li).dataset.id === doc.id));
}
/** @param {LineItem} li */
const rowHtml = (li) => `<tr>
  <td><input data-c="description" value="${esc(li.description)}" aria-label="Description" /></td>
  <td class="num"><input data-c="quantity" inputmode="decimal" value="${li.quantity ?? ''}" aria-label="Quantity" /></td>
  <td class="num"><input data-c="unit_price" inputmode="decimal" value="${li.unit_price ?? ''}" aria-label="Unit price" /></td>
  <td class="num"><input data-c="amount" inputmode="decimal" value="${li.amount ?? ''}" aria-label="Amount" /></td>
  <td class="x"><button title="Remove line" aria-label="Remove line">✕</button></td></tr>`;

/**
 * Reads the edited fields back off the page. Text fields stay text and totals become numbers; the
 * server cleans the rest.
 * @returns {{ [field: string]: unknown, line_items: LineItem[] }}
 */
function collect() {
  /** @type {{ [field: string]: unknown, line_items: LineItem[] }} */
  const data = { vendor: {}, line_items: [] };
  document.querySelectorAll('[data-k]').forEach((node) => {
    const el = /** @type {HTMLInputElement} */ (node);
    const [a, b] = String(el.dataset.k).split('.');
    if (b) data[a] = { .../** @type {object} */ (data[a]), [b]: el.value };
    else data[a] = el.value;
  });
  document.querySelectorAll('[data-t]').forEach((node) => {
    const el = /** @type {HTMLInputElement} */ (node);
    data[String(el.dataset.t)] = numOrNull(el.value);
  });
  document.querySelectorAll('#items tr').forEach((tr) => {
    const v = (/** @type {string} */ c) => /** @type {HTMLInputElement} */ (tr.querySelector(`[data-c="${c}"]`)).value;
    if (!v('description').trim() && numOrNull(v('amount')) === null) return;
    data.line_items.push({
      description: v('description'),
      quantity: numOrNull(v('quantity')),
      unit_price: numOrNull(v('unit_price')),
      amount: numOrNull(v('amount')),
    });
  });
  return data;
}

$('result').addEventListener('click', async (e) => {
  if (!current) return;
  const shown = current;
  const t = /** @type {HTMLElement} */ (e.target);
  if (t.closest('td.x button')) {
    /** @type {HTMLElement} */ (t.closest('tr')).remove();
    return;
  }
  if (t.id === 'addRow') {
    $('items').insertAdjacentHTML(
      'beforeend',
      rowHtml({ description: '', quantity: 1, unit_price: null, amount: null }),
    );
    const added = /** @type {Element} */ ($('items').lastElementChild);
    /** @type {HTMLInputElement} */ (added.querySelector('input')).focus();
    return;
  }
  if (t.id === 'save') {
    try {
      $('saveStatus').innerHTML = '<span class="spinner dark"></span>';
      /** @type {{ document: ShownDocument }} */
      const { document } = await api(`/api/documents/${encodeURIComponent(shown.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: collect() }),
      });
      current = { ...document, preview: current?.preview };
      render();
      $('saveStatus').textContent = 'Saved. Checks updated.';
      loadDocs();
    } catch (err) {
      $('saveStatus').textContent = `⚠️ ${/** @type {Error} */ (err).message}`;
    }
  }
  if (t.id === 'copyTable') {
    const d = collect();
    const tsv = [
      ['Description', 'Qty', 'Unit price', 'Amount'],
      ...d.line_items.map((li) => [li.description, li.quantity ?? '', li.unit_price ?? '', li.amount ?? '']),
    ]
      .map((r) => r.join('\t'))
      .join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      $('saveStatus').textContent = 'Copied. Paste into a spreadsheet.';
    } catch {
      $('saveStatus').textContent = 'Copy is blocked in this browser.';
    }
  }
  if (t.id === 'del') {
    if (!window.confirm('Delete this document from the list?')) return;
    await api(`/api/documents/${encodeURIComponent(shown.id)}`, { method: 'DELETE' }).catch(() => {});
    current = null;
    $('result').innerHTML =
      '<div class="empty-state big"><div class="icon">🗑️</div><strong>Deleted</strong><span>Pick another document or upload a new one.</span></div>';
    loadDocs();
  }
});
$('result').addEventListener('input', (e) => {
  if (/** @type {HTMLElement} */ (e.target).dataset.t === 'total' && current)
    $('grand').textContent = fmt(numOrNull(/** @type {HTMLInputElement} */ (e.target).value), current.data.currency);
});

// ---------- History ----------
async function loadDocs() {
  try {
    /** @type {{ documents: DocRow[] }} */
    const { documents } = await api('/api/documents');
    $('docCount').textContent = documents.length ? String(documents.length) : '';
    $('docs').innerHTML =
      documents
        .map(
          (d) => `<li data-id="${esc(d.id)}" class="${current?.id === d.id ? 'active' : ''}">
      <div class="row"><span class="v" title="${esc(d.vendor || d.fileName)}">${esc(d.vendor || d.fileName)}</span><strong>${fmt(d.total)}</strong></div>
      <div class="row muted small"><span>${esc(TYPE[d.type] || 'Document')} · ${ago(d.extractedAt)}</span>${d.issues ? `<span class="pill bad">${d.issues} to check</span>` : '<span class="pill ok">✓</span>'}</div></li>`,
        )
        .join('') || '<li class="muted small" style="cursor:default;border:0">Nothing yet.</li>';
  } catch {}
}
$('docs').addEventListener('click', async (e) => {
  const li = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('li[data-id]'));
  if (!li || busy) return;
  try {
    /** @type {{ document: ShownDocument }} */
    const found = await api(`/api/documents/${encodeURIComponent(String(li.dataset.id))}`);
    current = found.document;
    render();
  } catch (err) {
    showError(/** @type {Error} */ (err).message);
  }
});

(async () => {
  try {
    meta = await api('/api/meta');
    $('samples').innerHTML = meta.samples
      .map(
        (s) =>
          `<div class="sample"><span>📄 ${esc(s.label)}</span><span><a href="/api/samples/${esc(s.id)}.pdf" target="_blank" rel="noopener" aria-label="View ${esc(s.label)} as a PDF">View</a> <button class="btn small" data-s="${esc(s.id)}">Read it</button></span></div>`,
      )
      .join('');
    $('samples').addEventListener('click', (e) => {
      const id = /** @type {HTMLElement} */ (e.target).dataset?.s;
      if (id) runSample(id);
    });
  } catch {}
  loadDocs();
})();
