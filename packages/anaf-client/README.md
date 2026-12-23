# @financica/anaf-client

Zero-dependency TypeScript client for **ANAF's public taxpayer service**, the
Romanian tax authority's free lookup of a company by its CUI, plus the CUI
check digit.

- **No account.** The service (`PlatitorTvaRest`, version 9) needs no key.
- **As of a day.** Ask what the register said on any date: who the taxpayer
  is, its registered office and fiscal domicile, its trade register number
  and CAEN code, and whether it was registered for VAT, on VAT on cash
  receipts, inactive, or in split payment.
- **Typed and cleaned.** Empty strings become absent keys, dates are ISO, a
  Bucharest postcode gets its leading zero back, and `raw` keeps the record
  as returned.

## Install

```sh
npm install @financica/anaf-client
```

Requires Node ≥ 24 (uses the global `fetch`).

## Usage

```ts
import { AnafClient, isValidCui } from "@financica/anaf-client";

isValidCui("RO 14399840"); // true: the check digit matches

const anaf = new AnafClient();

const company = await anaf.lookupTaxpayer("14399840");
// → {
//   cui: "14399840",
//   asOf: "2026-12-23",
//   name: "DANTE INTERNATIONAL SA",
//   tradeRegisterNumber: "J2002000372404",
//   caenCode: "4754",
//   struckOff: false,
//   vat: { registered: true, periods: [{ from: "2002-02-01" }] },
//   registeredOffice: { street: "Şos. Virtuţii", number: "148",
//     place: "Bucureşti, Sector 6", postalCode: "060787", ... },
//   ...
// }
// `null` when the register does not know the CUI.

// Up to 100 at once, as of a past day.
const { found, notFound } = await anaf.lookupTaxpayers(
	["160796", "14399840"],
	"2025-06-30",
);
```

ANAF allows one request a second. The client does not pace requests: batch
through `lookupTaxpayers` and space the calls.

A company registered for VAT trades under `RO` + CUI; one that is not uses
the bare digits. `cuiToVatNumber` builds the former, so check
`vat.registered` before using it.

## What the service does not say

- It searches by CUI only, not by name.
- It says nothing about insolvency.
- `struckOff` is read from the registration state's wording ("RADIERE"); an
  inactive taxpayer (`inactivity.inactive`) still exists.

## Errors

Everything thrown extends `AnafError`: a malformed CUI or date (before any
request), a network failure or timeout (with `cause`). `AnafApiError` adds
the HTTP `status` and the response body in `details`, for a non-2xx answer
and for a 2xx answer that is not the service's JSON.

## Options

```ts
new AnafClient({
	baseUrl: "https://webservicesp.anaf.ro", // default
	fetch, // custom fetch, e.g. to add a response cache
	timeoutMs: 15000, // 0 disables the timeout
});
```

## License

MIT
