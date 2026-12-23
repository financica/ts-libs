import type { AnafAddress, AnafTaxpayer, AnafVatPeriod, IsoDate } from "./types.js";

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const record = (value: unknown): Json => (isRecord(value) ? value : {});

/** A non-empty string with its whitespace collapsed, else `undefined`. */
const text = (value: unknown): string | undefined => {
	if (typeof value !== "string" && typeof value !== "number") return undefined;
	const cleaned = String(value).replace(/\s+/g, " ").trim();
	return cleaned === "" ? undefined : cleaned;
};

const isoDate = (value: unknown): IsoDate | undefined => {
	const cleaned = text(value);
	return cleaned && /^\d{4}-\d{2}-\d{2}$/.test(cleaned) ? cleaned : undefined;
};

/** Drop keys whose value is `undefined`: an absent field is an absent key. */
const compact = <T extends object>(value: T): T => {
	const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
	return Object.fromEntries(entries) as T;
};

// A Bucharest locality is its sector ("Sector 6 Mun. Bucureşti"); elsewhere the
// register prefixes the kind of settlement ("Loc. Mioveni Orş. Mioveni",
// "Mun. Cluj-Napoca", "Sat Floreşti Com. Floreşti").
const BUCHAREST_SECTOR = /^Sector (\d) Mun\. Bucure[sşș]ti$/i;
const SETTLEMENT_PREFIX = /^(?:Loc|Mun|Or[sşș]|Sat|Com)\.? /i;

const placeOf = (locality: string): string => {
	const sector = BUCHAREST_SECTOR.exec(locality);
	if (sector) return `Bucureşti, Sector ${sector[1]}`;
	// The first settlement named is the place; a second is the commune or town
	// it belongs to.
	const [place] = locality.split(/ (?=(?:Mun|Or[sşș]|Com)\. )/i);
	return (place ?? locality).replace(SETTLEMENT_PREFIX, "");
};

/** `prefix` is "s" for the registered office and "d" for the fiscal domicile. */
const address = (value: unknown, prefix: "s" | "d"): AnafAddress | undefined => {
	const source = record(value);
	const field = (name: string) => text(source[`${prefix}${name}`]);
	const locality = field("denumire_Localitate");
	// The register drops the leading zero of a Bucharest postcode ("60787").
	const postalCode = field("cod_Postal")?.padStart(6, "0");
	const parsed = compact<AnafAddress>({
		street: field("denumire_Strada"),
		number: field("numar_Strada"),
		details: field("detalii_Adresa"),
		locality,
		place: locality ? placeOf(locality) : undefined,
		county: field("denumire_Judet"),
		countyCode: field("cod_JudetAuto"),
		postalCode,
		country: field("tara"),
	});
	return Object.keys(parsed).length > 0 ? parsed : undefined;
};

const vatPeriods = (value: unknown): AnafVatPeriod[] =>
	(Array.isArray(value) ? value : []).flatMap((entry) => {
		const period = record(entry);
		const from = isoDate(period["data_inceput_ScpTVA"]);
		if (!from) return [];
		return [
			compact<AnafVatPeriod>({
				from,
				to: isoDate(period["data_sfarsit_ScpTVA"]),
				cancelledOn: isoDate(period["data_anul_imp_ScpTVA"]),
				note: text(period["mesaj_ScpTVA"]),
			}),
		];
	});

/**
 * Read one record of the taxpayer service's `found` list. Returns `null` when
 * the value is not such a record (no `date_generale.cui`).
 */
export const parseAnafTaxpayer = (value: unknown): AnafTaxpayer | null => {
	if (!isRecord(value)) return null;
	const general = record(value["date_generale"]);
	const cui = text(general["cui"]);
	if (!cui || !/^\d+$/.test(cui)) return null;

	const vat = record(value["inregistrare_scop_Tva"]);
	const vatOnCash = record(value["inregistrare_RTVAI"]);
	const inactivity = record(value["stare_inactiv"]);
	const splitVat = record(value["inregistrare_SplitTVA"]);
	const registrationStatus = text(general["stare_inregistrare"]);

	return compact<AnafTaxpayer>({
		cui,
		asOf: isoDate(general["data"]) ?? "",
		name: text(general["denumire"]),
		address: text(general["adresa"]),
		tradeRegisterNumber: text(general["nrRegCom"]),
		caenCode: text(general["cod_CAEN"]),
		registrationStatus,
		registeredOn: isoDate(general["data_inregistrare"]),
		struckOff: registrationStatus?.toUpperCase().startsWith("RADIERE") ?? false,
		legalForm: text(general["forma_juridica"]),
		organisationForm: text(general["forma_organizare"]),
		ownershipForm: text(general["forma_de_proprietate"]),
		taxOffice: text(general["organFiscalCompetent"]),
		vat: {
			registered: vat["scpTVA"] === true,
			periods: vatPeriods(vat["perioade_TVA"]),
		},
		vatOnCash: compact({
			active: vatOnCash["statusTvaIncasare"] === true,
			from: isoDate(vatOnCash["dataInceputTvaInc"]),
			to: isoDate(vatOnCash["dataSfarsitTvaInc"]),
		}),
		inactivity: compact({
			inactive: inactivity["statusInactivi"] === true,
			inactivatedOn: isoDate(inactivity["dataInactivare"]),
			reactivatedOn: isoDate(inactivity["dataReactivare"]),
			publishedOn: isoDate(inactivity["dataPublicare"]),
			struckOffOn: isoDate(inactivity["dataRadiere"]),
		}),
		splitVat: compact({
			active: splitVat["statusSplitTVA"] === true,
			from: isoDate(splitVat["dataInceputSplitTVA"]),
			cancelledOn: isoDate(splitVat["dataAnulareSplitTVA"]),
		}),
		eInvoiceRegister: compact({
			registered: general["statusRO_e_Factura"] === true,
			since: isoDate(general["data_inreg_Reg_RO_e_Factura"]),
		}),
		registeredOffice: address(value["adresa_sediu_social"], "s"),
		fiscalDomicile: address(value["adresa_domiciliu_fiscal"], "d"),
		raw: value,
	});
};
