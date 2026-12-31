# Changelog

## 6.1.4

### Changed

- Requires `@financica/ubl` `^0.26.0`: a VAT-only Belgian customer is addressed at its enterprise number (`0208`), a French one at `0225`, a German one at `0246`.

## 6.1.3

### Changed

- Requires `@financica/ubl` `^0.25.0`, so an application on that version loads one copy of it.

## 6.1.2

### Changed

- Requires `@financica/ubl` `^0.24.0`, whose buyer endpoint and receiver candidates come from `@financica/peppol`'s country profiles, so an application on that version loads one copy of it.

## 6.1.1

### Changed

- Requires `@financica/ubl` `^0.23.0`, so an application on that version loads one copy of it.

## 6.1.0

### Added

- **PINT A-NZ.** `specification: "pint-aunz"` on `buildUblInvoiceDocument`, `buildUblCreditNoteDocument` and their string builders writes the document to PINT A-NZ, the Peppol billing specification of Australia and New Zealand: its header, `GST` as the tax scheme, the A-NZ tax categories, and the ABN or NZBN of an Australian or New Zealand buyer, taken from the endpoint it is reachable at when Stripe holds no tax id for it (and the endpoint from the ABN or NZBN when it has no other). Amounts are Stripe's, held to the cent as for BIS. The line, shipping and fallback builders take the same optional `specification`.
- The A-NZ tests validate what they build against the official PINT A-NZ schematron when `PINT_AUNZ_SCHEMATRON` is set, as the `stripe-ubl (PINT A-NZ schematron)` workflow does.
- `assertTotalsMatchStripe` takes an optional `taxName` (`GST` under PINT A-NZ) for its error.

## 6.0.0

Every amount and rate in the document is now Stripe's own, and a document that cannot be built that way is refused instead of approximated.

### Changed

- **BREAKING: the totals are held against Stripe's, and nothing is adjusted to make them agree.** After building, the net (BT-109), VAT (BT-110) and gross (BT-112) must equal `total_excluding_tax`, `total - total_excluding_tax` and `total` to the cent, or `UblBuildError` names the total that differs. The line nets are no longer reconciled by moving a difference onto the largest line: that hid a truncated line list and a shipping cost as an inflated line.
- **BREAKING: the VAT amounts are the tax Stripe charged.** Each VAT category's tax amount (BT-117) is the sum of Stripe's tax on its lines, not `taxable × rate`. The two differ by a cent on tax-inclusive prices and on invoices taxed line by line, which made the document's total differ from the invoice's.
- **BREAKING: a VAT rate is never worked out from amounts.** A standard-rated line takes the rate of its Stripe tax rate, and `net × rate` must be the tax charged within a cent. A taxed line that arrives without its expanded tax rate, a rate that does not account for the tax, and a taxed document with no line items all throw `UblBuildError`; each used to get tax over net as its rate.
- **BREAKING: a document whose lines were not all retrieved is refused.** Stripe returns ten lines with a document. `retrieveStripeInvoiceForUbl` and `retrieveStripeCreditNoteForUbl` now page through the rest, and the builders throw when `lines.has_more` is still set. An invoice with more than ten lines used to go out with its first ten, the largest of them carrying the amount of all the others.
- Requires `@financica/ubl` `^0.21.0`.

### Added

- **A Stripe shipping cost travels as a document-level charge.** `shipping_cost` is in a Stripe document's totals but is not one of its lines. It is now a `cac:AllowanceCharge` ("Shipping") in the VAT category of its own tax rate, on invoices and credit notes; it used to be added to the largest line.
- `assertTotalsMatchStripe` and `assertAllLinesRetrieved`, the checks the builders run, and `buildInvoiceLineEntries` / `buildCreditNoteLineEntries`, the lines with the tax Stripe charged on each.

## 5.0.1

### Fixed

- **A line's VAT rate is the Stripe tax rate, not tax over net.** The rate (BT-152) was recomputed from the line's cents, so a small amount drifted off the real rate: 13.02 on a 61.98 proration line went out as 21.01%, in a VAT breakdown of its own beside the 21% one. The rate now comes from the expanded tax rate (`effective_percentage` when Stripe Tax reports one, `percentage` otherwise), which puts every line at one rate in one breakdown. The ratio remains only when the rate was not expanded, or cannot explain the tax charged within a cent.

## 5.0.0

### Added

