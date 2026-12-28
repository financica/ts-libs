# Changelog

## Unreleased

- Loans to participators made from 6 April 2026 are filed at 33.75%, the
  rate HMRC's service and CT business rules (SA014.0, SA043.0, SA076.0)
  accept until 6 April 2027, as HMRC instructs; `S455Result.legalRate`
  carries the figures at 35.75% for the amendment. Found by the LTS stress
  run: such returns were rejected with rule 9466.
- The 40% main rate first-year allowance (CAA 2001 s45U, FA 2026 s29,
  from 1 January 2026) is documented and tested as never the better claim
  for a company's own plant: full expensing gives 100% on the same
  expenditure (CA23195A). The `leased-asset` refusal for plant from that
  date now cites s45U and s46(4B), which may give lessors the 40%.
  `MAIN_RATE_FYA_FROM` is exported. README: the 50% rate announced at
  Budget 2026 is the main rate FYA's, not enacted; the 50% special rate
  allowance is law.
- `scripts/lts-stress.ts`: a seeded property-style run of the engine, the
  CT600 and the computations against HMRC's Local Test Service.
- `scripts/arelle-ct-comp-2024.sh`: Arelle validation of computations
  against HMRC's CT2024 package for the periods it covers.

## 0.1.0

Initial release.

- Corporation tax computation engine (`computeCorporationTax`,
  `computePeriodOfAccount`): adjustments, plant and machinery allowances (AIA,
  full expensing, 50% special rate FYA, zero-emission car FYA, pools, hybrid
  14% rate), trading losses with the Part 7ZA restriction, small profits rate
  and marginal relief, s455 tax, payment and filing dates, with a cited trace
  and the CT600 boxes. Typed refusals for everything outside scope.
- CT600 V3 (2026) `IRenvelope` builder on the v1.994 RIM artefacts, with the
  accounts and computations iXBRL attached.
- Tax computations iXBRL on HMRC's CT computational taxonomy.
- GovTalk envelope, IRmark, and a Transaction Engine client.
