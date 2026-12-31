# @financica/peppol

Peppol network toolkit for TypeScript. Provider-free participant discovery
and reference data: check whether a company is reachable on the Peppol network,
read the document types it accepts, enrich it from the public Peppol Directory,
and resolve the right electronic address scheme (EAS) per country.

No API keys, no access point, no per-call cost — it talks to the public Peppol
SML, SMP, and Directory directly.

```bash
npm install @financica/peppol
```

## Participant reachability (SML → SMP)

Resolve a participant's SML `NAPTR` record to its SMP, then read the SMP's
`ServiceGroup` to confirm registration and list the document types it can
receive. **Node only** (uses `node:crypto` for the SML hash and `node:dns` for
the NAPTR lookup).

```ts
import { lookupPeppolParticipant } from "@financica/peppol";

const result = await lookupPeppolParticipant({ scheme: "9925", value: "BE0123456789" });
// → { status: "registered", participantId: "9925:BE0123456789", documentTypes: ["invoice", "credit-note"] }
//   { status: "not_registered", participantId }
//   { status: "error", participantId, message }

// Pass `environment: "test"` to query the test SMK instead of production.
```

This targets the OpenPeppol-operated SML (`…sml.prod.tech.peppol.org`) via
NAPTR discovery. A DNS name that
doesn't exist (or carries no NAPTR) means the participant is not registered;
any other DNS/transport failure returns `status: "error"` so callers can
distinguish "absent" from "couldn't check".

## Directory enrichment

The public Peppol Directory carries business-card data for participants who
opted in. Best-effort only (not a source of truth for reachability):

```ts
import { buildCanonicalParticipantId, lookupPeppolDirectory } from "@financica/peppol";

const entry = await lookupPeppolDirectory(
	buildCanonicalParticipantId("9925", "BE0123456789"),
);
// → { name: "ACME NV", countryCode: "BE" } | null
```

## Participant identifier normalization

Users type identifiers the way they are printed. Normalization has to be
scheme-aware, because the SML name is `base32(sha256(lowercase(id)))` — every
character added or removed addresses a _different_ participant:

```ts
import { normalizeParticipantValue } from "@financica/peppol/identifiers";

normalizeParticipantValue("0208", "0762.747.721"); // → "0762747721"
normalizeParticipantValue("0204", "991-07335-68"); // → "991-07335-68"
```

Whitespace and characters outside the policy repertoire (`A-Za-z0-9.-_~`) always
go. The separators `-` `.` `_` `~` are dropped only for schemes whose registered
structure has none — the Belgian enterprise number, GLN, the VAT schemes and
friends. A German Leitweg-ID (`0204`), a GEBA (`0246`), and any scheme not in
`PEPPOL_PARTICIPANT_SCHEMES` keep their value verbatim, so a scheme added to the
code list next year fails safe.

## Participant candidates and reachability

Which participant ids to try for a business comes from its country's profile:
the preferred address, then the company scheme (from the company number, or
read out of the VAT number where the profile places it), then the VAT scheme,
with legacy schemes last. A Belgian business is tried under `0208` (the
enterprise number, Belgium's default address) before `9925` (VAT, voluntary,
`legacy: true`).

```ts
import {
	companyNumberFromVatNumber,
	listPeppolLookupCandidates,
	listPeppolParticipantCandidates,
	prefixVatNumber,
	vatNumberFromCompanyNumber,
} from "@financica/peppol/candidates";

listPeppolParticipantCandidates({ vatNumber: "BE0206582284" });
// → [{ scheme: "0208", value: "0206582284", legacy: false },
//    { scheme: "9925", value: "BE0206582284", legacy: true }]
listPeppolParticipantCandidates({ vatNumber: "FR40303265045" });
// → 0225:303265045, 0002:303265045, 9957:FR40303265045
listPeppolLookupCandidates("0206582284", "BE"); // a typed identifier: same two
prefixVatNumber("0206582284", "BE"); // → "BE0206582284" (Greece: "EL…")
companyNumberFromVatNumber("SE556677889901"); // → "5566778899"
vatNumberFromCompanyNumber("932122995", "NO"); // → "NO932122995MVA"
```

`listPeppolLookupCandidates` reads what a user types: a participant id
(`0208:…`, optionally `iso6523-actorid-upis::`-prefixed) as-is, otherwise the
number as a VAT number and, at the country's company-number length, as a
company number. `lookupPeppolReachability` (main entry, Node-only) probes
every candidate in parallel and answers with the first registered one, else
the first failed one, else the first, with each probe's own status; the
Directory is asked only about a registered answer:

```ts
import { lookupPeppolReachability } from "@financica/peppol";

const reachability = await lookupPeppolReachability({
	identifier: "0206582284",
	country: "BE",
});
// reachability?.answer: { status, participantId, legacy, … }
// reachability?.probes: one entry per candidate, in priority order
// reachability?.name, .countryCode: the Directory's label for a registered answer
```

## Countries

```ts
import { PEPPOL_COUNTRIES } from "@financica/peppol/schemes";
// → [{ country: "AT", example: "ATU12345678" }, …]
```

