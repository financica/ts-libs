import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildDataRequest,
	buildDeleteRequest,
	buildPollRequest,
	buildSubmissionRequest,
	computeIRmark,
	GovTalkInputError,
	type SubmissionRequestInput,
} from "../src/govtalk/index.js";
import {
	childElements,
	parseXml,
	textContent,
	type XmlElement,
} from "../src/govtalk/xml.js";

const packageDir = join(import.meta.dirname, "..");
const schemas = join(packageDir, "schemas");
const body = readFileSync(
	join(import.meta.dirname, "fixtures/govtalk/ct600-minimal-irenvelope.xml"),
	"utf8",
);

const input: SubmissionRequestInput = {
	body,
	gatewayTest: true,
	credentials: { senderId: "CTUser100", password: "pass&word<1>" },
	keys: [{ type: "UTR", value: "8596148860" }],
	channel: { vendorId: "0000", product: "Financica", version: "0.1.0" },
	timestamp: "2026-12-28T00:00:00",
};

const at = (root: XmlElement, ...path: string[]): XmlElement | undefined => {
	let e: XmlElement | undefined = root;
	for (const name of path) e = e ? childElements(e, name)[0] : undefined;
	return e;
};
const value = (root: XmlElement, ...path: string[]): string | undefined => {
	const e = at(root, ...path);
	return e ? textContent(e) : undefined;
};

