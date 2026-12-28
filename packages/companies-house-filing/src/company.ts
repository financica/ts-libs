import { CompaniesHouseFilingValidationError } from "./errors.js";

/** `<CompanyType>` of FormSubmission-v2-11.xsd. */
export type CompanyType = "EW" | "SC" | "NI" | "R" | "OC" | "SO" | "NC";

export interface CompanyNumberParts {
	/** The registration number as Companies House prints it: `SC123456`. */
	companyNumber: string;
	companyType: CompanyType;
	/** The numeric part, as `<FormHeader><CompanyNumber>` takes it. */
	digits: string;
}

/**
 * The register prefixes that may file accounts by software, with the length
 * of their numeric part. TIS v5.3 section 2.4.2: limited companies numbered
 * from 0 or 1 (England and Wales), SC, NI or R0, and LLPs numbered OC, SO or
 * NC. Accounts TIS v6.3 ("Additional preconditions") repeats the company part (SC and NI
 * followed by 6 digits, R followed by 7). Other prefixes (FC, LP, CE, ...)
 * are refused rather than guessed.
 */
const PATTERNS: [RegExp, CompanyType][] = [
	[/^([01]\d{7})$/, "EW"],
	[/^SC(\d{6})$/, "SC"],
	[/^NI(\d{6})$/, "NI"],
	[/^R(0\d{6})$/, "R"],
	[/^OC(\d{6})$/, "OC"],
	[/^SO(\d{6})$/, "SO"],
	[/^NC(\d{6})$/, "NC"],
];

/**
 * Split a company registration number into the `<CompanyType>` and the
 * digits-only `<CompanyNumber>` that FormSubmission-v2-11.xsd asks for (its
 * annotations: "The Company number, digits only"; "The country of
 * incorporation and company type classification"). Spaces are dropped and
 * letters upper-cased; an English or Welsh number given without its leading
 * zeros is padded to 8 digits.
 */
export const parseCompanyNumber = (value: string): CompanyNumberParts => {
	let compact = value.replace(/\s+/g, "").toUpperCase();
	if (/^\d{1,7}$/.test(compact)) compact = compact.padStart(8, "0");
	for (const [pattern, companyType] of PATTERNS) {
		const match = pattern.exec(compact);
		if (match?.[1] !== undefined) {
			return { companyNumber: compact, companyType, digits: match[1] };
		}
	}
	throw new CompaniesHouseFilingValidationError(
		"companyNumber",
		`${JSON.stringify(value)} is not a register number that can file accounts by software`,
	);
};
