// Whole pages the demo keeps ready instead of making each one again. Their
// content is the same for everyone, but the code that lets a page's own scripts
// run must be new each time, so each visitor gets the page with a fresh one.
import { randomUUID } from "node:crypto";

const PAGE = /^\/([a-z]+|birds\/[a-z0-9-]+)?$/;

/** Addresses with a search or filter in them are too many to keep. */
export function isKeptPage({ method, url, headers }) {
	return method === "GET" && PAGE.test(url) && /\btext\/html\b/.test(headers.accept ?? "");
}

export const pageKey = (url, headers) => `page ${headers["x-forwarded-proto"] ?? ""} ${headers.host} ${url}`;

export function withNewNonce(page) {
	const policy = page.headers["content-security-policy"] ?? "";
	const old = /'nonce-([^']+)'/.exec(policy)?.[1];
	if (!old) return page;
	const nonce = randomUUID();
	return {
		...page,
		headers: { ...page.headers, "content-security-policy": policy.replaceAll(old, nonce) },
		body: Buffer.from(page.body.toString("utf8").replaceAll(old, nonce)),
		packed: {},
	};
}
