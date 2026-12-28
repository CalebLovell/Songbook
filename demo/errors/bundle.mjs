import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Packs the error reporting into two files, so the container needs no packages of its own. */
export async function bundleErrorReporting(dist) {
	const { build } = createRequire(path.join(here, "../../web-ui/package.json"))("rolldown");
	await build({
		input: path.join(here, "browser.mjs"),
		output: { file: path.join(dist, "error-reporting.js"), format: "iife", minify: true },
	});
	await build({
		input: path.join(here, "server.mjs"),
		platform: "node",
		output: { file: path.join(dist, "errors-server.mjs"), format: "esm", codeSplitting: false },
	});
}
