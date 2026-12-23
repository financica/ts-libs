import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	AnafApiError,
	AnafClient,
	AnafError,
	type FetchLike,
	isValidCui,
} from "../src/index.js";

// Captured from the live service on 2026-12-23: Dacia, Dante International,
// a struck-off company, and an unknown CUI. Phone numbers removed.
const captured = readFileSync(
	join(import.meta.dirname, "fixtures", "taxpayers-2026-12-23.json"),
	"utf8",
);

const answering = (body: string, status = 200) => {
	const requests: { url: string; body: unknown }[] = [];
	const fetch: FetchLike = async (url, init) => {
		requests.push({ url, body: JSON.parse(init.body) as unknown });
		return { ok: status < 300, status, text: async () => body };
	};
	return { fetch, requests };
};

describe("AnafClient.lookupTaxpayers", () => {
	it("posts each CUI once, as a number, with the day asked about", async () => {
		const { fetch, requests } = answering(captured);
		await new AnafClient({ fetch }).lookupTaxpayers(
			["RO160796", 14399840, "160796"],
			"2026-12-23",
		);
		expect(requests).toEqual([
			{
				url: "https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva",
				body: [
					{ cui: 160796, data: "2026-12-23" },
					{ cui: 14399840, data: "2026-12-23" },
				],
			},
		]);
	});

	it("reads a registered, VAT-registered company", async () => {
		const { fetch } = answering(captured);
		const { found } = await new AnafClient({ fetch }).lookupTaxpayers(["160796"]);
		const { raw, ...dacia } = found[0] ?? { raw: undefined };
		expect(raw).toHaveProperty("date_generale.cui", 160796);
		expect(dacia).toEqual({
			cui: "160796",
			asOf: "2026-12-23",
			name: "AUTOMOBILE-DACIA SA",
			address: "JUD. ARGEŞ, LOC. MIOVENI ORŞ. MIOVENI, STR. UZINEI, NR.1",
			tradeRegisterNumber: "J1991000081036",
			caenCode: "2910",
			registrationStatus: "INREGISTRAT din data 30.11.1992",
			registeredOn: "1992-11-30",
			struckOff: false,
			legalForm: "SOCIETATE COMERCIALĂ PE ACŢIUNI",
			organisationForm: "PERSOANA JURIDICA",
			ownershipForm: "PROPR.PRIVATA-CAPITAL PRIVAT AUTOHTON SI STRAIN",
			taxOffice: "Direcţia Generală de Administrare a Marilor Contribuabili",
			vat: { registered: true, periods: [{ from: "1993-07-01" }] },
			vatOnCash: { active: false },
			inactivity: { inactive: false },
			splitVat: { active: false },
			eInvoiceRegister: { registered: false },
			registeredOffice: {
				street: "Str. UZINEI",
				number: "1",
				locality: "Loc. Mioveni Orş. Mioveni",
				place: "Mioveni",
				county: "ARGEŞ",
				countyCode: "AG",
				postalCode: "115400",
			},
			fiscalDomicile: {
				street: "Str. UZINEI",
				number: "1",
				locality: "Loc. Mioveni Orş. Mioveni",
				place: "Mioveni",
				county: "ARGEŞ",
				countyCode: "AG",
				postalCode: "115400",
			},
		});
	});

	it("names a Bucharest sector and restores its postcode's leading zero", async () => {
		const { fetch } = answering(captured);
		const { found } = await new AnafClient({ fetch }).lookupTaxpayers(["14399840"]);
		expect(found[1]?.registeredOffice).toMatchObject({
			locality: "Sector 6 Mun. Bucureşti",
			place: "Bucureşti, Sector 6",
			postalCode: "060787",
			details: "spatiul E47",
		});
	});

	it("flags a struck-off company and lists the CUIs the register does not know", async () => {
		const { fetch } = answering(captured);
		const { found, notFound } = await new AnafClient({ fetch }).lookupTaxpayers([
			"1375",
		]);
		expect(found[2]).toMatchObject({
			cui: "1375",
			struckOff: true,
			vat: { registered: false, periods: [] },
		});
		expect(notFound).toEqual(["999999999"]);
	});

	it("returns null from the single lookup when the register has no such CUI", async () => {
		const { fetch } = answering('{"found":[],"notFound":[1375]}');
		expect(await new AnafClient({ fetch }).lookupTaxpayer("1375")).toBeNull();
	});

	it("refuses a malformed CUI, date or oversized batch without a request", async () => {
		const { fetch, requests } = answering(captured);
		const anaf = new AnafClient({ fetch });
		await expect(anaf.lookupTaxpayers(["14399841"])).rejects.toThrow(AnafError);
		await expect(anaf.lookupTaxpayers(["160796"], "23.12.2026")).rejects.toThrow(
			AnafError,
		);
		const many = Array.from({ length: 2000 }, (_, index) =>
			String(index + 10),
		).filter(isValidCui);
		expect(many.length).toBeGreaterThan(100);
		await expect(anaf.lookupTaxpayers(many.slice(0, 101))).rejects.toThrow(
			/at most 100/,
		);
		expect(requests).toEqual([]);
		expect(await anaf.lookupTaxpayers([])).toEqual({ found: [], notFound: [] });
	});

	it("reports an HTTP failure with its status and parsed body", async () => {
		const { fetch } = answering('{"message":"limit exceeded"}', 429);
		const failure = await new AnafClient({ fetch })
			.lookupTaxpayers(["160796"])
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(AnafApiError);
		expect(failure).toMatchObject({
			status: 429,
			details: { message: "limit exceeded" },
		});
	});

	it("refuses a 200 that is not the service's JSON", async () => {
		const { fetch } = answering("<html>Serviciu indisponibil</html>");
		await expect(
			new AnafClient({ fetch }).lookupTaxpayers(["160796"]),
		).rejects.toMatchObject({
			name: "AnafApiError",
			status: 200,
		});
	});

	it("wraps a network failure", async () => {
		const cause = new TypeError("fetch failed");
		const anaf = new AnafClient({
			fetch: async () => {
				throw cause;
			},
		});
		await expect(anaf.lookupTaxpayers(["160796"])).rejects.toMatchObject({
			name: "AnafError",
			cause,
		});
	});
});
