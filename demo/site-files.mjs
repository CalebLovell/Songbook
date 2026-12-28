// The small files a public website has and a station doesn't need: demo/public/, for
// search engines and AI tools, and where to report a security problem.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { ERROR_SCRIPT, SITE } from "./public-page.mjs";

const TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".txt": "text/plain; charset=utf-8",
	".xml": "application/xml; charset=utf-8",
};
const VALID_FOR_MS = 180 * 24 * 60 * 60 * 1000;

const answer = (name, body) => ({
	status: 200,
	headers: {
		"content-type": TYPES[path.extname(name)],
		"cache-control": "public, max-age=3600",
		"x-content-type-options": "nosniff",
	},
	body: Buffer.from(body),
	packed: {},
});

// The format requires an expiry date, so it's made on request and never goes stale.
const securityTxt = () =>
	[
		"Contact: https://www.caleblovell.com/contact",
		`Expires: ${new Date(Date.now() + VALID_FOR_MS).toISOString()}`,
		"Preferred-Languages: en, es, pt",
		`Canonical: https://${SITE}/.well-known/security.txt`,
		"",
	].join("\n");

/** Reads the files once, and returns what answers for a path, or null for the web UI's own. */
export function siteFiles(folder) {
	const read = (name, from = name) => answer(name, readFileSync(path.join(folder, from)));
	const files = new Map(
		readdirSync(path.join(folder, "public")).map((name) => [`/${name}`, read(name, `public/${name}`)]),
	);
	files.set(ERROR_SCRIPT, read(ERROR_SCRIPT));
	return (pathname) =>
		pathname === "/.well-known/security.txt"
			? answer(pathname, securityTxt())
			: (files.get(pathname) ?? null);
}