- **`retrieveStripeCreditNoteForUbl` and `STRIPE_CREDIT_NOTE_UBL_EXPAND`**, the credit-note counterparts of `retrieveStripeInvoiceForUbl`: one retrieve that expands the lines' tax rates and the credited invoice with its customer, returning `{ creditNote, invoice }` for `buildUblCreditNoteDocument`.

### Changed

- **BREAKING: a document needs its Stripe number.** `buildUblInvoiceDocument` and `buildUblCreditNoteDocument` (and the XML builders on top of them) throw `UblBuildError` when the invoice or credit note has no `number`, instead of using the Stripe id (`in_…`, `cn_…`) as the document number (BT-1) and the credit note's billing reference. A draft has no number until Stripe finalizes it, and its id is not a number a buyer can book.
- **The buyer reference defaults to the document number.** Peppol requires a buyer or order reference (PEPPOL-EN16931-R003) and a Stripe invoice carries neither, so without a `buyerReference` the document now repeats its number as BT-10 instead of omitting it.

## 4.1.1

### Fixed

- **Tax-inclusive lines carry their real net and rate.** Stripe's line `amount` includes the VAT under a tax-inclusive rate, on invoice and credit-note lines alike, but it was read as the net. The rate came out as tax over gross (a 25% inclusive line was sent as 20%), the line net included the VAT, and reconciliation against `total_excluding_tax` moved the difference onto the largest line, so the document understated the VAT and the amount payable. The net is now the amount less discount less inclusive tax (`tax_behavior: "inclusive"`, or the legacy `tax_amounts[].inclusive`), which is Stripe's own `taxable_amount`.

## 4.1.0

### Changed

- **Built on `@financica/ubl` 0.19.0.** A Swedish customer's VAT number now yields the receiver candidate `0007:<organisationsnummer>` instead of `9955:SE…`, a scheme withdrawn from the EAS code list that no participant can be found under.

## 4.0.1

### Fixed

- **Negative Stripe lines keep their amount.** A line whose net is below zero, such as a proration credit ("Unused time on …"), was clamped to 0.00, and reconciliation then moved the missing amount onto the largest line, giving it a negative price that Peppol rejects under BR-27. Such a line is now a negative quantity at a positive price with its real net, on invoices and credit notes alike.

### Changed

- Requires `@financica/ubl` `^0.18.1`.

## 4.0.0

### Changed

- **BREAKING: the Stripe `footer` is the payment terms, not part of the note.** `buildUblInvoiceDocument` writes the memo (`description`) alone as the BT-22 `cbc:Note` and the `footer` as `cac:PaymentTerms/cbc:Note` (BT-20). The two were joined into one note before, which left a receiver no way to tell the terms from the memo. Stripe's footer is free text, so this is a convention: a footer carrying bank details or legal mentions now travels as the payment terms. `stripeInvoiceNote` is removed; consumers importing a Stripe invoice map the two fields the same way.

## 3.0.0

### Changed

- **BREAKING: builds the unified `@financica/ubl` model.** `buildUblInvoiceDocument` / `buildUblCreditNoteDocument` return a `UblInvoice` (the former `UblDocument`, still re-exported as a deprecated alias) with the renamed fields from `@financica/ubl`'s Unreleased entry: `seller`/`buyer` (was `supplier`/`customer`), `vatId`, `registrationName`, per-unit `unitPrice` (was `priceAmount`), line `description` (was `name`), attachment `base64Content`, `billingReference: { invoiceId }` (was `precedingInvoiceId`), `documentType: "Invoice" | "CreditNote"`, and `endpoint`/`companyId` objects. Absent fields are absent keys instead of `null`: `toUblPeriod` and `resolveInvoicePeriod` return `undefined` when there is no period, and `dueDate`, `note`, `buyerReference` and `buyer.endpoint` are omitted rather than `null`. `buildUblInvoiceFromStripeInvoice` / `buildUblCreditNoteFromStripeCreditNote` go through `serializeUblInvoice`, which now throws `UblBuildError` for a document missing a mandatory field. The Stripe-side inputs (`UblSupplier`, `customerEndpoint`, `buyerReference`) still accept `null`.
- On the wire, via the `@financica/ubl` serializer: the line description is written as `cbc:Description` (in addition to `cbc:Name`), and `cbc:CustomizationID`, `cbc:ProfileID` and the type code are written from the model with the BIS defaults. Amounts, parties, periods and the credit note's `cac:BillingReference` are unchanged.

