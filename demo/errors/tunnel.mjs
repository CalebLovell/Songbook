import { DSN } from "./settings.mjs";

const MAX_BYTES = 1024 * 1024;
const { protocol, host, pathname } = new URL(DSN);
const INGEST = `${protocol}//${host}/api${pathname}/envelope/`;

function isOurs(report) {
	try {
		const [first] = report.toString("utf8").split("\n", 1);
		return JSON.parse(first).dsn === DSN;
	} catch {
		return false;
	}
}

/** Hands a page's error report to Sentry, without the visitor's address. */
export async function passOnReport(request, response, ingest = INGEST) {
	const chunks = [];
	let bytes = 0;
	for await (const chunk of request) {
		bytes += chunk.length;
		if (bytes > MAX_BYTES) {
			response.writeHead(413, { connection: "close" }).end();
			return;
		}
		chunks.push(chunk);
	}
	const body = Buffer.concat(chunks);
	if (!isOurs(body)) {
		response.writeHead(400).end();
		return;
	}
	const answer = await fetch(ingest, {
		method: "POST",
		headers: { "content-type": "application/x-sentry-envelope" },
		body,
		signal: AbortSignal.timeout(10_000),
	});
	response.writeHead(answer.status).end();
}
