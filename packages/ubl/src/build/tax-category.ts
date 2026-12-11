import { UblBuildError } from "../errors";
import type { SupplierVatStatus } from "./party";
import type { PeppolBillingSpecification } from "./specification";
import type { UblLine, UblTaxCategory } from "../types";
import { normalizeString } from "./utils";

/**
 * Stripe Tax `taxability_reason` values that map to a VAT-exempt UBL category
 * (`E`). Reverse charge is handled separately (category `AE`).
 */
export const EXEMPT_TAXABILITY_REASONS = new Set([
	"customer_exempt",
	"product_exempt",
	"not_subject_to_tax",
	"not_collecting",
	"not_supported",
	"portion_product_exempt",
]);

/** Human-readable EN 16931 exemption reasons (BR-E-10 / BR-AE-10 / …). */
const EXEMPTION_REASON_TEXT: Record<string, string> = {
	reverse_charge: "Reverse charge",
	intra_community: "Intra-community supply",
	export: "Export outside the EU",
	customer_exempt: "Exempt based on customer status",
	product_exempt: "Exempt based on the supplied goods or services",
	portion_product_exempt: "Exempt based on the supplied goods or services",
	not_subject_to_tax: "Not subject to VAT",
	not_collecting: "VAT not collected",
	not_supported: "VAT not applicable",
};

export interface TaxAmountInfo {
	amount: number;
	taxability_reason?: string | null;
	tax_rate_percentage?: number | null;
}

const normalizeTaxCategoryId = (value: string | null | undefined): string | undefined =>
	normalizeString(value)?.toUpperCase();

/**
 * The BIS Billing 3.0 category for an explicit UBL category hint, a Stripe
 * `taxability_reason`, and/or a numeric rate.
 *
 *   - Reverse charge          → `AE` (0%, with exemption reason)
 *   - Intra-community supply  → `K`  (0%, with exemption reason)
 *   - Export outside the EU   → `G`  (0%, with exemption reason)
 *   - Any other exempt reason → `E`  (0%, with exemption reason)
 *   - Category `Z` / rate ≤ 0 → `Z`  (zero-rated, 0%)
 *   - Otherwise               → `S`  (standard, the line's rate)
 */
const bisTaxCategory = (params: {
	taxCategoryId?: string | null;
	taxabilityReason: string | null;
	rate: number;
}): UblTaxCategory => {
	const categoryHint = normalizeTaxCategoryId(params.taxCategoryId);
	const reason = params.taxabilityReason;

	if (categoryHint === "AE" || reason === "reverse_charge") {
		return {
			id: "AE",
			percent: 0,
			exemptionReason: EXEMPTION_REASON_TEXT["reverse_charge"],
		};
	}
	if (categoryHint === "K" || reason === "intra_community") {
		return {
			id: "K",
			percent: 0,
			exemptionReason: EXEMPTION_REASON_TEXT["intra_community"],
		};
	}
	if (categoryHint === "G" || reason === "export") {
		return {
			id: "G",
			percent: 0,
			exemptionReason: EXEMPTION_REASON_TEXT["export"],
		};
	}
	if (categoryHint === "E" || (reason && EXEMPT_TAXABILITY_REASONS.has(reason))) {
		return {
			id: "E",
			percent: 0,
			exemptionReason:
				(reason ? EXEMPTION_REASON_TEXT[reason] : undefined) ??
				"Exempt from VAT",
		};
	}
	if (categoryHint === "Z" || reason === "zero_rated" || params.rate <= 0) {
		return { id: "Z", percent: 0 };
	}
	return { id: "S", percent: params.rate };
};

/** BT-120 under PINT A-NZ, in the terms of Australian and New Zealand GST. */
const PINT_AUNZ_REASON_TEXT: Record<string, string> = {
	export: "Export",
	customer_exempt: "Exempt from GST based on customer status",
	product_exempt: "Exempt from GST based on the supplied goods or services",
	portion_product_exempt: "Exempt from GST based on the supplied goods or services",
	not_subject_to_tax: "Not subject to GST",
	not_collecting: "GST not collected",
	not_supported: "GST not applicable",
};

/** Stripe `taxability_reason` values that mean no GST applies to the supply at all. */
const PINT_AUNZ_NOT_SUBJECT_REASONS = new Set([
	"not_subject_to_tax",
	"not_collecting",
	"not_supported",
]);

/**
 * The PINT A-NZ category, from the same hint, reason and rate. A-NZ has five
 * categories (aligned-ibrp-cl-01-aunz): standard `S`, zero rated `Z` (GST-free),
 * exempt `E`, export `G`, and not subject to tax `O`, which carries no rate
 * (aligned-ibrp-o-05-aunz). There is no reverse charge and no intra-community
 * supply, so a line Stripe taxed that way has no A-NZ category and the
 * document cannot be built.
 *
 *   - Reverse charge, intra-community → refused
 *   - Export                          → `G` (0%, with reason)
 *   - Not subject, not collecting     → `O` (no rate, with reason)
 *   - Any other exempt reason         → `E` (0%, with reason)
 *   - Category `Z` / rate ≤ 0         → `Z` (0%)
 *   - Otherwise                       → `S` (the line's rate)
 */
