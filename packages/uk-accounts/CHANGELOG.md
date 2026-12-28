# Changelog

## 0.1.0

### Added

- **UK statutory accounts as inline XBRL.** `renderAccountsIxbrl` writes FRS 105 micro-entity and FRS 102 Section 1A small company accounts, dormant accounts included, as one iXBRL 1.1 XHTML document on the FRC 2025 or 2026 taxonomy, for Companies House and as the CT600 accounts attachment. `validateAccounts` returns the findings first: unknown concepts, dimension combinations the taxonomy does not allow, subtotals that do not add up (named by concept), missing statements and notes. `readIxbrlFacts` reads any filing's monetary facts back in the input's own terms, and `checkIxbrlDocument` applies the Companies House and HMRC document rules that can be checked offline. A micro-entity balance sheet may show its fixed and current assets in format 1 detail (SI 2008/409 Sch 1 para 3(1)); reserve subtotal members count once; LLP accounts are refused as `out_of_scope`.
