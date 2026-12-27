# Changelog

## 0.1.0

Initial release.

- `ViesClient.checkVatNumber`: check an EU VAT number at VIES, with the registered name and address when the member state discloses them, and VIES's consultation number when a requester is named.
- `ViesRefusalError`: VIES declining a check, with its codes and whether they are transient (a member state down or throttled) or a bad request.
- `toViesCountryCode`, `toViesNumber`, `parseViesVatNumber`, `VIES_COUNTRY_CODES`: the prefixes VIES covers (Greece as `EL`, Northern Ireland as `XI`) and VAT numbers as people write them.
