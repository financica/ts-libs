import type { FetchLike } from "../src/index.js";

export interface Recorded {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: string | undefined;
}

/** A fetch that answers each call from `replies` in turn and records the requests. */
export const scripted = (
	...replies: { status?: number; body?: unknown; headers?: Record<string, string> }[]
) => {
	const requests: Recorded[] = [];
	const fetch: FetchLike = async (url, init) => {
		requests.push({
			url,
			method: init.method,
			headers: init.headers,
			body: init.body,
		});
		const reply = replies[requests.length - 1] ?? replies[replies.length - 1] ?? {};
		const status = reply.status ?? 200;
		const headers = new Headers(reply.headers ?? {});
		const text =
			reply.body === undefined
				? ""
				: typeof reply.body === "string"
					? reply.body
					: JSON.stringify(reply.body);
		return {
			ok: status >= 200 && status < 300,
			status,
			headers: { get: (name) => headers.get(name) },
			text: async () => text,
		};
	};
	return { fetch, requests };
};
