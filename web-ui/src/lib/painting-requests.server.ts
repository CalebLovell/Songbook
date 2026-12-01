import { db } from "~/db/index.ts";
import { detections } from "~/db/schema.ts";
import { APP_VERSION } from "~/lib/app-version.ts";
import { canRequestPainting } from "~/lib/painting-eligibility.ts";
import { readSiteName } from "~/lib/settings-config.server.ts";

const FORM_RESPONSE_URL =
	"https://docs.google.com/forms/d/e/1FAIpQLSeZ_Ivy_IMn3dCvGrzddf_vXMKDhYQk_NRgnPArpxDWL-YadA/formResponse";

const FORM_FIELDS = {
	comName: "entry.1816207261",
	sciName: "entry.8169794",
	station: "entry.806136641",
	version: "entry.861086759",
} as const;

const REQUEST_TIMEOUT_MS = 10_000;
const PARALLEL_REQUESTS = 4;

type Species = { comName: string; sciName: string };

export async function sendPaintingRequest(
	species: Species,
	post: typeof fetch = fetch,
): Promise<void> {
	await postToForm(species, await stationLabel(), post);
}

export async function sendEveryPaintingRequest(
	post: typeof fetch = fetch,
): Promise<{ sent: number; failed: number }> {
	const unpainted = await unpaintedSpecies();
	const station = await stationLabel();
	let sent = 0;
	let failed = 0;
	for (let start = 0; start < unpainted.length; start += PARALLEL_REQUESTS) {
		const outcomes = await Promise.allSettled(
			unpainted
				.slice(start, start + PARALLEL_REQUESTS)
				.map((species) => postToForm(species, station, post)),
		);
		for (const outcome of outcomes) {
			if (outcome.status === "fulfilled") sent += 1;
			else {
				failed += 1;
				console.error("[painting-requests] a request failed", outcome.reason);
			}
		}
	}
	return { sent, failed };
}

export async function unpaintedSpecies(): Promise<Species[]> {
	const heard = await db
		.selectDistinct({
			comName: detections.Com_Name,
			sciName: detections.Sci_Name,
		})
		.from(detections);
	return heard.filter(({ sciName }) => canRequestPainting(sciName));
}

async function stationLabel(): Promise<string> {
	return (await readSiteName()) || "Unnamed station";
}

async function postToForm(
	species: Species,
	station: string,
	post: typeof fetch,
): Promise<void> {
	const body = new URLSearchParams({
		[FORM_FIELDS.comName]: species.comName,
		[FORM_FIELDS.sciName]: species.sciName,
		[FORM_FIELDS.station]: station,
		[FORM_FIELDS.version]: APP_VERSION ?? "dev",
	});
	const response = await post(FORM_RESPONSE_URL, {
		method: "POST",
		body,
		redirect: "manual",
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`The form answered ${response.status}`);
	}
}
