// Minimal XML serialisation. Every text node goes through `escapeXml`; the
// builders never concatenate caller strings into markup unescaped.

export const escapeXml = (value: string): string =>
	value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");

/** `<name>escaped text</name>`, or nothing when `value` is undefined. */
export const textElement = (name: string, value: string | undefined): string =>
	value === undefined ? "" : `<${name}>${escapeXml(value)}</${name}>`;
