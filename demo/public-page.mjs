// What only the public demo's pages get: visit counts from Plausible, which sets
// no cookies, and error reports to Sentry. They are added here, in front of the
// web UI, so that the web UI a station runs has neither.
import { Transform } from "node:stream";

export const SITE = "songbookbirds.com";
export const ERROR_SCRIPT = "/error-reporting.js";
const PLAUSIBLE = "https://plausible.io";
const SCRIPTS = [
	`<script defer src="${ERROR_SCRIPT}"></script>`,
	// Also counts clicks on links to other sites, such as "Get a station of your own".
	`<script defer data-domain="${SITE}" src="${PLAUSIBLE}/js/script.outbound-links.js"></script>`,
].join("");
const HEAD_END = Buffer.from("</head>");

/** Only pages on the public address, not a copy of the demo running elsewhere. */
export function isPublicPage(request, headers) {
	return request.headers.host === SITE && /^text\/html\b/.test(headers["content-type"] ?? "");
}

/** Lets a page load Plausible's script and report to it. The error reports need nothing: they come here. */
export function allowPlausible(policy) {
	return policy.replace(/\b(script-src|connect-src) /g, `$1 ${PLAUSIBLE} `);
}

/** Adds the scripts at the end of the page's head, passing the rest on as it arrives. */
export function addScripts() {
	let start = Buffer.alloc(0);
	let added = false;
	return new Transform({
		transform(chunk, _encoding, done) {
			if (added) {
				done(null, chunk);
				return;
			}
			start = Buffer.concat([start, chunk]);
			const at = start.indexOf(HEAD_END);
			if (at === -1) {
				done();
				return;
			}
			added = true;
			this.push(start.subarray(0, at));
			this.push(SCRIPTS);
			done(null, start.subarray(at));
		},
		flush(done) {
			done(null, added ? null : start);
		},
	});
}
