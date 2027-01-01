# Claude Code prompt: AI Invoice & Receipt Reader

Paste everything below the line into Claude Code to rebuild this app from scratch, or open this folder in Claude Code and use it as the spec when you ask for changes.

---

Build a Node 20+ Express app that reads invoices and receipts for a small-business bookkeeper.
- Frontend (plain HTML/CSS/JS): a drag-and-drop upload box (PDF or JPG/PNG/WebP/GIF up to 4 MB), two "try a sample" buttons, a history list, and a result panel: vendor and big total, editable facts (vendor, number, date, due date, tax number, currency, payment method, category), maths-check pills, an editable line-item table (add and remove rows), editable totals, Save corrections, Copy table (tab-separated for spreadsheets), CSV download and a preview of the original.
- Backend: POST /api/extract (multer, memory storage) detects the file type from its first bytes, sends PDFs to Claude as a document block and photos as an image block, and asks for structured output (JSON schema) with document type, vendor, customer, number, dates (YYYY-MM-DD), currency (ISO), line items (description, quantity, unit price, amount), subtotal, discount, tax and label, shipping, tip, total, amount paid, payment method (card masked to last 4), bookkeeping category, confidence, unreadable fields and notes. Clean and clamp every field.
- Check the arithmetic on the server: quantity × unit price per line, line items vs subtotal, subtotal − discount + tax + shipping + tip vs total (small tolerance), due date after issue date. Return the checks with the document.
- Store only the extracted data (not the file) in Postgres (lib/store.js); GET/PUT/DELETE /api/documents/:id; PUT re-runs the checks.
- CSV export: one row per document, or one row per line item, with a UTF-8 BOM and protection against spreadsheet formula injection.
- Two fictional sample documents built as PDFs in code, served at /api/samples/:id.pdf and readable with POST /api/extract-sample.
- Use @anthropic-ai/sdk with ANTHROPIC_API_KEY and CLAUDE_MODEL. Report document_extracted to the dashboard. Rate limit, GET /health.
- Footer: "Designed and Developed by Tajé Pierre André Thomas · AI automation portfolio".

Project conventions:
- No frontend framework or build step. Static files are served from /public.
- Shared helpers live in lib/ (claude.js, store.js, ratelimit.js, dashboard.js) and the shared stylesheets in public/ (base.css, controls.css, visuals.css, status.css, footer-and-access.css). In the full portfolio they are copied from _shared/ by `npm run sync`, so edit them there.
- For structured results use structured outputs (`output_config.format` with a JSON schema), through `structured()` in lib/claude.js. Current Claude models reject a forced `tool_choice`.
- Deploys to Vercel as one Express function: server.js does `module.exports = app` and only calls app.listen when VERCEL isn't set. Static files live in public/ (served by Vercel's CDN). Data goes to Postgres (Neon) through lib/store.js and DATABASE_URL; no files are written at runtime.
- Write a smoke test that runs the app against a mock of the Claude Messages API (set ANTHROPIC_BASE_URL to the mock) so it can be tested with no API key.
- Keep demo data fictional. Never commit API keys.
