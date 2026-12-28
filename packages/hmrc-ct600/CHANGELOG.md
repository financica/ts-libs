# Changelog

## Unreleased

- Short-life assets get the AIA and full expensing like other main rate
  plant (CAA 2001 s58(4A), s58(5), s83-s86; CA23610-CA23660); they had
  neither, so a company electing one under-claimed. The AIA goes to main
  pool plant first, then short-life assets, then 50% FYA expenditure. What
  the AIA leaves is pooled in the same period; a pool it fully covered
  starts at nil, lives on, and gives a balancing charge on disposal. A pool
  still open after its cut-off (eighth anniversary of the end of the period
  of the expenditure, fourth before 1 April 2011; `shortLifeAssetCutOff`)
  moves to the main pool (s86(2)), with any later disposal of the asset.
  The election on a car or special rate expenditure is refused
  (`short-life-asset-ruled-out`, s84). Breaking:
  `SingleAssetPoolBroughtForward.cutOff` is required; results carry
  `singleAssetPools[].cutOff` and `status`, and `shortLifeAssetTransfers`.
  CT600: the AIA on a short-life asset is in box 725 with the pools'
  allowances, not in the main pool box 705; computations tag it with
  `ShortLifeAssetsAnnualInvestmentAllowance`. Tests from CA23640 (Alice's
  glasses, Jackson's computer).
- `scripts/stress-generator.ts`: short-life assets new and second-hand,
  nil pools, pools at, before and after their cut-off, and disposals of
  pools brought forward or made in the period.
- README: the CT600 stays on RIM artefacts v1.994, the version the LTS,
  TPVS and live service accept; v1.995 (CT600 V3 (2027)) awaits
  implementation, expected with HMRC's April 2027 service update.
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
