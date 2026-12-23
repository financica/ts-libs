import { describe, expect, it } from "vitest";
import {
	cuiFromVatNumber,
	cuiToVatNumber,
	isValidCui,
	normalizeCui,
} from "../src/index.js";

describe("CUI", () => {
	it.each([
		["RO 14399840", "14399840"],
		["ro14399840", "14399840"],
		[" 160796 ", "160796"],
		[160796, "160796"],
		["J40/372/2002", "403722002"],
	])("normalizes %s to its digits", (raw, expected) => {
		expect(normalizeCui(raw)).toBe(expected);
	});

	// Check digits of four, six, seven and eight digit numbers.
	it.each(["14399840", "160796", "1375", "361757", "1590082", "RO14399840"])(
		"accepts %s",
		(cui) => {
			expect(isValidCui(cui)).toBe(true);
		},
	);

	it.each([
		["a wrong check digit", "14399841"],
		["one digit", "7"],
		["eleven digits", "12345678901"],
		["a leading zero", "0160796"],
		["nothing", ""],
	])("rejects %s", (_label, cui) => {
		expect(isValidCui(cui)).toBe(false);
	});

	it("maps a CUI to and from its VAT number", () => {
		expect(cuiToVatNumber("14399840")).toBe("RO14399840");
		expect(cuiFromVatNumber("ro 14399840")).toBe("14399840");
		expect(cuiFromVatNumber("BE0316381039")).toBeNull();
	});
});
