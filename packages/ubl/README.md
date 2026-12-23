# @financica/ubl

TypeScript toolkit for [UBL (Universal Business Language)](https://www.oasis-open.org/committees/ubl/) invoice XML documents. Parses UBL 2.1 Invoice and CreditNote documents into typed objects, with an optional normalization layer that produces a flat DTO suitable for database storage or API responses, and builds Peppol BIS Billing 3.0 and PINT A-NZ documents from a vendor-neutral model.

The package is split into two entry points:

- `@financica/ubl` — the parse side: read UBL XML into typed objects (`parseUblInvoice`, `decodeXmlBytes`, MLR parsing).
- `@financica/ubl/build` — the build side: assemble a `UblInvoice` (the same model the parser produces) and serialize it to Peppol BIS Billing 3.0 or PINT A-NZ XML.

## Installation

```bash
npm install @financica/ubl
```

## Usage

### Parse UBL XML

```typescript
import { parseUblInvoice } from "@financica/ubl";

const xml = `<?xml version="1.0"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" ...>
  <cbc:ID>INV-001</cbc:ID>
  ...
</Invoice>`;

const invoice = parseUblInvoice(xml);
// Accepts a bare document or one wrapped in a Peppol StandardBusinessDocument envelope.
// invoice.id => "INV-001"
// invoice.seller.name => "Acme BV"
// invoice.lines[0].description => "Consulting services"
// invoice.monetaryTotal.payableAmount => 121
```

Returns a typed `UblInvoice` object, or `null` if the XML is not a valid UBL Invoice/CreditNote.

### Parse from raw bytes

```typescript
import { decodeXmlBytes, parseUblInvoice } from "@financica/ubl";

const invoice = parseUblInvoice(decodeXmlBytes(new Uint8Array(buffer)));
```

Handles UTF-8 BOM stripping automatically.

### Build UBL XML

Construct a `UblInvoice` — the same model `parseUblInvoice` returns — and
serialize it with `serializeUblInvoice`. The model is permissive (the parser
reads whatever a document states); the serializer enforces what EN 16931 /
Peppol BIS make mandatory and throws `UblBuildError`, naming the field, when
something is missing.

The document's `customizationId` names its specification. Leave it out for
BIS Billing 3.0; spread `specificationHeader("pint-aunz")` into the document
for PINT A-NZ (Australia and New Zealand), and the serializer states `GST`
wherever the model names no tax scheme and enforces A-NZ's own rules: its five
tax categories, no rate on `O`, and the ABN or NZBN of an Australian or New
Zealand seller and buyer. `taxCategoryFromReasonOrRate`,
`resolveTaxCategoryFromTaxAmounts` and `coerceLinesForSupplierVatStatus` take
the specification to map onto its categories.

Spread `specificationHeader("peppol-bis-selfbilling-3")` for a document the
buyer issues in the seller's name (Peppol BIS Self-Billing 3.0). The serializer
states type code 389 on an invoice and 261 on a credit note, and refuses any
other but 527, the self-billed debit note. The model does not turn around: the
seller is still `seller`. Only the transport does, since the buyer sends the
document and the seller's endpoint receives it.

```typescript
import { serializeUblInvoice, type UblInvoice } from "@financica/ubl/build";

const doc: UblInvoice = {
	documentType: "Invoice",
	id: "INV-001",
	issueDate: "2026-01-15",
	dueDate: "2026-02-14",
	currency: "EUR",
	seller: {
		endpoint: { scheme: "0208", value: "0800279001" },
		name: "Acme BV",
		registrationName: "Acme BV",
		vatId: "BE0800279001",
		companyId: { value: "0800279001", scheme: "0208" },
		address: {
			street: "Rue de la Loi 1",
			city: "Brussels",
			postalZone: "1000",
			countryCode: "BE",
		},
	},
	buyer: {
		endpoint: { scheme: "0208", value: "0123456789" },
		name: "Globex SA",
		registrationName: "Globex SA",
		vatId: "BE0123456789",
		companyId: { value: "0123456789", scheme: "0208" },
		address: {
			street: "Avenue Louise 50",
			city: "Brussels",
			postalZone: "1050",
			countryCode: "BE",
		},
	},
	lines: [
		{
			id: "1",
			description: "Consulting services",
			quantity: 1,
			unitCode: "C62",
			lineExtensionAmount: 100,
			unitPrice: 100,
			taxCategory: { id: "S", percent: 21 },
		},
	],
	taxTotal: {
		taxAmount: 21,
		subtotals: [
			{ taxableAmount: 100, taxAmount: 21, category: { id: "S", percent: 21 } },
		],
	},
	monetaryTotal: {
		lineExtensionAmount: 100,
		taxExclusiveAmount: 100,
		taxInclusiveAmount: 121,
		payableAmount: 121,
	},
};

const xml = serializeUblInvoice(doc);
```

Set `documentType: "CreditNote"` (with `billingReference: { invoiceId }`
referencing the original invoice) to emit a `CreditNote` instead.

For a document that is already paid, pass the settled gross amount as
`prepaidAmount` (BT-113) so `payableAmount` (BT-115) reports what is actually
outstanding rather than the full gross total:

```ts
import { buildTaxTotals } from "@financica/ubl/build";

// `lines` is the same `UblLine[]` as `doc.lines` above (net 100, 21% VAT).
const { taxTotal, monetaryTotal } = buildTaxTotals(doc.lines, { prepaidAmount: 121 });
// monetaryTotal.payableAmount => 0
```

`buildTaxTotals` derives `payableAmount` as
`taxInclusiveAmount - prepaidAmount + payableRoundingAmount` (BR-CO-16) and does
not clamp it: an overpayment yields a negative `payableAmount`.

Document-level allowances and charges (BG-20/BG-21) go through the same
helper so each one lands in the VAT breakdown of its own category and feeds
BT-107/BT-108. `allocateAcrossTaxCategories` splits one amount (a shipping
charge, an invoice-wide discount) across the categories the lines use, pro
rata, so a mixed-rate invoice stays right:

```ts
import { allocateAcrossTaxCategories, buildTaxTotals } from "@financica/ubl/build";

const allowanceCharges = allocateAcrossTaxCategories(20, lines, {
	chargeIndicator: true,
	reason: "Shipping",
	reasonCode: "FC",
});
const { taxTotal, monetaryTotal } = buildTaxTotals(lines, { allowanceCharges });
const xml = serializeUblInvoice({
	...doc,
	allowanceCharges,
	lines,
	taxTotal,
	monetaryTotal,
});
```

### What the serializer writes

Every EN 16931 business term the model holds, at its place in the UBL 2.1
sequence: the header terms (BT-1 to BT-9, BT-19, BT-6 with BT-111), the
references (BT-10 to BT-18, BT-25/BT-26), the seller and buyer with
identifications, legal form and contacts, the payee (BG-10), the tax
representative (BG-11), delivery (BG-13), payment means (BG-16 with credit
transfer, direct debit and card details), payment terms, document and line
allowances and charges (BG-20/21, BG-27/28), the price discount (BT-147/148),
the VAT breakdown, the monetary totals, attachments and document references
(BG-24), and lines with their note, references, item identifiers,
classification, origin and attributes. Line-level tax totals are not written;
BIS Billing 3.0 forbids them.

Besides the mandatory fields, `serializeUblInvoice` checks the document's
arithmetic before anything leaves: BR-CO-10 to BR-CO-13, BR-CO-15, BR-CO-16,
the BR-S-08 family, BR-CO-3, BR-53 and Peppol's R040 and R120. A document
that would be rejected by an access point throws `UblBuildError` naming the
rule and the model path instead.

The build subpath also exports
helpers such as `buildSupplierParty`, `buildTaxTotals`, `buildCompanyId`,
`buildPdfAttachment`, and Peppol identifier utilities (`resolveVatEndpoint`,
`parsePeppolEndpoint`, `listPeppolReceiverIdentifierCandidates`).

## Supported document types

- UBL 2.1 Invoice
- UBL 2.1 CreditNote

## Parsed fields

Everything the serializer writes (above), read back into the same model, plus
what documents in the wild add: line-level tax totals (E-FFF), a second
`cac:TaxTotal` in the accounting currency, and a reason on the price discount.

## Development

Standard scripts — see the [repository README](../../README.md#getting-started).
