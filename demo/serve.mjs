#!/usr/bin/env node
// The demo's front door: starts the web UI and answers for it on PORT, keeping
// the slow answers in memory and compressing everything. The web UI runs its
// database queries one at a time, so an answer from here also doesn't wait
// for someone else's query. A station runs the web UI on its own, without this.
import "./errors-server.mjs";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";

import { AnswerCache } from "./cache.mjs";
import { TUNNEL } from "./errors/settings.mjs";
import { passOnReport } from "./errors/tunnel.mjs";
import { addScripts, allowPlausible, isPublicPage, SITE } from "./public-page.mjs";
import { isKeptPage, pageKey, withNewNonce } from "./kept-page.mjs";
import { siteFiles } from "./site-files.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8080);
const appPort = Number(process.env.APP_PORT ?? port + 1);

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const CACHE_BYTES = 128 * 1024 * 1024;
// Visitors can ask from here on, warm or not.
const WARM_UP_LIMIT = 2 * MINUTE;
const WARM_CHECK = 30 * SECOND;
const ROUNDS_READY = 5;

// Pages that say how long ago something was heard stay close to the minute.
const RECENT = { freshMs: MINUTE, keepMs: 5 * MINUTE };
// Totals over the station's whole history, which a few minutes don't change.
const TOTALS = { freshMs: 15 * MINUTE, keepMs: 60 * MINUTE };
// These files only change with a new build, which starts this afresh.
const FILES = { freshMs: 365 * DAY, keepMs: 365 * DAY };

const TOTALS_FUNCTIONS = [
	"getLifeListCards",
	"getSpeciesFilterPage",
	"getSearchSpecies",
	"getReviewPage",
	"getReviewCount",
	"getReviewSpecies",
	"getDataSummaryFn",
];
// Opened most, so they're kept ready.
const PAGES = ["/", "/today", "/timeline", "/birds", "/learn"];
const ROUND_FUNCTION = "getLearnRound";

// Written by package.mjs: each server function's path, and the requests the
// main pages make when first opened.
const { functions, openings } = JSON.parse(readFileSync(path.join(here, "requests.json"), "utf8"));
const totals = new Set(TOTALS_FUNCTIONS.map((name) => functions[name]));
const roundPath = functions[ROUND_FUNCTION];

const siteFile = siteFiles(here);
const cache = new AnswerCache({ maxBytes: CACHE_BYTES });

const HOP_HEADERS = ["connection", "keep-alive", "transfer-encoding", "content-length", "date"];
const COMPRESSIBLE = /^(text\/(html|css|javascript|plain)|application\/(json|javascript|manifest\+json|x-tss-framed)|image\/svg)/;
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const brotliLevel = (level) => ({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: level } });

function ask(method, url, headers) {
	return new Promise((resolve, reject) => {
		const request = http.request({ host: "127.0.0.1", port: appPort, method, path: url, headers }, resolve);
		request.on("error", reject);
		request.end();
	});
}

/** Fetches a whole answer from the web UI, with no trace of who asked for it. */
async function load(url, headers = {}) {
	const response = await ask("GET", url, { host: `127.0.0.1:${appPort}`, ...headers });
	const chunks = [];
	for await (const chunk of response) chunks.push(chunk);
	const kept = { ...response.headers };
	for (const name of HOP_HEADERS) delete kept[name];
	return {
		status: response.statusCode,
		headers: kept,
		body: Buffer.concat(chunks),
		cacheable: response.statusCode === 200,
		packed: {},
	};
}

const loadFunction = (url) => () =>
	load(url, {
		accept: "application/x-tss-framed, application/x-ndjson, application/json",
		"x-tsr-serverfn": "true",
		"sec-fetch-site": "same-origin",
	});

const publicHeaders = { host: SITE, "x-forwarded-proto": "https" };

/** A page as the web UI makes it, with the public ones' scripts. It says nothing about who asked. */
const loadPage = (url, { host, "x-forwarded-proto": proto }) => async () => {
	const answer = await load(url, { host, accept: "text/html", ...(proto && { "x-forwarded-proto": proto }) });
	if (!answer.cacheable || !isPublicPage({ headers: { host } }, answer.headers)) return answer;
	const policy = answer.headers["content-security-policy"];
	if (policy) answer.headers["content-security-policy"] = allowPlausible(policy);
	const scripts = addScripts();
	scripts.end(answer.body);
	answer.body = Buffer.concat(await scripts.toArray());
	return answer;
};

async function loadClip(url) {
	const answer = await load(url);
	if (answer.cacheable) answer.headers["cache-control"] = "public, max-age=86400";
	return answer;
}

function encodingFor(request) {
	const accepted = String(request.headers["accept-encoding"] ?? "");
	if (/\bbr\b/.test(accepted)) return "br";
	return /\bgzip\b/.test(accepted) ? "gzip" : null;
}

const isCompressible = (headers) =>
	!headers["content-encoding"] && COMPRESSIBLE.test(headers["content-type"] ?? "");

async function send(request, response, answer) {
	const headers = { ...answer.headers };
	if (headers.etag && request.headers["if-none-match"] === headers.etag) {
		response.writeHead(304, headers).end();
		return;
	}
	let { body } = answer;
	if (isCompressible(headers)) {
		headers.vary = "Accept-Encoding";
		const encoding = encodingFor(request);
		if (encoding) {
			answer.packed[encoding] ??= encoding === "br" ? brotli(body, brotliLevel(5)) : gzip(body);
			body = await answer.packed[encoding];
			headers["content-encoding"] = encoding;
		}
	}
	response.writeHead(answer.status, { ...headers, "content-length": body.length });
	response.end(body);
}

