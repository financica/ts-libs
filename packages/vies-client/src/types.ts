import type { ViesCountryCode } from "./country.js";

/** What VIES said about one VAT number. */
export interface ViesVatCheck {
	countryCode: ViesCountryCode;
	/** The national part, as VIES echoed it. */
	vatNumber: string;
	/** Registered for intra-EU trade on the day of the request. */
	valid: boolean;
	/** When VIES answered, as it wrote it (an ISO timestamp). */
	requestDate: string;
	/**
	 * VIES's consultation number, proof that the check was made. Only issued
	 * when the request named a requester.
	 */
	requestIdentifier?: string | undefined;
	/**
	 * The registered name, as the member state gives it: a sole trader's own
	 * name ("Dupont, Jean"), so it is never split into a legal form. Absent
	 * when the state does not disclose it (Germany, Spain) or the number is
	 * not valid.
	 */
	name?: string | undefined;
	/** The registered address, lines separated by `\n`, when disclosed. */
	address?: string | undefined;
	/** The answer exactly as VIES returned it. */
	raw: Record<string, unknown>;
}
