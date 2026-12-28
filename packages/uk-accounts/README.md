# @financica/uk-accounts

UK statutory annual accounts as inline XBRL (iXBRL 1.1 XHTML) on the FRC taxonomy, for a private company limited by shares:

- **FRS 105** micro-entity accounts (Companies Act 2006 s384A; micro-entity formats of SI 2008/409 Sch 1 Section C);
- **FRS 102 Section 1A** small company accounts (SI 2008/409 Sch 1 Section B: balance sheet format 1, profit and loss format 1 or 2);
- **dormant** accounts under either framework (s480 audit exemption).

One document serves Companies House (software filing) and HMRC (the CT600 accounts attachment). The package owns the layout: which lines appear, in which order, and the arithmetic between them. Filing transport (GovTalk, the CH XML gateway, the CT600) lives elsewhere.

```ts
import {
	readIxbrlFacts,
	renderAccountsIxbrl,
	validateAccounts,
} from "@financica/uk-accounts";

const findings = validateAccounts(input); // [] when it renders
const xhtml = renderAccountsIxbrl(input); // throws UkAccountsRefusedError on any error finding
const facts = readIxbrlFacts(filedXhtml, { periods: input.periods }); // UkFact[]
```

## Input

The contract is [`src/types.ts`](src/types.ts). Figures come as `UkFact`:

```ts
type UkFact = {
	concept: string; // FRC local name, e.g. "TurnoverRevenue", "Creditors"
	dimensions?: Record<string, string>; // e.g. { MaturitiesOrExpirationPeriodsDimension: "WithinOneYear" }
	period: "current" | "prior"; // instant or duration follows the concept
	value: number; // integer pence as tagged (sign applied)
};
```

Facts are monetary only. The average number of employees goes in `notes.averageNumberOfEmployees`; the entity, periods, framework, taxonomy year and the directors' statements are fields of their own. Directors are numbered `Director1`, `Director2`... in the order given.

