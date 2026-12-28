# Changelog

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
