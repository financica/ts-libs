# @financica/brreg-client

Zero-dependency TypeScript client for the **Brønnøysund Register Centre's
open data API**: Norwegian entities on the Central Coordinating Register
(Enhetsregisteret) by organisation number, plus the organisation number check
digit.

Norway is outside the EU, so its companies are not in VIES; this register is
where their identity, VAT registration and insolvency status are public.

- **No account.** The open data API needs no key.
- **Struck off is an answer, not an error.** The register answers HTTP 410
  for a deleted entity; `getEntity` returns it with `deleted: true` and its
  deletion date. A number it has never known is `null`.
- **Typed and in English.** `registrertIMvaregisteret` is `vatRegistered`,
  `konkurs` is `bankrupt`, `underAvvikling` is `windingUp`; absent fields are
  absent keys, and `raw` keeps the record as returned.

## Install

```sh
npm install @financica/brreg-client
```

Requires Node ≥ 24 (uses the global `fetch`).

## Usage

```ts
import {
	BrregClient,
	isValidOrganisationNumber,
	organisationNumberToVatNumber,
} from "@financica/brreg-client";

isValidOrganisationNumber("923 609 016"); // true: the check digit matches

const brreg = new BrregClient();

const entity = await brreg.getEntity("923609016");
// → {
//   deleted: false,
//   organisationNumber: "923609016",
//   name: "EQUINOR ASA",
//   organisationForm: { code: "ASA", description: "Allmennaksjeselskap" },
//   businessAddress: { lines: ["Forusbeen 50"], postalCode: "4035",
//     city: "STAVANGER", countryCode: "NO", ... },
//   industryCodes: [{ code: "06.100", description: "Utvinning av råolje" }, ...],
//   vatRegistered: true,
//   bankrupt: false,
//   windingUp: false,
//   ...
// }

if (entity && !entity.deleted && entity.vatRegistered) {
	organisationNumberToVatNumber(entity.organisationNumber); // "NO923609016MVA"
}
```

## Errors

Everything thrown extends `BrregError`: a malformed organisation number
(before any request), or a network failure or timeout (with `cause`).
`BrregApiError` adds the HTTP `status` and the response body in `details`, for
an unexpected status and for an answer that is not the register's JSON.

## Options

```ts
new BrregClient({
	baseUrl: "https://data.brreg.no", // default
	fetch: customFetch, // e.g. to add a framework's cache
	timeoutMs: 15000, // default; 0 disables
});
```

## License

MIT