**Statements.** Audited accounts are out of scope, so the s475(2)/(3) statements (s477 or s480 exemption, s476 members, directors' responsibilities) and the s414(3) regime statement are required flags; the package writes wording that carries every Companies House key phrase. `profitAndLossFiled: false` produces filleted accounts with the s444(5A) statement (and `AccountsType` = `FilletedAccounts`); a P&L fact is then refused. HMRC wants the accounts prepared for the members, P&L included: render a second document with `profitAndLossFiled: true` for the CT600. The ECCTA 2023 rule that small and micro companies must file a P&L is not in force: on 23 October 2026 the government paused it ([Companies House](https://www.gov.uk/government/news/companies-house-update-to-accounts-filing-from-april-2028); [ICAEW](https://www.icaew.com/technical/corporate-reporting/corporate-reporting-resources/by-all-accounts/articles/2026/accounts-filing-changes-hit-pause)).

## What is refused

Nothing is dropped or guessed. `validateAccounts` reports, with the concept, period and the law or specification it applies:

- a concept not in the chosen suite (`concept_unknown`), or not monetary;
- a dimension combination no hypercube of the concept admits, a member outside the dimension's domain, or a default member, which is never reported (`dimension_invalid`, `dimension_default_member`; XBRL Dimensions 1.0, CH accounts TIS v6.3);
- a real concept with no line or note in the layout (`concept_not_in_layout`), or a P&L item when the P&L is not delivered;
- a subtotal that does not add up (`subtotal_mismatch`, naming the total): fixed and current assets, net current assets (prepayments included, Sch 1 note 11), total assets less current liabilities, net assets, net assets = capital and reserves, reserves = total equity (a subtotal member, `OtherReservesSubtotal` for item K IV or `CapitalReserve` over its FRC domain children, counts instead of its components and must equal them), and each P&L subtotal of the format. Like XBRL Calculations 1.1, a rule binds when the total and one item are present, and an absent subtotal is derived from its own items;
- conflicting duplicates (HMRC check 3314), two tagging variants of one line, fractional pence, prior figures without a prior period, missing net assets, equity or profit (unless its own items give it as nil in both years, which SI 2008/409 Sch 1 para 5 lets the accounts omit), missing employees (s411; only a dormant company that never traded may omit it), missing accounting policies under FRS 102 1A (Sch 1 para 44), statements the directors do not make, a company number that is not eight characters.

LLPs (refused as `out_of_scope`), audited accounts, abridged accounts, group accounts, revised accounts and the detailed P&L are out of scope.

## Layout

[`src/layout.ts`](src/layout.ts) holds the statement lines (with the tagging variants filings use, such as creditors by `MaturitiesOrExpirationPeriodsDimension` or by `FinancialInstrumentCurrentNon-currentDimension`) and the note families: intangible and tangible fixed asset movements by class, fixed asset investments, stocks, debtors, creditors, provisions, reserves, operating lease commitments, commitments and contingencies, and advances to directors (s413). A micro-entity gets only the last two, as Sch 1 Part 3 allows. On its face, a micro-entity balance sheet may show fixed and current assets in the detail of format 1 (items B I to III, C I to IV), which SI 2008/409 Sch 1 para 3(1) allows for any format; the detail must add up to items B and C. A note fact may carry any member the taxonomy allows on the note's axes.

**Evidence.** Concept and dimension choices come from the FRC presentation linkbase and from what Companies House filings tag: a survey of 4,000 filings in the daily bulk file of 18 December 2026 (1,627 micro, 1,253 small, 58 dormant). The dimensional validator accepts all 41,396 monetary facts of the 1,126 filings in that file on the 2025 and 2026 suites, charity facts aside. Financica's filing score rebuilds 3,000 micro, small and dormant filings of the bulk files of 18 and 19 December 2026 from their own figures, renders them with this package and reads them back: every filing renders except 17 LLPs and one micro-entity using a format 1 profit and loss, both refused, with no figure lost against the input, and Arelle reports nothing on a random 50 of the documents.

## Taxonomies

| Suite    | Companies House                                                                                                                   | HMRC (accounting periods)                                                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FRC 2025 | accepted ([TIS v6.3](https://www.gov.uk/government/publications/technical-interface-specifications-for-companies-house-software)) | from 1 April 2015, end "to be advised" ([Taxonomies accepted by HMRC](https://www.gov.uk/government/publications/taxonomies-accepted-by-hm-revenue-and-customs/taxonomies-accepted-by-hmrc)) |
| FRC 2026 | accepted since April 2026 ([CH forum, 22 Dec 2025](https://xmlforum.companieshouse.gov.uk/t/2026-frc-taxonomies-update/1903))     | from 1 April 2015, end "to be advised"                                                                                                                                                       |
| FRC 2027 | not yet announced                                                                                                                 | not listed                                                                                                                                                                                   |

The FRC publishes the suites at [frc.org.uk](https://www.frc.org.uk/library/standards-codes-policy/accounting-and-reporting/frc-taxonomies/). Micro-entities use the FRS 102 entry point (TIS v6.3), which every document references. The 2027 suite (published 18 November 2026) will be added once both regulators accept it.

**Taxonomy data.** `src/generated/frc-<year>.ts` holds, for every item of the core, business, directors' report, countries and currencies schemas of the FRS 102 entry point, its type, period type and the hypercubes that make a context valid (closed `all` arcs inherited down the primary item's domain-member tree, member sets honouring `usable`, defaults). It is generated from the FRC package by Arelle:

```sh
<arelle-venv>/bin/python -I scripts/generate-taxonomy.py FRC-2026-Taxonomy-v1.0.0.zip 2026 > src/generated/frc-2026.ts
```

The FRC suites carry no calculation linkbase, so all arithmetic checking is the package's own.

## Document rules

`checkIxbrlDocument(xhtml)` applies, to any document, the rules that can be checked offline:

- Companies House accounts TIS v6.3 ([ODT](https://assets.publishing.service.gov.uk/media/6b2273b179d576f302ed275f/TIS_December_2026.odt)): the XML declaration first, well-formed XHTML, the mandatory current-period elements, the balance sheet statements with their key phrases (s477/s480, s476, directors, small companies regime or micro-entity provisions, and "small companies" for a trading micro-entity without a P&L);
- HMRC joint filing validation checks v4.4a ([ODT](https://assets.publishing.service.gov.uk/media/6a06d6545f39105e0848a2f6/Joint-Filing-Common-Validation-Checks-v4.4a.odt)): 3312 mandatory facts (including `DescriptionPrincipalActivities`, written as "No description of principal activity" when none is given), 3314 no inconsistent duplicates, 3316 every context identifier on `http://www.companieshouse.gov.uk/` equal to the company number;
- HMRC iXBRL style guide and CT Online XBRL technical pack 2.0: no DOCTYPE, no script or applet, CSS embedded, images only as PNG, JPEG or GIF data URIs, no external resources, no named entity beyond the five of XML, a warning near 5 MB.

The renderer writes pure ASCII (numeric character references), no images and no external resources, and uses transformation registry 2 formats (`ixt2:numdotdecimal`, `ixt2:zerodash`, `ixt2:datedaymonthyearen`).

## Validation

`test/arelle.test.ts` validates every sample against both suites with Arelle 2.47.5 offline: inline XBRL 1.1 with the XHTML schema, XBRL 2.1, Dimensions and calculations; a deliberately broken document calibrates it. CI runs it in `.github/workflows/uk-accounts-arelle.yml`. Locally:

```sh
UK_ARELLE=<venv>/bin/arelleCmdLine UK_FRC_TAXONOMIES=<dir with FRC-2025/2026 zips> bun run test:arelle
```

Golden documents in `test/fixtures/golden` are regenerated with `UPDATE_GOLDEN=1`.

Not checked offline: the Companies House test gateway and HMRC's Local Test Service and sandbox, which apply the same rules server side.

## `readIxbrlFacts`

Reads the monetary facts of any accounts iXBRL (1.0 or 1.1, transformation registries 1 to 4) as `UkFact`s for two given periods, so a rebuilt document and a filed one compare on one reading. Instants match a period's end, durations its start and end exactly; `OriginalRevisedDataDimension=Original` is read as neutral, other restatement members, typed dimensions and nil facts are skipped; a repeated fact is read once, a conflicting one throws `UkIxbrlReadError`. Sub-penny values round half away from zero.
