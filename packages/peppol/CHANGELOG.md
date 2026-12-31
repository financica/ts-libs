# Changelog

## 0.16.0

### Added

- **`companyNumberFromVatNumber(vatNumber, country?)`** and **`vatNumberFromCompanyNumber(companyNumber, country)`**: the company number inside a VAT number and the VAT number a company number makes, from each profile's `companyNumberInVat` (Belgium, Norway, Sweden, Denmark and Finland both ways; France one way, its VAT key being computed).

### Changed

- **No country resolves to a removed or deprecated VAT scheme** (Peppol participant identifier schemes v9.8): IT:VAT `9906` (removed 2023-05-24), NO:VAT `9909` and EU:VAT `9912` (deprecated) join FI:VAT `0213` and SE:VAT `9955`. `getVatParticipantScheme("NO")` is null; Italy stays on IT:IVA `0211`.
- **`normalizeCompanyNumber` drops separators only where the country's company scheme has none** (`normalizeParticipantValue`), and leaves a number from a country without a company scheme as typed: a German Handelsregister number keeps its spaces.

## 0.15.0

### Added

- **`splitParticipantId`, `vatPrefixForCountry`, `hasVatPrefix`, `compactIdentifier`, `PARTICIPANT_ID_SCHEME`** (`@financica/peppol/identifiers`), and **`normalizeCompanyNumber`** (`./candidates`).
- **`companyIdentifierPrefix`** on `CountryEInvoicingProfile`. Finland's is `0037`: a Y-tunnus, or a Finnish VAT number, is now tried as its OVT code `0216:0037…`.

### Changed

- **`companyNumberInVat` is `{ offset, suffix? }`** (it was `{ start, length }`; the length is `companyNumberLength`), and the VAT core must have exactly that shape: Norway's ends in `MVA`, Sweden's in `01`. Finland gains `{ offset: 0 }`.
- **`companyNumberInVat`, `legacySchemes` and `companyIdentifierPrefix` are optional**, absent where they do not apply.
- **`lookupPeppolReachability` asks the Directory once**, about a registered answer, and returns `name` and `countryCode` on the result instead of on each probe.
- **`prefixVatNumber` adds the country's prefix unless a registered one is there**, rather than whenever the value starts with a digit: a bare Austrian core (`U12345678`) or Spanish one (`A12345678`) now gets `AT` / `ES`.

## 0.14.0

### Added

- **`listPeppolParticipantCandidates({ country, vatNumber, companyNumber })`** (`@financica/peppol/candidates`): the participant ids to try for a business, built from its country's profile: the preferred address, the company scheme (also read out of the VAT number), then the VAT scheme, legacy schemes last, each `{ scheme, value, legacy }`.
- **`listPeppolLookupCandidates(identifier, country)`**: the same for a typed identifier, which may be a participant id, a VAT number or a company number (a Belgian enterprise number is both).
- **`lookupPeppolReachability({ identifier, country })`**: probes every candidate in parallel and returns `{ answer, probes }`, the answer being the first registered probe, else the first failed one, else the first, each probe carrying `legacy` and its Directory `name` and `countryCode`.
- **`prefixVatNumber(vatNumber, country)`**: a VAT number with its country prefix (`EL` for Greece; a GST number stays bare).
- **`companyNumberInVat`** and **`legacySchemes`** on `CountryEInvoicingProfile`, and **`isLegacyPeppolScheme(scheme)`**. Belgium's `9925` is legacy: Belgium mandates the `0208` enterprise number.
- **`PEPPOL_COUNTRIES`** (`{ country, example }[]`): the countries a lookup addresses, with example identifiers. Belgium's example is now an enterprise number.

### Removed

- **`PEPPOL_COUNTRY_SCHEMES` and `getPeppolCountryScheme`.** The table called itself the scheme for a reachability lookup and gave Belgium `9925`, so a lookup trusting it reported businesses registered under `0208` as not found. Use `listPeppolLookupCandidates` for the ids to probe, `getPeppolIdentifierSchemes` for a country's schemes and `PEPPOL_COUNTRIES` for the country list.

### Changed

- **`getPeppolIdentifierSchemes` falls back to the EAS code list alone** for an unprofiled country, and `getVatParticipantScheme("IT")` is `0211` (IT:IVA, which Italian participants register) instead of the code list's `9906`.

## 0.13.0

### Added

