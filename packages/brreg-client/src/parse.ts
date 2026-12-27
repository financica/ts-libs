import type {
	BrregAddress,
	BrregCode,
	BrregDeletedEntity,
	BrregEntity,
	IsoDate,
} from "./types.js";

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const record = (value: unknown): Json => (isRecord(value) ? value : {});

/** A non-empty trimmed string, else `undefined`. */
const text = (value: unknown): string | undefined => {
	if (typeof value !== "string" && typeof value !== "number") return undefined;
	const trimmed = String(value).trim();
	return trimmed === "" ? undefined : trimmed;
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

const code = (value: unknown): BrregCode | undefined => {
	const source = record(value);
	const kode = text(source["kode"]);
	return kode
		? compact<BrregCode>({ code: kode, description: text(source["beskrivelse"]) })
		: undefined;
};

const address = (value: unknown): BrregAddress | undefined => {
	if (!isRecord(value)) return undefined;
	const lines = (Array.isArray(value["adresse"]) ? value["adresse"] : []).flatMap(
		(line) => text(line) ?? [],
	);
	return compact<BrregAddress>({
		lines,
		postalCode: text(value["postnummer"]),
		city: text(value["poststed"]),
		municipality: text(value["kommune"]),
		municipalityNumber: text(value["kommunenummer"]),
		country: text(value["land"]),
		countryCode: text(value["landkode"]),
	});
};

/** Read a struck-off entity, as the register answers for one (HTTP 410). */
export const parseBrregDeletedEntity = (value: unknown): BrregDeletedEntity | null => {
	if (!isRecord(value)) return null;
	const organisationNumber = text(value["organisasjonsnummer"]);
	if (!organisationNumber) return null;
	return compact<BrregDeletedEntity>({
		deleted: true,
		organisationNumber,
		deletedOn: isoDate(value["slettedato"]),
		raw: value,
	});
};

/**
 * Read one entity record (`/enheter/{number}`). Returns `null` when the value
 * is not such a record (no `organisasjonsnummer`). A record that carries a
 * deletion date reads as a {@link BrregDeletedEntity}.
 */
export const parseBrregEntity = (
	value: unknown,
): BrregEntity | BrregDeletedEntity | null => {
	if (!isRecord(value)) return null;
	const organisationNumber = text(value["organisasjonsnummer"]);
	if (!organisationNumber) return null;
	if (isoDate(value["slettedato"])) return parseBrregDeletedEntity(value);

	const employees = value["antallAnsatte"];
	return compact<BrregEntity>({
		deleted: false,
		organisationNumber,
		name: text(value["navn"]),
		organisationForm: code(value["organisasjonsform"]),
		businessAddress: address(value["forretningsadresse"]),
		postalAddress: address(value["postadresse"]),
		industryCodes: ["naeringskode1", "naeringskode2", "naeringskode3"].flatMap(
			(key) => code(value[key]) ?? [],
		),
		foundedOn: isoDate(value["stiftelsesdato"]),
		registeredOn: isoDate(value["registreringsdatoEnhetsregisteret"]),
		vatRegistered: value["registrertIMvaregisteret"] === true,
		vatRegisteredOn: isoDate(value["registreringsdatoMerverdiavgiftsregisteret"]),
		inBusinessRegister: value["registrertIForetaksregisteret"] === true,
		bankrupt: value["konkurs"] === true,
		bankruptSince: isoDate(value["konkursdato"]),
		windingUp: value["underAvvikling"] === true,
		windingUpSince: isoDate(value["underAvviklingDato"]),
		compulsoryDissolution:
			value["underTvangsavviklingEllerTvangsopplosning"] === true,
		website: text(value["hjemmeside"]),
		employees: typeof employees === "number" ? employees : undefined,
		raw: value,
	});
};
