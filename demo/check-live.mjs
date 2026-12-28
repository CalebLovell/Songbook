#!/usr/bin/env node
// Checks that songbookbirds.com works. GitHub runs this after every deploy (live.yml).
import { SITE } from "./public-page.mjs";

const ORIGIN = `https://${SITE}`;
const CHECKS = [
	{ path: "/today", includes: "Songbook – Today" },
	{ path: "/birds/Northern%20Cardinal", includes: "Songbook – Northern Cardinal" },
	{ path: "/nope", status: 404 },
	{ path: "/og-image.png", type: "image/png" },
	{ path: "/robots.txt", includes: `${ORIGIN}/sitemap.xml` },
	{ path: "/sitemap.xml", includes: `${ORIGIN}/timeline` },
	{ path: "/llms.txt", includes: "# Songbook" },
	{ path: "/.well-known/security.txt", includes: "Expires: 20" },
	{ path: "/error-reporting.js", type: "text/javascript; charset=utf-8" },
];
const HEADERS = ["content-security-policy", "x-content-type-options", "referrer-policy", "strict-transport-security"];

const problems = [];
function report(name, problem) {
	console.log(problem ? `FAILED  ${name}: ${problem}` : `ok  ${name}`);
	if (problem) problems.push(name);
}

for (const { path, status = 200, includes, type } of CHECKS) {
	const response = await fetch(ORIGIN + path);
	const body = await response.text();
	if (response.status !== status) report(path, `answered ${response.status}`);
	else if (includes && !body.includes(includes)) report(path, `doesn't include "${includes}"`);
	else if (type && response.headers.get("content-type") !== type) report(path, "has the wrong type");
	else report(path);
}

const today = await fetch(`${ORIGIN}/today`);
const page = await today.text();
for (const name of HEADERS) report(`header ${name}`, !today.headers.has(name) && "missing");
report("visits are counted", !page.includes("plausible.io/js/") && "Plausible's script is missing");
report("http forwards", new URL((await fetch(`http://${SITE}/`)).url).origin !== ORIGIN && "doesn't lead to https");

if (problems.length > 0) process.exit(1);
