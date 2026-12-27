import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	BrregApiError,
	BrregClient,
	BrregError,
	type FetchLike,
	isValidOrganisationNumber,
	organisationNumberToVatNumber,
} from "../src/index.js";

// Captured from the register on 2026-12-27: Equinor, a company in bankruptcy,
// one being wound up, and the 410 for a struck-off entity. Phone numbers and
// email addresses removed.
const fixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

const answering = (body: string, status = 200) => {
	const urls: string[] = [];
	const fetch: FetchLike = async (url) => {
		urls.push(url);
		return { ok: status < 300, status, text: async () => body };
	};
	return { fetch, urls };
};

describe("BrregClient.getEntity", () => {
	it("asks for the bare digits", async () => {
		const { fetch, urls } = answering(fixture("equinor.json"));
		await new BrregClient({ fetch }).getEntity("NO 923 609 016 MVA");
		expect(urls).toEqual([
			"https://data.brreg.no/enhetsregisteret/api/enheter/923609016",
		]);
	});

	it("reads an active, VAT-registered company", async () => {
		const { fetch } = answering(fixture("equinor.json"));
		const entity = await new BrregClient({ fetch }).getEntity("923609016");
		expect(entity).toMatchObject({
			deleted: false,
			organisationNumber: "923609016",
			name: "EQUINOR ASA",
			organisationForm: { code: "ASA" },
			businessAddress: {
				lines: ["Forusbeen 50"],
				postalCode: "4035",
				city: "STAVANGER",
				countryCode: "NO",
			},
			industryCodes: [{ code: "06.100" }, { code: "06.200" }, { code: "19.200" }],
			foundedOn: "1972-09-18",
			vatRegistered: true,
			vatRegisteredOn: "1989-07-01",
			inBusinessRegister: true,
			bankrupt: false,
			windingUp: false,
			compulsoryDissolution: false,
			website: "www.equinor.com",
		});
		expect(entity).not.toHaveProperty("bankruptSince");
	});

	it("reads bankruptcy and winding-up with their dates", async () => {
		const bankrupt = answering(fixture("bankrupt.json"));
		await expect(
			new BrregClient({ fetch: bankrupt.fetch }).getEntity("919790369"),
		).resolves.toMatchObject({ bankrupt: true, bankruptSince: "2026-11-23" });

		const windingUp = answering(fixture("winding-up.json"));
		await expect(
			new BrregClient({ fetch: windingUp.fetch }).getEntity("932133563"),
		).resolves.toMatchObject({
			windingUp: true,
			windingUpSince: "2026-10-21",
			vatRegistered: false,
		});
	});

	it("reads a struck-off entity from the register's 410", async () => {
		const { fetch } = answering(fixture("deleted.json"), 410);
		const entity = await new BrregClient({ fetch }).getEntity("990912300");
		expect(entity).toMatchObject({
			deleted: true,
			organisationNumber: "990912300",
			deletedOn: "2008-04-24",
		});
	});

	it("returns null for a number the register has never known", async () => {
		const { fetch } = answering("", 404);
		await expect(
			new BrregClient({ fetch }).getEntity("974761076"),
		).resolves.toBeNull();
	});

	it("refuses a malformed number before calling", async () => {
		const { fetch, urls } = answering("{}");
		const client = new BrregClient({ fetch });
		await expect(client.getEntity("974761077")).rejects.toBeInstanceOf(BrregError);
		await expect(client.getEntity("12345")).rejects.toBeInstanceOf(BrregError);
		expect(urls).toEqual([]);
	});

	it("throws BrregApiError for an error status or an unexpected body", async () => {
		const failing = answering("<html>Service Unavailable</html>", 503);
		await expect(
			new BrregClient({ fetch: failing.fetch }).getEntity("923609016"),
		).rejects.toMatchObject({ name: "BrregApiError", status: 503 });

		const odd = answering(JSON.stringify({ hello: "world" }));
		await expect(
			new BrregClient({ fetch: odd.fetch }).getEntity("923609016"),
		).rejects.toBeInstanceOf(BrregApiError);
	});

	it("wraps a network failure in BrregError with its cause", async () => {
		const cause = new TypeError("fetch failed");
		const fetch: FetchLike = async () => {
			throw cause;
		};
		await expect(
			new BrregClient({ fetch }).getEntity("923609016"),
		).rejects.toMatchObject({ name: "BrregError", cause });
	});
});

describe("organisation numbers", () => {
	it("checks the modulus-11 digit", () => {
		expect(isValidOrganisationNumber("923 609 016")).toBe(true);
		expect(isValidOrganisationNumber("NO974761076MVA")).toBe(true);
		expect(isValidOrganisationNumber("923609017")).toBe(false);
		expect(isValidOrganisationNumber("92360901")).toBe(false);
	});

	it("builds the VAT number", () => {
		expect(organisationNumberToVatNumber("923 609 016")).toBe("NO923609016MVA");
	});
});
