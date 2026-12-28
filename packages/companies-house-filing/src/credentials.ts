import { createHash } from "node:crypto";
import { CompaniesHouseFilingValidationError } from "./errors.js";

/**
 * A presenter's credentials as Companies House issues them: the presenter ID
 * and the presenter authentication code, both in clear. They are hashed only
 * when the envelope is built.
 */
export interface PresenterCredentials {
	presenterId: string;
	authenticationCode: string;
}

/**
 * Lowercase hexadecimal MD5 of a value, the encoding the gateway expects for
 * both `<SenderID>` and `<Authentication><Value>`.
 *
 * Source: Companies House Technical Interface Specification v5.3, section
 * 2.1 ("SenderID ... the Presenter_ID ... through the lowercase MD5 Hash
 * algorithm"; "Value ... the presenter authentication code passed through the
 * lowercase MD5 Hash algorithm") and section 3.1 ("applying the lowercase
 * MD5 (hash) algorithm to the Presenter_id and presenter authentication
 * code"). `<Method>` stays `clear`, the only value section 2.1 allows.
 */
export const chMd5 = (value: string): string =>
	createHash("md5").update(value, "utf8").digest("hex");

/** The `<SenderID>` and `<Value>` the envelope carries for these credentials. */
export const presenterAuthentication = (
	credentials: PresenterCredentials,
): { senderId: string; value: string } => {
	const presenterId = credentials.presenterId.trim();
	const authenticationCode = credentials.authenticationCode.trim();
	if (presenterId === "") {
		throw new CompaniesHouseFilingValidationError("presenterId", "is required");
	}
	if (authenticationCode === "") {
		throw new CompaniesHouseFilingValidationError(
			"authenticationCode",
			"is required",
		);
	}
	return { senderId: chMd5(presenterId), value: chMd5(authenticationCode) };
};
