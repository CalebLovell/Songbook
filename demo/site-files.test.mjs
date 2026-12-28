// node --test demo/site-files.test.mjs
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { siteFiles } from "./site-files.mjs";

test("the public site's files are served, and everything else is the web UI's", () => {
	const folder = mkdtempSync(path.join(tmpdir(), "songbook-site-"));
	cpSync(fileURLToPath(new URL("public", import.meta.url)), path.join(folder, "public"), { recursive: true });
	writeFileSync(path.join(folder, "error-reporting.js"), "");
	const siteFile = siteFiles(folder);
	rmSync(folder, { recursive: true });

	assert.match(siteFile("/robots.txt").body.toString(), /Sitemap: https:\/\/songbookbirds\.com\/sitemap\.xml/);
	assert.match(siteFile("/sitemap.xml").headers["content-type"], /xml/);
	const expires = /^Expires: (.+)$/m.exec(siteFile("/.well-known/security.txt").body.toString())[1];
	assert.ok(new Date(expires) > new Date());
	assert.equal(siteFile("/today"), null);
});
