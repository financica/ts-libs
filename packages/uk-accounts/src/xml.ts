/**
 * Escape text for XHTML. Every character outside printable ASCII becomes a
 * numeric character reference: HMRC's iXBRL style guide allows no named
 * entity beyond the five XML ones (`&#163;`, not `&pound;`), and numeric
 * references keep the document pure ASCII whatever reads it.
 */
export function escapeXml(text: string): string {
	let out = "";
	for (const char of text) {
		const code = char.codePointAt(0) ?? 0;
		if (char === "&") out += "&amp;";
		else if (char === "<") out += "&lt;";
		else if (char === ">") out += "&gt;";
		else if (char === '"') out += "&quot;";
		else if (
			code === 0x9 ||
			code === 0xa ||
			code === 0xd ||
			(code >= 0x20 && code < 0x7f)
		)
			out += char;
		else if (
			code < 0x20 ||
			(code >= 0xd800 && code <= 0xdfff) ||
			code === 0xfffe ||
			code === 0xffff
		) {
			// Not an XML character: dropping it would change the text silently.
			throw new RangeError(
				`U+${code.toString(16).toUpperCase().padStart(4, "0")} cannot appear in XML`,
			);
		} else out += `&#${code};`;
	}
	return out;
}

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

/** `2026-03-31` as `31 March 2026`, the form `ixt2:datedaymonthyearen` reads. */
export function longDate(iso: string): string {
	const [year, month, day] = iso.split("-");
	return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ""} ${year}`;
}

/** `1234567` pence as `12,345.67` (or `12,346` when `wholePounds` and the pence are zero). */
export function formatPence(pence: number, wholePounds: boolean): string {
	const negative = pence < 0;
	const abs = Math.abs(pence);
	const pounds = Math.trunc(abs / 100);
	const grouped = pounds.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	const text = wholePounds
		? grouped
		: `${grouped}.${(abs % 100).toString().padStart(2, "0")}`;
	return negative ? `-${text}` : text;
}