The countries a lookup addresses, each with an example identifier for a
picker and an input placeholder.

`@financica/peppol/schemes`, `@financica/peppol/document-types`,
`@financica/peppol/countries`, `@financica/peppol/identifiers` and
`@financica/peppol/candidates` are free of Node built-ins, so they are safe to
import in a browser bundle (e.g. to build a country dropdown or label document
types). The main entry pulls in the Node-only lookups.

## Country e-invoicing profiles

Provider-neutral per-country facts for building an e-invoicing
integration: the legal delivery network, the company and (separate, when one
exists) VAT participant EAS schemes, where the VAT/registration number is
validated (VIES, BRREG, the ABR or the NZBN register), the tax scheme its
invoices state (`VAT`, or `GST` in Australia and New Zealand), statutory
archival years, and the org-number length to gate onboarding inputs on.

Profiled: AU, BE, DK, FI, FR, DE, LU, NL, NO, NZ, SE. Australia addresses a
business by its ABN (`0151`) and New Zealand by its NZBN (`0088`, the NZBN is a
GLN); neither has a separate tax participant scheme. `getCountryTaxScheme`
reads the tax scheme, `VAT` for any unprofiled country. France and Germany also carry a
`preferredAddress`, the address their authority designates, whose scheme is
neither the company nor the VAT scheme but whose value is one of those numbers:
France's reform address `0225` holds the SIREN, Germany's GEBA `0246` the
USt-IdNr (KoSIT, Germany Identifier v1.3). Register it ahead of the other two.
Germany has no company scheme and no single company-number length (`null`).

```ts
import { getCountryEInvoicingProfile } from "@financica/peppol/countries";

getCountryEInvoicingProfile("NO");
// → { network: "peppol", companyIdentifierScheme: "0192", vatIdentifierScheme: null, … }
```

Where a profile's VAT number contains the company number, `companyNumberInVat`
places it (`{ offset, suffix }` on the VAT core: Belgium `{ offset: 0 }`, Sweden
`{ offset: 0, suffix: "01" }`, France `{ offset: 2 }`); `companyIdentifierPrefix`
is what the company scheme's value puts in front (Finland's OVT: `0037`); and
`legacySchemes` are looked up but never registered (Belgium: `9925`).
`isLegacyPeppolScheme` asks across all profiles. All three are absent when
they do not apply.

`@financica/peppol/identifiers` also has the shared building blocks:
`splitParticipantId` (`scheme:value`, with or without `iso6523-actorid-upis::`),
`vatPrefixForCountry` (`GR` → `EL`), `hasVatPrefix` (an Austrian core `U1234…`
has none) and `compactIdentifier`.

To resolve the participant identifier schemes for any Peppol country, using the
profile when there is one and falling back to the country's VAT scheme on the
EAS code list otherwise, use `getPeppolIdentifierSchemes`:

```ts
import { getPeppolIdentifierSchemes } from "@financica/peppol/countries";

getPeppolIdentifierSchemes("BE"); // profiled → { companyIdentifierScheme: "0208", vatIdentifierScheme: "9925", preferredAddress: null }
getPeppolIdentifierSchemes("DE"); // profiled → { companyIdentifierScheme: null, vatIdentifierScheme: "9930", preferredAddress: { scheme: "0246", valueFrom: "vatNumber" } }
getPeppolIdentifierSchemes("AT"); // unprofiled → { companyIdentifierScheme: null, vatIdentifierScheme: "9914", preferredAddress: null }
getPeppolIdentifierSchemes("CA"); // outside Peppol → null
```

This is what keeps an unprofiled sender's VAT id addressed under its own
country scheme instead of a provider's Belgian default.

Either scheme can be null. Null means register nothing under that scheme;
substituting a default would publish an identifier under another country's
scheme. Norway and Denmark have no separate VAT scheme; Germany and every
unprofiled country have no known company scheme.

## Document type classification

```ts
import { classifyPeppolDocumentType } from "@financica/peppol/document-types";

classifyPeppolDocumentType(rawBusdoxId); // → "invoice" | "credit-note" | "order" | … | "other"
```

`document-types` also exports the canonical BIS Billing 3.0, Self-Billing 3.0,
PINT A-NZ and Invoice Response document type and process identifiers for
registration payloads.

## Billing specifications

An invoice is written to one billing specification: Peppol BIS Billing 3.0 in
Europe, PINT A-NZ in Australia and New Zealand, Peppol BIS Self-Billing 3.0
for a document the buyer issues in the seller's name. `PEPPOL_BILLING_SPECIFICATIONS`
holds each one's customization, profile and document type identifiers, and
`billingSpecificationOf` reads which one a customization or an advertised
document type is, so a sender can pick the one a receiver accepts:

```ts
import { billingSpecificationOf } from "@financica/peppol/document-types";

billingSpecificationOf(advertisedDocumentType); // → "peppol-bis-billing-3" | "pint-aunz" | "peppol-bis-selfbilling-3" | null
```

## License

MIT
