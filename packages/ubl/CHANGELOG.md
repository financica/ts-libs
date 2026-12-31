# Changelog

## 0.26.0

### Changed

- **A VAT-only buyer's `EndpointID` is the first participant id its country profile builds** (`listPeppolParticipantCandidates`), not its VAT scheme: a Belgian buyer is addressed at its enterprise number under `0208`, which Belgium tells senders they can deliver to by default, instead of the voluntary `9925`; a French buyer at `0225`, a German one at `0246`. An explicit endpoint, Peppol ID or GLN still comes first.
- **`normalizeCompanyNumberForCountry` is `@financica/peppol`'s `normalizeCompanyNumber`** for every country: a leading VAT prefix is removed and separators dropped where the company scheme has none, so the CompanyID and the lookup read a company number the same way.
- Requires `@financica/peppol` 0.16.

## 0.25.0

### Changed

- **`parsePeppolEndpoint` reads `@financica/peppol`'s `splitParticipantId`**, so it also accepts an `iso6523-actorid-upis::`-prefixed id.
- **A VAT number without a registered prefix gets its country's** (`prefixVatNumber`, peppol 0.15): a bare Austrian core `U12345678` is `ATU12345678` in the buyer's VAT id and endpoint.
- **Finnish buyers are tried at their OVT code** (`0216:0037` + Y-tunnus), from a Finnish VAT number or tax number.
- `resolveCompanyIdScheme` sniffs a company number's country with `countryFromVatNumber`.
- Requires `@financica/peppol` 0.15.

## 0.24.0

### Changed

- **`listPeppolReceiverIdentifierCandidates` builds its VAT and tax-number candidates from `@financica/peppol`'s country profiles** (`listPeppolParticipantCandidates`) instead of per-country rules: the preferred address, the company scheme, then the VAT scheme. French buyers are now also tried at their reform address `0225` and under `0002`, German buyers at their GEBA `0246`, and a tax number under the profile's company scheme. Belgium (`0208` before `9925`), Sweden, Norway and Denmark resolve as before.
- **`resolveVatEndpoint` prefixes a VAT number stored without its country** from `countryCode` (`0206582284` in BE → `9925:BE0206582284`). It kept the bare value, an id no participant is registered under.
- Requires `@financica/peppol` 0.14.

## 0.23.1

### Fixed

- **A parsed attachment's `base64Content` is the canonical `xsd:base64Binary` form, without whitespace.** `cbc:EmbeddedDocumentBinaryObject` is an `xsd:base64Binary`, whose whitespace facet is collapse, so a sender may break the content over lines (XML Schema Part 2: Datatypes, 3.2.16). `parseUblInvoice` and `extractUblEmbeddedAttachments` used to trim only the ends, handing line-wrapped content to consumers that need an unbroken string. Content outside the grammar (a character outside the base64 alphabet, a length that is not whole quads, padding the last quad cannot carry) now throws `UblParseError` instead of passing through.

### Added

- `canonicalBase64Binary`, the same reading for any `xsd:base64Binary` value: the canonical form, or `null` for one outside the grammar.

## 0.23.0

### Added

- **Self-billing.** A document whose `customizationId` is Self-Billing 3.0's (`specificationHeader("peppol-bis-selfbilling-3")`) serializes with the self-billed type code where the model names none: 389 for an invoice, 261 for a credit note. A type code the specification does not have (anything but 389 or 527 on an invoice, 261 on a credit note; PEPPOL-EN16931-P0100 and P0101) throws `UblBuildError`. The parties keep their places: the seller is the supplier, though the buyer issues and sends the document.

### Changed

- Requires `@financica/peppol` 0.13.0.

## 0.22.0

### Added