const hasXmllint = (() => {
	try {
		execFileSync("xmllint", ["--version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
})();

/**
 * Validates a message against the GovTalk envelope schema and, through a
 * wrapper schema importing both, the CT IRenvelope in its Body
 * (envelope-v2-0-HMRC.xsd and CT-2014-v1-994.xsd from the CT600 RIM
 * artefacts v1.994). The W3C XML-DSig schema the envelope imports resolves
 * offline through schemas/catalog.xml.
 */
function xsdErrors(xml: string): string {
	const dir = mkdtempSync(join(tmpdir(), "govtalk-xsd-"));
	const wrapper = join(dir, "wrapper.xsd");
	writeFileSync(
		wrapper,
		`<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:wrapper">` +
			`<xsd:import namespace="http://www.govtalk.gov.uk/CM/envelope" schemaLocation="${join(schemas, "envelope-v2-0-HMRC.xsd")}"/>` +
			`<xsd:import namespace="http://www.govtalk.gov.uk/taxation/CT/5" schemaLocation="${join(schemas, "CT-2014-v1-994.xsd")}"/>` +
			`</xsd:schema>`,
	);
	const file = join(dir, "message.xml");
	writeFileSync(file, xml);
	try {
		execFileSync("xmllint", ["--nonet", "--noout", "--schema", wrapper, file], {
			env: { ...process.env, XML_CATALOG_FILES: join(schemas, "catalog.xml") },
			stdio: "pipe",
		});
		return "";
	} catch (error) {
		return String((error as { stderr?: Buffer }).stderr ?? error);
	}
}

describe("buildSubmissionRequest", () => {
	const xml = buildSubmissionRequest(input);
	const root = parseXml(xml).root;

	it("fills the message details of a CT600 SUBMISSION_REQUEST (DSP v2.0 3.2.3)", () => {
		expect(value(root, "EnvelopeVersion")).toBe("2.0");
		expect(value(root, "Header", "MessageDetails", "Class")).toBe("HMRC-CT-CT600");
		expect(value(root, "Header", "MessageDetails", "Qualifier")).toBe("request");
		expect(value(root, "Header", "MessageDetails", "Function")).toBe("submit");
		expect(value(root, "Header", "MessageDetails", "CorrelationID")).toBe("");
		expect(value(root, "Header", "MessageDetails", "Transformation")).toBe("XML");
		expect(value(root, "Header", "MessageDetails", "GatewayTest")).toBe("1");
	});

	it("authenticates with the Gateway credentials in clear (DSP v2.0 3.2.3)", () => {
		const auth = ["Header", "SenderDetails", "IDAuthentication"];
		expect(value(root, ...auth, "SenderID")).toBe("CTUser100");
		expect(value(root, ...auth, "Authentication", "Method")).toBe("clear");
		expect(value(root, ...auth, "Authentication", "Role")).toBe("principal");
		expect(value(root, ...auth, "Authentication", "Value")).toBe("pass&word<1>");
	});

	it("routes with the UTR key, the vendor channel and the test timestamp", () => {
		const key = at(root, "GovTalkDetails", "Keys", "Key");
		expect(key?.attributes).toEqual([{ name: "Type", value: "UTR" }]);
		expect(key && textContent(key)).toBe("8596148860");
		expect(value(root, "GovTalkDetails", "ChannelRouting", "Channel", "URI")).toBe(
			"0000",
		);
		expect(
			value(root, "GovTalkDetails", "ChannelRouting", "Channel", "Product"),
		).toBe("Financica");
		expect(
			value(root, "GovTalkDetails", "ChannelRouting", "Channel", "Version"),
		).toBe("0.1.0");
		expect(value(root, "GovTalkDetails", "ChannelRouting", "Timestamp")).toBe(
			"2026-12-28T00:00:00",
		);
	});

	it("carries the IRenvelope in the Body with its IRmark filled", () => {
		const mark = value(root, "Body", "IRenvelope", "IRheader", "IRmark");
		expect(mark).toBe(computeIRmark(xml).base64);
		expect(mark).toMatch(/^[A-Za-z0-9+/]{27}=$/);
	});

	it("leaves the IRmark empty when asked", () => {
		const unsigned = buildSubmissionRequest({ ...input, irmark: false });
		expect(
			value(parseXml(unsigned).root, "Body", "IRenvelope", "IRheader", "IRmark"),
		).toBe("");
	});

	it("marks a live submission and a test-in-live one", () => {
		const live = parseXml(
			buildSubmissionRequest({ ...input, gatewayTest: false, testInLive: true }),
		).root;
		expect(value(live, "Header", "MessageDetails", "GatewayTest")).toBe("0");
		expect(value(live, "Header", "MessageDetails", "Class")).toBe(
			"HMRC-CT-CT600-TIL",
		);
	});

	it.skipIf(!hasXmllint)(
		"is valid against the GovTalk envelope and CT schemas",
		() => {
			expect(xsdErrors(xml)).toBe("");
		},
	);

	it.skipIf(!hasXmllint)("is checked by the CT schema inside the Body", () => {
		const broken = xml.replace(
			"<CompanyType>0</CompanyType>",
			"<CompanyType>X</CompanyType>",
		);
		expect(xsdErrors(broken)).toContain("CompanyType");
	});

	it.each([
		["a body that is not an IRenvelope", { body: "<Other/>" }],
		["no key", { keys: [] }],
		["a lower-case transaction ID", { transactionId: "abc" }],
		["a timestamp that is not a dateTime", { timestamp: "28/12/2026" }],
		["no vendor ID", { channel: { vendorId: "", product: "p", version: "1" } }],
		["no password", { credentials: { senderId: "u", password: "" } }],
	])("refuses %s", (_, patch) => {
		expect(() => buildSubmissionRequest({ ...input, ...patch })).toThrow(
			GovTalkInputError,
		);
	});
});

describe("poll, delete and list requests", () => {
	const correlationId = "46DCD4CC7E194088B99857931C185829";

	it("polls with the class and CorrelationID only (DSP v2.0 3.4.3)", () => {
		const root = parseXml(buildPollRequest({ correlationId })).root;
		expect(value(root, "Header", "MessageDetails", "Qualifier")).toBe("poll");
		expect(value(root, "Header", "MessageDetails", "Function")).toBe("submit");
		expect(value(root, "Header", "MessageDetails", "CorrelationID")).toBe(
			correlationId,
		);
		expect(at(root, "Header", "SenderDetails")).toBeUndefined();
	});

	it("deletes by CorrelationID (DSP v2.0 3.7.3)", () => {
		const root = parseXml(
			buildDeleteRequest({ correlationId, gatewayTest: true, testInLive: true }),
		).root;
		expect(value(root, "Header", "MessageDetails", "Class")).toBe(
			"HMRC-CT-CT600-TIL",
		);
		expect(value(root, "Header", "MessageDetails", "Function")).toBe("delete");
		expect(value(root, "Header", "MessageDetails", "GatewayTest")).toBe("1");
	});

	it("lists with credentials and a date window (DSP v2.0 3.9.3)", () => {
		const xml = buildDataRequest({
			credentials: { senderId: "u", password: "p" },
			includeIdentifiers: true,
			startDate: "27/11/2026",
			startTime: "13:00:00",
			endDate: "28/11/2026",
		});
		const root = parseXml(xml).root;
		expect(value(root, "Header", "MessageDetails", "Function")).toBe("list");
		expect(value(root, "Header", "MessageDetails", "CorrelationID")).toBe("");
		expect(value(root, "Body", "IncludeIdentifiers")).toBe("1");
		expect(value(root, "Body", "StartDate")).toBe("27/11/2026");
		expect(at(root, "Header", "MessageDetails", "GatewayTest")).toBeUndefined();
	});

	it.each([
		[
			"a malformed CorrelationID",
			() => buildPollRequest({ correlationId: "not-hex" }),
		],
		[
			"a list end date without a start date",
			() =>
				buildDataRequest({
					credentials: { senderId: "u", password: "p" },
					endDate: "01/01/2026",
				}),
		],
		[
			"a list date in ISO form",
			() =>
				buildDataRequest({
					credentials: { senderId: "u", password: "p" },
					startDate: "2026-01-01",
				}),
		],
	])("refuses %s", (_, build) => {
		expect(build).toThrow(GovTalkInputError);
	});

	it.skipIf(!hasXmllint).each([
		["poll", buildPollRequest({ correlationId })],
		["delete", buildDeleteRequest({ correlationId, gatewayTest: false })],
		[
			"list",
			buildDataRequest({
				credentials: { senderId: "u", password: "p" },
				includeIdentifiers: false,
			}),
		],
	])("%s is valid against the GovTalk envelope schema", (_, xml) => {
		expect(xsdErrors(xml)).toBe("");
	});
});
