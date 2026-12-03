# @financica/react-ubl-renderer

Render a parsed UBL / Peppol BIS Billing 3.0 invoice as a React component or a
standalone HTML document.

Give it raw UBL XML, or a `UblInvoiceData` object already parsed by
[`@financica/ubl`](../ubl), and it renders
a human-readable invoice: header, supplier/receiver details, line items, VAT
breakdown, totals, and payment information. All text is escaped, and every
selector is scoped under a single `.ubl-invoice` class, so the stylesheet cannot
affect the rest of your app.

## Install

```sh
npm install @financica/react-ubl-renderer @financica/ubl react react-dom
```

`@financica/ubl` (the parser), `react`, and `react-dom` (>=18) are peer
dependencies, so the renderer uses the copy your app installs rather than
bundling its own.

## Usage

### React component

Pass it the raw XML — it parses internally:

```tsx
import { UblInvoice } from "@financica/react-ubl-renderer";
import "@financica/react-ubl-renderer/styles.css";

export function InvoicePreview({ xml }: { xml: string }) {
	return <UblInvoice xml={xml} fallback={<p>Could not read invoice.</p>} />;
}
```

Props:

- `xml: string` **or** `invoice: UblInvoiceData` (one of the two is required)
- `locale?: string` — currency formatting, defaults to `en-US`
- `className?: string` — appended to the `.ubl-invoice` root
- `fallback?: React.ReactNode` — rendered when `xml` fails to parse (default `null`)

### Standalone HTML (email, PDF, non-React)

```ts
import { renderUblInvoiceHtml } from "@financica/react-ubl-renderer";

const html = renderUblInvoiceHtml(xml);
// -> a complete, self-contained <!doctype html> document with styles inlined
// Throws if the XML cannot be parsed.
```

The raw stylesheet is also exported as `ublInvoiceCss` if you need to inline it
yourself.

### Rendering a pre-parsed invoice

If you already have a parsed invoice, or want to inspect or transform it before
rendering, pass `invoice` instead of `xml`. The parser and its type are
re-exported:

```tsx
import { parseUblInvoice, UblInvoice } from "@financica/react-ubl-renderer";
import type { UblInvoiceData } from "@financica/react-ubl-renderer";

const invoice = parseUblInvoice(xml); // UblInvoiceData | null
if (invoice) {
	// ...inspect or transform...
	return <UblInvoice invoice={invoice} />;
}
```

The same `invoice` overload is available on `renderUblInvoiceHtml(invoice)`.

The `invoice` object must be in the current `@financica/ubl` shape: an absent
field is an absent key (no `""`/`0` placeholders), parties carry
`endpoint`/`companyId` as `{ value, scheme? }`, lines carry `taxCategory`, and
the VAT breakdown lives in `taxTotal.subtotals`. Stored parses from older
versions of the parser need migrating before they are passed in.

## Styling

The stylesheet is scoped under `.ubl-invoice` and is built to sit inside a host
app rather than on top of it:

- **It paints no background and inherits the host's font and text colour.**
  Secondary text, rules and tints are mixed from `currentColor`, so the invoice
  reads correctly on light and dark surfaces with no theme switch to wire up.
  Put it inside whatever frame (card, drawer, page) your app already uses.
- **It responds to its own width, not the viewport.** The root is a size
  container: below 36rem the header stacks, totals move above payment details
  and each line item becomes a short text block, so it holds up in side panels
  and on phones alike. Above that, the line table scrolls inside itself rather
  than overflowing if a host squeezes it.
- **Columns appear only when the document uses them.** The discount column is
  shown only if a line carries a discount, and the header lists only the dates
  and references the document states.

Override these custom properties on `.ubl-invoice` (or an ancestor rule that
targets it) to adjust it:

| Property          | Default                                              |
| ----------------- | ---------------------------------------------------- |
| `--ubl-ink`       | inherited text colour                                |
| `--ubl-muted`     | `color-mix(in oklab, currentColor 66%, transparent)` |
| `--ubl-line`      | `color-mix(in oklab, currentColor 14%, transparent)` |
| `--ubl-tint`      | `color-mix(in oklab, currentColor 5%, transparent)`  |
| `--ubl-font`      | inherited font family                                |
| `--ubl-font-size` | `0.875rem`; every other size scales from it          |
| `--ubl-mono`      | system monospace stack (IBAN, BIC, reference)        |

`renderUblInvoiceHtml` wraps the invoice in a page that follows the reader's
light or dark preference (`color-scheme: light dark`).

## License

MIT
