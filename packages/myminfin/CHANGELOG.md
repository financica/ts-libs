# Changelog

## 0.16.0

### Changed

- **Belcotax fiches for income 2026 are written against version 9 of SPF's JSON schemas** (published 2026-12-10), so a fiche's `$s` is now `urn:f:d:2026:<fiche>:9`. Version 2, which 0.15.0 wrote, is the pre-opening draft and is no longer the published schema.

### Added

- **281.20 zones new in version 9:** `2055` and `2056` (the day the mandate started and ended, `YYYY-MM-DD`) and `2233` (gross total of the benefits in kind valued at a flat rate, which SPF require whenever zone 2099 names a flat-rate benefit or zone 4220 a percentage above zero).

## 0.15.0

### Added

- **`BelcotaxClient`** for the Belcotax-on-web 2.0 bulks API (`bulks-api-external` 1.1.1, from February 2027): `submitBulk`, `getLastValidation`, `getLastValidationFeedback` and `checkHealth`. A refused bulk throws `BelcotaxFeedbackError` with SPF's issues (line, key and fields). The root defaults to the new `belcotaxBulksUrl(environment)` (acceptance from SPF's technical documentation, production by Intervat's host pattern, unconfirmed), and `baseUrl` overrides it. The OAuth scope is `belcotax-manage-api`.
- **`serializeBelcotaxBulk`** renders the JSONL bulk for income 2026: person, organisation and contact resources, 281.50 and 281.20 fiches, and deletions, checked against SPF's JSON schemas and tested against SPF's own example lines.

## 0.14.0

### Changed

- **Purchases are reported by nature in grids 81, 82 and 83.** `purchaseBase` is replaced by three optional figures: `tradeGoodsPurchaseBase` (81, trade goods, raw materials and consumables), `servicesPurchaseBase` (82, services and miscellaneous goods) and `capitalGoodsPurchaseBase` (83). Each is clamped at zero on its own: the SPF notice (no. 175) deducts credit notes received from these grids only "as far as possible".

## 0.13.0

### Added

- **`generateIntraListingXml`** renders the intra-community listing (`IntraConsignment`, `NewICO-in_v0_9.xsd`): per-customer goods, services and triangular amounts for a month or quarter, with an optional replaced listing and per-line correcting period.

## 0.12.1

### Fixed

- **A justification is written for the rule and for its `_RULVAL` twin.** Intervat raises every probability warning twice, for the declaration and for the consignment (`W_TVA_GRID_54O_INCORRECT_VALUE` and `W_TVA_GRID_54O_INCORRECT_VALUE_RULVAL`), and rejects the return unless both carry a `Justification`. With only the first, a justified return was still refused; confirmed in acceptance, where the pair is accepted.

## 0.12.0

### Changed

- **`VatSubmissionResult` is `{ pdfReference, xmlReference }`.** That is what Intervat's `DocumentReferenceDTO` carries (confirmed against the live OpenAPI 2.0.0 spec and an acceptance submission); the `uuid` field the type promised was never part of the response, so callers that read it got `undefined`.
- **`BusinessRuleError.vatNumber` and `.sequenceNumber` are optional.** A rule about the declaration as a whole (`E_STIR_EMAIL_MANDATORY_RULVAL`, the declarant's e-mail) arrives without either.

## 0.11.0

### Changed

- **Intervat submissions are zipped.** The API answers a bare `application/xml` body with `415 Unsupported Media Type`; the current manual (14/07/2026) takes only a ZIP holding the XML. `submitVatReturn` now zips the XML (`declaration.xml`) and posts `application/zip`, with a dependency-free stored-ZIP writer.
- **The declaration URL is `declaration/{declarationType}/{ownerIdentifier}`**, the scheme SPF announced from September 2026 (the old `declaration/vat/{n}` is served until 2027-12-31). `intervatVatUrl` is replaced by `intervatDeclarationUrl(env, declarationType, ownerIdentifier)`; a VAT return is `tva`.

### Added

- `submitDeclaration(declarationType, ownerIdentifier, xml)` for every declaration Intervat takes (`tva`, `lc`, `ico`, `vr`, `prorata`, `mtn`, `special_629`, `curator`, `cds`), and `submitDeclarationArchive` for a ready-made ZIP with annexes. The `DeclarationType` union is exported.

### Removed

- `submitVatReturnFile` and `intervatVatUrl`.

## 0.10.0

### Changed

- **`searchDocuments` parses what FineAPI actually returns.** The response is a `DocumentCollection` (`items`, `total`, `lastSyncDate`) whose documents carry a localized `docType.name`, `relatedTo` owners as `{ type, identifier }`, a `metadata` list and `modifiedOn` — not the flat `type`/`title`/`publishDate` shape the client assumed, which no environment has ever produced. `DocumentMetadata` and `DocumentRelation` are replaced by `MyMinFinDocument`, `DocumentOwner`, `DocumentMetadataEntry` and `LocalizedString`; the known metadata labels are lifted into `mimeType`, `publishedOn` and `externalReference`. `DocumentSearchResult` gains `total` and `lastSyncDate`. A bare array is still accepted.
- **Every document request carries `Minfin-Ws-Correlation`.** The API declares the header required; a fresh UUID is generated per request.

### Added

- `MyMinFinApiError.retryAfterSeconds`, from the `Retry-After` header of a 429, so a caller can schedule around SPF's per-company rate limits instead of retrying blindly.
- `parseDocumentCollection` and `parseMyMinFinDocument` are exported, for callers that keep the raw JSON.

## 0.9.1

### Fixed

- **`W_TVA_GRID_59_INCORRECT_VALUE` used the wrong threshold.** Its proportional branch tested for an excess deduction of 300000 rather than 3.000,00, which SPF's 2026-07-14 revision identifies as a long-standing typo in the published rule: Intervat has always validated at 3.000,00. As written, the branch was unreachable (it sat above the rule's own absolute threshold), so a return between the two figures was submitted unjustified and rejected. Rules 2 and 4 are also restated in the revision's wording; their behaviour is unchanged.

