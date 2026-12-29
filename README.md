# @financica/ts-libs

TypeScript libraries for e-invoicing (UBL, Peppol, Factur-X, Stripe, Indian GST),
bank statements, Belgian and Slovenian tax filings, and accounting reference data.
The packages share one toolchain and release process; each is published to npm on
its own.

## Packages

| Package                                                                | Version | Description                                                                                                                       |
| ---------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [`@financica/anaf-client`](packages/anaf-client)                       | 0.1.1   | Romanian ANAF public taxpayer lookup by CUI (identity, address, VAT and inactivity status) and the CUI check digit                |
| [`@financica/be-biztax`](packages/be-biztax)                           | 0.4.3   | Belgian corporate income tax returns for Biztax: build, validate, render and read the be-tax XBRL instance and the `.biztax` file |
| [`@financica/be-vat-account`](packages/be-vat-account)                 | 0.3.1   | Belgian VAT current-account statement (Extrait de compte TVA) PDF parser                                                          |
| [`@financica/bnr-client`](packages/bnr-client)                         | 0.1.2   | National Bank of Romania reference exchange rates: latest publication, year files and date-range series                           |
| [`@financica/brreg-client`](packages/brreg-client)                     | 0.1.0   | Norway's Brønnøysund entity register by organisation number: identity, VAT registration, bankruptcy and struck-off status         |
| [`@financica/camt053`](packages/camt053)                               | 0.4.0   | ISO 20022 CAMT.053 (Bank-to-Customer Statement) XML parser                                                                        |
| [`@financica/coda`](packages/coda)                                     | 0.3.0   | Belgian CODA (coded statement of account) bank file parser and serializer                                                         |
| [`@financica/companies-house-filing`](packages/companies-house-filing) | 0.1.0   | Companies House XML Gateway: GovTalk envelopes, iXBRL accounts submission and submission status polling                           |
| [`@financica/ecb-client`](packages/ecb-client)                         | 0.3.0   | European Central Bank euro FX reference rates, with historical lookups and last-business-day fallback                             |
| [`@financica/edavki`](packages/edavki)                                 | 0.1.0   | Slovenian eDavki (FURS): build and serialize the DDV-O VAT return as EDP XML                                                      |
| [`@financica/facturx`](packages/facturx)                               | 0.2.1   | Factur-X / ZUGFeRD (EN 16931 CII) hybrid e-invoices: parse, generate, embed in PDF/A-3                                            |
| [`@financica/gst-einvoice-qr`](packages/gst-einvoice-qr)               | 0.2.0   | Decode, verify and reconcile the signed QR code on Indian GST e-invoices (IRP / IRN)                                              |
| [`@financica/hmrc-ct600`](packages/hmrc-ct600)                         | 0.1.0   | UK company tax return: corporation tax engine, CT600 GovTalk XML with IRmark, computations iXBRL, Transaction Engine client       |
| [`@financica/hmrc-mtd-vat`](packages/hmrc-mtd-vat)                     | 0.1.0   | HMRC VAT (MTD): OAuth, obligations, the nine-box return checked before submission, and the fraud prevention headers               |
| [`@financica/iso4217`](packages/iso4217)                               | 0.2.0   | ISO 4217 currency codes, numeric codes, minor units and entities                                                                  |
| [`@financica/myminfin`](packages/myminfin)                             | 0.16.0  | Client and document generators for the Belgian SPF Finances MyMinFin, Intervat and Belcotax APIs                                  |
| [`@financica/nace-codes`](packages/nace-codes)                         | 3.1.0   | NACE and NACEBEL economic activity classification codes                                                                           |
| [`@financica/nbb-cbso`](packages/nbb-cbso)                             | 0.15.0  | Belgian annual-accounts filing for the NBB/BNB Central Balance Sheet Office                                                       |
| [`@financica/pcmn`](packages/pcmn)                                     | 0.4.0   | Belgian PCMN class taxonomy and the statutory charts of accounts (`/charts`)                                                      |
| [`@financica/peppol`](packages/peppol)                                 | 0.14.0  | Peppol network: SML/SMP participant discovery, Directory lookups, EAS schemes                                                     |
| [`@financica/react-ubl-renderer`](packages/react-ubl-renderer)         | 0.5.1   | Render parsed UBL / Peppol BIS Billing 3.0 invoices as React or standalone HTML                                                   |
| [`@financica/scrada-client`](packages/scrada-client)                   | 0.6.0   | HTTP client for the Scrada Peppol API                                                                                             |
| [`@financica/stripe-hosted-invoices`](packages/stripe-hosted-invoices) | 0.2.0   | Read a Stripe invoice, credit note or receipt from its public hosted URL, without an API key                                      |
| [`@financica/stripe-tax-invoices`](packages/stripe-tax-invoices)       | 0.1.1   | PDF parser for Stripe's monthly tax invoice for its own fees                                                                      |
| [`@financica/stripe-ubl`](packages/stripe-ubl)                         | 6.1.1   | Convert Stripe invoices and credit notes into Peppol BIS Billing 3.0 UBL                                                          |
| [`@financica/ubl`](packages/ubl)                                       | 0.24.0  | UBL invoices: parse, build and serialize Peppol BIS Billing 3.0                                                                   |
| [`@financica/uk-accounts`](packages/uk-accounts)                       | 0.1.0   | UK annual accounts (FRS 105 micro, FRS 102 Section 1A small, dormant) as iXBRL on the FRC taxonomy, for Companies House and HMRC  |
| [`@financica/vies-client`](packages/vies-client)                       | 0.1.0   | EU VAT number check at VIES: validity, name and address, consultation numbers, transient refusals                                 |
| [`@financica/xbrl`](packages/xbrl)                                     | 0.3.0   | XBRL 2.1 instance document parser and serializer                                                                                  |

