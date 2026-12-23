// The CUI (cod unic de înregistrare, also CIF): two to ten digits, the last a
// check digit over the others, right-aligned under the key 753217532.
const WEIGHTS = [7, 5, 3, 2, 1, 7, 5, 3, 2];

/**
 * The bare digits of a CUI however it was written: "RO 14399840", "ro14399840"
 * and 14399840 all give "14399840". Does not check the number.
 */
export const normalizeCui = (raw: string | number): string =>
	String(raw).toUpperCase().replace(/\s+/g, "").replace(/^RO/, "").replace(/\D/g, "");

/** Whether the digits form a CUI: the right length and a matching check digit. */
export const isValidCui = (raw: string | number): boolean => {
	const cui = normalizeCui(raw);
	if (!/^[1-9]\d{1,9}$/.test(cui)) return false;
	const body = cui.slice(0, -1).padStart(9, "0");
	const sum = WEIGHTS.reduce(
		(total, weight, index) => total + weight * Number(body[index]),
		0,
	);
	return ((sum * 10) % 11) % 10 === Number(cui.at(-1));
};

/**
 * The VAT number a CUI maps to. Only a company registered for VAT holds it:
 * the same digits without the prefix identify one that is not.
 */
export const cuiToVatNumber = (raw: string | number): string =>
	`RO${normalizeCui(raw)}`;

/** The CUI inside a Romanian VAT number, or `null` when it is not one. */
export const cuiFromVatNumber = (vatNumber: string): string | null =>
	/^RO(\d{2,10})$/.exec(vatNumber.toUpperCase().replace(/\s+/g, ""))?.[1] ?? null;
