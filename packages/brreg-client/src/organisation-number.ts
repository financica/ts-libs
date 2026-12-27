// A Norwegian organisation number: nine digits, the last a modulus-11 check
// digit over the first eight with weights 3, 2, 7, 6, 5, 4, 3, 2.
const WEIGHTS = [3, 2, 7, 6, 5, 4, 3, 2];

/**
 * The digits of an organisation number however it was written: "974 761 076",
 * "NO974761076MVA" and 974761076 all give "974761076". Does not check it.
 */
export const normalizeOrganisationNumber = (raw: string | number): string =>
	String(raw).toUpperCase().replace(/MVA$/, "").replace(/\D/g, "");

/** Whether the digits form an organisation number: nine, with a matching check digit. */
export const isValidOrganisationNumber = (raw: string | number): boolean => {
	const digits = normalizeOrganisationNumber(raw);
	if (!/^\d{9}$/.test(digits)) return false;
	const sum = WEIGHTS.reduce(
		(total, weight, index) => total + weight * Number(digits[index]),
		0,
	);
	const check = (11 - (sum % 11)) % 11;
	return check !== 10 && check === Number(digits[8]);
};

/**
 * The VAT number for an organisation number: `NO` + digits + `MVA`. Only an
 * entity in the VAT register (`vatRegistered`) holds it.
 */
export const organisationNumberToVatNumber = (raw: string | number): string =>
	`NO${normalizeOrganisationNumber(raw)}MVA`;
