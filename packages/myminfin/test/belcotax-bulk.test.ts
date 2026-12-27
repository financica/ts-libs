import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type BelcotaxLine, serializeBelcotaxBulk } from "../src/belcotax-bulk";

const fixture = (name: string): string =>
	readFileSync(new URL(`./fixtures/belcotax/${name}`, import.meta.url), "utf8");

const fixtureLines = (name: string): unknown[] =>
	fixture(name)
		.split("\n")
		.filter((line) => line.trim().length > 0)
		.map((line) => JSON.parse(line) as unknown);

/** SPF's example bulk, one entry per line, looked up by key. */
const example = fixtureLines("validFile2026_9.jsonl");
const exampleLine = (key: string): unknown => {
	const found = example.find(
		(line) =>
			typeof line === "object" &&
			line !== null &&
			(line as Record<string, unknown>)["k"] === key,
	);
	if (!found) throw new Error(`fixture has no line keyed ${key}`);
	return found;
};

const parse = (jsonl: string): unknown[] =>
	jsonl
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line) as unknown);

const BELGIAN_ADDRESS = {
	box: "1",
	number: "33  ",
	street: "Boulevard du Roi AlbertII",
	city: "Schaerbeek",
	postalCode: "1030",
	country: "150",
};

const PARTIES = {
	beneficiary: "testPersonWithNn",
	contact: "testContactData",
	debtor: "testOrganisation",
};