## 0.9.0

### Added

- **Justifications for the plausibility rules Intervat rejects on.** `evaluateProbabilityWarnings(grid)` reports which of the nine `W_TVA_GRID_*` rules a grid trips, each with the grids it concerns and Intervat's own explanation in fr/nl/de/en; `findUnjustifiedWarnings` narrows that to the ones still lacking a comment. `serializeVatReturn` and `buildBelgianVatReturn` take `justifications`, emitting `<ns2:Justification Code="…">` — without which Intervat refuses a return that trips a rule — and `buildBelgianVatReturn` returns `unjustifiedWarnings` so a caller can collect explanations before submitting.

### Changed

- **`MyMinFinError` is the base class of every error the package throws.** `MyMinFinApiError` now extends it; `instanceof MyMinFinApiError` checks keep working. Raw `fetch` rejections (network failures, aborts) no longer escape: they are wrapped in `MyMinFinError` with `cause` set.
- **`MyMinFinAuth` checks the token response status before parsing the body.** A non-JSON 5xx from the token endpoint now throws `MyMinFinApiError` (message "Token request failed") instead of a `SyntaxError`.
- `MyMinFinApiError.details` aliases `problem`, matching the other HTTP clients in this repository.

### Added

- `fetch?:` on `AuthConfig` and `ClientConfig` (used by `MyMinFinAuth`, `MyMinFinClient`, `IntervatClient`), defaulting to `globalThis.fetch`.
- Optional `{ signal?: AbortSignal }` on every request method.
- `MyMinFinError` is exported.

## 0.8.0

### Added

- **`isDecemberAdvancePeriod(period)`** reports whether a VAT return period may carry the December advance (grid 91): only a December monthly or Q4 quarterly period can, and that is a rule of the return rather than of the caller's UI.

### Fixed

- **Client assertions carry an `iat` claim.** The RFC 7523 JWT set `exp` and `jti` but no issue time, so the authorization server had nothing to age the assertion against.

## 0.7.0

### Changed

- **PKCE and JWT helpers use Web Crypto instead of `node:crypto`**, so the client no longer requires a Node runtime and bundles for edge/browser targets.
- **BREAKING: `getAuthorizationUrl` is now async** (`crypto.subtle.digest` is promise-only). Await its result.

## 0.6.0

### Added

- **December advance (grid 91).** `BelgianVatReturnFigures.prepayment` lands in box 91 under the actual-figures method, and is emitted even at 0.00 since a zero grid 91 is itself a declaration.

## 0.5.0

### Added

- **Credit-note corrections and regularisation boxes.** Credit-note bases map to 48/49 (issued) and 84/85 (received), their VAT to 63/64, and miscellaneous regularisations to 61/62; all six enter the 71/72 balance.

## 0.4.0

### Added

- **Intra-community, reverse-charge, import and export figures on the Belgian grid.** New optional `BelgianVatReturnFigures` fields fill boxes 00/44/45/46/47 (sales) and 86/87/88 + 55/56/57 (reverse-charge purchases); the balance now includes self-assessed VAT.

## 0.3.0

### Added

- **`MIN_TURNOVER_THRESHOLD`** (€250) — the annual client-listing turnover rule, exported so callers filter their rows before calling `generateClientListingXml`.

## 0.2.0

### Added

- **Intervat XML generators**, pure and network-free: `serializeVatReturn`, `computeBelgianVatGrid` (bases 01/02/03, output VAT 54, purchases 82, deductible 59, balance 71/72, with warnings on unmapped scenarios), `buildBelgianVatReturn`, and `generateClientListingXml` for the annual client listing.

### Changed

- Shared HTTP helpers (`authorizedFetch`, `assertOk`) replace duplicated Bearer-header and error-parsing code across the clients.

## 0.1.0

Initial release.

- `MyMinFinAuth`: OIDC authorization-code flow with PKCE, token exchange and refresh.
- `MyMinFinClient`: document search, metadata and download.
- `IntervatClient`: VAT submission with business-rule error decoding.
- Environment-aware endpoint helpers and `MyMinFinApiError`.
