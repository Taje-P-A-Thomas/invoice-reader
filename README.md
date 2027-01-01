# AI Invoice & Receipt Reader

![CI](https://github.com/Taje-P-A-Thomas/invoice-reader/actions/workflows/ci.yml/badge.svg)

Upload a PDF invoice or a photo of a receipt. Claude reads it and returns the vendor, invoice number, dates, currency, every line item, subtotal, discount, tax and total. The page shows it as an editable table, checks the maths, keeps a history and exports to CSV for a spreadsheet or accounting software.

Part of Tajé Thomas's AI portfolio. Designed and Developed by Tajé Pierre André Thomas. Powered by Claude.

**Live demo:** https://taje-invoice-reader.vercel.app  
**Portfolio pillar:** AI & Software Systems  
**More of my work:** [all projects](https://github.com/Taje-P-A-Thomas?tab=repositories)

## Screenshots

![Sample documents and everything read so far](docs/screenshots/home.jpg)
_Sample documents and everything read so far._

![A supplier invoice read into an editable table, with the maths checked](docs/screenshots/invoice.jpg)
_A supplier invoice read into an editable table, with the maths checked._

![The account panel for the shared demo account](docs/screenshots/account.jpg)
_The account panel for the shared demo account._

## How it works

- The file goes straight to Claude: PDFs as a document, photos as an image. There is no separate OCR step, so it copes with photos, stamps and odd layouts.
- Claude answers with structured output (a JSON schema), so every document comes back in the same shape.
- The server double-checks the arithmetic: each line's quantity times unit price, the line items against the subtotal, and subtotal minus discount plus tax against the total. Anything that doesn't add up is flagged so a person looks at it.
- Corrections made in the table are saved and the checks run again.
- Two fictional sample PDFs (a hardware store receipt and a coffee supplier invoice) let visitors try it without their own documents.
- Files are not kept. Only the extracted data is saved, in Postgres (Neon).
- No duplicates: the same file again returns the saved copy (no second AI read), and a re-scan of the same document replaces the older row. Long vendor names wrap instead of being cut off. Visitors' documents clear at midnight; the samples stay.

## Limits

- PDFs and photos (JPG, PNG, WebP, GIF) up to 4 MB, the most Vercel accepts in one request. iPhone HEIC photos need converting first.
- CSV cells that start with `=`, `+`, `-` or `@` get a leading apostrophe so spreadsheets don't run them as formulas.

## Demo mode and shared interface

- **Works without a key.** `GET /api/ai-status` tells the page whether `ANTHROPIC_API_KEY` is set. Without it, the header shows "Demo mode", a short note explains that the AI steps are paused, and any AI button opens a friendly explanation instead of a bare error.
- **All 11 apps menu** in the header links every live demo in the portfolio.
- **Look and feel:** a slow-moving light in the hero, cards that fade in and light up under the pointer, phone-safe layouts, and a footer linking the other apps. The shared files are `public/ui.js` and the stylesheets `public/base.css`, `controls.css`, `visuals.css`, `status.css` and `footer-and-access.css`, loaded in that order.

## Quality pass (December 22, 2026)

Every page scores 99 to 100 in Google Lighthouse for performance, accessibility, best practices and SEO on phone and desktop. The font is self-hosted, each page has a description, share preview and its own icon, the app menu works by keyboard with a "Skip to the app" link, unknown addresses get a friendly 404 page, and `vercel.json` adds security headers.

## Accounts

The **Sign in** button in the header opens a small dialog: sign in, create an account with an email and password, or **Try the demo account** in one tap.

- **Signed out** works as before: the shared demo data, cleared at midnight Jamaica time.
- **With your own account** the app saves the invoices and receipts they read, with their corrections and CSV exports to your account, with no daily reset. Only you can see or change it. You can delete the account and everything in it from the account panel.
- **The demo account** is shared by every visitor who taps it and uses the live demo data. It can look at owner views but not change them.
- AI limits don't change when you sign in: the same per-visitor rate limits and sample mode apply to everyone.

Passwords are hashed with scrypt and a salt per user; a session is a random token sent as `Authorization: Bearer …`, of which only a SHA-256 hash is stored (30 days, 1 day for the demo). Sign-in attempts are limited per visitor and per email (10 per 10 minutes) in Postgres. Accounts live in tables `aip_users` and `aip_auth_sessions`; a member's saved work is filed under their own workspace key, so no account can read another's.

| Route | What it does |
|-------|--------------|
| `POST /api/account/signup` | `{ email, password, name? }` → `{ token, account }` |
| `POST /api/account/signin` | `{ email, password }` → `{ token, account }` |
| `POST /api/account/demo` | signs in to the shared demo account |
| `POST /api/account/signout`, `GET /api/account/me` | sign out; who is signed in |
| `DELETE /api/account` | `{ password }` → deletes the account and its saved work |
| `GET /api/account/members` | owner only: how many accounts, and the newest |

Settings: `OWNER_EMAILS` (comma-separated, also read as `ADMIN_EMAILS`) names the owner's sign-in emails; `SIGN_IN_LIMIT_MAX` changes the sign-in limit. Without a database the account routes answer 503 and the app carries on signed out.

## Run it locally

```bash
npm install
cp .env.example .env   # then add your ANTHROPIC_API_KEY
export $(grep -v '^#' .env | xargs)   # or set the variables another way
npm start
```

Open http://localhost:3008

## Settings

See `.env.example`. `ANTHROPIC_API_KEY` and `DATABASE_URL` are required.

## API

- `GET /api/meta`
- `POST /api/extract` (multipart form, field `file`)
- `POST /api/extract-sample` {id}
- `GET /api/samples/:id.pdf`
- `GET /api/documents`, `GET /api/documents/:id`, `PUT /api/documents/:id` {data}, `DELETE /api/documents/:id`
- `GET /api/documents.csv` (one row per document), `GET /api/documents.csv?view=items` (one row per line item), `GET /api/documents/:id.csv`
- `GET /health`

## Deploy

Import this repository into Vercel as a new project and leave **Root Directory** empty. Add `ANTHROPIC_API_KEY` (your Claude key) and `DATABASE_URL` (a Neon pooled connection string), then deploy. The app creates its own tables on the first visit. Optional: `CLAUDE_MODEL`, `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_MIN`.

## Rebuild or extend it with Claude Code

`CLAUDE_CODE_PROMPT.md` has the prompt that describes this app, ready to paste into Claude Code.

## Built with

| | |
|---|---|
| **Languages** | JavaScript, HTML, CSS, SQL |
| **Tools** | Node.js 24, Express 5, Anthropic SDK (Claude API), Neon Postgres (pg), Vercel Functions, Multer uploads, Claude vision (image and PDF input), Claude structured outputs, CSV export |
| **Architecture** | Upload a photo or PDF (Multer) → file type check → Claude reads the image or PDF → fields returned against a JSON schema → totals and line items checked in code → editable table, CSV export, Neon Postgres |

## Checks

- `npm run lint`, `npm run typecheck` and `npm run format:check`: ESLint, the JSDoc type check (TypeScript) and Prettier
- `npm test`: unit tests, plus the end-to-end smoke test when `TEST_DATABASE_URL` points at an empty Postgres database (CI runs it on Postgres 16)

## Licence

All rights reserved. Copyright (c) 2026 Tajé Pierre André Thomas. The code is published so people can read it; copying, modifying, distributing or using it needs his written permission. See [LICENSE](LICENSE).
