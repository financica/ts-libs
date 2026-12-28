import { describe, expect, it } from "vitest";
import {
	FRC_TAXONOMY_YEARS,
	NOTE_FAMILIES,
	balanceSheetLayout,
	frcTaxonomy,
	profitAndLossLayout,
} from "../src/index.js";
import { isLine, isMemberLines } from "../src/layout.js";

const statements = [
	balanceSheetLayout("FRS105").layout,
	balanceSheetLayout("FRS102-1A").layout,
	profitAndLossLayout("micro").layout,
	profitAndLossLayout("format1").layout,
	profitAndLossLayout("format2").layout,
];

describe.each(FRC_TAXONOMY_YEARS)("FRC %i", (year) => {
	const taxonomy = frcTaxonomy(year);

	it("knows every concept and dimension of every statement line as a valid monetary tag", () => {
		for (const layout of statements) {
			for (const row of layout.rows) {
				if (isLine(row)) {
					for (const tag of row.tags) {
						expect(taxonomy.item(tag.concept)?.type, tag.concept).toBe(
							"monetaryItemType",
						);
						expect(
							taxonomy.dimensionProblem(
								tag.concept,
								tag.dimensions ?? {},
							),
							tag.concept,
						).toBeUndefined();
					}
				} else if (isMemberLines(row)) {
					for (const member of row.members) {
						expect(
							taxonomy.dimensionProblem(row.concept, {
								[row.dimension]: member,
							}),
							member,
						).toBeUndefined();
					}
				}
			}
		}
	});

	it("knows every note concept as a monetary item and every axis as a dimension", () => {
		for (const note of NOTE_FAMILIES) {
			for (const [concept] of note.concepts) {
				expect(taxonomy.item(concept)?.type, concept).toBe("monetaryItemType");
			}
			for (const axis of note.axes)
				expect(taxonomy.isDimension(axis), axis).toBe(true);
		}
	});
});

it("gives every tag of a statement exactly one line", () => {
	for (const layout of statements) {
		const tags = layout.rows.flatMap((row) =>
			isLine(row)
				? row.tags.map(
						(tag) =>
							`${tag.concept}|${JSON.stringify(tag.dimensions ?? {})}`,
					)
				: [],
		);
		expect(new Set(tags).size).toBe(tags.length);
	}
});
