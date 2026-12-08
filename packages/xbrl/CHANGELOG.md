# Changelog

## 0.3.0

### Added

- **`XbrlItem.valueQName`: a QName-typed value, such as an extensible enumeration.** `buildXbrlInstance` declares its namespace and writes `value` with the prefix it resolves.

### Changed

- **`buildXbrlInstance` declares only the namespaces the document uses.** `namespaces` is now a set of preferred prefixes, so a taxonomy's whole prefix map can be passed without declaring what goes unused, which filing validators warn about (the NBB Filing application's "Some namespaces are unused"). `serializeXbrl` still writes a parsed document's declarations as they are, so documents round-trip. `iso4217` is a conventional prefix.

- **BREAKING: parse errors throw `XbrlParseError`; `null` means "not an XBRL instance".** `parseXbrl` returns `null` only when there is no `xbrli:xbrl` root element. Malformed XML, an undeclared namespace prefix, a document without `link:schemaRef`, a context without `id`/`entity`/`period`, a unit without `id`, or a footnote/locator/arc missing its XLink attributes now throws instead of returning `null` or a `""`-filled record.
- **BREAKING: absent fields are absent keys.** Optional attributes (`id`, `unitRef`, `decimals`, `precision`, `role`, `arcrole`, `lang`, `order`, `scenario`, `segment`) are omitted from the output rather than set to `undefined`; no `""` placeholders remain for `href`, `scheme`, `label`, `role`, `from`, `to` or `arcrole`.

## 0.2.0

### Added

- **`buildXbrlInstance` and `serializeXbrl` write XBRL 2.1 instance documents.** `buildXbrlInstance` assembles a typed document from its parts and rejects one that could not be serialised: duplicate ids, dangling context or unit refs, items carrying both `decimals` and `precision`. `serializeXbrl` emits deterministic XML in document order, so regenerated filings diff clean, and normalises QNames onto the prefix they are written with, which makes `parseXbrl(serializeXbrl(doc))` equal to `doc` rather than merely equivalent.

### Fixed

- **Typed dimension values are no longer `undefined`.** The value of `xbrldi:typedMember` lives in a child element declared by the typed domain, not in its text; the parser now reads that child and records its name in `typedElement` so the writer can emit it back.

## 0.1.0

Initial release, published as `@financica/xbrl` (npm rejected the unscoped `xbrl` name).

- `parseXbrl`: XBRL 2.1 instance document parser covering schema, linkbase, role and arcrole refs, contexts (entities, explicit and typed dimensions, periods), units, items, tuples and footnote links.
- Typed model (`XbrlInstance`, `XbrlContext`, `XbrlFact`, ...) exported alongside.
