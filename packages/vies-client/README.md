# @financica/vies-client

Zero-dependency TypeScript client for **VIES**, the European Commission's
check of EU VAT numbers: is a number registered for intra-EU trade, and under
which name and address.

- **No account.** The VIES REST API needs no key.
- **Refusals that say what they are.** VIES relays each check to the member
  state, and declines with a code when it cannot ask it, often with a 200.
  `ViesRefusalError.transient` tells a state that is down or throttled
  (`MS_UNAVAILABLE`, `MS_MAX_CONCURRENT_REQ`) from a bad request
  (`INVALID_INPUT`).
- **Numbers as people write them.** Separators and a repeated prefix are
  dropped, and Greece's ISO code `GR` is sent as `EL`, the prefix VIES
  expects (it refuses `GR`).
- **Proof of the check.** Name a requester and VIES returns a consultation
  number.

## Install

```sh
npm install @financica/vies-client
```

Requires Node ≥ 24 (uses the global `fetch`).

## Usage

```ts
import { ViesClient, ViesRefusalError } from "@financica/vies-client";

const vies = new ViesClient();

const check = await vies.checkVatNumber("BE", "0417.497.106");
// → {
//   countryCode: "BE",
//   vatNumber: "0417497106",
//   valid: true,
//   requestDate: "2026-12-27T04:00:00.635Z",
//   name: "NV Anheuser-Busch InBev",
//   address: "Grote Markt 1\n1000 Brussel",
//   raw: { ... },
// }

// With a consultation number, as proof for an audit.
const proven = await vies.checkVatNumber("FR", "40303265045", {
	requester: "BE0123456789",
});
proven.requestIdentifier; // "WAPI..."

try {
	await vies.checkVatNumber("FR", "40303265045");
} catch (error) {
	if (error instanceof ViesRefusalError && error.transient) {
		// France is down or throttled: try again later.
	}
}
```

`parseViesVatNumber("gr094014201")` splits a full VAT number into
`{ countryCode: "EL", number: "094014201" }`, or `null` when VIES does not
cover the prefix. `VIES_COUNTRY_CODES` lists the prefixes it covers: the 27
member states and `XI` (Northern Ireland).

## What VIES does not say

- A name and address only when the member state discloses them; Germany and
  Spain, among others, do not. A withheld field is absent, never `"---"`.
- `name` is exactly what the state returned. For a sole trader that is the
  person's own name ("Dupont, Jean"), so it is not split into a legal form;
  VIES has no legal-form field.
- `valid` means registered for intra-EU transactions. A company can hold a
  domestic VAT number that VIES reports as not valid.

## Errors

Everything thrown extends `ViesError`: a country VIES does not cover, an
empty number or a malformed requester (before any request), or a network
failure or timeout (with `cause`). `ViesApiError` adds the HTTP `status` and
the response body in `details`. `ViesRefusalError extends ViesApiError` adds
the refusal `codes` and `transient`.

## Options

```ts
new ViesClient({
	baseUrl: "https://ec.europa.eu/taxation_customs/vies/rest-api", // default
	fetch: customFetch, // e.g. to add a framework's cache
	timeoutMs: 15000, // default; 0 disables
});
```

## License

MIT
