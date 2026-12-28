/** Base class of every error this package throws. */
export class HmrcCt600Error extends Error {
	override readonly cause?: unknown;
	constructor(message: string, options?: { cause?: unknown }) {
		super(message);
		this.name = "HmrcCt600Error";
		if (options?.cause !== undefined) this.cause = options.cause;
	}
}

/** The input is malformed (not a date, a fractional amount): a caller bug, not a refusal. */
export class Ct600InputError extends HmrcCt600Error {
	constructor(message: string) {
		super(message);
		this.name = "Ct600InputError";
	}
}
