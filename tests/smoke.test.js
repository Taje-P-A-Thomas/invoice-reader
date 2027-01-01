// End-to-end smoke test for this app against a fake Claude API and a Postgres test database.
// Run: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/aip_test npm test
// (skipped when TEST_DATABASE_URL is not set; CI provides a Postgres service).
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, req, exportsVercelApp, setup } = require('./helpers');

test('exports its Express app and does not listen when VERCEL is set', () => {
  assert.equal(exportsVercelApp(), 'app');
});

describe('Invoice reader', { skip: SKIP }, () => {
  /** @type {Awaited<ReturnType<typeof setup>>} */
  let h;
  /** @type {number} */
  let P;
  /** @type {string} */
  let docId = '';
  before(async () => {
    h = await setup();
    ({ port: P } = await h.startApp());
  });
  after(() => h && h.stop());

  test('serves its page, base.css, app.js and /health', async () => {
    const page = await req(P, '/');
    assert.equal(page.status, 200);
    assert.match(page.data, /<!DOCTYPE html>/);
    assert.match(page.data, /Designed and Developed by <strong>Tajé Pierre André Thomas<\/strong>/);
    assert.equal((await req(P, '/base.css')).status, 200);
    assert.equal((await req(P, '/app.js')).status, 200);
  });

  test('reads a sample receipt, checks the maths, sends the PDF to Claude', async () => {
    h.mock.overrides.push(() => ({
      line_items: [
        { description: 'Paint', quantity: 2, unit_price: 10, amount: 20 },
        { description: 'Brush', quantity: 1, unit_price: 5, amount: 5 },
      ],
      subtotal: 25,
      discount: 0,
      tax: 3.75,
      total: 28.75,
      shipping: null,
      tip: null,
    }));
    const r = await req(P, '/api/extract-sample', { method: 'POST', body: { id: 'hardware-receipt' } });
    assert.equal(r.status, 200);
    docId = r.data.document.id;
    assert.equal(r.data.document.data.total, 28.75);
    assert.ok(
      r.data.document.checks.every((/** @type {MathCheck} */ c) => c.ok),
      JSON.stringify(r.data.document.checks),
    );
    const sent = h.mock.lastCall().body;
    assert.equal(sent.messages[0].content[0].type, 'document');
    assert.ok(sent.output_config);
  });

  test('accepts a photo, rejects other files, exports CSV', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])], { type: 'image/png' }), 'r.png');
    assert.equal((await req(P, '/api/extract', { method: 'POST', form: fd })).status, 200);
    assert.equal(h.mock.lastCall().body.messages[0].content[0].type, 'image');
    const bad = new FormData();
    bad.append('file', new Blob(['hello']), 'x.txt');
    assert.equal((await req(P, '/api/extract', { method: 'POST', form: bad })).status, 415);
    const csv = await req(P, '/api/documents.csv?view=items');
    assert.equal(csv.status, 200);
    assert.match(csv.data, /Paint/);
    const one = await req(P, `/api/documents/${docId}.csv`);
    assert.match(String(one.headers.get('content-disposition')), /attachment/);
    const edited = await req(P, `/api/documents/${docId}`, { method: 'PUT', body: { data: { total: 99 } } });
    assert.ok(edited.data.document.checks.some((/** @type {MathCheck} */ c) => !c.ok));
  });

  test('the same invoice twice never makes a duplicate', async () => {
    const before = h.mock.calls.length;
    const a = await req(P, '/api/extract-sample', { method: 'POST', body: { id: 'hardware-receipt' } });
    assert.equal(a.data.document.duplicate, true);
    assert.equal(h.mock.calls.length, before);
    const docs = (await req(P, '/api/documents')).data.documents;
    assert.equal(new Set(docs.map((/** @type {{ id: string }} */ d) => d.id)).size, docs.length);
  });

  test('reports read documents to the dashboard (shared database)', async () => {
    const events = await h.dashboardEvents('invoice-reader', { min: 2 });
    assert.ok(events.filter((e) => e.type === 'document_extracted').length >= 2);
  });

  test('every Claude request used the configured model', () => {
    assert.ok(h.mock.calls.length >= 2);
    assert.ok(h.mock.calls.every((c) => c.body.model === 'claude-sonnet-5-5'));
  });
});
