/**
 * Styles for {@link UblInvoice}, scoped entirely under the `.ubl-invoice` root
 * class so they neither leak into nor inherit layout from a host application's
 * CSS. Every element we render has an explicit rule, so a host reset (e.g.
 * Tailwind preflight) cannot strip our layout.
 *
 * The invoice paints no background and takes its ink from the host's text
 * colour: secondary text, rules and tints are `color-mix`es of `currentColor`,
 * so it reads correctly on any light or dark surface without theme detection.
 * Layout responds to the width of the invoice itself (container queries), not
 * the viewport, so it holds up in drawers and side panels.
 *
 * Shipped three ways from this single source: exported as a string, written to
 * `dist/styles.css` for `import "@financica/react-ubl-renderer/styles.css"`, and
 * inlined into the document returned by `renderUblInvoiceHtml`.
 */
export const ublInvoiceCss = `
.ubl-invoice {
	--ubl-muted: color-mix(in oklab, currentColor 66%, transparent);
	--ubl-line: color-mix(in oklab, currentColor 14%, transparent);
	--ubl-tint: color-mix(in oklab, currentColor 5%, transparent);
	--ubl-mono: ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, monospace;
	container: ubl-invoice / inline-size;
	box-sizing: border-box;
	color: var(--ubl-ink, inherit);
	font-family: var(--ubl-font, inherit);
	font-size: var(--ubl-font-size, 0.875rem);
	line-height: 1.5;
	text-align: start;
	font-variant-numeric: tabular-nums;
	overflow-wrap: break-word;
}
.ubl-invoice *,
.ubl-invoice *::before,
.ubl-invoice *::after { box-sizing: border-box; }
.ubl-invoice :is(p, h1, h2, dl, dd) { margin: 0; padding: 0; }
.ubl-invoice :is(h1, h2) { font: inherit; letter-spacing: normal; }

.ubl-invoice .ubl-label,
.ubl-invoice .ubl-field dt,
.ubl-invoice th {
	font-size: 0.8571em;
	font-weight: 500;
	color: var(--ubl-muted);
	text-transform: none;
	letter-spacing: normal;
}
.ubl-invoice .ubl-label { margin-bottom: 0.5rem; }
.ubl-invoice .ubl-muted { color: var(--ubl-muted); }

/* Header: what this is, and how much. */
.ubl-invoice .ubl-header {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	align-items: flex-end;
	gap: 1rem 2.5rem;
}
.ubl-invoice .ubl-title { min-width: 0; }
.ubl-invoice .ubl-doc-type {
	font-size: 1em;
	font-weight: 500;
	color: var(--ubl-muted);
}
.ubl-invoice h1 {
	font-size: 1.5em;
	font-weight: 600;
	line-height: 1.25;
	overflow-wrap: anywhere;
	text-wrap: balance;
}
.ubl-invoice .ubl-headline { text-align: end; }
.ubl-invoice .ubl-headline .ubl-label { margin-bottom: 0; }
.ubl-invoice .ubl-headline-amount {
	font-size: 1.5em;
	font-weight: 600;
	line-height: 1.25;
	white-space: nowrap;
}

/* Key dates and references. */
.ubl-invoice .ubl-facts {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
	gap: 0.75rem 1.5rem;
	margin-top: 1.5rem;
}
.ubl-invoice .ubl-facts .ubl-field { display: block; }
.ubl-invoice .ubl-facts dd { font-weight: 500; }
.ubl-invoice .ubl-facts .ubl-field-wide { grid-column: 1 / -1; }
.ubl-invoice .ubl-facts .ubl-field-wide dd { font-weight: 400; max-width: 70ch; }

.ubl-invoice .ubl-reference {
	margin-top: 1.25rem;
	padding: 0.625rem 0.875rem;
	border-radius: 0.5rem;
	background: var(--ubl-tint);
}
.ubl-invoice .ubl-reference strong { font-weight: 600; }

/* Label/value lists (party details, payment). */
.ubl-invoice .ubl-fields {
	display: grid;
	grid-template-columns: max-content minmax(0, 1fr);
	gap: 0.25rem 1rem;
}
.ubl-invoice .ubl-fields .ubl-field { display: contents; }
.ubl-invoice .ubl-fields dt { line-height: 1.75; }
.ubl-invoice .ubl-field dd { overflow-wrap: anywhere; }
.ubl-invoice code {
	font-family: var(--ubl-mono);
	font-size: 0.9286em;
	background: none;
	padding: 0;
}

/* Seller and buyer. */
.ubl-invoice .ubl-parties {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
	gap: 1.75rem 2.5rem;
	margin-top: 1.75rem;
	padding-top: 1.75rem;
	border-top: 1px solid var(--ubl-line);
}
.ubl-invoice .ubl-party { min-width: 0; }
.ubl-invoice .ubl-party-name {
	font-size: 1.0714em;
	font-weight: 600;
	line-height: 1.35;
}
.ubl-invoice .ubl-party-address { margin: 0.25rem 0 0.875rem; }

/* Line items. Scrolls inside itself if a host squeezes it below its minimum. */
.ubl-invoice .ubl-lines {
	margin-top: 2rem;
	overflow-x: auto;
}
.ubl-invoice table {
	width: 100%;
	margin: 0;
	border-collapse: collapse;
	border-spacing: 0;
	font-size: 1em;
}
.ubl-invoice tr { border-bottom: 1px solid var(--ubl-line); }
.ubl-invoice th,
.ubl-invoice td {
	padding: 0.625rem 0 0.625rem 1.25rem;
	border: 0;
	background: none;
	text-align: start;
	vertical-align: top;
}
.ubl-invoice th { padding-top: 0; padding-bottom: 0.5rem; }
.ubl-invoice :is(th, td):first-child { padding-left: 0; }
.ubl-invoice .ubl-num { text-align: end; white-space: nowrap; }
.ubl-invoice .ubl-line-item { width: 100%; min-width: 12rem; }
.ubl-invoice .ubl-line-name { font-weight: 500; }
.ubl-invoice .ubl-line-detail {
	display: block;
	color: var(--ubl-muted);
	white-space: pre-line;
	overflow-wrap: anywhere;
}
.ubl-invoice .ubl-unit { color: var(--ubl-muted); }
.ubl-invoice .ubl-sub {
	display: block;
	font-size: 0.8571em;
	color: var(--ubl-muted);
}
.ubl-invoice .ubl-line-amount { font-weight: 500; }
.ubl-invoice .ubl-empty { color: var(--ubl-muted); text-align: center; }

/* Totals beside payment details; totals come first when stacked. */
.ubl-invoice .ubl-summary {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
	grid-template-areas: "aside totals";
	gap: 2rem 3rem;
	margin-top: 1.25rem;
}
.ubl-invoice .ubl-totals { grid-area: totals; }
.ubl-invoice .ubl-aside {
	grid-area: aside;
	display: flex;
	flex-direction: column;
	gap: 1.5rem;
	min-width: 0;
	padding-top: 0.25rem;
}
.ubl-invoice .ubl-aside:empty { display: none; }
.ubl-invoice .ubl-totals-row {
	display: flex;
	justify-content: space-between;
	align-items: baseline;
	gap: 1rem;
	padding: 0.25rem 0;
}
.ubl-invoice .ubl-totals-row > :last-child { white-space: nowrap; }
.ubl-invoice .ubl-tax-label { min-width: 0; }
.ubl-invoice .ubl-exemption-note { font-style: italic; }
.ubl-invoice .ubl-grand {
	margin-top: 0.375rem;
	padding-top: 0.625rem;
	border-top: 1px solid var(--ubl-line);
	font-size: 1.1429em;
	font-weight: 600;
}
.ubl-invoice .ubl-grand + .ubl-totals-row:not(.ubl-grand) { margin-top: 0.25rem; }

.ubl-invoice .ubl-payment .ubl-fields + .ubl-fields {
	margin-top: 0.75rem;
	padding-top: 0.75rem;
	border-top: 1px solid var(--ubl-line);
}

.ubl-invoice .ubl-note p {
	max-width: 70ch;
	white-space: pre-wrap;
	text-wrap: pretty;
}

/* Narrow containers: stack the header and turn line rows into cards of text. */
@container ubl-invoice (max-width: 36rem) {
	.ubl-invoice .ubl-header { display: block; }
	.ubl-invoice .ubl-headline { margin-top: 0.75rem; text-align: start; }
	.ubl-invoice .ubl-summary {
		grid-template-columns: minmax(0, 1fr);
		grid-template-areas: "totals" "aside";
	}
	.ubl-invoice .ubl-lines { overflow-x: visible; }
	.ubl-invoice thead {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.ubl-invoice :is(table, tbody) { display: block; }
	.ubl-invoice tbody tr {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.125rem 1rem;
		padding: 0.75rem 0;
	}
	.ubl-invoice tbody td { padding: 0; }
	.ubl-invoice .ubl-line-item { flex-basis: 100%; min-width: 0; margin-bottom: 0.25rem; }
	.ubl-invoice .ubl-empty { flex-basis: 100%; }
	.ubl-invoice tbody td[data-label]:empty { display: none; }
	.ubl-invoice tbody td[data-label]::before {
		content: attr(data-label) " ";
		color: var(--ubl-muted);
	}
	.ubl-invoice tbody .ubl-sub { display: inline; margin-left: 0.25rem; font-size: 1em; }
	.ubl-invoice tbody .ubl-sub::before { content: "("; }
	.ubl-invoice tbody .ubl-sub::after { content: ")"; }
	.ubl-invoice .ubl-line-amount { margin-left: auto; }
}

@media print {
	.ubl-invoice .ubl-lines { overflow: visible; }
	.ubl-invoice tr,
	.ubl-invoice .ubl-totals,
	.ubl-invoice .ubl-party { break-inside: avoid; }
}
`;