## 2.0.0

### Changed

- **BREAKING: `UblSupplier.vatStatus` takes the new string union** from `@financica/ubl` (`"subject" | "not_subject" | "small_business"`). The exemption coercion moved to `@financica/ubl/build`'s `coerceLinesForSupplierVatStatus`; output is unchanged for Belgian suppliers and now uses a generic reason for other countries.
- **BREAKING: `buildCustomerPartyFromStripeInvoice` returns the `UblParty` directly.** The `{ customer, customerName }` wrapper is gone; `customerName` was always `customer.name`.

### Added

- **A credit note without a memo carries its Stripe `reason` as a BT-21 coded note.** Stripe's `credit_note.reason` (e.g. `order_change`) was dropped whenever there was no memo, leaving the receiver with no reason for the credit. It is now emitted as `#ACD#order change` in `cbc:Note`, the EN 16931 UBL binding for a reason note (UNTDID 4451 `ACD`). A memo, being the sender's own words, still wins when present.

## 1.2.0

### Added

- **The Stripe `footer` now reaches the BT-22 note.** Only `invoice.description` was emitted; the footer, where legal mentions usually live, was lost. Memo and footer are joined with a blank line into the single document-level `cbc:Note`, via the exported `stripeInvoiceNote(invoice)` so importers can store the same text a Peppol receiver sees.

### Changed

- Requires `@financica/ubl` `^0.14.0`, the release this package's period and note emission builds on.

## 1.1.0

### Added

- **The billing period now reaches the wire.** Stripe states a service period per line and per invoice, and every one of them was being dropped: a subscription invoice went out saying only when it was issued, leaving the receiver to infer what it paid for from the issue date — which is exactly the inference that goes wrong across a year end. `cac:InvoicePeriod` is now emitted at document level (BT-73/BT-74) and per line (BT-134/BT-135), via the exported `resolveInvoicePeriod` / `toUblPeriod`.

    Two conversions are applied, both silently wrong if skipped. **Stripe's period end is exclusive** — a January month bills `01-01 → 02-01`, while BT-74 is the inclusive last day of service, so the end moves back a day; passing it through unchanged puts every monthly invoice one day into the following period. And **a degenerate period is not a period**: Stripe stamps `start === end` on one-off invoice items, which is reported as absent rather than as a zero-length range.

    The document period is the span of the line periods, falling back to `invoice.period_start/end` only when no line states one — the invoice-level pair is the billing window, which a proration or mid-cycle add-on legitimately falls outside of.

### Changed

- Requires `@financica/ubl` >= 0.13.0, which is what can emit `cac:InvoicePeriod`.

## 1.0.3

### Changed

- **`@financica/ubl` requirement moved to `^0.13.0`.** A caret range on a 0.x line excludes the next minor, so `^0.12.0` did not admit 0.13.0 — inside this monorepo it resolved to the published 0.12.0 instead of the workspace sibling, and consumers could not pick up first-class invoice service periods (BT-73/BT-74, BT-134/BT-135). Nothing in this package's own behaviour changes.

## 1.0.2

### Changed

- **`@financica/ubl` requirement widened to `^0.12.0`.** The 1.0.1 range was `^0.11.0`, which on a 0.x line excludes 0.12.0 entirely, so consumers were pinned to 0.11.x and could not pick up its fix: with no declared `cbc:PrepaidAmount`, a cash-rounded payable (the Belgian nearest-0.05 rule) was inferred as a partial prepayment, importing an untouched invoice as already partly settled. Nothing in this package's own behaviour changes.

## 1.0.1

### Fixed

- **Lines whose total doesn't divide evenly into cents no longer fail PEPPOL-EN16931-R120.** Stripe reports a line _total_ and a quantity but no exact unit price, so `cac:Price` is always derived — and rounding `net ÷ quantity` to cents breaks the rule whenever the division doesn't land on a cent. A credit note of 940.00 over 14 units emitted a price of 67.14, and 14 × 67.14 = 939.96 — 0.04 out against a 0.02 tolerance, a _fatal_ validation error, so the document was rejected at the access point and never transmitted. Line pricing now goes through `deriveUnitPrice` from `@financica/ubl`, which falls back to BT-149 (`cbc:BaseQuantity`) when the net doesn't divide evenly. Requires `@financica/ubl` ≥ 0.11.0.

## 1.0.0

### Added

