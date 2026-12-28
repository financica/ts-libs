# @financica/hmrc-ct600

The UK company tax return (CT600) for HMRC:

- a deterministic **corporation tax computation engine** (integer pence, no
  I/O) that traces every figure to the statute or HMRC manual it rests on and
  fills the CT600 boxes;
- the **CT600 `IRenvelope`** on the CT600 V3 (2026) schema, RIM artefacts
  v1.994, with the accounts and computations iXBRL attached;
- the **tax computations iXBRL** on HMRC's CT computational taxonomy;
- the **GovTalk envelope**, the **IRmark**, and a **Transaction Engine client**
  (submit, poll, delete, list).

Anything the engine does not model is **refused with a reason**, never
estimated.

## Install

```bash
npm install @financica/hmrc-ct600
```

## Usage

```ts
import {
	buildCt600IRenvelope,
	buildSubmissionRequest,
	computeCorporationTax,
	renderComputationsIxbrl,
	TransactionEngineClient,
} from "@financica/hmrc-ct600";

const input = {
	period: { start: "2025-04-01", end: "2026-03-31" },
	accountingProfitBeforeTax: 180_000_00, // pence
	addBacks: [{ kind: "depreciation", amount: 12_000_00 }],
	capitalAllowances: {
		mainPoolBroughtForward: 20_000_00,
		additions: [
			{
				id: "press",
				kind: "plant-and-machinery",
				date: "2025-06-01",
				cost: 40_000_00,
				newAndUnused: true,
			},
		],
	},
	losses: { broughtForwardPost2017: 30_000_00 },
	associatedCompanies: 0,
} as const;

const result = computeCorporationTax(input);
if (result.status === "refused")
	throw new Error(result.refusals.map((r) => r.code).join());

const company = {
	name: "Example Trading Limited",
	utr: "8596148860",
	registrationNumber: "01234567",
};
const body = buildCt600IRenvelope({
	computation: result,
	company,
	declaration: { name: "A Director", status: "Director" },
	accounts: { document: accountsIxbrl, filename: "accounts.html" }, // from the accounts package
	computations: {
		document: renderComputationsIxbrl(input, result, company),
		filename: "computations.html",
	},
});
const message = buildSubmissionRequest({
	body,
	gatewayTest: true, // External Test Service
	credentials: { senderId: "...", password: "..." }, // Government Gateway
	keys: [{ type: "UTR", value: company.utr }],
	channel: { vendorId: "....", product: "Financica", version: "1.0" },
}); // IRmark computed and inserted
const reply = await new TransactionEngineClient({ endpoint: "test" }).submitAndPoll(
	message,
);
```

`computePeriodOfAccount` takes a period of account longer than 12 months,
splits it into accounting periods (CTA 2009 s10(1)(a)), time-apportions the
profit and each adjustment (CTA 2009 s52(3), CTA 2010 s1172), keeps capital
allowances per accounting period (CAA 2001 s6) and carries pools and losses
from one period into the next.

`computeCorporationTax` returns `{ status: "computed", ... }` or
`{ status: "refused", refusals }`: a refusal is an outcome, not an error
(CONVENTIONS.md, result unions). Malformed input (not a date, a fractional
amount) throws `Ct600InputError`.

## What the engine computes

