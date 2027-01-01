# @financica/companies-house-filing

TypeScript client for the **Companies House XML Gateway** (input service), the
route by which software files a company's annual accounts as iXBRL.

- **Accounts submission.** One self-contained iXBRL instance, base64-encoded in
  a `FormSubmission` (v2.11) inside the GovTalk envelope Companies House
  publishes (`Egov_ch-v2-0.xsd`). Fields are checked against the schemas and
  the Technical Interface Specification before anything is sent; what would
  be refused is refused here, with the field named.
- **Presenter authentication as the gateway expects it.** `<SenderID>` is the
  lowercase hex MD5 of the presenter ID and `<Value>` the lowercase hex MD5 of
  the presenter authentication code, with `<Method>clear</Method>`.
- **Status polling with typed outcomes.** `accepted`, `rejected` (reject codes
  and descriptions), `pending`, `parked`, `internal-failure`.
- **Validated against the published XSDs.** The tests run every generated
  envelope through `xmllint` against the envelope schema and the body through
  its form schema.

## Install

```sh
npm install @financica/companies-house-filing
```

Requires Node >= 24 (global `fetch`, `node:crypto`).

## Usage

```ts
import {
	CompaniesHouseFilingClient,
	CompaniesHouseGatewayError,
	formatSubmissionNumber,
} from "@financica/companies-house-filing";

const gateway = new CompaniesHouseFilingClient({
	credentials: { presenterId: "...", authenticationCode: "..." },
	test: true, // <GatewayTest>1</GatewayTest>, with test presenter credentials
	emailAddress: "filings@example.co.uk",
});

const receipt = await gateway.submitAccounts({
	company: {
		number: "SC123456",
		name: "EXAMPLE LIMITED",
		authenticationCode: "A1B2C3",
	},
	packageReference: "0012", // issued by Companies House on approval; any value in test
	submissionNumber: formatSubmissionNumber(nextSequenceValue), // persisted, never reused
	dateSigned: "2026-12-20",
	ixbrl: accountsXhtml, // Uint8Array or string, starting with <?xml version="1.0"
	filename: "accounts.xhtml",
});
// receipt.receivedAt is the legal receipt time; store receipt.request and receipt.response.

const status = await gateway.waitForSubmission(receipt.submissionNumber, {
	pollIntervalSeconds: receipt.pollIntervalSeconds,
});
if (status?.status === "rejected") {
	for (const reject of status.rejections)
		console.log(reject.code, reject.description);
}
```

A refusal during the HTTPS session (authentication, a schema or iXBRL parse
failure) throws `CompaniesHouseGatewayError` with the gateway's `errors`; the
accounts are then not delivered (TIS v5.3 section 2.6). `authenticationFailed`
is true for error 502, which Companies House ties to wrong or unhashed
presenter credentials.

`rateLimited` is true for error 504 "Too many requests submitted": the
presenter sent sessions faster than the gateway takes them (TIS v5.3 sections
1.2.5 and 1.2.10 state 2 per second; the test service has answered 504 to ten
polls in ten seconds). Back off and retry later.

### Polling for outcomes

TIS v5.3 section 2.5 expects software to use the presenter-wide poll
(`getSubmissionStatus()`): it returns only completed submissions (accepted or
rejected), up to 20, and must be followed immediately by
`acknowledgeStatus()`, or the next poll repeats them. A full page of 20 means
more may be waiting: poll and acknowledge again. The company-wide poll
(`{ companyNumber }`) works the same way for one company. A submission is
reported by these polls once, so record it before acknowledging.

```ts
for (;;) {
	const { statuses } = await gateway.getSubmissionStatus();
	for (const status of statuses) record(status); // match by status.submissionNumber
	if (statuses.length > 0) await gateway.acknowledgeStatus();
	if (statuses.length < 20) break;
}
```

Nothing completed is an empty `statuses`, not an error: the gateway answers
8026 "No Documents in an accepted or rejected state" to a presenter- or
company-wide poll with nothing to report, and 8023 "No Documents Found" when
nothing matched (Appendix B). A poll by submission number still throws on
8026, since that poll also reports pending submissions and 8026 would not
mean the submission is unknown.

Polling one submission (`{ submissionNumber }`, `waitForSubmission`) returns
its current state, pending included, and needs no acknowledgement; the
`PollInterval` of the receipt is guidance for this poll only. Use it
sparingly, for a submission the presenter-wide poll has not reported for a
long time: an empty result means the gateway does not know the number (or
has dropped it, 90 days after completion).

The builders (`buildAccountsSubmission`, `buildGetSubmissionStatus`,
`buildStatusAck`) and parsers (`parseGatewayResponse`,
`parseSubmissionStatuses`) are exported for callers that bring their own
transport or keep an audit trail.

## Rules implemented, and where they come from

