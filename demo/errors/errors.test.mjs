// node --test demo/errors/errors.test.mjs (needs npm ci in demo/ and web-ui/)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { bundleErrorReporting } from "./bundle.mjs";
import { DSN } from "./settings.mjs";
import { passOnReport } from "./tunnel.mjs";

let dist;
let sentry;
let address;
const received = [];

before(async () => {
	dist = mkdtempSync(path.join(tmpdir(), "songbook-errors-"));
	await bundleErrorReporting(dist);
	sentry = http.createServer(async (request, response) => {
		received.push({ headers: request.headers, body: await text(request) });
		response.end("{}");
	});
	sentry.listen(0, "127.0.0.1");
	await once(sentry, "listening");
	address = `127.0.0.1:${sentry.address().port}`;
});
after(() => {
	sentry.close();
	rmSync(dist, { recursive: true, force: true });
});

async function logAnError(env) {
	received.length = 0;
	const child = spawn(
		process.execPath,
		[
			"--import",
			pathToFileURL(path.join(dist, "errors-server.mjs")).href,
			"--eval",
			'console.error("[server] failed:", new Error("the nest is empty")); setTimeout(() => {}, 1000)',
		],
		{ env: { ...process.env, SENTRY_DSN: `http://key@${address}/1`, ...env }, stdio: "ignore" },
	);
	await once(child, "exit");
}

test("an error the server logs is reported from the public demo", async () => {
	await logAnError({ RAILWAY_ENVIRONMENT_NAME: "production" });
	assert.equal(received.length, 1);
	assert.match(received[0].body, /the nest is empty/);
});

test("a copy running elsewhere reports nothing", async () => {
	await logAnError({ RAILWAY_ENVIRONMENT_NAME: "" });
	assert.equal(received.length, 0);
});

test("the browser's file is there to serve", () => {
	assert.match(readFileSync(path.join(dist, "error-reporting.js"), "utf8"), /\/error-reports/);
});

test("a page's report is passed on without the visitor's address, and only ours", async () => {
	received.length = 0;
	const demo = http.createServer((request, response) => passOnReport(request, response, `http://${address}/`));
	demo.listen(0, "127.0.0.1");
	await once(demo, "listening");
	const send = (body) =>
		fetch(`http://127.0.0.1:${demo.address().port}`, {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.7" },
			body,
		});
	assert.equal((await send(`${JSON.stringify({ dsn: DSN })}\n{"type":"event"}\n{}`)).status, 200);
	assert.equal((await send(`${JSON.stringify({ dsn: "https://a@example.com/1" })}\n{}`)).status, 400);
	assert.equal((await send("nonsense")).status, 400);
	demo.close();
	assert.equal(received.length, 1);
	assert.equal(received[0].headers["x-forwarded-for"], undefined);
});
