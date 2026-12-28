// node --test demo/analytics.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { addAnalytics, allowAnalytics, isCounted } from "./analytics.mjs";

const HTML = { "content-type": "text/html; charset=utf-8" };
const from = (host) => ({ headers: { host } });

test("only pages on the public address are counted", () => {
	assert.equal(isCounted(from("songbookbirds.com"), HTML), true);
	assert.equal(isCounted(from("songbookbirds.com"), { "content-type": "application/json" }), false);
	assert.equal(isCounted(from("localhost:8080"), HTML), false);
});

test("the script goes in the head once, however the page is cut up", async () => {
	const page = "<html><head><title>Búho</title></head><body></head></body></html>";
	const bytes = Buffer.from(page);
	const whole = await text(Readable.from([bytes]).pipe(addAnalytics()));
	const inBytes = await text(Readable.from([...bytes].map((byte) => Buffer.from([byte]))).pipe(addAnalytics()));
	assert.match(whole, /<\/title><script [^>]*plausible[^>]*><\/script><\/head><body>/);
	assert.equal(whole.match(/<script/g).length, 1);
	assert.equal(inBytes, whole);
});

test("a page without a head is left alone", async () => {
	assert.equal(await text(Readable.from([Buffer.from("plain")]).pipe(addAnalytics())), "plain");
});

test("the page's rules let Plausible in and nothing else", () => {
	assert.equal(
		allowAnalytics("default-src 'self'; script-src 'self' 'nonce-a'; connect-src 'self'"),
		"default-src 'self'; script-src https://plausible.io 'self' 'nonce-a'; connect-src https://plausible.io 'self'",
	);
});

test("nothing a station runs mentions Plausible", () => {
	const root = fileURLToPath(new URL("..", import.meta.url));
	let found = "";
	try {
		found = execFileSync("git", ["grep", "-il", "plausible\\.io", "--", "web-ui", "station", "install.sh"], {
			cwd: root,
			encoding: "utf8",
		});
	} catch (error) {
		if (error.status !== 1) throw error; // 1 means no match
	}
	assert.equal(found, "");
});
