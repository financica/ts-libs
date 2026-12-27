# Changelog

## 0.1.0

Initial release.

- `BrregClient.getEntity`: an entity on Norway's Central Coordinating Register by organisation number: name, legal form, business and postal addresses, industry codes, VAT and Business Register registration, bankruptcy, winding-up and compulsory dissolution. A struck-off entity (the register's HTTP 410) reads as deleted, and an unknown number as `null`.
- `isValidOrganisationNumber`, `normalizeOrganisationNumber`, `organisationNumberToVatNumber`: the organisation number and its check digit.
- `parseBrregEntity`, `parseBrregDeletedEntity`: read a stored answer.