- **Self-Billing 3.0 is a billing specification.** `PeppolBillingSpecification` gains `"peppol-bis-selfbilling-3"`, with its identifiers in `PEPPOL_BILLING_SPECIFICATIONS`, and `PEPPOL_BIS_SELFBILLING_CUSTOMIZATION_ID` is exported.

### Changed

- **`billingSpecificationOf` reads a self-billing customization or document type as `"peppol-bis-selfbilling-3"`.** It returned `null`.

## 0.12.0

### Added

- **Australia and New Zealand.** Profiles for AU (company scheme `0151`, the ABN; 5-year archival; 11-digit ABN) and NZ (company scheme `0088`, the NZBN, a GLN; 7-year archival; 13-digit NZBN), with no separate tax participant scheme for either, and both in `PEPPOL_COUNTRY_SCHEMES`. `0151` (`AU:ABN`, 11 digits) joins `PEPPOL_PARTICIPANT_SCHEMES`. `VatRegistrySource` gains `abr` and `nzbn`.
- **`taxScheme`** on `CountryEInvoicingProfile` (`"VAT" | "GST"`) and **`getCountryTaxScheme(country)`**, `VAT` for an unprofiled country.
- **PINT A-NZ identifiers** (`PINT_AUNZ_CUSTOMIZATION_ID`, `PEPPOL_PINT_BILLING_PROCESS`, `PINT_AUNZ_INVOICE_DOCUMENT_TYPE`, `PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE`) and `PEPPOL_BIS_BILLING_CUSTOMIZATION_ID`.
- **`PeppolBillingSpecification`** (`"peppol-bis-billing-3" | "pint-aunz"`), **`PEPPOL_BILLING_SPECIFICATIONS`** with each one's identifiers, and **`billingSpecificationOf(value)`**, which reads the specification a customization or document type identifier is written to.

## 0.11.0

### Added

