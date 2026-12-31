import { describe, expect, it } from "vitest";
import { buildCustomerParty, normalizeAddress } from "../src/build/index.js";

const addressIn = (countryCode: string | null) =>
	normalizeAddress({ country: countryCode }, null);

describe("buildCustomerParty", () => {
	it("routes a Belgian VAT-only customer to its enterprise number under 0208", () => {
		const party = buildCustomerParty({
			name: "Seven Camp",
			address: addressIn("BE"),
			countryCode: "BE",
			vatNumber: "BE1006119434",
		});
		expect(party.endpoint).toEqual({ scheme: "0208", value: "1006119434" });
	});

	it("routes a VAT-only customer under its country's VAT scheme where that is the address", () => {
		const party = buildCustomerParty({
			name: "Acme BV",
			address: addressIn("NL"),
			countryCode: "NL",
			vatNumber: "NL123456789B01",
		});
		expect(party.endpoint).toEqual({ scheme: "9944", value: "NL123456789B01" });
	});

	it("reads the country from the VAT number's prefix when countryCode is absent", () => {
		const party = buildCustomerParty({
			name: "Seven Camp",
			address: addressIn(null),
			vatNumber: "BE1006119434",
		});
		expect(party.endpoint).toEqual({ scheme: "0208", value: "1006119434" });
	});

	it("prefers an explicit Peppol ID over the VAT fallback", () => {
		const party = buildCustomerParty({
			name: "Acme",
			address: addressIn("BE"),
			countryCode: "BE",
			peppolID: "0208:0800279001",
			vatNumber: "BE0800279001",
		});
		expect(party.endpoint).toEqual({ scheme: "0208", value: "0800279001" });
	});

	it("prefers a GLN over the VAT fallback", () => {
		const party = buildCustomerParty({
			name: "Acme",
			address: addressIn("BE"),
			countryCode: "BE",
			glnNumber: "5400112233445",
			vatNumber: "BE0800279001",
		});
		expect(party.endpoint).toEqual({ scheme: "0088", value: "5400112233445" });
	});

	it("honours an explicit endpoint override (e.g. the registered identifier)", () => {
		const party = buildCustomerParty(
			{
				name: "Acme",
				address: addressIn("BE"),
				countryCode: "BE",
				vatNumber: "BE0800279001",
			},
			{ scheme: "0208", value: "0800279001" },
		);
		expect(party.endpoint).toEqual({ scheme: "0208", value: "0800279001" });
	});

	it("leaves the endpoint absent when no identifier resolves to a scheme", () => {
		const party = buildCustomerParty({
			name: "Cash customer",
			address: addressIn("US"),
			countryCode: "US",
		});
		expect(party.endpoint).toBeUndefined();
		expect("endpoint" in party).toBe(false);
	});

	it("carries the VAT number and a scheme-qualified CompanyID onto the party", () => {
		const party = buildCustomerParty({
			name: "Seven Camp",
			address: addressIn("BE"),
			countryCode: "BE",
			vatNumber: "BE1006119434",
			taxNumber: "BE1006119434",
		});
		expect(party.vatId).toBe("BE1006119434");
		expect(party.companyId).toEqual({ scheme: "0208", value: "1006119434" });
		expect(party.registrationName).toBe("Seven Camp");
	});

	it("prefixes a VAT number stored without its country (BR-CO-09)", () => {
		// Stripe's `no_vat` value: a real NO buyer's invoice was rejected on it.
		const party = buildCustomerParty({
			name: "Formheim AS",
			address: addressIn("NO"),
			countryCode: "NO",
			vatNumber: "937612311MVA",
		});
		expect(party.vatId).toBe("NO937612311MVA");
		expect(
			buildCustomerParty({
				name: "x",
				address: addressIn("GR"),
				vatNumber: "123456789",
			}).vatId,
		).toBe("EL123456789");
	});

	it("leaves a VAT number that already carries a prefix alone", () => {
		const party = buildCustomerParty({
			name: "Acme",
			address: addressIn("CH"),
			countryCode: "CH",
			vatNumber: "CHE123456789MWST",
		});
		expect(party.vatId).toBe("CHE123456789MWST");
	});
});
