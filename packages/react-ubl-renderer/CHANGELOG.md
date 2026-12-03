# Changelog

## 0.5.1

### Fixed

- Several payment accounts are separated by a rule instead of running together.

## 0.5.0

### Changed

- **Redesigned layout and stylesheet.** The invoice no longer draws its own white card: it paints no background, inherits the host's font and text colour, and derives muted text, rules and tints from `currentColor`, so it reads correctly in dark hosts. Layout follows the invoice's own width through a container query instead of a 720px viewport media query; in narrow containers the header stacks, totals come before payment details and line items render as text blocks, and in wide ones the line table scrolls within itself instead of spilling out of the card. Customise through the `--ubl-*` custom properties documented in the README.
- **BREAKING: markup and class names changed** for anyone styling or querying the output: `.ubl-badge`, `.ubl-meta`, `.ubl-box`, `.ubl-party-row`, `.ubl-party-fields`, `.ubl-pm-*`, `.ubl-section-label` and the `<hr>` dividers are gone; the document type is `.ubl-doc-type`, label/value lists are `dl.ubl-fields` of `.ubl-field`, the header facts are `dl.ubl-facts`, and grand-total rows carry `.ubl-grand`.
- **Content.** The header headlines the amount due (or the total) and lists only stated dates and references; the `#` line column is gone; the discount column appears only when a line has a discount; count-like unit codes (`C62`, `EA`, `H87`) are not printed; quantities are locale-formatted; VAT rows read "VAT 21%"; IBANs are grouped in fours; party headings are "From" / "To" and "Endpoint" is labelled "Peppol ID"; the currency row is dropped (amounts carry it).
- **Standalone HTML** (`renderUblInvoiceHtml`) uses a plain page that follows the reader's light or dark preference instead of a gradient backdrop.

## 0.4.0

### Changed

- **BREAKING: reads the unified `@financica/ubl` model (Unreleased, > 0.16).** The renderer reads `party.endpoint.{value,scheme}`, `party.companyId.{value,scheme}`, `line.taxCategory.percent`, `invoice.taxTotal.subtotals` and each subtotal's `category.{id,percent,exemptionReason}` instead of the flat `endpointId`/`companyId`/`taxPercent`/`taxSubtotals` fields. The legacy shape and the `""`/`0` sentinels of older stores are no longer tolerated: an absent field is an absent key, and `id`/`currency` are used as stated. Visible changes for the same document: the "Tax ID" party field shows `scheme:value` when the company id carries a scheme (previously the bare value); the "VAT" totals row (shown only when the document has no VAT breakdown) uses the stated `taxTotal.taxAmount` (BT-110) and falls back to summing the subtotals only when it is absent; a line with `baseQuantity > 1` shows "per N" after its unit price.

## 0.3.0

### Changed

- **BREAKING: follows the `@financica/ubl` parse contract.** `<UblInvoice xml>` renders `fallback` when the XML is malformed, not a UBL invoice, or lacks a mandatory element (`parseUblInvoice` returning `null` or throwing `UblParseError`); `renderUblInvoiceHtml` throws `UblParseError` for the same inputs instead of a generic `Error`. Optional fields of the parsed model (`seller.name`, line `description`/`quantity`/`unitPrice`, monetary-total amounts, …) may now be absent; the renderer treats an absent field exactly as it treated `""`/`0` (both still tolerated, so stored parses from older versions render unchanged), so output is identical for documents that state them. Requires `@financica/ubl` with `UblParseError`.

## 0.2.0

Breaking: `@financica/ubl` is now a peer dependency, and `invoice` is no
longer a standalone required prop of `<UblInvoice />`.

### Added

- **`<UblInvoice xml={xml} />` accepts raw XML.** `UblInvoiceProps` is the discriminated union `{ xml } | { invoice }`; XML is parsed internally (memoised) and a parse failure renders `fallback` instead of crashing. Every consumer previously had to run a manual, null-unsafe parse step.
- **`renderUblInvoiceHtml` accepts `string | UblInvoiceData`**; it throws on bad XML.
- **`parseUblInvoice` and the `UblInvoiceData` type are re-exported** for a single import surface, which also resolves the `UblInvoice` component-vs-type name collision.

### Changed

- **`@financica/ubl` moved to `peerDependencies`.** As a regular dependency two copies of the `UblInvoice` type were possible, producing structural-typing compile errors; one shared copy is now guaranteed.

## 0.1.0

Initial release: render a parsed UBL / Peppol BIS Billing 3.0 invoice as the `<UblInvoice />` React component or as a standalone HTML document via `renderUblInvoiceHtml()`. Styles are scoped under `.ubl-invoice` and shipped as `styles.css`, `ublInvoiceCss`, and inlined into the HTML document.