- **Settled amounts are reported as BT-113**: `cbc:PayableAmount` is the _outstanding_ amount per BIS Billing 3.0, so a document for an already-paid invoice must not present its full gross total as still owed — a receiver's AP system has nothing else in the document to go on, making it a double-payment risk. What has been settled is now emitted as `cbc:PrepaidAmount` and the payable amount derives from it per BR-CO-16. Invoices take BT-113 from `invoice.amount_paid`; credit notes take it from `credit_note.post_payment_amount`. Requires `@financica/ubl` ≥ 0.10.0.
- **`resolveInvoiceSettledCents`, `resolveCreditNoteSettledCents`, `resolvePrepaidAmount`** are exported so callers can inspect or reuse the settlement mapping.

### Changed

- **BREAKING — `stripe` peer range raised to `>=22.0.0`** (was `>=18.0.0`). `credit_note.post_payment_amount` and the `mixed` value on `credit_note.type` both arrived in API version `2025-05-28.basil` (stripe-node 18.2.0). Supporting versions below that meant falling back to the coarse `type`, which cannot express a mixed credit note on exactly the versions where the fallback applied — it would report as plain `pre_payment`/`post_payment`, BT-113 would be emitted for the whole total, and the buyer would never net the pre-payment portion against the open invoice. Requiring the split outright removes that failure mode rather than guarding it.
- **The due-date fallback is now conditional on a positive payable amount.** A `charge_automatically` invoice with no `due_date` still falls back to its issue date to satisfy BR-CO-25, but a settled invoice reports a payable amount of 0, so BR-CO-25 no longer applies and no due date is invented — previously one was fabricated for an invoice that was not due. A due date Stripe did supply is always preserved.

### Notes on the semantics

- **`pre_payment_amount` is excluded from BT-113 by design.** It only reduced the open invoice's `amount_remaining`; nothing was returned to the buyer. The parent invoice still travels at its full amount, and the receiver nets the two documents via BT-25 — invoice 121 against credit note 121 leaves 0 owed. Emitting BT-113 on such a credit note would make it payable 0, the netting would come out as `121 - 0`, and the buyer would still owe the full amount despite the credit. A credit note's BT-113 therefore means strictly "already paid back to you", never "netted off elsewhere".
- **Invoices use `amount_paid`, not `total - amount_due`.** Stripe also reduces `amount_due` by `pre_payment_credit_notes_amount` / `post_payment_credit_notes_amount`, and a credit-note reduction is not a prepayment.
- **A fully-settled document snaps to the derived BT-112**, not Stripe's gross total. BT-112 is rebuilt from the reconciled lines with each VAT category's tax derived as `taxable × rate` (BR-CO-17), so it can sit a cent off what Stripe reports; passing Stripe's figure would leave a settled document reporting 0.01 payable, which is positive and re-triggers BR-CO-25. The side effect is that a genuine overpayment reports 0 rather than a negative payable amount.

## 0.5.1

### Fixed

- **Invoice due date falls back to the issue date** (BR-CO-25): `charge_automatically` invoices carry no `due_date`, and Peppol rejects a positive payable amount with neither BT-9 nor BT-20.

## 0.5.0

### Added

- **`retrieveStripeInvoiceForUbl` and `STRIPE_INVOICE_UBL_EXPAND`**: the canonical `expand` paths for a UBL-ready invoice, so per-line VAT survives under either the legacy `tax_amounts` or the newer `taxes` shape.

### Changed

- **Customer party delegated to `@financica/ubl`'s shared `buildCustomerParty`** so every X→UBL adapter resolves the Peppol `EndpointID` identically.
- **VAT-only customers are routed via their VAT EAS scheme** (e.g. BE → `9925`) instead of resolving to a null endpoint.

## 0.4.0

### Changed

- **Depends on the `@financica/ubl` build core**; this package ships only the Stripe adapter. The UBL document model, serializer, and party/tax/identifier/attachment builders are re-exported so existing import paths keep working.

## 0.2.0

### Changed

- **Renamed to `@financica/stripe-ubl`** and emits Peppol BIS Billing 3.0 UBL rather than a vendor payload.

## 0.1.2

### Fixed

- **Post-discount net is used as the VAT base** for invoice lines, so a discounted standard-rated line keeps its true rate (21%, not 14.70%).

## 0.1.0

### Added

- Initial release: the Stripe → payload builder extracted from peppost.
