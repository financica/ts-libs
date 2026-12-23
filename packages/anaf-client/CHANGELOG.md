# Changelog

## 0.1.0

Initial release.

- `AnafClient`: look up to 100 taxpayers up by CUI at ANAF's public taxpayer service (`PlatitorTvaRest` v9), as of a day: identity, registered office and fiscal domicile, and VAT, VAT-on-cash, inactivity, split-payment and e-Factura register status.
- `isValidCui`, `normalizeCui`, `cuiToVatNumber`, `cuiFromVatNumber`: the CUI and its check digit.
- `parseAnafTaxpayer`: read one record of a stored answer.
