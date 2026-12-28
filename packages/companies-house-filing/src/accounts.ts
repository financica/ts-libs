import { parseCompanyNumber } from "./company.js";
import { buildEnvelope, type EnvelopeOptions, FORM_SUBMISSION_NS } from "./envelope.js";
import { CompaniesHouseFilingValidationError } from "./errors.js";
import { assertSubmissionNumber } from "./ids.js";
import { textElement } from "./xml.js";

export interface AccountsSubmission extends EnvelopeOptions {
	company: {
		/** Registration number as printed: `01234567`, `SC123456`. */
		number: string;
		/** Registered name; the gateway's character set, 3 to 160 characters. */
		name: string;
		/**
		 * The company authentication code (6 letters or digits, TIS v5.3
		 * section 3.2): the filing's signature on the company's behalf.
		 */
		authenticationCode: string;
	};
	/**
	 * Software package reference Companies House issues on approval (TIS v5.3
	 * section 4, "Final Authorisation"). On the test service any value is accepted.
	 */
	packageReference: string;
	/** 6 characters, never reused by this presenter (`formatSubmissionNumber`). */
	submissionNumber: string;
	/** Date the accounts were approved and signed, `YYYY-MM-DD`. */
	dateSigned: string;
	/**
	 * The accounts as one self-contained iXBRL (XHTML) instance. Package
	 * (ZIP) submissions are not supported by this builder.
	 */
	ixbrl: Uint8Array | string;
	/** File name of the instance, up to 32 characters. */
	filename?: string | null | undefined;
	/** `<Language>`: `EN` or `CY`. Omitted means English. */
	language?: "EN" | "CY" | null | undefined;
	contact?: { name: string; telephone: string } | null | undefined;
	/** Presenter's own reference, up to 25 letters or digits. */
	customerReference?: string | null | undefined;
}

