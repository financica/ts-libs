import { describe, expect, it } from "vitest";
import { PEPPOL_COUNTRIES } from "../src/schemes";

describe("PEPPOL_COUNTRIES", () => {
	it("has one entry per country, each with an example", () => {
		const countries = PEPPOL_COUNTRIES.map((entry) => entry.country);
		expect(new Set(countries).size).toBe(countries.length);
		for (const entry of PEPPOL_COUNTRIES) {
			expect(entry.country).toMatch(/^[A-Z]{2}$/);
			expect(entry.example.length).toBeGreaterThan(0);
		}
	});
});