const pintAunzTaxCategory = (params: {
	taxCategoryId?: string | null;
	taxabilityReason: string | null;
	rate: number;
}): UblTaxCategory => {
	const categoryHint = normalizeTaxCategoryId(params.taxCategoryId);
	const reason = params.taxabilityReason;
	if (categoryHint === "AE" || reason === "reverse_charge") {
		throw new UblBuildError(
			"A reverse-charged line has no PINT A-NZ tax category: Australian and New Zealand GST has no reverse charge on an invoice",
		);
	}
	if (categoryHint === "K" || reason === "intra_community") {
		throw new UblBuildError(
			"An intra-community supply has no PINT A-NZ tax category",
		);
	}
	if (categoryHint === "G" || reason === "export") {
		return {
			id: "G",
			percent: 0,
			exemptionReason: PINT_AUNZ_REASON_TEXT["export"],
		};
	}
	if (categoryHint === "O" || (reason && PINT_AUNZ_NOT_SUBJECT_REASONS.has(reason))) {
		return {
			id: "O",
			exemptionReason:
				(reason ? PINT_AUNZ_REASON_TEXT[reason] : undefined) ??
				"Not subject to GST",
		};
	}
	if (categoryHint === "E" || (reason && EXEMPT_TAXABILITY_REASONS.has(reason))) {
		return {
			id: "E",
			percent: 0,
			exemptionReason:
				(reason ? PINT_AUNZ_REASON_TEXT[reason] : undefined) ??
				"Exempt from GST",
		};
	}
	if (categoryHint === "Z" || reason === "zero_rated" || params.rate <= 0) {
		return { id: "Z", percent: 0 };
	}
	return { id: "S", percent: params.rate };
};

/**
 * Map an explicit UBL category hint, a Stripe `taxability_reason`, and/or a
 * numeric rate into a {@link UblTaxCategory} of `specification` (BIS Billing
 * 3.0 by default). BIS:
 *
 *   - Reverse charge          → `AE` (0%, with exemption reason)
 *   - Intra-community supply  → `K`  (0%, with exemption reason)
 *   - Export outside the EU   → `G`  (0%, with exemption reason)
 *   - Any other exempt reason → `E`  (0%, with exemption reason)
 *   - Category `Z` / rate ≤ 0 → `Z`  (zero-rated, 0%)
 *   - Otherwise               → `S`  (standard, the line's rate)
 *
 * PINT A-NZ has its own table; see `pintAunzTaxCategory`.
 *
 * @throws {UblBuildError} under PINT A-NZ for a reverse charge or an
 * intra-community supply, which A-NZ has no category for.
 */
export const taxCategoryFromReasonOrRate = (params: {
	taxCategoryId?: string | null;
	taxabilityReason: string | null;
	rate: number;
	specification?: PeppolBillingSpecification;
}): UblTaxCategory =>
	params.specification === "pint-aunz"
		? pintAunzTaxCategory(params)
		: bisTaxCategory(params);

/**
 * Resolve a {@link UblTaxCategory} from a line's Stripe tax info.
 *
 * Exempt / reverse-charge / zero-rated reasons take precedence over the rate;
 * otherwise the rate decides standard (`S`) vs zero-rated (`Z`). The category
 * is `specification`'s (BIS Billing 3.0 by default).
 */
export const resolveTaxCategoryFromTaxAmounts = (
	taxAmounts: TaxAmountInfo[],
	rate: number,
	specification?: PeppolBillingSpecification,
): UblTaxCategory => {
	for (const ta of taxAmounts) {
		if (!ta.taxability_reason) continue;
		if (
			ta.taxability_reason === "reverse_charge" ||
			ta.taxability_reason === "zero_rated" ||
			EXEMPT_TAXABILITY_REASONS.has(ta.taxability_reason)
		) {
			return taxCategoryFromReasonOrRate({
				taxabilityReason: ta.taxability_reason,
				rate,
				...(specification ? { specification } : {}),
			});
		}
	}
	return taxCategoryFromReasonOrRate({
		taxabilityReason: null,
		rate,
		...(specification ? { specification } : {}),
	});
};

/**
 * BT-120 text for a small-business/franchise exemption, by supplier country.
 * Countries without a specific legal reference fall back to the generic text.
 */
const SMALL_BUSINESS_EXEMPTION_REASON_BY_COUNTRY: Record<string, string> = {
	BE: "Exempt — small business scheme (Article 56bis)",
};
const SMALL_BUSINESS_EXEMPTION_REASON = "Exempt — small business scheme";
const NOT_SUBJECT_EXEMPTION_REASON = "Seller not subject to VAT";
const NOT_GST_REGISTERED_REASON = "Seller not registered for GST";

/**
 * When the supplier does not charge VAT, coerce every line to a non-charging
 * exempt category (`E`, 0%) with the appropriate BT-120 reason, so the document
 * reports no VAT regardless of what the upstream line tax data implied. Lines
 * are returned untouched for a `subject` supplier.
 *
 * Under PINT A-NZ a seller that is not registered for GST states no tax at
 * all: every line is "not subject to tax" (`O`, no rate).
 */
export const coerceLinesForSupplierVatStatus = (
	lines: UblLine[],
	vatStatus: SupplierVatStatus,
	supplierCountryCode?: string | null,
	specification?: PeppolBillingSpecification,
): UblLine[] => {
	if (vatStatus === "subject") return lines;
	if (specification === "pint-aunz") {
		return lines.map((line) => ({
			...line,
			taxCategory: { id: "O", exemptionReason: NOT_GST_REGISTERED_REASON },
		}));
	}
	const country = normalizeString(supplierCountryCode)?.toUpperCase();
	const exemptionReason =
		vatStatus === "small_business"
			? ((country && SMALL_BUSINESS_EXEMPTION_REASON_BY_COUNTRY[country]) ??
				SMALL_BUSINESS_EXEMPTION_REASON)
			: NOT_SUBJECT_EXEMPTION_REASON;
	return lines.map((line) => ({
		...line,
		taxCategory: { id: "E", percent: 0, exemptionReason },
	}));
};
