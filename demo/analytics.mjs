// Counts visits to the public demo with Plausible, which sets no cookies. It is
// added here, in front of the web UI, so that the web UI a station runs has none.
import { Transform } from "node:stream";

const SITE = "songbookbirds.com";
const PLAUSIBLE = "https://plausible.io";
// Also counts clicks on links to other sites, such as "Get a station of your own".
const SCRIPT = `<script defer data-domain="${SITE}" src="${PLAUSIBLE}/js/script.outbound-links.js"></script>`;
const HEAD_END = Buffer.from("</head>");

/** Only pages on the public address, not a copy of the demo running elsewhere. */
export function isCounted(request, headers) {
	return request.headers.host === SITE && /^text\/html\b/.test(headers["content-type"] ?? "");
}

/** Lets a page load Plausible's script and report to it. */
export function allowAnalytics(policy) {
	return policy.replace(/\b(script-src|connect-src) /g, `$1 ${PLAUSIBLE} `);
}

/** Adds the script at the end of the page's head, passing the rest on as it arrives. */
export function addAnalytics() {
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
			this.push(SCRIPT);
			done(null, start.subarray(at));
		},
		flush(done) {
			done(null, added ? null : start);
		},
	});
}
