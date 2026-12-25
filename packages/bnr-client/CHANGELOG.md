# Changelog

## 0.1.1

First version on npm; 0.1.0 was never published.

## 0.1.0

Initial release.

- `BnrClient`: the latest publication (`getLatest`), a calendar year back to 2005 (`getYear`) and every rate in a date range (`getSeries`), read from BNR's public XML feed.
- `parseBnrRates`: read a feed document into one rate per currency and day, priced per unit whatever multiplier BNR quoted it with.