// FormSubmission-v2-11.xsd, simpleType nameAddressString, verbatim.
const NAME_CHARS =
	/^[-,.:; 0-9A-Z&@$£¥€'"«»‘’“”?!/\\()[\]{}<>*=#%+ÀÁÂÃÄÅĀĂĄÆǼÇĆĈĊČÞĎÐÈÉÊËĒĔĖĘĚĜĞĠĢĤĦÌÍÎÏĨĪĬĮİĴĶĹĻĽĿŁÑŃŅŇŊÒÓÔÕÖØŌŎŐǾŒŔŖŘŚŜŞŠŢŤŦÙÚÛÜŨŪŬŮŰŲŴẀẂẄỲÝŶŸŹŻŽa-zÀÖØſƒǺǿẀẅỲỳ]*$/u;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** FormSubmission-v2-11.xsd, Document/Data: base64Binary, maxLength 30000000 octets. */
const MAX_DOCUMENT_BYTES = 30_000_000;
/**
 * Accounts TIS v6.3 (15 December 2026), Introduction: the instance must begin
 * with the XML declaration, with no whitespace before it.
 */
const XML_DECLARATION = '<?xml version="1.0"';

const toBytes = (value: Uint8Array | string): Uint8Array =>
	typeof value === "string" ? new TextEncoder().encode(value) : value;

const validDate = (value: string): boolean =>
	ISO_DATE.test(value) &&
	!Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
	new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/**
 * The `<FormSubmission>` body for accounts: FormIdentifier `Accounts`, an
 * empty `<Form>`, and the iXBRL instance base64-encoded in one `<Document>`
 * of category `ACCOUNTS` (Accounts TIS v6.3 (Introduction); FormSubmission-v2-11).
 */
export const buildAccountsFormSubmission = (input: AccountsSubmission): string => {
	const company = parseCompanyNumber(input.company.number);
	const name = input.company.name.replace(/\s+/g, " ").trim();
	if (name.length < 3 || name.length > 160 || !NAME_CHARS.test(name)) {
		throw new CompaniesHouseFilingValidationError(
			"company.name",
			"must be 3 to 160 characters from the gateway's name character set",
		);
	}
	const authCode = input.company.authenticationCode.trim();
	if (!/^[A-Z0-9]{6}$/.test(authCode)) {
		throw new CompaniesHouseFilingValidationError(
			"company.authenticationCode",
			"must be 6 capital letters or digits (TIS v5.3 section 3.2)",
		);
	}
	const packageReference = input.packageReference.trim();
	if (packageReference === "") {
		throw new CompaniesHouseFilingValidationError(
			"packageReference",
			"is required",
		);
	}
	const submissionNumber = assertSubmissionNumber(input.submissionNumber);
	if (!validDate(input.dateSigned)) {
		throw new CompaniesHouseFilingValidationError(
			"dateSigned",
			"must be a YYYY-MM-DD date",
		);
	}
	const bytes = toBytes(input.ixbrl);
	if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES) {
		throw new CompaniesHouseFilingValidationError(
			"ixbrl",
			`must be 1 to ${MAX_DOCUMENT_BYTES} bytes`,
		);
	}
	const head = new TextDecoder().decode(bytes.subarray(0, XML_DECLARATION.length));
	if (head !== XML_DECLARATION) {
		throw new CompaniesHouseFilingValidationError(
			"ixbrl",
			'must start with <?xml version="1.0" (Accounts TIS v6.3 (Introduction))',
		);
	}
	const filename = input.filename?.trim() || undefined;
	if (filename !== undefined && filename.length > 32) {
		throw new CompaniesHouseFilingValidationError(
			"filename",
			"must be at most 32 characters",
		);
	}
	const customerReference = input.customerReference?.trim() || undefined;
	if (
		customerReference !== undefined &&
		!/^[A-Za-z0-9]{1,25}$/.test(customerReference)
	) {
		throw new CompaniesHouseFilingValidationError(
			"customerReference",
			"must be 1 to 25 letters or digits",
		);
	}
	const contact = input.contact ?? undefined;
	if (contact !== undefined) {
		if (contact.name.trim() === "" || !NAME_CHARS.test(contact.name)) {
			throw new CompaniesHouseFilingValidationError(
				"contact.name",
				"is not in the gateway's character set",
			);
		}
		if (contact.telephone.trim() === "" || contact.telephone.length > 25) {
			throw new CompaniesHouseFilingValidationError(
				"contact.telephone",
				"must be 1 to 25 characters",
			);
		}
	}
	const language = input.language ?? undefined;

	return (
		`<FormSubmission xmlns="${FORM_SUBMISSION_NS}">` +
		`<FormHeader>` +
		`<CompanyNumber>${company.digits}</CompanyNumber>` +
		`<CompanyType>${company.companyType}</CompanyType>` +
		textElement("CompanyName", name) +
		textElement("CompanyAuthenticationCode", authCode) +
		textElement("PackageReference", packageReference) +
		textElement("Language", language) +
		`<FormIdentifier>Accounts</FormIdentifier>` +
		textElement("SubmissionNumber", submissionNumber) +
		(contact === undefined
			? ""
			: textElement("ContactName", contact.name.trim()) +
				textElement("ContactNumber", contact.telephone.trim())) +
		textElement("CustomerReference", customerReference) +
		`</FormHeader>` +
		`<DateSigned>${input.dateSigned}</DateSigned>` +
		`<Form/>` +
		`<Document>` +
		`<Data>${base64(bytes)}</Data>` +
		textElement("Filename", filename) +
		`<ContentType>application/xml</ContentType>` +
		`<Category>ACCOUNTS</Category>` +
		`</Document>` +
		`</FormSubmission>`
	);
};

/** The complete GovTalk message submitting accounts (`<Class>Accounts</Class>`). */
export const buildAccountsSubmission = (input: AccountsSubmission): string =>
	buildEnvelope("Accounts", input, buildAccountsFormSubmission(input));

/** Base64 without Node's Buffer, so the package also runs in browsers. */
function base64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}
