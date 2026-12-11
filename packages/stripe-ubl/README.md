# @financica/stripe-ubl

Convert Stripe invoices and credit notes into [Peppol BIS Billing 3.0](https://docs.peppol.eu/poacc/billing/3.0/) **UBL** documents, or [PINT A-NZ](https://docs.peppol.eu/poac/aunz/pint-aunz/) ones for Australia and New Zealand.

This is the vendor-neutral glue between Stripe's data model and the Peppol standard: it turns a `Stripe.Invoice` or `Stripe.CreditNote` into a conformant UBL XML string. It does **not** talk to any access point. Hand the XML to whichever Peppol access point you use, e.g. [`@financica/scrada-client`](../scrada-client)'s `sendOutboundDocument`. The output is standard UBL, not a vendor's proprietary JSON.

```
Stripe.Invoice ──@financica/stripe-ubl──▶ UBL (BIS3 XML) ──any access point──▶ Peppol
```

For the reverse direction (parsing inbound UBL), see [`@financica/ubl`](../ubl).

## Installation

```bash
npm install @financica/stripe-ubl stripe
```

`stripe` is a peer dependency — install whichever Stripe SDK version your app already uses (≥22). There are no runtime dependencies beyond `@financica/ubl`, which carries the UBL model and serializer.

## Usage

### Sending a Stripe invoice via Peppol

```ts
import Stripe from "stripe";
import {
	buildUblInvoiceFromStripeInvoice,
	buildPdfAttachment,
	retrieveStripeInvoiceForUbl,
	type UblSupplier,
} from "@financica/stripe-ubl";
import { ScradaApiClient } from "@financica/scrada-client";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

// 1. Retrieve the invoice with its tax rates expanded and all of its lines
//    (Stripe returns the first ten with the invoice). Without either, the
//    builder refuses the invoice.
const invoice = await retrieveStripeInvoiceForUbl(stripe, invoiceId);

// 2. Resolve the supplier from your own data store.
const supplier: UblSupplier = {
	name: "Acme BE",
	countryCode: "BE",
	address: {
		line1: "Rue de la Loi 16",
		city: "Brussels",
		postal_code: "1000",
		country: "BE",
	},
	companyNumber: "0800279001",
	vatNumber: "BE0800279001",
	vatStatus: 1, // 1 = Subject to VAT, 2 = Not subject, 3 = Small business / franchise
	peppolID: "0208:0800279001",
};

// 3. Optionally embed the rendered PDF.
const pdf = await fetch(invoice.invoice_pdf!).then((r) => r.arrayBuffer());
const attachment = buildPdfAttachment({
	filename: `${invoice.number}.pdf`,
	bytes: new Uint8Array(pdf),
});

// 4. Build the UBL and hand it to your access point.
const ubl = buildUblInvoiceFromStripeInvoice({ invoice, supplier, attachment });

const scrada = new ScradaApiClient({
	apiKey: process.env.SCRADA_API_KEY!,
	password: process.env.SCRADA_PASSWORD!,
});
const documentId = await scrada.sendOutboundDocument(scradaCompanyId, ubl, {
	idempotencyKey: invoice.id,
});
```

### Sending a Stripe credit note

Credit notes don't carry the customer party themselves — they reference the original invoice. Pass both; the parent invoice number is emitted as the `cac:BillingReference` (BT-25).

```ts
import {
	buildUblCreditNoteFromStripeCreditNote,
	retrieveStripeCreditNoteForUbl,
} from "@financica/stripe-ubl";

// One call: the credit note, its lines' tax rates and the credited invoice
// with its customer (STRIPE_CREDIT_NOTE_UBL_EXPAND).
const { creditNote, invoice } = await retrieveStripeCreditNoteForUbl(
	stripe,
	creditNoteId,
);

const ubl = buildUblCreditNoteFromStripeCreditNote({ creditNote, invoice, supplier });
```

### Building the model without serializing

`buildUblInvoiceFromStripeInvoice` is `serializeUblInvoice(buildUblInvoiceDocument(...))`. Use the document builder when you want to inspect or tweak the model before serializing. `serializeUblInvoice` validates what EN 16931 / Peppol BIS make mandatory and throws `UblBuildError` naming the missing field:

```ts
import {
	buildUblInvoiceDocument,
	serializeUblInvoice,
	sanitizeUblDocumentForAudit,
} from "@financica/stripe-ubl";

const doc = buildUblInvoiceDocument({ invoice, supplier });
auditLog(sanitizeUblDocumentForAudit(doc)); // redacts attachment base64Content
const ubl = serializeUblInvoice(doc);
```

## Stripe's figures, or no document

Every amount and rate in the document is Stripe's own. Nothing is estimated, rounded again or adjusted, and a document that cannot be built that way throws `UblBuildError` instead of going out approximately right:

- **Totals.** The finished net (BT-109), VAT (BT-110) and gross (BT-112) are held against `total_excluding_tax`, `total - total_excluding_tax` and `total`, to the cent. A difference is an error naming the total, never something moved onto a line.
- **VAT rates** come from the Stripe tax rate (`effective_percentage` when Stripe Tax reports one, `percentage` otherwise), never from tax over net: 13.02 on 61.98 is 21.0068%, and 21.01% is not a rate. On a standard-rated line, `net × rate` must be the tax Stripe charged within a cent. A taxed line without its expanded tax rate, or with a rate that does not account for its tax, is refused.
- **VAT amounts.** The breakdown is grouped by `(category, rate)` and each category's tax amount is the sum of the tax Stripe charged on its lines, not `taxable × rate`. Stripe taxes line by line and works a tax-inclusive price back from the gross (69.00 is 57.02 + 11.98, where 21% of 57.02 is 11.97); EN 16931 allows for it (BR-CO-17 accepts a category tax within one currency unit of `taxable × rate`).
- **Every line.** Stripe returns ten lines with a document. `retrieveStripeInvoiceForUbl` and `retrieveStripeCreditNoteForUbl` page through the rest; a document that still `has_more` is refused.
- **Shipping.** A Stripe `shipping_cost` is a document-level charge (`cac:AllowanceCharge`, "Shipping") in the VAT category of its own tax rate.
- **Discounted lines** use the post-discount net as both the VAT base and the line net. Line discounts are folded into the net rather than emitted as a `cac:AllowanceCharge`.
- **Tax-inclusive lines** have their VAT taken out of `amount`, which is Stripe's own `taxable_amount`.
- **Per-line VAT** is read from `tax_amounts` or `taxes`, whichever the Stripe API version populates.

## Settled amounts (BT-113)

`cbc:PayableAmount` is the **outstanding** amount per BIS Billing 3.0, so a document for an already-paid invoice must not present its full gross total as still owed — a receiver's AP system has nothing else in the document to go on. What has been settled is emitted as `cbc:PrepaidAmount` (BT-113) and the payable amount derives from it per **BR-CO-16** (`BT-115 = BT-112 − BT-113 + BT-114`).

- **Invoices** take BT-113 from `invoice.amount_paid` — deliberately _not_ `total - amount_due`, because Stripe also reduces `amount_due` by `pre_payment_credit_notes_amount` / `post_payment_credit_notes_amount`, and a credit-note reduction is not a prepayment. The credit note travels as its own Peppol document and the receiver nets the two via BT-25.
- **Credit notes** take BT-113 from `credit_note.post_payment_amount` — the part refunded to the customer, credited to their balance, or credited outside Stripe. The `pre_payment_amount` portion returned nothing to the buyer (it only reduced an open invoice's balance), so it stays payable. Without this split, a refund already settled through Stripe goes out as a fresh demand for the full amount.
- **A fully-settled document snaps to the derived BT-112**, not Stripe's gross total. The two can differ by a cent (see BR-CO-17 above), and passing Stripe's figure would leave a settled document reporting 0.01 payable — enough to re-trigger BR-CO-25.
- **Nothing settled means nothing emitted.** `cbc:PrepaidAmount` is omitted entirely.

Because a settled invoice reports a payable amount of 0, **BR-CO-25 no longer applies to it** and no due date is invented. `charge_automatically` invoices that are still open keep the issue-date fallback, since they do have a positive payable to cover.

The coarse `credit_note.type` is deliberately **not** used as a fallback for the amount split: on any Stripe version old enough to lack the amount split, a mixed credit note reports as plain `pre_payment` / `post_payment`, so reading it as fully settled would emit BT-113 for the whole total and understate the outstanding amount, leaving the buyer to overpay the open invoice. The peer range on `stripe` (`>=22.0.0`) guarantees the split is present.

## VAT categories & `vatStatus`

Lines are classified into UNCL5305 VAT categories from the Stripe tax data:

| Category | Meaning        | From                                                         |
| -------- | -------------- | ------------------------------------------------------------ |
| `S`      | Standard rate  | a positive rate                                              |
| `Z`      | Zero-rated     | rate 0 / `zero_rated`                                        |
| `E`      | Exempt         | `customer_exempt`, `product_exempt`, `not_subject_to_tax`, … |
| `AE`     | Reverse charge | `reverse_charge`                                             |

EN 16931 requires an exemption reason on the non-`S`/`Z` categories, which the library fills in automatically.

`supplier.vatStatus` covers the seller side:

| Value            | Meaning                                                               |
| ---------------- | --------------------------------------------------------------------- |
| `subject`        | Subject to VAT — line categories come from the data (the normal case) |
| `not_subject`    | Not subject to VAT                                                    |
| `small_business` | Small business / franchise (e.g. Belgian Article 56bis)               |

For the last two, every line is coerced to category `E` with an appropriate exemption reason so no VAT is reported (`O` under PINT A-NZ, below).

## Australia and New Zealand (PINT A-NZ)

Pass `specification: "pint-aunz"` to write a document to PINT A-NZ, the
Peppol billing specification of Australia and New Zealand, instead of BIS
Billing 3.0. Pick the one the receiver accepts: `billingSpecificationOf` in
`@financica/peppol` reads it off the document types a participant advertises.

```typescript
const xml = buildUblInvoiceFromStripeInvoice({
	invoice,
	supplier: {
		name: "Acme Pty Ltd",
		countryCode: "AU",
		address: {
			line1: "1 George Street",
			city: "Sydney",
			postal_code: "2000",
			country: "AU",
		},
		companyNumber: "51824753556", // the ABN
		vatNumber: "51824753556", // GST-registered under the ABN
		vatStatus: "subject",
		peppolID: "0151:51824753556",
	},
	specification: "pint-aunz",
});
```

The amounts are Stripe's exactly as for BIS. What changes:

- The tax scheme is `GST`, and a GST identifier carries no country prefix
  (the ABN in Australia, the GST number in New Zealand, whose NZBN is the
  legal entity identifier under `0088`).
- An Australian or New Zealand buyer must be identified by its ABN or NZBN
  (Stripe's `au_abn`, or the endpoint it is reachable at); one that is not
  cannot be built.
- A-NZ has five categories: `S`, `Z` (GST-free), `E`, `G` (export) and `O`
  (not subject to GST: `not_collecting`, `not_subject_to_tax`, or a seller not
  registered for GST, with no rate). A reverse-charged or intra-community line
  has no A-NZ category and is refused.

The A-NZ tests run what they build through the official PINT A-NZ schematron
when `PINT_AUNZ_SCHEMATRON` names the folder of its `.xslt` files (CI does).
The rules of an Australian or New Zealand _tax invoice_ beyond the
specification's (the buyer's identity above a threshold, a foreign-currency
invoice's GST in the local currency) are the sender's to meet.

## Surface

```ts
// High-level (Stripe → UBL XML string)
buildUblInvoiceFromStripeInvoice(params): string
buildUblCreditNoteFromStripeCreditNote(params): string

// Mid-level (Stripe → UblInvoice model)
buildUblInvoiceDocument(params): UblInvoice
buildUblCreditNoteDocument(params): UblInvoice

// Serializer (UblInvoice → XML, throws UblBuildError) + audit helper
serializeUblInvoice(doc): string
sanitizeUblDocumentForAudit(doc): UblInvoice

// Party builders
buildSupplierParty(supplier): UblParty
buildCustomerPartyFromStripeInvoice(invoice, endpointOverride?): UblParty

// Lines, VAT breakdown, reconciliation
buildInvoiceLines(invoice) / buildCreditNoteLines(creditNote, fallbackName)
buildTaxTotals(lines) / reconcileLinesToExclTotal(lines, authoritativeExclVat)
resolveTaxCategoryFromTaxAmounts(taxAmounts, rate)
taxCategoryFromReasonOrRate({ taxCategoryId?, taxabilityReason, rate })

// Stripe tax extraction
getInvoiceLineTaxAmounts(line) / getCreditNoteLineTaxAmounts(line)
getInvoiceLineDiscountAmountCents(line)

// Identifiers + address + attachment
extractCustomerTaxIdentifiers(stripeTaxIds)
listPeppolReceiverIdentifierCandidates(customer)
normalizeCompanyNumberForCountry(country, number)
resolveCompanyIdScheme({ countryCode, companyNumber })
parsePeppolEndpoint("0208:0800279001")
normalizeAddress(address, fallbackCountryCode, fallbackLine?)
buildPdfAttachment({ filename, bytes, id? })

// Low-level XML primitives + UBL constants
el / serializeDocument
UBL_CUSTOMIZATION_ID, UBL_PROFILE_ID, INVOICE_TYPE_CODE, …
```

## Conformance

The output targets EN 16931 + Peppol BIS Billing 3.0 and is built to satisfy the calculation rules (BR-CO-10/13/15/17, BR-S-08, …). PINT A-NZ output is validated against the official PINT A-NZ schematron in CI; BIS output is **not wired to the official EN 16931 / Peppol schematron**, so its conformance is not verified here: if you depend on it, validate the emitted XML against the published schematron in CI (and your access point will validate on ingest). Line-level `AllowanceCharge` and `PaymentMeans` are intentionally not emitted.

## License

MIT
