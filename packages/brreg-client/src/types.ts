/** An ISO 8601 calendar date, formatted `YYYY-MM-DD`. */
export type IsoDate = string;

/** A code from one of the register's classifications, with its Norwegian label. */
export interface BrregCode {
	code: string;
	description?: string | undefined;
}

/** An address as the register holds it. */
export interface BrregAddress {
	/** Street lines, in order. */
	lines: string[];
	postalCode?: string | undefined;
	/** The postal town (poststed). */
	city?: string | undefined;
	municipality?: string | undefined;
	municipalityNumber?: string | undefined;
	/** The country's name in Norwegian ("Norge"). */
	country?: string | undefined;
	/** ISO 3166 alpha-2. */
	countryCode?: string | undefined;
}

/** An entity on the Central Coordinating Register (Enhetsregisteret). */
export interface BrregEntity {
	deleted: false;
	/** Nine digits. */
	organisationNumber: string;
	name?: string | undefined;
	/** The legal form: `AS`, `ASA`, `ENK` (sole proprietorship), ... */
	organisationForm?: BrregCode | undefined;
	/** The business address (forretningsadresse). */
	businessAddress?: BrregAddress | undefined;
	/** The postal address, when it differs from the business address. */
	postalAddress?: BrregAddress | undefined;
	/** Industry codes (næringskoder, SN2007/NACE), main one first. */
	industryCodes: BrregCode[];
	foundedOn?: IsoDate | undefined;
	/** Registration in the Central Coordinating Register. */
	registeredOn?: IsoDate | undefined;
	/** In the VAT register, so it trades under `NO` + number + `MVA`. */
	vatRegistered: boolean;
	vatRegisteredOn?: IsoDate | undefined;
	/** In the Register of Business Enterprises (Foretaksregisteret). */
	inBusinessRegister: boolean;
	/** In bankruptcy proceedings (konkurs). */
	bankrupt: boolean;
	bankruptSince?: IsoDate | undefined;
	/** Being wound up (under avvikling). */
	windingUp: boolean;
	windingUpSince?: IsoDate | undefined;
	/** Under compulsory winding-up or dissolution by the court. */
	compulsoryDissolution: boolean;
	website?: string | undefined;
	employees?: number | undefined;
	/** The record exactly as the register returned it. */
	raw: Record<string, unknown>;
}

/**
 * An entity struck off the register. The register answers for it with its
 * number and deletion date only.
 */
export interface BrregDeletedEntity {
	deleted: true;
	organisationNumber: string;
	deletedOn?: IsoDate | undefined;
	raw: Record<string, unknown>;
}
