import assert from "node:assert/strict";
import { test } from "node:test";
import { readInvoiceDocumentForm, type UploadInput } from "./request.ts";
import { saveInvoiceDocument, type Registration, type UploadStore } from "./upload.ts";

const userId = "aaaaaaaa-1111-4111-8111-111111111111";
const statementId = "bbbbbbbb-2222-4222-8222-222222222222";
const requestId = "cccccccc-3333-4333-8333-333333333333";
const raw: UploadInput = {
  statementId,
  requestId,
  expectedUpdatedAt: "2026-10-19T13:02:09.123456Z",
  invoiceNumber: "ORIGINAL-01",
  issueDate: "2026-10-19",
  dueDate: "2026-11-02",
  contentType: "application/pdf",
  bytes: new TextEncoder().encode("%PDF-1.7\nsynthetic"),
};
const vat = { taxableSupplyDate: "2026-10-16", totalAmount: "1210.00" };

function requestWith(entries: Array<[string, string]> = []) {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    statementId, requestId, expectedUpdatedAt: raw.expectedUpdatedAt,
    invoiceNumber: raw.invoiceNumber, issueDate: raw.issueDate, dueDate: raw.dueDate,
  })) form.append(name, value);
  for (const [name, value] of entries) form.append(name, value);
  form.append("file", new File([raw.bytes as Uint8Array<ArrayBuffer>], "invoice.pdf", { type: "application/pdf" }));
  return new Request("http://local/upload-invoice-document", { method: "POST", body: form });
}

function fixture() {
  let object: { bytes: Uint8Array; fingerprint: string } | null = null;
  let saved: Awaited<ReturnType<UploadStore["findDocument"]>> = null;
  const registrations: Registration[] = [];
  const store: UploadStore = {
    async loadOwnedStatement() {
      return { contractor_user_id: userId, status: saved ? "document_pending" : "ready",
        updated_at: raw.expectedUpdatedAt, total_amount: 1000 };
    },
    async findDocument() { return saved; },
    async upload(_path, bytes, fingerprint) {
      if (object) return false;
      object = { bytes: bytes.slice(), fingerprint };
      return true;
    },
    async readObject() { return object; },
    async register(payload) {
      registrations.push(payload);
      saved = {
        request_id: payload.p_request_id, statement_id: payload.p_statement_id,
        uploader_user_id: payload.p_uploader_user_id, statement_updated_at: payload.p_expected_updated_at,
        sha256: payload.p_sha256, byte_size: payload.p_byte_size, external_invoice_number: payload.p_invoice_number,
        issue_date: payload.p_issue_date, due_date: payload.p_due_date, total_amount: payload.p_total_amount,
      };
      return saved;
    },
  };
  return { store, registrations, get object() { return object; } };
}

test("reads VAT multipart fields as a pair and rejects duplicates", async () => {
  assert.deepEqual(await readInvoiceDocumentForm(requestWith(Object.entries(vat))), { ...raw, ...vat });
  await assert.rejects(readInvoiceDocumentForm(requestWith([...Object.entries(vat), ["totalAmount", "1210.00"]])),
    { code: "invoice_billing_multipart_invalid" });
});

test("validates amount and taxable day before touching storage", async () => {
  const result = fixture();
  for (const invalid of [{ totalAmount: vat.totalAmount }, { ...vat, totalAmount: "1210.001" },
    { ...vat, totalAmount: "1.21e3" }, { ...vat, taxableSupplyDate: "2026-02-31" },
    { ...vat, taxableSupplyDate: "2026-10-20" }]) {
    await assert.rejects(saveInvoiceDocument({ ...raw, ...invalid }, userId, result.store),
      { code: "invoice_billing_document_metadata_invalid" });
  }
  assert.equal(result.object, null);
  assert.equal(result.registrations.length, 0);
});

test("keeps backward compatible legacy fingerprints and the approved amount", async () => {
  const { store, registrations } = fixture();
  await saveInvoiceDocument(raw, userId, store);
  await saveInvoiceDocument(raw, userId, store);
  assert.equal(registrations.length, 2);
  assert.equal(registrations[0].p_total_amount, 1000);
  assert.equal(Object.hasOwn(registrations[0], "p_taxable_supply_date"), false);
  await assert.rejects(saveInvoiceDocument({ ...raw, ...vat }, userId, store), { code: "invoice_billing_request_reuse" });
});

test("registers VAT gross and DUZP and binds both to exact retries", async () => {
  const { store, registrations } = fixture();
  await saveInvoiceDocument({ ...raw, ...vat }, userId, store);
  await saveInvoiceDocument({ ...raw, ...vat, totalAmount: "1210" }, userId, store);
  assert.equal(registrations.length, 2);
  assert.deepEqual(registrations[1], registrations[0]);
  assert.equal(registrations[0].p_total_amount, 1210);
  assert.equal(registrations[0].p_taxable_supply_date, "2026-10-16");
  await assert.rejects(saveInvoiceDocument(raw, userId, store), { code: "invoice_billing_request_reuse" });
  await assert.rejects(saveInvoiceDocument({ ...raw, ...vat, taxableSupplyDate: "2026-10-15" }, userId, store),
    { code: "invoice_billing_request_reuse" });
  await assert.rejects(saveInvoiceDocument({ ...raw, ...vat, totalAmount: "1210.01" }, userId, store),
    { code: "invoice_billing_request_reuse" });
});
