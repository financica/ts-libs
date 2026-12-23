/** An ISO 8601 calendar date, formatted `YYYY-MM-DD`. */
export type IsoDate = string;

/** An address as the fiscal register holds it. */
export interface AnafAddress {
	/** Street with its kind, as registered ("Str. UZINEI", "Şos. Virtuţii"). */
	street?: string | undefined;
	number?: string | undefined;
	/** Block, staircase, flat or premises. */
	details?: string | undefined;
	/** The locality as registered ("Loc. Mioveni Orş. Mioveni"). */
	locality?: string | undefined;
	/**
	 * The place name without the register's settlement prefixes: "Mioveni",
	 * "Cluj-Napoca", and "Bucureşti, Sector 6" for a Bucharest sector.
	 */
	place?: string | undefined;
	county?: string | undefined;
	/** The county's vehicle-plate code ("AG", "B"). */
	countyCode?: string | undefined;
	/** Six digits; the register's dropped leading zero is restored. */
	postalCode?: string | undefined;
	/** Set only for an address abroad. */
	country?: string | undefined;
}

/** One stretch of VAT registration. */
export interface AnafVatPeriod {
	from: IsoDate;
	to?: IsoDate | undefined;
	/** The date the cancellation was recorded. */
	cancelledOn?: IsoDate | undefined;
	note?: string | undefined;
}

/** A taxpayer as ANAF's public service describes it on {@link asOf}. */
export interface AnafTaxpayer {
	/** The CUI, digits only. */
	cui: string;
	/** The date the answer describes. */
	asOf: IsoDate;
	name?: string | undefined;
	/** The registered office on one line, as the register prints it. */
	address?: string | undefined;
	/** The trade register number ("J40/372/2002", "J2002000372404"). */
	tradeRegisterNumber?: string | undefined;
	/** The main activity's CAEN code. */
	caenCode?: string | undefined;
	/** The registration state as worded ("INREGISTRAT din data 30.11.1992"). */
	registrationStatus?: string | undefined;
	registeredOn?: IsoDate | undefined;
	/** Struck off the register (the state reads "RADIERE"). */
	struckOff: boolean;
	/** The legal form as worded ("SOCIETATE COMERCIALĂ CU RĂSPUNDERE LIMITATĂ"). */
	legalForm?: string | undefined;
	/** "PERSOANA JURIDICA", "PERSOANA FIZICA", ... */
	organisationForm?: string | undefined;
	ownershipForm?: string | undefined;
	/** The tax office that administers the taxpayer. */
	taxOffice?: string | undefined;
	vat: {
		/** Registered for VAT on {@link AnafTaxpayer.asOf}. */
		registered: boolean;
		periods: AnafVatPeriod[];
	};
	/** VAT on cash receipts (TVA la încasare). */
	vatOnCash: {
		active: boolean;
		from?: IsoDate | undefined;
		to?: IsoDate | undefined;
	};
	/** The register of inactive taxpayers. */
	inactivity: {
		inactive: boolean;
		inactivatedOn?: IsoDate | undefined;
		reactivatedOn?: IsoDate | undefined;
		publishedOn?: IsoDate | undefined;
		struckOffOn?: IsoDate | undefined;
	};
	/** VAT split payment. */
	splitVat: {
		active: boolean;
		from?: IsoDate | undefined;
		cancelledOn?: IsoDate | undefined;
	};
	/** The RO e-Factura register of optional B2C recipients. */
	eInvoiceRegister: {
		registered: boolean;
		since?: IsoDate | undefined;
	};
	registeredOffice?: AnafAddress | undefined;
	fiscalDomicile?: AnafAddress | undefined;
	/** The record exactly as the service returned it. */
	raw: Record<string, unknown>;
}

/** The answer to a batch lookup. */
export interface AnafTaxpayerLookup {
	found: AnafTaxpayer[];
	/** The CUIs the register does not know. */
	notFound: string[];
}
