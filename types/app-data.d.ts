// The invoice reader's documents (server.js). Global names for the JSDoc comments; only used by the
// type check (npm run typecheck).

/** One line of an invoice or receipt. Amounts are null when not printed. */
interface LineItem {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
}

/** The data read from a document, cleaned (clean() in server.js). */
interface InvoiceData {
  document_type: string;
  vendor: { name: string; address: string; phone: string; email: string; tax_id: string };
  customer: { name: string; address: string };
  document_number: string;
  /** YYYY-MM-DD, or "". */
  issue_date: string;
  due_date: string;
  currency: string;
  line_items: LineItem[];
  subtotal: number | null;
  discount: number | null;
  tax: number | null;
  tax_label: string;
  shipping: number | null;
  tip: number | null;
  total: number | null;
  amount_paid: number | null;
  payment_method: string;
  category: string;
  confidence: string;
  unreadable: string[];
  notes: string;
}

/** One arithmetic check (checks() in server.js). `info` marks a note rather than a pass or fail. */
interface MathCheck {
  ok: boolean;
  label: string;
  info?: boolean;
}

/** A document that was read (db.data.documents). */
interface SavedDocument {
  id: string;
  fileName: string;
  fileType: string;
  bytes: number;
  extractedAt: string;
  seconds: number;
  data: InvoiceData;
  checks: MathCheck[];
  /** SHA-256 of the file, to spot the same file twice. */
  hash?: string;
  sample?: boolean;
  /** The upload replaced an older copy of the same document. */
  replaced?: boolean;
  /** The same file was read before; this is the saved copy. */
  duplicate?: boolean;
  editedAt?: string;
  /** A sample a visitor removed stays hidden until then. */
  hiddenUntil?: string;
}

/** Everything the invoice reader saves. */
interface InvoiceStoreData {
  documents: SavedDocument[];
  seeded: boolean;
}