| Area                   | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Sources                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Rates                  | FY2022 19% (only for a period starting in FY2022 and ending after 31 March 2023); FY2023 to FY2027 main rate 25%, small profits rate 19%, limits GBP 50,000 / 250,000, fraction 3/200                                                                                                                                                                                                                                                                                                            | CTA 2010 s18A-s18N; FA 2021 s5-s7 Sch 1; F(No.2)A 2023 s5-6; F(No.2)A 2024 s12-13; FA 2025 s13-14; FA 2026 s11-12; CTM03910 |
| Marginal relief        | F x (U - A) x N/A per financial year part; limits divided by 1 + associated companies and reduced by days (365, or 366 for a 366-day period; days in the financial year when the limits change); box 335 split half-up                                                                                                                                                                                                                                                                           | CTA 2010 s18B, s18D, s18E, s18L; CTM03925-CTM03958; CT600 Appendix B (MRR validation) v9.0a; rules 9198, 9204               |
| Adjustments            | Typed add-backs (depreciation, amortisation, loss on disposal, client entertaining, fines and penalties, political donations, charitable donations, capital expenditure expensed, non-trade expenses) and deductions (profit on disposal, non-taxable income, interest receivable, property income)                                                                                                                                                                                              | CTA 2009 s53, s54, s1298; BIM35030, BIM42515, BIM45020, BIM47405                                                            |
| AIA                    | GBP 1m, apportioned daily (D = 366 for a 366-day period) or monthly for whole calendar months, the higher; rounded up to the pound; allocated to the expenditure that would otherwise get least relief (special rate without an FYA, main pool plant, short-life assets, then 50% FYA expenditure)                                                                                                                                                                                               | CAA 2001 s38A, s38B, s51A; CA22360, CA23084, CA23085; CT600 Appendix C v4.2a                                                |
| First-year allowances  | Full expensing 100% and special rate 50% (new and unused, from 1 April 2023, not cars, not leasing); the unrelieved 50% pooled next period; disposals: relevant proportion of disposal value as a balancing charge; zero-emission car 100% FYA to 31 March 2027; the 40% main rate FYA is never claimed (below)                                                                                                                                                                                  | CAA 2001 s45S, s45D, s45U, s46, s52A, s59A, s59B; FA 2026 s29, s30; CA23174AB-AE, CA23195A, CA23230                         |
| Pools                  | Main rate 18%, 14% for periods beginning on or after 1 April 2026, hybrid rate rounded up to 2 decimal places for a straddling period; special rate 6%; short periods by days / 365; small pools GBP 1,000; balancing charges; short-life asset pools after the AIA or full expensing (a pool the AIA covered starts at nil and lives until disposal), balancing allowance or charge on disposal, moved to the main pool after the eight-year cut-off (four for expenditure before 1 April 2011) | CAA 2001 s56, s56A, s58(4A), s58(5), s104D, s104AA, s83-s86; FA 2026 s28; CA23220-CA23230, CA23610-CA23660                  |
| Losses                 | s45 (pre-April 2017, trade profits), s45A (post-April 2017, total profits, claim leaving room for donations), s37(3)(a) current year, s37(3)(b) 12-month carry-back (amount reported for the earlier return), later loss carried back (boxes 275, 280); deductions allowance GBP 5m, reduced for short periods, 50% restriction                                                                                                                                                                  | CTA 2010 s37, s45, s45A, s189, s269ZB, s269ZD, s269ZW; CTM04505-CTM04550, CTM05010, CTM05130, CTM05260                      |
| Non-trading income     | Interest (box 170), UK property business profit (box 190), qualifying charitable donations (box 305)                                                                                                                                                                                                                                                                                                                                                                                             | CTA 2009 s299, s209; CTA 2010 s189                                                                                          |
| Loans to participators | 33.75% (loans from 6 April 2022), 35.75% (from 6 April 2026), filed at 33.75% until HMRC's service accepts 35.75% (below); relief for repayment within nine months; later repayments when the relief is due; 30-day rule matching                                                                                                                                                                                                                                                                | CTA 2010 s455, s458, s464ZA; FA 2026 s4; CTM61505, CTM61610, CTM61630                                                       |
| Payment                | Due nine months and one day after the period; filing 12 months after the period of account; large and very large companies flagged (boxes 630, 631)                                                                                                                                                                                                                                                                                                                                              | TMA 1970 s59D; FA 1998 Sch 18 para 14; SI 1998/3175 reg 3                                                                   |

Whole pounds: the CT600 profit boxes have no pence. Every figure entering
the profits chain is rounded down to the pound (profits because HMRC accepts
whole pounds, reliefs because a claim may always be for less than the
maximum); tax boxes carry pence. No HMRC primary source states the direction
of rounding for profits; this is a choice, documented here.

