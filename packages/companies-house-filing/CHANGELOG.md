# Changelog

## 0.1.0

Initial release.

- `buildAccountsSubmission`: the GovTalk message that files a single iXBRL accounts instance through the Companies House XML Gateway (`FormSubmission` v2.11, envelope `Egov_ch-v2-0`), with the presenter's ID and authentication code MD5-hashed as the gateway requires and every field checked against the schemas before sending.
- `buildGetSubmissionStatus`, `buildStatusAck`: status polling for one submission, one company or the presenter, and the acknowledgement the presenter-wide poll needs.
- `parseGatewayResponse`, `parseSubmissionStatuses`: gateway replies read into receipts, transport errors and typed statuses (accepted, rejected with reject codes, pending, parked, internal failure).
- `CompaniesHouseFilingClient`: submit, poll, acknowledge and wait for a submission to leave pending.
- `parseCompanyNumber`, `formatSubmissionNumber`, `createTransactionIdGenerator`, `chMd5`.