/** Hands the request to the web UI as it came, compressing pages and adding the public ones' scripts on the way back. */
function passOn(request, response) {
	const upstream = http.request(
		{ host: "127.0.0.1", port: appPort, method: request.method, path: request.url, headers: request.headers },
		(answer) => {
			const headers = { ...answer.headers };
			for (const name of HOP_HEADERS.slice(0, 3)) delete headers[name];
			const steps = [answer];
			if (request.method === "GET" && !headers["content-encoding"] && isPublicPage(request, headers)) {
				const policy = headers["content-security-policy"];
				if (policy) headers["content-security-policy"] = allowPlausible(policy);
				delete headers["content-length"];
				steps.push(addScripts());
			}
			const encoding =
				request.method !== "HEAD" && answer.statusCode === 200 && isCompressible(headers)
					? encodingFor(request)
					: null;
			if (!encoding) {
				response.writeHead(answer.statusCode, headers);
				pipeline([...steps, response], () => {});
				return;
			}
			delete headers["content-length"];
			headers["content-encoding"] = encoding;
			headers.vary = "Accept-Encoding";
			response.writeHead(answer.statusCode, headers);
			const pack = encoding === "br" ? zlib.createBrotliCompress(brotliLevel(4)) : zlib.createGzip();
			pipeline([...steps, pack, response], () => {});
		},
	);
	upstream.on("error", (error) => {
		console.error("[demo] the web UI didn't answer:", error.message);
		if (response.headersSent) response.destroy();
		else response.writeHead(502, { "content-type": "text/plain" }).end("The demo is restarting.\n");
	});
	response.on("close", () => upstream.destroy());
	request.pipe(upstream);
}

function answerFor(request) {
	const { url } = request;
	if (request.method !== "GET") return null;
	const [pathname] = url.split("?", 1);
	const file = siteFile(pathname);
	if (file) return Promise.resolve(file);
	if (/^\/(assets|illustrations|photos)\//.test(pathname)) {
		// The build packs these smaller than there's time for here.
		const encoding = encodingFor(request) ?? "identity";
		return cache.get(`${encoding} ${pathname}`, FILES, () => load(pathname, { "accept-encoding": encoding }));
	}
	if (pathname.startsWith("/api/audio/")) return cache.get(pathname, FILES, () => loadClip(pathname));
	if (pathname.startsWith("/_serverFn/") && request.headers["x-tsr-serverfn"] === "true") {
		if (pathname === roundPath) return cache.take(url, ROUNDS_READY, loadFunction(url));
		return cache.get(url, totals.has(pathname) ? TOTALS : RECENT, loadFunction(url));
	}
	if (isKeptPage(request)) {
		return cache.get(pageKey(url, request.headers), RECENT, loadPage(url, request.headers)).then(withNewNonce);
	}
	return null;
}

const server = http.createServer((request, response) => {
	if (request.method === "POST" && request.url === TUNNEL) {
		// Not console.error, which would report that a report couldn't be sent.
		passOnReport(request, response).catch((error) => {
			console.warn("[demo] couldn't pass on an error report:", error.message);
			if (!response.headersSent) response.writeHead(502).end();
		});
		return;
	}
	const answer = answerFor(request);
	if (!answer) {
		passOn(request, response);
		return;
	}
	answer
		.then((ready) => send(request, response, ready))
		.catch((error) => {
			console.error("[demo] couldn't answer:", error);
			if (response.headersSent) response.destroy();
			else response.writeHead(502, { "content-type": "text/plain" }).end("The demo is restarting.\n");
		});
});

// Longer than the host's proxy keeps a connection, so it never reuses a closed one.
server.keepAliveTimeout = 75 * SECOND;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TZ, dateStyle: "short" });

/** Keeps what each main page opens with ready, so an idle demo is as quick as a busy one. */
async function warmUp() {
	const day = today.format(new Date());
	for (const opening of openings) {
		const url = opening.replaceAll("TODAY", day);
		const [pathname] = url.split("?", 1);
		if (pathname === roundPath) await cache.restock(url, ROUNDS_READY, loadFunction(url));
		else await cache.warm(url, totals.has(pathname) ? TOTALS : RECENT, loadFunction(url));
	}
	for (const page of PAGES) {
		await cache.warm(pageKey(page, publicHeaders), RECENT, loadPage(page, publicHeaders));
	}
}

async function appIsUp() {
	for (;;) {
		try {
			const response = await ask("HEAD", "/offline.html", {});
			response.resume();
			return;
		} catch {
			await new Promise((resume) => setTimeout(resume, 100));
		}
	}
}

const app = spawn(
	process.execPath,
	["--import", pathToFileURL(path.join(here, "errors-server.mjs")).href, path.join(here, "app", "server", "index.mjs")],
	{
		env: { ...process.env, HOST: "127.0.0.1", PORT: String(appPort) },
		stdio: "inherit",
	},
);
app.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));

await appIsUp();
const started = Date.now();
// The host sends visitors to a new build once it answers, so it warms up first.
await Promise.race([warmUp(), new Promise((resume) => setTimeout(resume, WARM_UP_LIMIT).unref())]);
server.listen(port, process.env.HOST ?? "0.0.0.0", () =>
	console.log(`[demo] Listening on ${port}, warmed up in ${Date.now() - started} ms`),
);
let warming = false;
setInterval(async () => {
	if (warming) return;
	warming = true;
	await warmUp().finally(() => {
		warming = false;
	});
}, WARM_CHECK);