## Refused

The engine refuses, with a `RefusalCode` and the legislation it would need:

- groups and group relief, group relief for carried-forward losses, consortium relief;
- research and development relief (merged scheme, ERIS), patent box, creative industries reliefs;
- controlled foreign companies, transfer pricing adjustments, overseas permanent establishments, double tax relief;
- charities, investment companies' management expenses, close investment-holding companies;
- ring fence trades, bank levy and surcharge, residential property developer tax, tonnage tax, Northern Ireland rate;
- loan relationships beyond simple interest receivable (no non-trade deficits), intangible fixed assets beyond a straight amortisation add-back, chargeable gains;
- UK property business losses, trades that ceased in the period, non-UK resident companies;
- structures and buildings allowance and any capital allowance other than those above; plant for leasing (excluded from full expensing and the 50% allowance, and from 1 January 2026 possibly within the 40% FYA, depending on the lessees' use: CAA 2001 s46(4A), s45U, s46(4B); CA23195B); cars without a CO2 figure; a short-life asset election on a car or special rate expenditure (ruled out by CAA 2001 s84; CA23620);
- accounting periods longer than 12 months (use `computePeriodOfAccount`), periods ending before 1 April 2023, periods reaching a financial year whose charge is not enacted (FY2028 on);
- the loss restriction when it bites on both the trade and total profits streams, or alongside qualifying donations;
- loans to participators when replacement arrangements exist (s464ZA(3));
- the quarterly instalment schedule of a large or very large company: boxes 630/631 are set and `payment.instalmentRefusal` says that `normalDueDate` is not when this company pays.

**The 35.75% s455 rate and HMRC's service.** HMRC's Corporation Tax online
service and its business rules (RIM artefacts v1.994, rules SA014.0, SA043.0,
SA076.0) accept only 33.75% for any period starting on or after 6 April 2022,
so a return carrying 35.75% is rejected. HMRC's published workaround is to
file at 33.75% and amend the return after the service is updated on 6 April
2027 ("Changes and issues affecting the Corporation Tax online service",
gov.uk). Until `loansToParticipators.returnDate` is on or after that date (or
when it is absent), the CT600A and box 480 carry the tax at 33.75% and
`loansToParticipators.legalRate` holds the figures at the rate in law, for
the amendment and for paying what is actually due.

**The 40% main rate first-year allowance.** CAA 2001 s45U (inserted by
FA 2026 s29) gives 40% on main rate plant and machinery bought unused from
1 January 2026, cars excluded (CA23195A). Its conditions are full
expensing's (s45S) without the company condition and with the leasing
exclusion lifted for plant leased for use within the UK charge to tax
(s46(4B); CA23195B): it was made for unincorporated businesses and lessors
(policy paper "Capital allowances: new first-year allowance and reducing
main rate writing down allowances", 26 November 2025). For a company's own
plant every pound that qualifies for 40% qualifies for full expensing at
100%, so the engine claims full expensing; a company that prefers 40% (to
keep its disposals under the normal pool rules, CA23195F, rather than s59A)
is making an election the engine does not make for it. Plant for leasing is
refused. HMRC's service reports the allowance in boxes 725 / 750 and 760
until April 2027 ("Changes and issues affecting the Corporation Tax online
service"); RIM artefacts v1.995 add boxes 696 and 739
(`FortyPercentFirstYearAllowance`). The ct-comp taxonomy (CT2024, CT2025)
has no concept for it.

**Short-life assets in the return.** The AIA on a short-life asset is in
box 690 and, with the asset pools' allowances, in box 725 "other
allowances": the CT600 Guide puts AIA in the pool box of the expenditure it
relieved (695, 705) and a short-life asset is in neither pool. The
computations tag it as `ShortLifeAssetsAnnualInvestmentAllowance`, inside
`ShortLifeAssetsTotalAllowances`. A full-expensing claim on a short-life
asset leaves nothing to pool (CAA 2001 s58(5)); its disposal is a
`full-expensing` disposal (s59A).

**CT600 schema version.** The return is built on the CT600 V3 (2026) RIM
artefacts v1.994, which gov.uk's "Corporation Tax technical specifications
for CT600 RIM artefacts" lists as current in the Local Test Service, the
Third Party Validation Service and live. CT600 V3 (2027) v1.995 (version
date 25 September 2026; adds `FortyPercentFirstYearAllowance`, boxes 696
and 739) is listed as awaiting implementation into all three, HMRC's LTS
feed offers only the v1.994 CT artefacts (LTS 8.4 of 25 November 2026 is
the latest LTS), and HMRC will update the online service in April 2027
("Changes and issues affecting the Corporation Tax online service"; each
earlier version went live around 6 April). The package moves to v1.995
when HMRC lists it as live; until then a 40% FYA claim belongs in box 725
and the engine never makes one for a company (above).

Pending legislation is not applied: Budget 2026 (main rate WDA 12% for
periods beginning on or after 1 April 2027; the 40% main rate FYA raised to
50% for expenditure from 1 January 2027, policy paper of 29 October 2026;
FY2028 rates) is for Finance Bill 2026-27 and was not enacted at the time of
writing (December 2026). Neither change touches the 50% special rate
allowance of s45S, which is law and applied.

## Validation

| Check                   | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine figures          | Tests derived from the worked examples of CTM03925-CTM03956, CTM04505, CTM04540, CTM05010, CTM05130, CTM05260, CTM61505, CTM61630, CA23085, CA23086, CA23174AB-AE, CA23222-CA23230, CA23640 (short-life assets), the gov.uk short-period guidance and CT600 Appendix C.                                                                                                                                                                                                                                                                                                               |
| CT600 schema            | `xmllint` against the vendored `schemas/CT-2014-v1-994.xsd` and `envelope-v2-0-HMRC.xsd` (offline through `schemas/catalog.xml`).                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| HMRC Local Test Service | `scripts/lts-start.sh` installs and starts LTS 8.4 with the CT 1.994 artefacts (Java 11 or later); then run the tests with `HMRC_LTS_URL=http://localhost:5665/LTS/LTSPostServlet`. The LTS runs the CT business rules, recomputes the IRmark and runs HMRC's CT calculator. `scripts/lts-submit.sh <file>` submits one message.                                                                                                                                                                                                                                                      |
| LTS stress run          | `scripts/lts-stress.ts` generates a seeded set of varied inputs inside the engine's scope (`scripts/stress-generator.ts`), builds each CT600 with a FRS 105 accounts iXBRL (`@financica/uk-accounts`) and the computations, submits it to the LTS and classifies each answer as accepted, rejected by a Schematron rule, or rejected by HMRC's calculator, whose figures `--trace-all` dumps (CoreFiling `TraceDumper` in `Calc.jar`). In v1.994 the calculator recomputes only marginal relief (box 435); every other box is checked by the Schematron's arithmetic and range rules. |
| IRmark                  | HMRC's published IRmark example (canonical body and digest) and LTS confirmation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Computations iXBRL      | Arelle with the ct-comp taxonomy, gated on `HMRC_CT_ARELLE` and `HMRC_CT_COMP_TAXONOMY`; `scripts/arelle-ct-comp.sh`. `scripts/arelle-ct-comp-2024.sh` validates against HMRC's published CT2024 package (definition linkbase included) for periods ending on or before 31 March 2026, the ones CT2024 is accepted for.                                                                                                                                                                                                                                                               |

The schemas are Crown copyright, reproduced under the Open Government
Licence v3.0; `xmldsig-core-schema.xsd` is W3C's.

## Credentials

The Transaction Engine authenticates CT600 with a Government Gateway user ID
and password (`Method` `clear`; Document Submission Protocol v2.0). The
message class is `HMRC-CT-CT600` (`-TIL` for test in live). Submitting needs a
four-digit vendor ID from HMRC's Software Developer Support Team, and External
Test Service credentials for test UTRs.