- **PINT A-NZ.** A document whose `customizationId` is PINT A-NZ's (`specificationHeader("pint-aunz")`) serializes with `GST` as the tax scheme of every tax category and party tax registration that names none, and the serializer enforces the A-NZ rules the schematron makes fatal: the tax categories A-NZ has (`S`, `Z`, `E`, `G`, `O`; aligned-ibrp-cl-01-aunz), no rate on `O` (aligned-ibrp-o-05-aunz), and the ABN (`0151`) or NZBN (`0088`) as legal entity identifier of an Australian or New Zealand seller and buyer (aligned-ibr-001/002/004/005-aunz). `documentSpecification`, `specificationHeader` and `validateSpecification` are exported from `/build`, with `GST_TAX_SCHEME_ID`.
- **`taxCategoryFromReasonOrRate`, `resolveTaxCategoryFromTaxAmounts` and `coerceLinesForSupplierVatStatus` take an optional `specification`.** Under PINT A-NZ a Stripe reason maps onto A-NZ's categories (`not_collecting`, `not_subject_to_tax` and `not_supported` to `O` with no rate, exempt reasons to `E`, export to `G`), a reverse charge or intra-community supply throws `UblBuildError`, and a seller not registered for GST states every line as `O`. Without it, nothing changes.

### Changed

- **A GST identifier carries no country prefix.** `buildSupplierParty` and `buildCustomerParty` leave an Australian or New Zealand tax registration as it is (the ABN, the NZ GST number) instead of prefixing `AU`/`NZ`.
- **`extractCustomerTaxIdentifiers` reads Stripe's `nz_gst` as the tax registration** (`vatNumber`, BT-48), not a company number, and skips `au_arn`, a tax office reference. An `au_abn` stays the company number, now under scheme `0151`.
- Requires `@financica/peppol` 0.12.0.

## 0.21.0

### Added

- **`buildTaxTotals` can report the tax that was charged.** `lineTaxAmounts` (and `allowanceChargeTaxAmounts` for document allowances and charges) give the tax a source system charged on each line. A VAT category whose every contributor carries one reports their sum as its tax amount (BT-117) instead of `taxable × percent`, so a document built from a system that taxes line by line, or works a tax-inclusive price back from the gross, states the tax charged to the cent (69.00 inclusive at 21% is 57.02 + 11.98, where 21% of 57.02 is 11.97). The sum is held to BR-CO-17 as the EN 16931 schematron tests it: strictly within one currency unit of `taxable × percent`, and zero in a 0% category. Outside that, `buildTaxTotals` throws `UblBuildError`.

## 0.20.0

### Removed

- **The flat extraction DTO.** `normalizeUblResponse`, `parseUblInvoiceDocument`, `InvoiceExtractionDTO`, `normalizeCurrency` and `parseDate` are gone. The DTO flattened a parsed invoice into an in-house shape and dropped most of what `parseUblInvoice` reads (the VAT category per line, the BG-23 breakdown, the BT-83 remittance information, allowances and charges). Read the `UblInvoice` from `parseUblInvoice` instead and map it to the shape you need; `decodeXmlBytes` stays for raw bytes.

## 0.19.5

### Fixed

- **A house number written as `AdditionalStreetName` stays on the street.** Some senders put the number alone in BT-36 ("Rue du Midi" + "76"), which 0.19.4 turned into a `line2` of "76". A line that is only a house number ("76", "51A", "11/15", "17-19") now joins the line before it.

## 0.19.4

### Fixed

- **`normalizeUblResponse` keeps the second address line as `line2`.** The structured addresses (`supplier_address_structured`, `receiver_address_structured`, the delivery address) glued `AdditionalStreetName` (BT-36) onto `line1` with a space and always returned `line2: null`, so "Rue Haute 1" and "Bte 4" came back as "Rue Haute 1 Bte 4". BT-36 is now `line2`, and the text address puts it on its own line.
- **`cac:AddressLine/cbc:Line` (BT-163) is parsed.** It was dropped entirely; it is now `UblAddress.addressLine` and joins `line2` after BT-36.

## 0.19.3

### Fixed

- **`listPeppolReceiverIdentifierCandidates` puts a Belgian party's `0208` ahead of its `9925`.** Belgium mandates registration under the enterprise number (`0208`); the VAT scheme (`9925`) is voluntary. With `9925` first, a party that moved access point but left a `9925` registration behind at the old one had its documents delivered there. `9925` stays in the list as the fallback for parties registered only under it.

## 0.19.2

### Fixed

