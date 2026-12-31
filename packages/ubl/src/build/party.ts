import {
	listPeppolParticipantCandidates,
	prefixVatNumber,
} from "@financica/peppol/candidates";
import { type AddressInput, normalizeAddress } from "./address";
import { buildCompanyId, parsePeppolEndpoint } from "./identifiers";
import type { UblAddress, UblEndpoint, UblParty } from "../types";
import { compact, normalizeString } from "./utils";

/**
 * Supplier (seller) VAT status. Drives how zero-VAT lines are reported when the
 * seller does not charge VAT:
 *
 *   - `subject` — subject to VAT (the normal case): line categories come from
 *     the data.
 *   - `not_subject` — not subject to VAT.
 *   - `small_business` — small business / franchise exemption (e.g. Belgian
 *     Article 56bis).
 *
 * For the last two, `coerceLinesForSupplierVatStatus` (tax-category.ts) turns
 * every line into a non-charging exempt category so no VAT is reported.
 * Providers that encode this numerically (Scrada: 1/2/3) map at their boundary.
 */
export type SupplierVatStatus = "subject" | "not_subject" | "small_business";

/**
 * Caller-provided supplier data, normalized into a stable shape.
 *
 * Each consumer builds this from its own data store. Once a `UblSupplier`
 * exists, the party builder no longer needs to know where it came from.
 */
export interface UblSupplier {
	/** Display + legal name shown on the invoice. */
	name: string;
	/** ISO 3166-1 alpha-2 country code (e.g. `"BE"`). */
	countryCode: string;
	/**
	 * Free-form address. Stripe-style fields (`line1`, `postal_code`, `country`)
	 * and legacy/internal fields (`street`, `zip_code`) are both accepted.
	 */
	address: AddressInput | null;
	/** Country-specific company/registration number (e.g. BE enterprise number). */
	companyNumber?: string | null;
	/**
	 * VAT number with country prefix (e.g. `"BE0793904121"`). In Australia
	 * and New Zealand, the GST registration: the ABN, or the NZ GST number.
	 */
	vatNumber?: string | null;
	/** Whether the supplier charges VAT. See {@link SupplierVatStatus}. */
	vatStatus: SupplierVatStatus;
	/** Peppol participant identifier in `scheme:value` form (e.g. `"0208:0793904121"`). */
	peppolID?: string | null;
}

/** Convert a {@link UblSupplier} into the seller party (`cac:AccountingSupplierParty`). */
export const buildSupplierParty = (supplier: UblSupplier): UblParty => {
	const address = normalizeAddress(supplier.address, supplier.countryCode);
	return compact({
		endpoint: parsePeppolEndpoint(supplier.peppolID),
		name: supplier.name,
		registrationName: supplier.name,
		address,
		vatId: prefixVatNumber(supplier.vatNumber, supplier.countryCode) ?? undefined,
		companyId: buildCompanyId({
			countryCode: supplier.countryCode,
			companyNumber: supplier.companyNumber ?? null,
		}),
	});
};

/**
 * Caller-provided customer (buyer) data, normalized into a stable shape.
 *
 * Each consumer (the Stripe adapter, app-specific row builders) resolves its
 * own identifiers and address, then hands this generic shape to
 * {@link buildCustomerParty}, so the Peppol routing logic lives in one place.
 */
export interface UblCustomer {
	/** Display + legal name shown on the invoice. */
	name: string;
	/** Customer address, already normalized by the caller. */
	address: UblAddress;
	/**
	 * The customer's ISO 3166-1 alpha-2 country, used to resolve VAT/registration
	 * schemes for identifiers that don't carry a country prefix. Pass the
	 * customer's *own* country (never the supplier's) so the document is not
	 * mis-routed; falls back to the address country when omitted.
	 */
	countryCode?: string | null;
	/** Peppol participant identifier in `scheme:value` form (e.g. `"0208:0793904121"`). */
	peppolID?: string | null;
	/** Global Location Number (resolved under EAS `0088`). */
	glnNumber?: string | null;
	/** Generic tax/registration number (no VAT prefix). */
	taxNumber?: string | null;
	/** VAT number with country prefix (e.g. `"BE0793904121"`). */
	vatNumber?: string | null;
}

/**
 * Convert a {@link UblCustomer} into the buyer party (`cac:AccountingCustomerParty`).
 *
 * The Peppol `EndpointID` (BT-49), which routes the document, is resolved in
 * priority order: an explicit `endpointOverride` (e.g. a confirmed-registered
 * identifier), then an explicit Peppol ID, then a GLN (scheme `0088`), then
 * the first participant id the customer's country profile builds from its VAT
 * and tax numbers (`listPeppolParticipantCandidates`): a Belgian VAT number
 * gives the enterprise number under `0208`, the address Belgium tells senders
 * they can deliver to by default (einvoice.belgium.be, "What is a Peppol
 * ID?"), not the voluntary `9925`. That last step matters because most data
 * stores hold a customer's VAT without a scheme, so without it a VAT-only
 * customer would have no endpoint and the document would be unroutable.
 */
export const buildCustomerParty = (
	customer: UblCustomer,
	endpointOverride?: UblEndpoint | null,
): UblParty => {
	const countryCode =
		normalizeString(customer.countryCode) ?? customer.address.countryCode ?? null;
	const endpoint =
		endpointOverride ??
		parsePeppolEndpoint(customer.peppolID) ??
		(customer.glnNumber
			? { scheme: "0088", value: customer.glnNumber }
			: undefined) ??
		listPeppolParticipantCandidates({
			country: countryCode,
			vatNumber: customer.vatNumber,
			companyNumber: customer.taxNumber,
		}).map(({ scheme, value }) => ({ scheme, value }))[0];

	return compact({
		endpoint,
		name: customer.name,
		registrationName: customer.name,
		address: customer.address,
		vatId: prefixVatNumber(customer.vatNumber, countryCode) ?? undefined,
		companyId: buildCompanyId({
			countryCode,
			companyNumber: customer.taxNumber ?? null,
		}),
	});
};
