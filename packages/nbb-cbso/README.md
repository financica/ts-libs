# @financica/nbb-cbso

Belgian annual-accounts filing for the National Bank of Belgium's Central Balance Sheet Office (Centrale des bilans / Balanscentrale).

This package builds, validates and renders the `.xbrl` instance document a filer uploads to the NBB Filing application. There is no submission API on the NBB side: the deliverable is a file. The `/ws` subpath reads the other direction: the filings the NBB has published, through its web services (see [Reading filed accounts](#reading-filed-accounts-ws)).

Belgian knowledge lives here. The generic XBRL 2.1 reading and writing lives in [`@financica/xbrl`](../xbrl), which this package builds on.

> **Status: working end to end.** A micro company filing and an abbreviated association filing build, validate and render to a `.xbrl` that round-trips through a parser. Read [Check coverage](#check-coverage) before relying on validation: the validator is sound but incomplete.

## Scope

- Taxonomy releases **NBB-CBSO-26.0.15** (fiscal years closing from 1 January 2025) and **NBB-CBSO-25.0.11** (closing in 2024). The filing application validates a deposit against the release valid for its closing date and refuses any other, so a late filing for an older year needs that year's release. Each release and model is its own module.
- The nine annual-accounts models are full, abbreviated and micro, for companies with capital (`m02`, `m01`, `m07`), companies without capital (`m82`, `m81`, `m87`) and associations and foundations (`m05`, `m04`, `m08`). Since the CSA abolished company capital, a Belgian SRL/BV files a _without capital_ model — `m87` for a micro SRL. Generated: **`m87-f`, `m04-f`, `m05-f` and `m08-f`**; the other five are a generator run away (see [Taxonomy modules](#taxonomy-modules)).
- The statutory arithmetic and logical checks published in the Moniteur belge, which are disqualifying; the complementary checks from Annex 1.2 of the filing protocol, which are not; and the social balance sheet checks from Annex 1.3.

## The input contract

The full contract is in [`src/types.ts`](src/types.ts) and is the authority; this section explains the parts that are easy to get wrong.

```typescript
import type { NbbFilingInput } from "@financica/nbb-cbso";
import m87f from "@financica/nbb-cbso/taxonomies/26.0/m87-f";

const filing: NbbFilingInput = {
	taxonomy: m87f,
	amountDecimals: 2,
	language: "fr",
	entity: {
		enterpriseNumber: "0766280697",
		name: "EXEMPLE SRL",
		legalForm: "m610",
		address: { street: "RUE HAUTE", houseNumber: "16", postalCode: "1000" },
	},
	identification: {
		exercise: { startDate: "2025-01-01", endDate: "2025-12-31" },
		previousExercise: { startDate: "2024-01-01", endDate: "2024-12-31" },
		generalMeetingDate: "2026-06-15",
		previousPeriodDataUnchanged: true,
	},
	balanceSheet: { "20/58": { current: 184964.76, previous: 150210.0 } },
	incomeStatement: { "9905": { current: 12500.0, previous: 9800.0 } },
	appropriation: { "9906": { current: 41200.0 } },
	valuationRules: "Les règles d'évaluation sont établies conformément à…",
};
```

### The taxonomy is a module you import

The model, filing part and release are not named by string: `taxonomy` takes the module for the entry point you file against, `@financica/nbb-cbso/taxonomies/<release>/<model>-<part>`. The module carries `model`, `part` and `version` itself. Each is a separate file — `m05-f` alone is close to 3 MB of datapoints and checks — and the main entry imports none of them, so a bundler ships only the models a caller imports and a caller that files for one kind of entity pays for one.

An association or foundation (`m04`, `m05`, `m08`) files only the `-f` part; the NBB publishes no `-a` or `-o` entry point for those models, so there is no module to import.

### Figures are keyed by statutory rubric code

You pass `"20/58"`, not a taxonomy element name. The NBB taxonomy is dimensional: there are only fifteen metric elements in the whole dictionary, and a figure is a metric such as `met:am1` combined with a set of explicit dimension members that identify the rubric. Resolving a rubric code to that combination is this package's job. Element names never appear in the contract.

### The balance sheet is after appropriation

The NBB model is **après répartition / na resultaatverwerking**. Pass post-appropriation figures in `balanceSheet`, and the appropriation itself in `appropriation`. A pre-appropriation trial balance is not a valid input: the result of the exercise has to be allocated first, and the two must agree — that agreement is one of the statutory checks.

### There is no prior-period _context_, only a prior-period _column_

Both the current and the preceding exercise are reported at the same instant, the closing date of the exercise being filed. Current versus prior is a dimension, not a period. So the contract carries `current` and `previous` on each rubric rather than two sets of figures, and codes written `8059P` in the model are expressed as the `previous` side of `8059` rather than as their own key.

### Amounts

EUR, as plain numbers. Negative values take a minus sign. No thousands separators. `null` means reported as nil, which is not the same as absent.

`amountDecimals` says which form the accounts take, and the law allows two (Royal Decree of 29 April 2019 implementing the Companies and Associations Code, art. 3:64 §1): euros without decimals, which is the rule, or euros with two decimals, for accounts filed as a structured file. A set of accounts is one or the other.

- **`2`, to the cent.** The books' figures go out as they are. The NBB runs its checks to the cent and rounds to whole euros itself on what it publishes (art. 3:75 §4; technical guide, §2.6), so nothing has to be rounded and every total stays the sum of its parts. This is the one to use when the figures come from a ledger.
- **`0`, whole euros.** For accounts that were drawn up in whole euros. Amounts are written without a decimal point, and one that still has cents is an error (`AR 3:64`) rather than something the package rounds: rounding a figure on its own moves it away from the total it belongs to, and the statutory checks are equalities.

An investee's equity and result (section 7.1) are quoted from its own accounts in its own currency, and are written to the cent either way.

### The social balance sheet

Section 11 of `m87` (6.4, 6.7 and 6.17 of the association models) goes in `notes` like any other annex, one rubric per column: `1001` full-time, `1002` part-time, `1003` the total, with the preceding exercise as the `previous` of `1003`. Training costs are numbered per sex (`5801` men, `5811` women). Headcounts (`1051`, `2051`) and hours (`1011`, `5802`) are whole numbers and a fraction throws; full-time equivalents (`1003`, `1053`) are rounded to one decimal. The package does not say when the section is due: a company files it from its first employee, an association from 20 FTE.

### Identification is mandatory and easily forgotten

`generalMeetingDate`, both exercise date ranges and `previousPeriodDataUnchanged` are all required by the model and are modelled explicitly for that reason. A correction names the deposit it corrects in `corrects` (its model, as the NBB lists it, and its language); the package then fills every cell the model asks of a correction (rule `oa_01.00.1_0015`), the enterprise number and closing date being the filing's own.

### People, rows and text

Sections 2.1 (`directors`), 2.2 (`accountantDeclaration`) and the non-rubric parts of 6.3, 6.4, 6.6, 7.1 and 7.2 (`disclosures`) are rows and text rather than rubric amounts. The taxonomy keys each row on typed dimensions: a person on their name, a list inside a row (mandates, missions, commitment lines, classes of rights) on a line number from 1. A name therefore identifies a row, and two holders with the same name in the same role are refused. Amounts that have a rubric (`9149` … `9220`, `9500`–`9502`, `9072`, `9076`, `9061`, `9078`) stay in `notes`.

These cells are resolved against the model's own datapoint table, so a disclosure the model does not have is refused, not filed into an undeclared cell. `disclosureCapabilities(module)` says which disclosures a model and release carry, worked out by building a fully populated probe of each through the same code: every one for `m87` (25.0 and 26.0), none for the association models, whose sections 2, 6 and 7 are laid out differently.

A refused disclosure does not throw. It lands in `validateNbbFiling(...).errors` as a `Finding` with `check: "disclosure"` and `field` set to the input path (`"directors[0].mandates[1].function"`). Investee figures in 7.1 keep their currency and sign, share counts go out in `xbrli:shares`, percentages as fractions in `xbrli:pure`, and narrative text keeps its line breaks. A 7.2 entity with no publication code produces a warning: its accounts must accompany the filing, and this package does not embed documents.

## API

```typescript
import {
	buildNbbFiling,
	validateNbbFiling,
	renderNbbFiling,
} from "@financica/nbb-cbso";
import m04f from "@financica/nbb-cbso/taxonomies/26.0/m04-f";

const filing = buildNbbFiling({ ...input, taxonomy: m04f });
const { errors, warnings, skipped } = validateNbbFiling(filing);
if (errors.length === 0) {
	const xbrl = renderNbbFiling(filing); // write this to <name>.xbrl
}
```

`buildNbbFiling` resolves each rubric code against the taxonomy, so an unknown code throws `NbbBuildError` rather than silently dropping a figure. That is also what keeps a company figure out of an association filing: `RubricCode` is a plain string, and `10/11` or `19` fed to `m04-f` fails at build time because the association model has no such rubric.

`validateNbbFiling` separates `errors` from `warnings` along the NBB's own line: statutory checks are disqualifying and land in `errors`, Annex 1.2 and social balance sheet checks are not and land in `warnings`. Each `Finding` carries the NBB's own check identifier, the rubric codes involved, and a message naming the figures that broke the rule. `skipped` lists checks that were not evaluated, which is deliberate — see below.

`renderNbbFiling` produces the instance document, following the conventions of accepted filings: one instant context per fact at the closing date, the preceding exercise as a period dimension, `decimals="INF"`, an EUR unit (plus a unit per investee currency, `shares` and `pure` where those facts occur), no segments, and none of the prohibited `linkbaseRef` / `roleRef` / `arcroleRef` / `footnoteLink` elements. Output is byte-stable across runs.

### Errors

Everything this package throws is an `NbbCbsoError`: `NbbBuildError` from `buildNbbFiling` (unknown rubric code, or one figure given two different values under two of its names) and `ExpressionError` from `evaluateExpression` (syntax outside the supported subset, or a variable without a value). Every class sets `name` to its class name; `validateNbbFiling` does not throw for a failing check — it reports it.

## Reading filed accounts (`/ws`)

`@financica/nbb-cbso/ws` is a client for the CBSO's **Authentic Data Query** web service: every filing a legal entity has deposited, and each filing's PDF, XBRL or JSON representation.

```ts
import { NbbCbsoClient } from "@financica/nbb-cbso/ws";

const nbb = new NbbCbsoClient({ subscriptionKey: process.env.NBB_CBSO_AUTHENTIC_KEY });
const [latest] = await nbb.listDeposits("0766.280.697", { year: 2024 });
const pdf = latest && (await nbb.getPdf(latest.referenceNumber));
```

- `listDeposits(enterpriseNumber, { year? })` returns `DepositReference[]`, newest exercise first. `year` is the calendar year the exercise **closes** in. The enterprise number may carry a `BE` prefix, dots or spaces, or omit the leading zero.
- `getDeposit(reference)`, `getPdf(reference)` (`Uint8Array`), `getXbrl(reference)` (the instance as deposited) and `getJson(reference)` (the NBB's rendering of an XBRL filing: rubrics, administrators, shareholders, participating interests; untyped `Record<string, unknown>`).
- **A 404 is an answer.** The service answers 404 both for an unknown enterprise and for a year without a filing, so either lists as `[]`. A representation the NBB does not hold is `null`: no XBRL or JSON for a PDF filing (model suffix `-p`, `pdfFiling: true`), no JSON before 4 April 2022, no document at all for filings before 1999.
- Any other non-2xx throws `NbbCbsoApiError` (`status`, `details` = the body); a network failure or timeout throws `NbbCbsoError` with `cause`. Every request carries a fresh `X-Request-Id`, which the service requires (it answers 500 without one) and logs for support requests.

For Daily Extracts, create a client with the Extracts subscription key. Call `listDailyDeposits("2026-10-30")` with the publication date in `YYYY-MM-DD` format. Each result contains the deposit reference, enterprise number and exercise closing date. A missing batch returns `null`.

Access is free but contractual: an order form to the NBB yields a client number, then a key per product from [developer.cbso.nbb.be](https://developer.cbso.nbb.be). A subscription covers one calendar year and is not renewed tacitly. The test environment is `https://ws.uat2.cbso.nbb.be` (`baseUrl`).

## Check coverage

The datapoint table and the check list are both generated from the taxonomy by `scripts/generate-taxonomy.ts`, which reads the table linkbases for rubric codes and the formula linkbases for the published assertions. The association models do not share the company checks — their equity identity has no capital in it and their appropriation account no dividends — so each model carries its own list:

| Module  | Datapoints | With a rubric code | Checks | Not applicable | Evaluated on the test fixture |
| ------- | ---------- | ------------------ | ------ | -------------- | ----------------------------- |
| `m87-f` | 525        | 298                | 171    | 0              | 69                            |
| `m04-f` | 462        | 311                | 179    | 0              | 71                            |
| `m05-f` | 1047       | 807                | 415    | 0              | —                             |
| `m08-f` | 414        | 276                | 160    | 0              | —                             |

_Not applicable_ are checks about a section the model does not have; no generated model has any today. Of the rest, a check is evaluated when it resolves unambiguously to one rubric per variable and the filing reports something for it; `validateNbbFiling` reports the others as `skipped` (nothing reported to check), `unresolved` (could not be pinned to its rubrics) or `notApplicable`. Where a variable is ambiguous, the taxonomy filters it loosely enough to match several rubrics and disambiguates through `implicitFiltering`; the generator applies implicit filtering and an exact-match preference, which resolves most but not all.

Skipping is deliberate. Guessing which rubric an ambiguous variable meant would invent failures on filings that are in fact correct, and a rejected filing is what this package exists to prevent.

Six of the `m87-f` checks and three of the `m04-f` ones are pinned in tests to the equations published in Appendix 2.1 of the technical guide and reproduce the published form exactly, for example `va_03.01.0_0014` → `20/58 = 20 + 21/28 + 29/58` and, for the association, `va_03.02.0_0012` → `14 = 9906 + 791 - 691`. The rest come from the same generated code path but have not been transcribed against the guide individually.

Alongside the generated checks, these are asserted directly: the balance sheet balancing (`20/58 = 10/49`, stated too loosely in the taxonomy to resolve), DAT 26 date consistency, DAT 31 decimal places, the enterprise number's modulo-97 check digits, non-empty valuation rules, and the requirement that at least one balance sheet figure be reported for the exercise.

Each model also carries completeness rules (`<model>-f-other-formula.xml`): mandatory cells, rows that must exist before their mandates, a Belgian entity's enterprise number. They are XPath over typed dimensions, which this package does not evaluate in general. The ones the input contract can break are asserted directly and reported under the NBB's own identifier (`oa_02.01.0_0017`, …): the deposit date of the last deed, a 12-month exercise, and the section 2 and 7 rules on addresses, membership numbers, enterprise numbers, legal forms, rights held and the investee's last accounts. CI checks with Arelle that they are exactly the rules the NBB reports; see [Arelle conformance](#arelle-conformance).

## Known gaps

- The software producer has no cell in the annual accounts: its section belongs to the `m101-r` module, a separate filing that is not generated.
- The e-mail address and website of section 1 are optional and not modelled.
- The company models with capital (`m01`, `m02`, `m07`), the full and abbreviated models without capital (`m81`, `m82`) and the split `-a` / `-o` parts are not generated. Nothing in the code is specific to the four that are; see [Taxonomy modules](#taxonomy-modules).
- Sections 2, 6.3–6.6 and 7 of the association models (`m04`, `m05`, `m08`) are not mapped; `disclosureCapabilities` reports them unsupported.
- Supporting documents (a 7.2 entity's accounts, the PDF forms of sections) are not embedded.
- DAT 39, duplicate filing, cannot be checked locally: it depends on what the NBB already holds.

## Filing constraints

- One annual account per file, `.xbrl` extension, 50 MB maximum.
- The entity identifier is the KBO/BCE enterprise number as ten digits, no `BE` prefix, under the scheme `http://www.fgov.be`.
- Filing is due within 30 days of approval by the general meeting, and at most 7 months after the close of the exercise.
- The fee must be paid within 6 working days of the filing reaching "ready for payment", or the filing is cancelled.

## Development

Standard scripts — see the [repository README](../../README.md#getting-started).
Package-specific: `bun run generate <taxonomy-dir> <version> <model-part>...` regenerates the taxonomy modules (see below).

### Taxonomy modules

`src/taxonomies/<release>/*.ts` and `src/generated/enumerations.ts` are generated, never edited. To add a model or take a new January release:

```bash
curl -O https://www.nbb.be/doc/ba/xbrl/taxo2026/nbb-cbso-26.0.15.zip
unzip -q nbb-cbso-26.0.15.zip -d taxo
bun run generate taxo/nbb-cbso-26.0.15 26.0.15 m87-f m04-f m05-f m08-f
```

Each `<model>-<part>` becomes `src/taxonomies/<release>/<model>-<part>.ts` (the release is the version's first two parts, `26.0`), which tsdown builds to its own entry under `dist/taxonomies/`, published through the `./taxonomies/*` export pattern — no `package.json` change per model. The generator formats what it writes, so a re-run against the same release is a no-op in git. Pass every model you want in one run or in several; each file stands alone and there is no index to keep in step.

### Arelle conformance

`test/arelle.test.ts` renders filings and validates them with [Arelle](https://arelle.org) against the NBB's taxonomy package: XBRL 2.1, XBRL Dimensions and every formula linkbase, which is what the Filing application runs on upload. It checks that the accepted fixture and a fully populated filing of each release pass, and that a filing broken once per row (`INCOMPLETE_MICRO_FILING`) draws exactly the completeness rules `validateNbbFiling` reports. The `nbb-cbso (Arelle)` workflow runs it whenever this package or `@financica/xbrl` changes. Locally:

```bash
python3 -m venv .arelle && .arelle/bin/pip install arelle-release==2.47.5
curl -O https://www.nbb.be/doc/ba/xbrl/taxo2026/nbb-cbso-26.0.15.zip
NBB_ARELLE=.arelle/bin/arelleCmdLine NBB_TAXONOMY_PACKAGE=$PWD/nbb-cbso-26.0.15.zip bun run test:arelle
```

Without those variables `bun run test` skips the suite; `test:arelle` requires them. Each run loads the full taxonomy, so expect about 90 seconds.

### Test fixture

`test/fixtures/m87-micro-example.xbrl` is a real accepted micro filing that has been anonymised by `scripts/anonymize-nbb-instance.ts`. The script replaces every identifying value while preserving the structure the fixture exists to exercise: context ids, fact ids and dimensional signatures are unchanged, dates are shifted by whole years so their relations still hold, and amounts are scaled by a single integer so the statutory arithmetic still balances exactly.

## License

MIT
