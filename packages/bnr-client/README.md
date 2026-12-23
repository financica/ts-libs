# @financica/bnr-client

Zero-dependency TypeScript client for the **National Bank of Romania's
reference exchange rates** (cursul BNR), read from the bank's public XML feed.

- **The source Romanian law names.** Accounting and VAT rules both value
  foreign-currency amounts at the rate BNR communicates. No key, no account.
- **As published.** Every rate is RON per one unit of a foreign currency and is
  dated by the banking day BNR published it. Days without a publication are
  absent; the client never carries a rate forward.
- **Per unit.** BNR quotes HUF, JPY, KRW and a few others per hundred. `rate`
  is always per single unit; `value` and `multiplier` keep the published pair.
- **Back to 2005.** Year files cover every banking day since 3 January 2005.

## Install

```sh
npm install @financica/bnr-client
```

Requires Node ≥ 24 (uses the global `fetch`).

## Usage

```ts
import { BnrClient } from "@financica/bnr-client";

const bnr = new BnrClient();

// The most recent publication, one rate per currency.
await bnr.getLatest();
// → [{ currency: "AED", rate: 1.3633, date: "2026-12-23", value: "1.3633", multiplier: 1 }, ...]

// Every rate published in a window, oldest first.
const { rates } = await bnr.getSeries("2026-12-01", "2026-12-23", ["EUR", "USD"]);

// A whole calendar year.
await bnr.getYear(2025);
```

`getSeries` reads the ten-day file when the window starts within the last ten
days, and one year file per calendar year otherwise. A year that is over is
fetched once per client.

To read a feed document you already hold:

```ts
import { parseBnrRates } from "@financica/bnr-client";

parseBnrRates(xml); // BnrRate[], or null when the text is not a BNR rate feed
```

## Which day's rate applies

The feed's date is the publication day. BNR publishes around 13:00 Bucharest
time, and Romanian rules mostly do not use a rate on the day it appears:

- A transaction dated D is recorded at the rate of the last banking day
  **before** D (OMFP 1802/2014, pct. 304 (1) and 325 (2) a); for VAT, Codul
  fiscal art. 290 (2) with pct. 35 (1) of its norms).
- Month-end valuation of foreign-currency cash, receivables and payables uses
  the rate published on the **last banking day of the month** itself (OMFP
  1802/2014, pct. 304 (3) and 325).

The client returns the calendar and leaves that choice to the caller.

## Errors

Everything thrown extends `BnrError`. `BnrApiError` carries the HTTP `status`
and the response body in `details`; `BnrParseError` means the document is a
BNR feed that could not be read. Network failures and timeouts are wrapped in
`BnrError` with `cause` set.

## Options

```ts
new BnrClient({
	baseUrl: "https://curs.bnr.ro", // default
	fetch, // custom fetch
	timeoutMs: 15000, // 0 disables the timeout
});
```

## License

MIT