- **France and Germany profiles.** France: reform address `0225` (FRCTC, the Annuaire address, default value the SIREN), company scheme `0002` (SIRENE), VAT `9957`, 10-year archival, 9-digit SIREN. Germany: GEBA `0246` (recommended by KoSIT's Germany Identifier v1.3, value equal to the USt-IdNr), VAT `9930`, no company scheme, 8-year archival (§ 14b UStG). Both have `peppolReachesFullMarket: false`: French Plateformes Agréées must interoperate but need not be Peppol access points, and German law prescribes no channel.
- **`preferredAddress`** on `CountryEInvoicingProfile` and `PeppolIdentifierSchemes`: `{ scheme, valueFrom: "companyNumber" | "vatNumber" } | null`, the address a country's authority designates when its scheme is neither the company nor the VAT scheme. Register it ahead of those two. Null for every other profile.

### Changed

- **`companyIdentifierScheme` and `companyNumberLength` are nullable on `CountryEInvoicingProfile`.** Germany has no register scheme on the EAS list and no single company-number format.
- France's `0002` is now read from its profile; the registry-scheme fallback table it lived in is gone, so an unprofiled country always resolves `companyIdentifierScheme: null`.

## 0.10.0

### Added

- **`parsePeppolParticipantId(input)`** reads a typed or pasted participant id (`0088:5488888007925`, whitespace dropped) or returns null, and **`peppolIdFromMetadata(metadata)`** finds one under a `peppol` / `peppol_id` / `Peppol participant ID` key of a key-value map such as Stripe metadata. Both are at `@financica/peppol/identifiers`. They let an app route to a customer reachable by no VAT number (an EU institution's GLN, say) the same way across products.

## 0.9.0

### Fixed

- **No country resolves to a VAT scheme withdrawn from the EAS code list.** Sweden's profile carried SE:VAT `9955` and Finland's FI:VAT `0213`; both are gone from the code list, and a document with an EndpointID under either fails BR-CL-25. A Swedish sender addressed as `9955:SE…` had every invoice rejected by the access point. Both profiles now have no VAT scheme (`vatIdentifierScheme: null`), `PEPPOL_COUNTRY_SCHEMES` addresses Sweden by organisationsnummer (`0007`) and Finland by OVT (`0216`), and `getVatParticipantScheme` returns null for both. The two codes stay known to `normalizeParticipantValue`, so a value already written under one still normalizes.

## 0.8.0

### Added

- **`getPeppolIdentifierSchemes` now covers every country with a `CC:VAT` EAS scheme.** After the hand-verified profiles and the EU addressing table, it falls back to the full EAS code list, so Switzerland, Serbia, Andorra and the other non-EU VAT schemes resolve instead of returning null. France's SIRENE (`0002`) is known as its registry scheme.
- **`getVatParticipantScheme(country)`** (raw `CC:VAT` code-list lookup) and **`countryFromVatNumber(vatNumber)`** (prefix → country, handling `EL` → GR and `XI` → GB) are exported from `@financica/peppol/identifiers`.

## 0.7.0

### Added

- **`normalizeParticipantValue`, `getPeppolParticipantScheme` and `PEPPOL_PARTICIPANT_SCHEMES`** (also at `@financica/peppol/identifiers`, free of Node built-ins so it can be bundled for the browser). The table records, per EAS scheme, whether the registered value structure carries separators; it is what the fix below is driven by.
- **`isDnsNotFound` is exported** so the "not registered vs transient DNS failure" distinction can be tested directly.

### Fixed

- **`buildParticipantId` no longer strips separators that are part of the registered identifier.** It used to drop every non-alphanumeric character, which is right for a Belgian enterprise number (`0208:0762.747.721` is registered as `0762747721`) and wrong for a German Leitweg-ID: `0204:991-07335-68` became `0204:9910733568`, which hashes to a different SML name, answered NXDOMAIN, and reported a validly registered customer as unreachable (same for 0246 DE:GEBA and 0225 FR:CTC). Whitespace and characters outside the identifier policy's repertoire are always dropped; `. - _ ~` only for schemes catalogued as separator-free. Uncatalogued schemes are preserved verbatim, so an unknown scheme fails safe.

## 0.6.0

### Added

- **Luxembourg profile: company scheme `0240` (CTIE matricule) / VAT scheme `9938`.** EAS 0240 is the 11-digit matricule from the Répertoire des personnes morales, whose ISO 6523 entry names e-invoicing as its purpose — not the RCS B number, which has no scheme.

### Changed

- **`CountryEInvoicingProfile.companyIdentifierScheme` is a `string` again** (reverts the 0.5.0 nullable widening): every profiled country has one. A `null` from `getPeppolIdentifierSchemes` (unprofiled country) still means "register nothing".

## 0.5.0

### Added

- **Luxembourg profile**, addressed by VAT (`9938`) alone.

### Changed

- **`companyIdentifierScheme` widened to `string | null`** for countries with no company register scheme; a profile keeps at least one addressable scheme. (Reverted in 0.6.0.)

## 0.4.0

### Added

- **`getPeppolIdentifierSchemes(country)` resolves a sender's participant schemes in one call.** The verified country profile is authoritative (company vs separate VAT scheme, and the countries that route on the company scheme alone); unprofiled countries fall back to the VAT-based addressing table; `null` for countries outside Peppol. Before this, integrations for countries without a full profile fell back to a provider default and emitted a foreign VAT under Belgium's `9925` scheme.

## 0.3.0

### Added

- **Country e-invoicing profiles** (`CountryEInvoicingProfile`: network, EAS schemes, VAT registry source, archival years, org-number length), moved here from the financica app and pinned by test to the `PEPPOL_COUNTRY_SCHEMES` addressing table so the two views cannot drift.
- **Self-Billing 3.0 and Invoice Response document-type and process identifiers**, plus the BIS Billing process id, for registration payloads.

### Changed

- Toolchain moved to bun and oxc (oxlint, oxfmt, tsdown); no change to the published API.

## 0.2.0

### Fixed

- **Participant discovery works again on the OpenPeppol SML.** Lookup used the retired EC zone with the legacy `B-<md5>` CNAME algorithm, so every registered participant came back `not_registered`. `lookupPeppolParticipant` now builds `base32(sha256(lowercase("<icd>:<id>")))` on the OpenPeppol zones, queries the `Meta:SMP` U-NAPTR record and follows its URI to the SMP.
- **Transient DNS failures are reported as `status: "error"`, not `not_registered`.** Only ENOTFOUND/ENODATA count as absent.

### Added

- **`environment: "production" | "test"` option** to look up on the SMK test zone.

### Changed

- **`buildSmpHostname` replaced by `buildSmlHostname`** (value-based, takes the zone); new `parseSmpUrlFromNaptrRegexp`.

## 0.1.0

Initial release: `lookupPeppolParticipant` (SML/SMP discovery), `lookupPeppolDirectory`, `PEPPOL_COUNTRY_SCHEMES` / `getPeppolCountryScheme`, `buildParticipantId` / `buildCanonicalParticipantId`, `parseServiceGroupDocumentTypes`, and the BIS Billing invoice and credit-note document-type constants with `classifyPeppolDocumentType`.