## Getting started

```sh
bun install
bun run ci      # lint, format:check, build, typecheck, test
```

Per-package work uses the same script names everywhere:

```sh
bun run --filter '@financica/ubl' test
bun run --filter '@financica/ubl' build
```

| Script                                  | Does                          |
| --------------------------------------- | ----------------------------- |
| `build`                                 | Bundle to `dist/` with tsdown |
| `clean`                                 | Remove `dist/`                |
| `typecheck`                             | `tsc --noEmit`                |
| `lint` / `lint:fix`                     | oxlint                        |
| `format` / `format:check`               | oxfmt                         |
| `test` / `test:watch` / `test:coverage` | vitest                        |
| `ci`                                    | All of the above, in order    |

Run at the repository root, `build`, `clean` and `typecheck` fan out across every
package in dependency order; `lint`, `format` and `test` run once over the whole
workspace. A package README lists only the scripts it adds beyond these.

Every package declares `engines.node >= 24`, and that is what CI runs.

Cross-package rules (error handling, absent values, types, packaging) are in
[CONVENTIONS.md](CONVENTIONS.md).

## Layout

Shared configuration lives at the root:

- `tsconfig.base.json`: every package extends it and overrides only what it must
  (`jsx`, DOM libs, extra strictness).
- `.oxlintrc.json`, `.oxfmtrc.json`: one lint and format configuration.
- `vitest.config.ts`: a project per package; a package keeps its own
  `vitest.config.ts` only where its tests need different settings.
- `oxlint`, `oxfmt`, `tsdown`, `typescript`, `vitest` and `@types/node` are root
  devDependencies. Packages declare only their own runtime and peer dependencies.

Cross-package dependencies are ordinary semver ranges (`@financica/ubl: ^0.18.1`),
not `workspace:*`: the manifest that is published is the manifest in the tree, with
no rewrite step. Bun resolves a range to the workspace copy when it matches, so a
change in `@financica/ubl` is picked up by `@financica/stripe-ubl` without a
publish, as long as the range is kept current when the dependency bumps.

Package history predates the monorepo; `git log --follow packages/<name>/src/index.ts`
reaches it.

## Releasing

A package is released by pushing a tag; the `Release` workflow publishes it
through npm trusted publishing (OIDC, provenance attached, no token):

1. Bump `version` in `package.json` and add the entry to the package's `CHANGELOG.md`.
2. Update the version in the [Packages](#packages) table above.
3. Commit and push, then tag the commit `<name>@<version>` (for example
   `nbb-cbso@0.6.0`) and push the tag. The workflow refuses a tag whose version
   differs from the package's `package.json`.

## Documentation

Each package's `README.md` is its reference: purpose, contract, API, limits and
the reasoning behind non-obvious choices. Longer reference material goes under
`packages/<name>/docs/` and is linked from that README. READMEs describe the package
as it is now; history is in `CHANGELOG.md` and git. There are no per-package agent
instruction files.

## License

MIT
