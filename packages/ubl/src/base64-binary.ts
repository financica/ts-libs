const BASE64_ALPHABET = /^[A-Za-z0-9+/]*={0,2}$/;
const BASE64_FINAL_QUAD = /^(?:[^=]{4}|[^=]{2}[AEIMQUYcgkosw048]=|[^=][AQgw]==)$/;

/**
 * The canonical form of an `xsd:base64Binary` lexical value: the same bytes
 * with no whitespace. The type's whitespace facet is collapse, so a document
 * may break its content over lines, and the 76-column limit of MIME is not
 * part of it (XML Schema Part 2: Datatypes, 3.2.16). Empty for an empty value;
 * `null` for one outside the grammar: a character outside the base64 alphabet,
 * a length that is not whole quads, or padding the last quad cannot carry.
 */
export const canonicalBase64Binary = (lexical: string): string | null => {
	const canonical = lexical.replace(/[\t\n\r ]+/g, "");
	if (canonical === "") return "";
	// Checked in parts: one pattern over whole quads overflows on a large file.
	const wellFormed =
		canonical.length % 4 === 0 &&
		BASE64_ALPHABET.test(canonical) &&
		BASE64_FINAL_QUAD.test(canonical.slice(-4));
	return wellFormed ? canonical : null;
};