| Rule                                                                                                                             | Source                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `SenderID` = lowercase MD5 of the presenter ID; `Value` = lowercase MD5 of the presenter authentication code; `Method` = `clear` | TIS v5.3 sections 2.1 and 3.1; developer guidance, "Reject reason: 502 Error"                                             |
| `GatewayTest` = `1` for the test service                                                                                         | Envelope schema types it `xsd:integer`; Companies House's examples and developer guidance use `1` (TIS prose says "true") |
| `TransactionID`: up to 32 hex digits, unique, each greater than the last                                                         | `Egov_ch-v2-0.xsd`; TIS v5.3 section 2.1                                                                                  |
| `SubmissionNumber`: 6 characters, never reused by the presenter                                                                  | `FormSubmission-v2-11.xsd`; TIS v5.3 section 2.2                                                                          |
| `Class` and `FormIdentifier` `Accounts`; empty `Form`; one `Document` of category `ACCOUNTS`, content type `application/xml`     | Accounts TIS v6.3 (Introduction); `FormSubmission-v2-11.xsd`; Companies House `Accounts.xml` example                      |
| `CompanyNumber` digits only with `CompanyType` (`EW`, `SC`, `NI`, `R`, `OC`, `SO`, `NC`)                                         | `FormSubmission-v2-11.xsd` annotations                                                                                    |
| Only numbers from 0 or 1, SC, NI, R0, OC, SO, NC may file accounts by software                                                   | TIS v5.3 section 2.4.2; Accounts TIS v6.3 ("Additional preconditions")                                                    |
| Company authentication code: 6 letters or digits                                                                                 | TIS v5.3 section 3.2                                                                                                      |
| Instance starts with `<?xml version="1.0"`, nothing before it                                                                    | Accounts TIS v6.3 (Introduction)                                                                                          |
| Document at most 30,000,000 bytes                                                                                                | `FormSubmission-v2-11.xsd` (`Data` maxLength)                                                                             |
| Company name: 3 to 160 characters of the gateway's character set                                                                 | `FormSubmission-v2-11.xsd` (`nameAddressString`)                                                                          |
| Status codes `ACCEPT`, `REJECT`, `PENDING`, `PARKED`, `INTERNAL_FAILURE`; reject code, description, instance number              | `GetSubmissionStatus-v2-9.xsd`                                                                                            |
| `StatusAck` after a presenter- or company-wide poll                                                                              | TIS v5.3 section 2.5.1                                                                                                    |
| 8026 (presenter- or company-wide poll) and 8023 (any poll) are an empty status list                                              | TIS v5.3 section 2.5; Appendix B                                                                                          |
| `rateLimited`: error 504 "Too many requests submitted"                                                                           | TIS v5.3 sections 1.2.5 and 1.2.10; Appendix B                                                                            |

## Not supported (refused, not guessed)

- Package accounts (UKSEF, Welsh bilingual, LP, CIC, group packages): the
  ZIP upload of Accounts TIS v6.3 ("Zip Upload Service"). Only a single iXBRL instance is
  built.
- Register prefixes other than the ones above (overseas companies, LPs).
- Forms other than accounts, `CompanyDataRequest`, `GetDocument`, eReminders.
- The iXBRL itself is not validated here; use Companies House's test validator
  (https://test-validator.companieshouse.gov.uk/xbrl_validate) and the FRC
  taxonomy tooling.

## Testing against Companies House

The gateway URL is the same for test and live; test presenter credentials and
`test: true` select the test service, where submissions are parsed as live and
then accepted or rejected at random, and submissions with attachments stay
pending until Companies House reviews them. Test credentials are requested
from xml@companieshouse.gov.uk (or the test-account form linked from the
developer guidance). After testing, Companies House reviews the logs and
issues a package reference; a live presenter account is applied for
separately.

A bare `GET` of the gateway URL answers with a GovTalk error (`9999 No request
XML`, captured in `test/fixtures/responses/gateway-no-request.xml`); the
schema status page is public.

## Sources

- Companies House, Technical interface specifications for Companies House
  software: https://www.gov.uk/government/publications/technical-interface-specifications-for-companies-house-software
  (TIS v5.3, file `Companies_House_TIS_v5.3.odt`; Accounts TIS v6.3, 15
  December 2026, `TIS_December_2026.odt`; "Important information for software
  developers - read first").
- XML schema status and downloads: http://xmlgw.companieshouse.gov.uk/SchemaStatus
  (live at the time of writing: `FormSubmission-v2-11.xsd`,
  `GetSubmissionStatus-v2-9.xsd`, `GetStatusAck-v1-1.xsd`) and the envelope
  `http://xmlgw.companieshouse.gov.uk/v1-0/schema/Egov_ch-v2-0.xsd`.
- Message envelope notes: http://xmlgw.companieshouse.gov.uk/msgenv.html

The XSDs under `test/fixtures/xsd/` and the example replies under
`test/fixtures/responses/ch-example-*.xml` are Companies House publications,
Crown copyright, reproduced under the Open Government Licence v3.0, unchanged.
`acknowledgement.xml` is synthetic (no live acknowledgement has been captured
yet). `status-no-documents.xml` (8026) and `too-many-requests.xml` (504) carry
the error numbers and texts the test service returned on 2027-01-01 in the
recorded shape of `gateway-no-request.xml`; the full replies were not kept.
