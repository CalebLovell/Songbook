import assert from "node:assert/strict";
import test from "node:test";

import { isKeptPage, withNewNonce } from "./kept-page.mjs";

const visit = (url, method = "GET", accept = "text/html,*/*") => ({ method, url, headers: { accept } });

test("keeps plain pages only", () => {
	for (const url of ["/", "/today", "/birds/northern-cardinal"]) assert.ok(isKeptPage(visit(url)), url);
	for (const url of ["/birds?q=owl", "/api/health/data", "/a.png"]) assert.ok(!isKeptPage(visit(url)), url);
	assert.ok(!isKeptPage(visit("/today", "POST")));
	assert.ok(!isKeptPage(visit("/today", "GET", "*/*")));
});

test("gives every visitor a nonce of their own, and leaves the kept page as it was", () => {
	const page = {
		status: 200,
		headers: { "content-security-policy": "script-src 'self' 'nonce-old1'" },
		body: Buffer.from('<script nonce="old1">é</script><script nonce="old1"></script>'),
		packed: {},
	};
	const [one, two] = [withNewNonce(page), withNewNonce(page)];
	const nonce = /'nonce-([^']+)'/.exec(one.headers["content-security-policy"])[1];
	assert.equal(one.body.toString(), `<script nonce="${nonce}">é</script><script nonce="${nonce}"></script>`);
	assert.notEqual(one.body.toString(), two.body.toString());
	assert.match(page.body.toString(), /old1/);
});
