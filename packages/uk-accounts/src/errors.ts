import type { UkAccountsFinding } from "./types.js";

/** Base class for every error this package throws. */
export class UkAccountsError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "UkAccountsError";
		this.cause = options?.cause;
	}
}

/** `renderAccountsIxbrl` refused the input: `findings` holds at least one error. */
export class UkAccountsRefusedError extends UkAccountsError {
	readonly findings: UkAccountsFinding[];

	constructor(findings: UkAccountsFinding[]) {
		const errors = findings.filter((finding) => finding.severity === "error");
		super(
			`The accounts were refused: ${errors
				.slice(0, 3)
				.map((finding) => finding.message)
				.join(
					" ",
				)}${errors.length > 3 ? ` (and ${errors.length - 3} more)` : ""}`,
		);
		this.name = "UkAccountsRefusedError";
		this.findings = findings;
	}
}

/** `readIxbrlFacts` met a document it cannot read faithfully. */
export class UkIxbrlReadError extends UkAccountsError {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "UkIxbrlReadError";
	}
}
