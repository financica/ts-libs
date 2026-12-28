import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildAccountsSubmission,
	buildGetSubmissionStatus,
	buildStatusAck,
	chMd5,
	CompaniesHouseFilingValidationError,
	createTransactionIdGenerator,
	formatSubmissionNumber,
	parseCompanyNumber,
	type AccountsSubmission,
} from "../src/index.js";
import { bodyDocument, hasXmllint, SCHEMAS, xmllint, xpath } from "./xmllint.js";

const ixbrl = readFileSync(join(import.meta.dirname, "fixtures", "accounts.xhtml"));

const credentials = { presenterId: "66666959263", authenticationCode: "QDW2SN0W8TR" };

const accounts = (overrides: Partial<AccountsSubmission> = {}): AccountsSubmission => ({
	credentials,
	transactionId: "1766916000000001",
	test: true,
	emailAddress: "filings@example.co.uk",
	company: {
		number: "01234567",
		name: "TEST & CO LIMITED",
		authenticationCode: "A1B2C3",
	},
	packageReference: "0012",
	submissionNumber: formatSubmissionNumber(1),
	dateSigned: "2026-12-20",
	ixbrl,
	filename: "accounts.xhtml",
	...overrides,
});

describe("presenter authentication", () => {
	it("is the lowercase hex MD5 of the clear value", () => {
		// RFC 1321 appendix A.5 test vectors.
		expect(chMd5("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
		expect(chMd5("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
	});

	it("puts hashed presenter ID and code in the envelope, method clear", () => {
		const xml = buildStatusAck({ credentials, transactionId: "1", test: true });
		expect(xml).toContain(`<SenderID>${chMd5("66666959263")}</SenderID>`);
		expect(xml).toContain(
			`<Authentication><Method>clear</Method><Value>${chMd5("QDW2SN0W8TR")}</Value></Authentication>`,
		);
		expect(xml).not.toContain("66666959263");
		expect(xml).not.toContain("QDW2SN0W8TR");
	});
});

describe("identifiers", () => {
	it("issues strictly increasing transaction IDs, even within one millisecond", () => {
		const next = createTransactionIdGenerator(() => 1_766_916_000_000);
		const ids = [next(), next(), next()];
		expect(ids.map(BigInt)).toEqual([
			1766916000000000n,
			1766916000000001n,
			1766916000000002n,
		]);
		for (const id of ids) expect(id).toMatch(/^[0-9A-F]{1,32}$/);
	});

	it("formats submission numbers as 6 base-36 characters", () => {
		expect(formatSubmissionNumber(0)).toBe("000000");
		expect(formatSubmissionNumber(35)).toBe("00000Z");
		expect(formatSubmissionNumber(36 ** 6 - 1)).toBe("ZZZZZZ");
		expect(() => formatSubmissionNumber(36 ** 6)).toThrow(
			CompaniesHouseFilingValidationError,
		);
		expect(() => formatSubmissionNumber(-1)).toThrow(
			CompaniesHouseFilingValidationError,
		);
	});
});

describe("parseCompanyNumber", () => {
	it.each([
		["01234567", "EW", "01234567", "01234567"],
		["1234567", "EW", "01234567", "01234567"],
		["sc 123456", "SC", "SC123456", "123456"],
		["NI012345", "NI", "NI012345", "012345"],
		["R0001234", "R", "R0001234", "0001234"],
		["OC301234", "OC", "OC301234", "301234"],
		["SO301234", "SO", "SO301234", "301234"],
		["NC000123", "NC", "NC000123", "000123"],
	])("%s is %s", (input, companyType, companyNumber, digits) => {
		expect(parseCompanyNumber(input)).toEqual({
			companyType,
			companyNumber,
			digits,
		});
	});

	it.each(["FC012345", "LP012345", "23456789", "SC12345", ""])(
		"refuses %j",
		(input) => {
			expect(() => parseCompanyNumber(input)).toThrow(
				CompaniesHouseFilingValidationError,
			);
		},
	);
});

describe("buildAccountsSubmission", () => {
	it("carries the instance base64-encoded with the accounts metadata", () => {
		const xml = buildAccountsSubmission(accounts());
		const data = /<Data>([^<]*)<\/Data>/.exec(xml)?.[1] ?? "";
		expect(Buffer.from(data, "base64").equals(ixbrl)).toBe(true);
		expect(xml).toContain("<Class>Accounts</Class>");
		expect(xml).toContain("<GatewayTest>1</GatewayTest>");
		expect(xml).toContain("<CompanyName>TEST &amp; CO LIMITED</CompanyName>");
		expect(xml).toContain(
			"<ContentType>application/xml</ContentType><Category>ACCOUNTS</Category>",
		);
	});

	it("omits the test flag for live filing", () => {
		expect(buildAccountsSubmission(accounts({ test: false }))).not.toContain(
			"GatewayTest",
		);
	});

	it("splits a Scottish number into type and digits", () => {
		const xml = buildAccountsSubmission(
			accounts({
				company: {
					number: "SC123456",
					name: "ABC LTD",
					authenticationCode: "XYZ789",
				},
			}),
		);
		expect(xml).toContain(
			"<CompanyNumber>123456</CompanyNumber><CompanyType>SC</CompanyType>",
		);
	});

	it.each<[string, Partial<AccountsSubmission>]>([
		[
			"company.authenticationCode",
			{
				company: {
					number: "01234567",
					name: "ABC LTD",
					authenticationCode: "abc12",
				},
			},
		],
		[
			"company.name",
			{
				company: {
					number: "01234567",
					name: "AB",
					authenticationCode: "A1B2C3",
				},
			},
		],
		[
			"company.name",
			{
				company: {
					number: "01234567",
					name: "ABC ™ LTD",
					authenticationCode: "A1B2C3",
				},
			},
		],
		["submissionNumber", { submissionNumber: "12345" }],
		["dateSigned", { dateSigned: "2026-02-30" }],
		["ixbrl", { ixbrl: ` ${ixbrl.toString()}` }],
		["ixbrl", { ixbrl: "" }],
		["filename", { filename: "a-very-long-file-name-for-accounts.xhtml" }],
		["customerReference", { customerReference: "REF-1" }],
		["transactionId", { transactionId: "abc" }],
		["emailAddress", { emailAddress: "not an address" }],
		["packageReference", { packageReference: " " }],
		["presenterId", { credentials: { presenterId: "", authenticationCode: "x" } }],
	])("refuses a bad %s", (field, overrides) => {
		expect(() => buildAccountsSubmission(accounts(overrides))).toThrow(
			expect.objectContaining({ field }),
		);
	});
});

describe.skipIf(!hasXmllint)("schema validation with xmllint", () => {
	const cases: [string, string, string][] = [
		[
			"accounts, England and Wales",
			buildAccountsSubmission(accounts()),
			SCHEMAS.formSubmission,
		],
		[
			"accounts, Scottish LLP, Welsh, every optional field",
			buildAccountsSubmission(
				accounts({
					company: {
						number: "SO301234",
						name: "CWMNI PRAWF LLP",
						authenticationCode: "ZZ99ZZ",
					},
					language: "CY",
					contact: { name: "Jane O'Neil", telephone: "+44 20 7946 0000" },
					customerReference: "FY2026",
					test: false,
					emailAddress: null,
				}),
			),
			SCHEMAS.formSubmission,
		],
		[
			"accounts, Northern Ireland R number, no filename",
			buildAccountsSubmission(
				accounts({
					company: {
						number: "R0001234",
						name: "ÉIRE TEST LIMITED",
						authenticationCode: "000000",
					},
					filename: null,
				}),
			),
			SCHEMAS.formSubmission,
		],
		[
			"status, presenter-wide",
			buildGetSubmissionStatus({ credentials, transactionId: "2", test: true }),
			SCHEMAS.getSubmissionStatus,
		],
		[
			"status, one submission",
			buildGetSubmissionStatus(
				{ credentials, transactionId: "3", test: true },
				{ submissionNumber: "00000A" },
			),
			SCHEMAS.getSubmissionStatus,
		],
		[
			"status, one company",
			buildGetSubmissionStatus(
				{ credentials, transactionId: "4", test: true },
				{ companyNumber: "SC123456" },
			),
			SCHEMAS.getSubmissionStatus,
		],
		[
			"status acknowledgement",
			buildStatusAck({ credentials, transactionId: "5", test: true }),
			SCHEMAS.statusAck,
		],
	];

	it.each(cases)("%s: envelope is valid against Egov_ch-v2-0.xsd", (_, xml) => {
		expect(xmllint(xml, SCHEMAS.envelope)).toBe("");
	});

	it.each(cases)("%s: body is valid against its form schema", (_, xml, schema) => {
		expect(xmllint(bodyDocument(xml), schema)).toBe("");
	});

	it("the schemas do catch a broken body", () => {
		const broken = bodyDocument(buildAccountsSubmission(accounts())).replace(
			"<Category>ACCOUNTS</Category>",
			"<Category>PICTURES</Category>",
		);
		expect(xmllint(broken, SCHEMAS.formSubmission)).toMatch(/Category/);
	});

	it("keeps the company number in a company-wide status request whole", () => {
		const xml = buildGetSubmissionStatus(
			{ credentials, transactionId: "6", test: true },
			{ companyNumber: "sc123456" },
		);
		expect(
			xpath(bodyDocument(xml), "string(//*[local-name()='CompanyNumber'])"),
		).toBe("SC123456");
		expect(
			xpath(bodyDocument(xml), "string(//*[local-name()='PresenterID'])"),
		).toBe("66666959263");
	});
});
