# Changelog

## 0.2.0

- `getSubmissionStatus()` returns an empty `statuses` list when the gateway answers 8026 "No Documents in an accepted or rejected state" to a presenter- or company-wide poll, or 8023 "No Documents Found" to any poll (TIS v5.3 section 2.5, Appendix B). It threw `CompaniesHouseGatewayError` before. 8026 on a poll by submission number still throws.
- `CompaniesHouseGatewayError.rateLimited`: true for error 504 "Too many requests submitted" (TIS v5.3 sections 1.2.5 and 1.2.10, Appendix B).
- README: the presenter-wide poll and acknowledgement loop TIS v5.3 expects, with the single-submission poll as the exception.

## 0.1.0

Initial release.

- `buildAccountsSubmission`: the GovTalk message that files a single iXBRL accounts instance through the Companies House XML Gateway (`FormSubmission` v2.11, envelope `Egov_ch-v2-0`), with the presenter's ID and authentication code MD5-hashed as the gateway requires and every field checked against the schemas before sending.
- `buildGetSubmissionStatus`, `buildStatusAck`: status polling for one submission, one company or the presenter, and the acknowledgement the presenter-wide poll needs.
- `parseGatewayResponse`, `parseSubmissionStatuses`: gateway replies read into receipts, transport errors and typed statuses (accepted, rejected with reject codes, pending, parked, internal failure).
- `CompaniesHouseFilingClient`: submit, poll, acknowledge and wait for a submission to leave pending.
- `parseCompanyNumber`, `formatSubmissionNumber`, `createTransactionIdGenerator`, `chMd5`.