describe("serializeBelcotaxBulk: resources against SPF's examples", () => {
	it("serializes the contact, organisation and person lines", () => {
		const lines: BelcotaxLine[] = [
			{
				type: "contact",
				key: "testContactData",
				language: "fr",
				firstNames: ["FirstName1", "FirstName2"],
				lastNames: ["LastName1", "LastName2"],
				email: "test@test.be",
				preferredLanguage: "nl",
			},
			{
				type: "organisation",
				key: "testOrganisation",
				language: "fr",
				ids: { enterpriseNumber: "0308357159" },
				names: { fr: "Finances", nl: "Financiën", de: "Finanzen" },
				legalForm: "FPS",
				address: BELGIAN_ADDRESS,
			},
			{
				type: "person",
				key: "testPersonWithNn",
				language: "fr",
				ids: { ssin: "99090999997" },
				firstNames: ["FirstName"],
				lastNames: ["LastName"],
				address: BELGIAN_ADDRESS,
			},
			{
				type: "person",
				key: "personGermanWithBirthdate",
				language: "fr",
				firstNames: ["FirstName"],
				lastNames: ["LastName"],
				birthDate: "1980-01-05",
				address: {
					number: "12",
					street: "Musterstraße",
					city: "Berlin",
					postalCode: "10115",
					country: "103",
				},
			},
			{
				type: "person",
				key: "personWithTinAndNameAndAddress",
				language: "fr",
				ids: { tin: "F123456789" },
				lastNames: ["LastName"],
				address: {
					street: "Place de l'Hôtel de Ville",
					city: "Paris",
					postalCode: "75004",
					country: "111",
				},
			},
		];

		expect(parse(serializeBelcotaxBulk(lines, { incomeYear: 2026 }))).toEqual(
			[
				"testContactData",
				"testOrganisation",
				"testPersonWithNn",
				"personGermanWithBirthdate",
				"personWithTinAndNameAndAddress",
			].map(exampleLine),
		);
	});

	it("drops null and undefined optionals rather than writing them", () => {
		const out = serializeBelcotaxBulk(
			[
				{
					type: "person",
					key: "personWithOnlyNn",
					language: "fr",
					ids: { ssin: "99090999997", tin: null },
					firstNames: null,
					lastNames: undefined,
					birthDate: null,
					address: null,
				},
			],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([exampleLine("personWithOnlyNn")]);
	});
});

describe("serializeBelcotaxBulk: 281.50", () => {
	it.each([
		[
			"485f4476-5ea2-4685-99be-5146aea87d5f",
			{
				sequenceNumber: "1",
				commissions: 50,
				fees: 50,
				benefitsInKindAmount: 50,
				expensesOnBehalf: 50,
				amountsNote: "comment",
				benefitsInKindNature: "test",
				profession: "testJob",
			},
		],
		[
			"31f47ad9-44da-4044-bd8d-ccd0f6d86e50",
			{
				noPayment: false,
				commissions: 50,
				fees: 50,
				benefitsInKindAmount: 50,
				expensesOnBehalf: 50,
				benefitsInKindNature: "test",
			},
		],
		[
			"00eb4fd8-e68a-410b-945d-b48f660ee3ca",
			{
				noPayment: true,
				commissions: 50,
				fees: 50,
				benefitsInKindAmount: 50,
				expensesOnBehalf: 50,
				amountActuallyPaid: 0,
				benefitsInKindNature: "test",
			},
		],
		[
			"173741aa-3095-4e6d-9a67-524a6671aa52",
			{
				commissions: 50,
				fees: 50,
				benefitsInKindAmount: 50,
				expensesOnBehalf: 50,
				sportsPerformers: 100,
				sportsTrainers: 100,
				benefitsInKindNature: "test",
			},
		],
	])("reproduces SPF's example fiche %s", (key, fields) => {
		const out = serializeBelcotaxBulk(
			[{ type: "281.50", key, ...PARTIES, ...fields }],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([exampleLine(key)]);
	});

	it("reproduces the guardianship fiche, whose debtor is FPS Justice", () => {
		const key = "06996d9a-90d6-4f77-901a-c37d223df0e7";
		const out = serializeBelcotaxBulk(
			[
				{
					type: "281.50",
					key,
					...PARTIES,
					debtor: "Justice",
					guardianshipAllowances: 1000,
				},
			],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([exampleLine(key)]);
	});

	it("rounds amounts to the cent so float noise cannot fail multipleOf", () => {
		const out = serializeBelcotaxBulk(
			[{ type: "281.50", key: "F-1", ...PARTIES, fees: 0.1 + 0.2 }],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([
			{ $s: "urn:f:d:2026:50:9", "2061": 0.3, ...SHORT_PARTIES, k: "F-1" },
		]);
	});

	it("writes the replacement marker as zone 2205 = 3", () => {
		const out = serializeBelcotaxBulk(
			[{ type: "281.50", key: "F-1", ...PARTIES, fees: 10, replacesFiche: true }],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([
			{
				$s: "urn:f:d:2026:50:9",
				"2061": 10,
				"2205": "3",
				...SHORT_PARTIES,
				k: "F-1",
			},
		]);
	});
});

const SHORT_PARTIES = {
	b: "testPersonWithNn",
	c: "testContactData",
	d: "testOrganisation",
};

describe("serializeBelcotaxBulk: 281.20", () => {
	it.each([
		["0cc68822-ba31-4496-92fb-e9a2dde7f1de", { "2060": 10000 }],
		[
			"80fae1e4-8bed-471b-99a1-336ed4e5d994",
			{ "2060": 10000, "2068": 5000, "2099": ["A", "I"] as const, "2233": 5000 },
		],
		[
			"01815ba4-19b9-4d55-8f29-9ad02d814c08",
			{
				"2060": 5000,
				"2079": 1000,
				"2233": 1000,
				"4220": [
					{ "2106": 0.23 },
					{ "2106": 0.535 },
					{ "2106": 0.115 },
					{ "2106": 0.2 },
				],
			},
		],
		[
			"bc35c880-e1fb-486f-b614-b09bfe58e67a",
			{ "2033": "1", "2060": 5000, "2080": 1000, "4220": [{ "2106": 0 }] },
		],
		[
			"cc9a1d4e-3c13-4a00-bbfb-5f1c92e48c26",
			{ "2087": 10000, "2207": 5000, "2208": 5000 },
		],
	] as const)("reproduces SPF's example fiche %s", (key, zones) => {
		const out = serializeBelcotaxBulk(
			[{ type: "281.20", key, ...PARTIES, zones }],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([exampleLine(key)]);
	});

	it("writes other codes (4020) and kilometres as whole numbers", () => {
		const out = serializeBelcotaxBulk(
			[
				{
					type: "281.20",
					key: "F-2",
					...PARTIES,
					zones: {
						"2226": 1200,
						"4020": [{ "2092": "250", "2185": 12.345 }],
					},
				},
			],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual([
			{
				$s: "urn:f:d:2026:20:9",
				"2226": 1200,
				"4020": [{ "2092": "250", "2185": 12.35 }],
				...SHORT_PARTIES,
				k: "F-2",
			},
		]);
	});
});

describe("serializeBelcotaxBulk: deletions and replacements", () => {
	it("serializes deletions as SPF's example does", () => {
		const out = serializeBelcotaxBulk(
			[
				{ type: "delete-fiche", key: "bc060677-b166-4db8-9fc2-41e7611d0e1e" },
				{ type: "delete-resource", key: "testOrganisation" },
				{ type: "delete-resource", key: "testPersonWithNn" },
			],
			{ incomeYear: 2026 },
		);
		expect(parse(out)).toEqual(fixtureLines("delete_fiche_and_ressource.jsonl"));
	});
	it("writes the mandate's start and end dates and refuses a malformed one", () => {
		const fiche = (start: string): BelcotaxLine => ({
			type: "281.20",
			key: "F-3",
			...PARTIES,
			zones: { "2055": start, "2056": "2026-09-30", "2060": 100 },
		});
		expect(
			parse(serializeBelcotaxBulk([fiche("2026-03-01")], { incomeYear: 2026 })),
		).toEqual([
			{
				$s: "urn:f:d:2026:20:9",
				"2055": "2026-03-01",
				"2056": "2026-09-30",
				"2060": 100,
				...SHORT_PARTIES,
				k: "F-3",
			},
		]);
		expect(() =>
			serializeBelcotaxBulk([fiche("01/03/2026")], { incomeYear: 2026 }),
		).toThrow(/2055/);
	});
});

describe("serializeBelcotaxBulk: output shape", () => {
	it("writes one JSON object per line, newline-terminated, in input order", () => {
		const out = serializeBelcotaxBulk(
			[
				{ type: "delete-resource", key: "A" },
				{ type: "delete-fiche", key: "B" },
			],
			{ incomeYear: 2026 },
		);
		expect(out).toBe('{"$s":"urn:r:x:1","k":"A"}\n{"$s":"urn:f:x:1","k":"B"}\n');
	});

	it("applies the bulk language to every line that does not set its own", () => {
		const out = serializeBelcotaxBulk(
			[
				{ type: "281.50", key: "F-1", ...PARTIES, fees: 1 },
				{
					type: "contact",
					key: "C",
					email: "a@b.be",
					preferredLanguage: "fr",
					language: "de",
				},
			],
			{ incomeYear: 2026, language: "nl" },
		);
		expect(parse(out).map((line) => (line as { $s: string }).$s)).toEqual([
			"urn:f:d:2026:50:9:nl",
			"urn:r:d:c:1:de",
		]);
	});
});

describe("serializeBelcotaxBulk: refusals", () => {
	const fiche = (fields: object): BelcotaxLine => ({
		type: "281.50",
		key: "F-1",
		...PARTIES,
		...fields,
	});

	it.each<[string, BelcotaxLine[], RegExp]>([
		["a negative amount", [fiche({ fees: -1 })], /2061.*non-negative/],
		["a non-finite amount", [fiche({ fees: Number.NaN })], /2061.*finite/],
		[
			"hours above the 120 cap",
			[{ type: "281.20", key: "F", ...PARTIES, zones: { "2230": 121 } }],
			/2230.*120/,
		],
		[
			"a percentage of 100%",
			[
				{
					type: "281.20",
					key: "F",
					...PARTIES,
					zones: { "4220": [{ "2106": 1 }] },
				},
			],
			/2106.*0\.9999/,
		],
		[
			"a duplicate benefit-in-kind code",
			[{ type: "281.20", key: "F", ...PARTIES, zones: { "2099": ["A", "A"] } }],
			/2099.*duplicate/,
		],
		[
			"eleven other codes",
			[
				{
					type: "281.20",
					key: "F",
					...PARTIES,
					zones: {
						"4020": Array.from({ length: 11 }, () => ({
							"2092": "250",
							"2185": 1,
						})),
					},
				},
			],
			/4020.*10/,
		],
		[
			"a malformed SSIN",
			[{ type: "person", key: "P", ids: { ssin: "12345678901" } }],
			/SSIN/,
		],
		[
			"a person enterprise number starting with 9",
			[{ type: "person", key: "P", ids: { enterpriseNumber: "9123456789" } }],
			/enterprise number/,
		],
		[
			"an organisation without a name",
			[{ type: "organisation", key: "O", names: {} }],
			/name/,
		],
		[
			"a country that is not an INS code",
			[
				{
					type: "organisation",
					key: "O",
					names: { fr: "X" },
					address: { country: "BE" },
				},
			],
			/INS/,
		],
		[
			"an invalid e-mail",
			[{ type: "contact", key: "C", email: "nope", preferredLanguage: "fr" }],
			/e-mail/,
		],
		[
			"a phone number without +",
			[
				{
					type: "contact",
					key: "C",
					email: "a@b.be",
					preferredLanguage: "fr",
					mobilePhone: "0498123456",
				},
			],
			/phone/,
		],
		[
			"six first names",
			[
				{
					type: "person",
					key: "P",
					firstNames: ["a", "b", "c", "d", "e", "f"],
				},
			],
			/first names.*5/,
		],
		["an empty key", [fiche({ key: "" })], /key/],
		["a key over 255 characters", [fiche({ key: "x".repeat(256) })], /key/],
		[
			"two fiches with the same key",
			[fiche({}), fiche({ fees: 2 })],
			/duplicate fiche key F-1/,
		],
		[
			"two resources with the same key",
			[
				{ type: "contact", key: "C", email: "a@b.be", preferredLanguage: "fr" },
				{ type: "contact", key: "C", email: "c@d.be", preferredLanguage: "nl" },
			],
			/duplicate resource key C/,
		],
	])("refuses %s", (_label, lines, message) => {
		expect(() => serializeBelcotaxBulk(lines, { incomeYear: 2026 })).toThrow(
			message,
		);
	});

	it("refuses an income year it has no schema for", () => {
		expect(() =>
			serializeBelcotaxBulk([fiche({ fees: 1 })], { incomeYear: 2025 }),
		).toThrow(/2025/);
	});

	it("refuses an empty bulk", () => {
		expect(() => serializeBelcotaxBulk([], { incomeYear: 2026 })).toThrow(/empty/);
	});
});