- **A VAT identifier stored without its country prefix gets one (BR-CO-09).** `buildCustomerParty` and `buildSupplierParty` wrote the VAT number as given, and Stripe's `no_vat` type stores a Norwegian VAT number as `123456789MVA`, so every invoice to a Norwegian buyer identified by its Stripe VAT ID failed validation. A VAT number that starts with a digit now takes the party's country as its prefix (`EL` for Greece); one that already starts with letters is unchanged.

## 0.19.1

### Added

- **`listPeppolReceiverIdentifierCandidates` reaches Norwegian and Danish customers.** Like Sweden, neither has a VAT scheme left on the EAS list, so their VAT numbers yielded no candidate and a customer identified only by VAT could not be addressed. A Norwegian VAT number (`NO` + organisasjonsnummer + `MVA`, or Stripe's `no_vat` form without the `NO` for a Norwegian customer) now yields `0192:<organisasjonsnummer>`, and a Danish one (`DK` + CVR) `0184:<CVR>`.

## 0.19.0

### Changed

- **Requires `@financica/peppol` 0.9.0, so a Swedish VAT number is no longer a participant identifier.** `resolveVatEndpoint` returns `undefined` for it instead of `9955:SE…`, a scheme withdrawn from the EAS code list.

### Added

- **`listPeppolReceiverIdentifierCandidates` reaches a Swedish customer by organisationsnummer.** A Swedish VAT number is the organisationsnummer plus `01`, so it now yields `0007:<orgnr>`, Sweden's registration scheme, the way a Belgian one yields `0208:<enterprise number>`.

## 0.18.2

### Fixed

- **The parser unwraps a Peppol `StandardBusinessDocument` envelope.** `parseUblInvoice`, `normalizeUblResponse` and `extractUblEmbeddedAttachments` now read the Invoice/CreditNote inside an SBDH root, the form an access point delivers and its portal exports. They returned "not a UBL Invoice or CreditNote" before.

## 0.18.1

### Fixed

- **`reconcileLinesToExclTotal` never leaves a negative price.** When the adjustment pushes the largest line's net below zero, the sign now goes on the quantity and the price stays positive, as BR-27 requires. It re-derived the price from the signed net before, emitting a negative `cbc:PriceAmount` that the access point rejects.
- **The serializer checks BR-27.** A line with a negative `unitPrice` throws `UblBuildError` instead of leaving to be rejected at validation.

## 0.18.0

### Added

- **The serializer writes the whole of EN 16931.** Every business term the model holds now goes out at its place in the UBL 2.1 sequence: the tax point date (BT-7) and its code (BT-8), the VAT accounting currency (BT-6) with the second `cac:TaxTotal` carrying BT-111, the buyer accounting reference (BT-19), the reference set (order BT-13/BT-14, contract BT-12, project BT-11, receiving advice BT-15, despatch BT-16, tender BT-17 and invoiced object BT-18, the last two as typed `cac:AdditionalDocumentReference`s, and BT-26 on the billing reference), party identifications, legal form and contacts, the payee (BG-10), the tax representative (BG-11), delivery with its party, location id and address (BG-13), payment means with credit transfer, direct debit and card details (BG-16; on a credit note BT-9 rides in the first one as `cbc:PaymentDueDate`), document allowances and charges with their VAT category (BG-20/BG-21) and BT-107/BT-108 in the monetary total, line allowances and charges (BG-27/BG-28), the price discount (BT-147/BT-148), the exemption reason code (BT-121), attachment descriptions and text-only document references, and per line the note (BT-127), object identifier (BT-128), order line reference (BT-132), accounting reference (BT-133), buyer, seller and standard item identifiers, commodity classifications, origin country and attributes. Line-level tax totals stay unwritten: BIS Billing 3.0 forbids them.
- **The serializer checks the arithmetic.** Beyond the mandatory fields it now throws `UblBuildError`, naming the rule and the model path, for a document whose figures break BR-CO-3, BR-CO-10 to BR-CO-13, BR-CO-15, BR-CO-16, BR-53, the BR-S-08 family, or Peppol's R040 (allowance percentage) and R120 (line net against quantity, price and line allowances), and for a payment means without a code, a credit transfer without an account or a direct debit without a mandate. These all failed at the access point before, after the document had left.
- **`buildTaxTotals` takes `allowanceCharges`.** Each document-level item joins the VAT subtotal of its own category and feeds BT-107/BT-108, so BT-109 is BT-106 − BT-107 + BT-108. **`allocateAcrossTaxCategories(amount, lines, template)`** splits one amount across the categories the lines use, pro rata by line net with the cent remainders on the largest shares, for a shipping charge or an invoice-wide discount on a mixed-rate invoice.
- **The parser reads the same set**, so a document survives parse → serialize → parse unchanged: payee, tax representative, delivery party and location id, tax currency and BT-111, accounting references, despatch, receipt, tender and object references, line note, order line reference, standard item id, classifications, origin country, mandate debited account and card details, and a credit note's due date from its payment means. The model gains the matching fields (`UblSchemedId`, `UblPriceAllowance`, `UblCommodityClassification`; `payee`, `taxRepresentative`, `taxCurrency`, `accountingCost`, `receivingAdviceReference`, `despatchReference`, `tenderReference`, `invoicedObjectId`; `UblDelivery.locationId`/`partyName`; `UblPaymentMeans.debitedAccount`/`cardNumber`/`cardHolder`; `UblTaxTotal.taxAmountInTaxCurrency`; on a line `note`, `objectIdentifier`, `orderLineReference`, `accountingCost`, `standardItemId`, `commodityClassifications`, `originCountryCode`, `priceAllowance`).

### Changed

- **BREAKING: a price discount is `UblLine.priceAllowance`, not an entry of `allowanceCharges`.** `cac:Price/cac:AllowanceCharge` (BT-147/BT-148) used to be merged into the line's allowance list, which lost where it came from and could not be written back. `allowanceCharges` now holds only BG-27/BG-28; `discountAmount` still counts both, and `normalizeUblResponse` still lists the price discount in `extra.allowance_charges`, so the DTO is unchanged.

## 0.17.0

### Changed

- **BREAKING: one UBL model for the parser, the serializer and the build helpers.** `UblInvoice` (root export, re-exported from `@financica/ubl/build`) replaces the build-side `UblDocument`, which remains as a deprecated alias for one release. On the parsed model: `UblParty.endpointId`/`endpointSchemeId` → `endpoint: { value, scheme? }`; `companyId: string` + `companyIdSchemeId` → `companyId: { value, scheme? }`; `UblLine.taxPercent`/`taxCategoryId`/`taxSchemeId` → `taxCategory: { id?, percent?, schemeId?, exemptionReason?, exemptionReasonCode? }` (same object on `UblAllowanceCharge`); `UblTaxSubtotal.taxPercent`/`taxCategoryId`/`taxSchemeId`/`taxExemptionReason` → `category` (same shape); the top-level `taxSubtotals` → `taxTotal: { taxAmount?, subtotals }`, where `taxAmount` is BT-110 as the document states it (never summed from the subtotals); `UblLine.baseQuantity` (BT-149) is now read. On the build side: `supplier`/`customer` → `seller`/`buyer`, `vatNumber` → `vatId`, `legalName` → `registrationName`, `priceAmount` → `unitPrice` (the per-unit price; the serializer writes `PriceAmount = unitPrice × baseQuantity`, and `deriveUnitPrice` returns `{ unitPrice, baseQuantity? }`), line `name` → `description` (written as `cbc:Description`, and as `cbc:Name` unless `itemName` is set), attachment `base64` → `base64Content`, `precedingInvoiceId` → `billingReference.invoiceId`, `UblPeriod` → `UblInvoicePeriod`, `documentType: "invoice" | "creditNote"` → `"Invoice" | "CreditNote"`, and every absent output field is an absent key instead of `null` (`buildCompanyId`, `parsePeppolEndpoint`, `resolveVatEndpoint`, `resolveCompanyIdScheme` return `undefined`; `buildSupplierParty`/`buildCustomerParty`/`normalizeAddress` omit absent keys). Caller-input types (`UblSupplier`, `UblCustomer`, `AddressInput`, `CustomerTaxIdInput`) still accept `null`. `buildTaxTotals` throws `UblBuildError` for a line without a `taxCategory`. `normalizeUblResponse` produces the same `InvoiceExtractionDTO`; only the `extra.tax_subtotals` passthrough changes shape (each entry is now `{ taxableAmount?, taxAmount?, category? }`).
- **BREAKING: `serializeUblDocument` validates and throws `UblBuildError`.** Also exported as `serializeUblInvoice` (the preferred name). Because the model is permissive, the serializer enforces what EN 16931 / Peppol BIS Billing 3.0 make mandatory and throws the new `UblBuildError` (exported from the root and `/build`, `name` set, `readonly cause?`) naming the BT and model path: document `id`, `issueDate`, `currency`, `seller.name`, `buyer.name`, an `endpoint.scheme` on any endpoint, at least one line, per line `quantity`, `unitCode`, `unitPrice`, `lineExtensionAmount`, `taxCategory.id` (and `taxCategory.percent` unless the category is `O`), `taxTotal.taxAmount`, `monetaryTotal.lineExtensionAmount`/`taxExclusiveAmount`/`taxInclusiveAmount`/`payableAmount`, and per VAT subtotal its `taxableAmount`, `taxAmount` and `category`. An attachment needs `filename`, `mimeCode` and `base64Content`; an attachment with only `externalUri` is written as `cac:ExternalReference`. `customizationId`, `profileId` and `invoiceTypeCode` are written when set (defaulting to the BIS values), so a parsed document re-serializes faithfully.

## 0.16.0

### Changed

- **BREAKING: `SupplierVatStatus` is a string union.** `1 | 2 | 3` becomes `"subject" | "not_subject" | "small_business"`; the numbers were Scrada's wire encoding leaking into a generic model. Callers that hold the Scrada code map it at their own boundary.
- **EAS schemes come from `@financica/peppol` instead of a private copy.** `resolveVatEndpoint` and `resolveCompanyIdScheme` resolve through `getPeppolIdentifierSchemes`, so the three hand-copied tables are one. Routing changes for two countries whose verified profile disagreed with the old copy: Swedish VAT numbers now resolve to `9955` and Italian to `0211` (previously null). Requires `@financica/peppol` ≥ 0.8.0.
- **BREAKING: parse errors throw `UblParseError`; `null` means "not a UBL invoice".** `parseUblInvoice` returns `null` only when well-formed XML has a root other than a UBL `Invoice`/`CreditNote`; malformed XML and documents missing a mandatory element (`cbc:ID`, `cbc:IssueDate`, `cbc:DocumentCurrencyCode`, a line `cbc:ID`) throw the new `UblParseError` (exported from the root, `cause` set when wrapping). `parsePeppolMessageLevelResponse`, `extractUblEmbeddedAttachments` and `normalizeUblResponse` throw the same class instead of a generic `Error`; `isPeppolMessageLevelResponse` stays a non-throwing sniff.
- **BREAKING: the parsed model has no sentinel values.** A field the document omits is an absent key instead of `""`/`0`/`"Unknown"`: `UblAddress` (`street`, `city`, `postalZone`, `countryCode`), `UblParty.name`, `UblLine` (`description`, `quantity`, `unitCode`, `unitPrice`, `lineExtensionAmount`), `UblTaxSubtotal` (`taxableAmount`, `taxAmount`, `taxPercent`), every `UblMonetaryTotal` amount, `UblAllowanceCharge.amount`, `UblPaymentMeans.code`, `UblAttachment.id`, `UblDocumentReference.id`, `UblItemProperty.value` and `UblEmbeddedAttachment.id` are now optional, and `PeppolMessageLevelResponse` fields are `?: string` instead of `string | null`. `seller`, `buyer`, `monetaryTotal`, `lines` and `taxSubtotals` are always present. `normalizeUblResponse` reports `null` where it previously reported a manufactured `0` (totals of a document without `LegalMonetaryTotal`, line quantity/price/amount the line does not state), and attachment `sizeBytes` is the exact padding-aware decoded size.
- **Build-side inputs are typed instead of `unknown`.** `extractCustomerTaxIdentifiers` takes `readonly CustomerTaxIdInput[] | null | undefined` (`{type, value}` pairs, the shape of Stripe's `customer_tax_ids`), and `normalizeAddress` / `UblSupplier.address` take the new `AddressInput` (Stripe `line1`/`postal_code`/`country` and legacy `street`/`zip_code`/`country_code` keys). Both new types are exported from `@financica/ubl/build`. Runtime behaviour is unchanged; callers that passed arbitrary values must now pass the documented shape (or `null`). `listPeppolReceiverIdentifierCandidates` accepts `Partial<CustomerTaxIdentifiers>`, which is the same shape it took before.

### Added

- **`coerceLinesForSupplierVatStatus(lines, vatStatus, supplierCountryCode?)`** — the "seller does not charge VAT → every line is `E`/0% with a BT-120 reason" rule now lives here instead of inside the Stripe adapter, so every adapter gets it. The Belgian Article 56bis text is picked by supplier country; other countries get a generic reason.

## 0.15.1

### Fixed

- **`extractCustomerTaxIdentifiers` no longer drops non-VAT registration numbers.** An entry was classified by substring of its type (`vat`, `tax`, `peppol`, `gln`), so `ca_gst_hst`, `au_abn`, `us_ein`, `ch_uid` and most of the Stripe taxonomy vanished and a seller with only such an id failed the identifier check. Any other typed entry is now the registration number (BT-30).

## 0.13.0

### Added

- **Service periods, end to end.** `UblLine.invoicePeriod` carries a line's own `cac:InvoicePeriod` (BT-134/BT-135), which the parser previously discarded; `normalizeUblResponse` promotes both the document period (BT-73/BT-74) and each line's to first-class `period_start` / `period_end` DTO fields, so consumers no longer have to dig the document one out of `extra.invoice_period` and had no way at all to reach the line ones. The serializer emits `cac:InvoicePeriod` from `UblDocument.invoicePeriod` and `UblLine.invoicePeriod`, at the positions UBL's element sequence requires (after `cbc:BuyerReference` on the document, after `cbc:LineExtensionAmount` on a line). A period with neither bound set is omitted rather than emitted empty, which would fail BR-CO-19.

### Fixed

- **A line's period is no longer reported as the document's.** The document-level lookup was a descendant search, so on an invoice that states a period only per line — the normal shape for a subscription bill with prorations — the first line's period surfaced as the whole document's. Both lookups now read direct children only.

## 0.12.0

### Added

- **`rounding_total` on the normalized DTO**: `normalizeUblResponse` now surfaces `cbc:PayableRoundingAmount` (BT-114). The parser has always read it into `UblMonetaryTotal`; it simply never reached the DTO, so consumers could not tell a cash-rounded payable from an unexplained gap.

### Fixed

- **A rounded payable is no longer mistaken for a prepayment.** With no declared `cbc:PrepaidAmount`, `amount_paid` was inferred from any `TaxInclusiveAmount > PayableAmount` gap — but under BR-CO-16 a rounding amount is exactly such a gap by design. An invoice rounded _down_ (27.17 → 27.15, the Belgian nearest-0.05 cash rule) imported as 0.02 already paid, reporting an untouched invoice as partially settled; one rounded _up_ left the total and the amount due disagreeing with nothing to explain it. The rounding term is now removed before the inference, and the result is rounded to cents before the sign test so the float residue of undoing it cannot pass as a sub-cent prepayment. A declared `PrepaidAmount` is still authoritative and is untouched.

## 0.11.0

### Added

- **`deriveUnitPrice` and `UblLine.baseQuantity` (BT-149)**: the serializer now emits `cbc:BaseQuantity` inside `cac:Price`, carrying the quantity's unit code as PEPPOL-EN16931-R130 requires.

### Fixed

- **Line prices no longer violate PEPPOL-EN16931-R120.** A line's net price was derived as `net ÷ quantity` rounded to cents, which breaks the rule whenever the division doesn't land on a cent: 940.00 over 14 units gives 67.142857…, and 14 × 67.14 = 939.96 — 0.04 out against a 0.02 tolerance, rejected as a _fatal_ validation error, so the document is never transmitted. `deriveUnitPrice` keeps the cent-rounded unit price only when it reproduces the net exactly, and otherwise prices the line as a whole via BT-149 (`priceAmount` = the net, `baseQuantity` = the quantity). That is exact at any magnitude, rather than merely within tolerance — the residual of a rounded unit price grows with quantity and would eventually breach 0.02 at any fixed precision.
- **`reconcileLinesToExclTotal` re-derives the price after adjusting a line's net.** It previously re-divided at cent precision, reintroducing the same R120 violation on the very line it had just corrected. It now routes through `deriveUnitPrice` and clears a stale `baseQuantity` when the adjusted net divides evenly.

## 0.10.0

### Added

- **Prepayment and rounding on the build side**: `UblMonetaryTotal` gains optional `prepaidAmount` (BT-113, gross/VAT-inclusive) and `payableRoundingAmount` (BT-114), and the serializer emits `cbc:PrepaidAmount` / `cbc:PayableRoundingAmount` in UBL sequence order (before `cbc:PayableAmount`). Both are omitted when absent or zero.
- **`buildTaxTotals` derives `payableAmount` per BR-CO-16**: an optional second argument (`BuildTaxTotalsOptions`) supplies the prepaid and rounding terms, and BT-115 is computed as `taxInclusiveAmount - prepaidAmount + payableRoundingAmount` rather than hardwired to the gross total. Documents for already-settled invoices — credit notes against paid invoices in particular — no longer present their full gross total as outstanding, which was a double-payment risk. The result is not clamped, so an overpayment surfaces as a negative payable amount instead of being silently hidden. Existing single-argument call sites are unchanged.

## 0.9.0

### Added

- **Tax categories K and G**: `taxCategoryFromReasonOrRate` maps intra-community supply to category `K` and export outside the EU to category `G`, both zero-rated with the required EN 16931 exemption reason. Previously both fell through to the generic `E` (exempt).

### Changed

- **Toolchain migrated to bun + oxc**: oxlint replaces ESLint, oxfmt replaces Prettier, and tsdown replaces tsup for the dual-entry (`.` and `./build`) build. TypeScript upgraded to 7.0; `bun.lock` replaces `package-lock.json`.
- **`@xmldom/xmldom` upgraded to 0.9**: 0.9 drops the ambient DOM lib reference and exports its own DOM types, so the parser and MLR reader now import `Element`/`Document` from the package and read `globalThis.DOMParser` through a typed cast. The isomorphic design is unchanged (native browser `DOMParser` preferred, xmldom as the Node fallback).

### Fixed

- **Null `documentElement` guard in `parseUblInvoice`**: xmldom 0.9 correctly types `Document.documentElement` as nullable; the missing guard is now in place (`parsePeppolMessageLevelResponse` already had one).

## 0.8.0

### Added

- **`extractUblEmbeddedAttachments` and `isPdfLikeAttachment`**: embedded-attachment extraction (base64 content, approximate decoded size, PDF sniffing) moves into the library instead of being reimplemented on top of `parseUblInvoice` by callers. References carrying only an external URI are skipped.

## 0.7.0

### Added

- **`buildCustomerParty`**: the buyer-party builder is promoted out of `@financica/stripe-ubl` into the shared build core so every X→UBL adapter resolves the Peppol `EndpointID` identically — explicit Peppol ID → GLN (`0088`) → VAT EAS scheme (e.g. BE → `9925`). A customer known only by VAT number now gets a routable endpoint instead of `null`.

## 0.6.0

### Added

- **`resolveVatEndpoint` and qualified receiver candidates**: `listPeppolReceiverIdentifierCandidates` previously returned bare values (e.g. a VAT number `BE0206582284`), but a participant lookup needs a fully-qualified `scheme:value` identifier — fed through `parsePeppolEndpoint` a bare value has no `:` to split on and yielded `null`, so a registered recipient could not be resolved. Candidates are now emitted qualified and in priority order: explicit Peppol ID, GLN (`0088`), VAT (country scheme), the Belgian enterprise-number fallback (`0208`), then a generic tax number. Backed by a country → VAT EAS scheme table from the Peppol Code Lists (Participant Identifier Schemes, BIS Billing 3.0, Nov 2025). Countries that address by organisation number rather than VAT (SE/DK/NO) are intentionally absent.

### Changed

- Repository moved to `github.com/financica/ubl-ts`; package metadata and README updated to match.

### Documentation

- The README documents the build/serialize API with a complete, type-checked `UblDocument` example alongside the existing parse-side usage.

## 0.5.0

### Added

- **UBL build core at `@financica/ubl/build`**: a generic Peppol BIS Billing 3.0 document model, serializer (`serializeUblDocument`), and party/tax/identifier/attachment builders. Extracted from `@financica/stripe-ubl` so any X→UBL adapter shares one core. The build-side types live under the subpath so they do not collide with the parse-side types exported from the package root.

## 0.4.0

### Added

- **Peppol Message Level Response parser**: `parsePeppolMessageLevelResponse` and `isPeppolMessageLevelResponse`, plus the `PEPPOL_MLR_*` document-type and process constants. Parses a UBL `ApplicationResponse` (the Peppol transport-level ack), unwrapping an SBDH envelope when present, using the same XXE-safe approach as the invoice parser.

## 0.3.2

### Fixed

- **Unit price now divides PriceAmount by BaseQuantity**: When `cac:Price/cbc:BaseQuantity` is present and greater than 1, the effective unit price (BT-146 / BT-149) was previously reported as the raw `PriceAmount`, overstating per-unit cost on invoices that price by a multi-unit basis (e.g. €75.00 per 1.5 hours now correctly reports `unitPrice: 50`, not `75`).

## 0.3.1

### Fixed

- **`Price/AllowanceCharge` line discounts**: the parser only collected `AllowanceCharge` elements that were direct children of `InvoiceLine`. UBL also allows `Price/AllowanceCharge` for per-unit discounts (e.g. a 100% discount on a subscription); these were silently ignored, leaving `discount_amount` null. They are now merged into the line's `allowanceCharges` and reflected in `discountAmount`.

## 0.3.0

### Added

- **Real-world Peppol invoice features** seen in telco invoices: `AdditionalDocumentReference` without an attachment (text-only references such as terms & conditions), `ExternalReference/URI` for externally hosted attachments, `PaymentMandate/ID` for SEPA Direct Debit mandates, `AdditionalItemProperty` on lines as key-value metadata, multiple `PartyIdentification` elements with scheme IDs, and the `schemeID` attribute on `PartyLegalEntity/CompanyID`.

### Changed

- **Package renamed** from `@ingram-tech/ubl` to `@financica/ubl`. 0.3.0 was published under both names — as `@ingram-tech/ubl` on 2026-03-07 (tagged `v0.3.0`), then republished unchanged apart from the rename as `@financica/ubl` on 2026-04-02. `@financica/ubl` starts at 0.3.0; 0.1.0 through 0.2.0 exist only under the old name.

## 0.2.0

### Added

- **CreditNote type code support**: `invoiceTypeCode` now correctly reads `cbc:CreditNoteTypeCode` for CreditNote documents (previously only read `cbc:InvoiceTypeCode`, which is absent on credit notes).
- **Billing reference parsing**: New `UblBillingReference` type and `billingReference` field on `UblInvoice`. Extracts the original invoice ID and issue date from `cac:BillingReference/cac:InvoiceDocumentReference` -- essential for credit notes that reference the invoice being corrected.
- **DTO billing reference**: `normalizeUblResponse()` now includes `billing_reference` in the `extra` object with `invoice_id` and `invoice_issue_date`.

## 0.1.1

Published as `@ingram-tech/ubl` from an uncommitted version bump, so no commit
carries this version and it has no release tag.

### Changed

- Added `prepack` script to ensure build runs before publish. (Committed later, with 0.2.0.)

## 0.1.0

### Added

- Initial release.
- `parseUblInvoice(xml)` -- parse UBL 2.1 Invoice and CreditNote XML into typed objects.
- `normalizeUblResponse(xml, documentId)` -- normalize parsed UBL into a flat `InvoiceExtractionDTO`.
- `parseUblInvoiceDocument({ bytes, documentId, mimeType })` -- parse from raw bytes with BOM handling.
- Full type exports for all UBL structures.
