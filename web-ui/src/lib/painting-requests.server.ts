import { APP_VERSION } from "~/lib/app-version.ts";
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

type Species = { comName: string; sciName: string };

export async function sendPaintingRequest(
	species: Species,
	post: typeof fetch = fetch,
): Promise<void> {
	await postToForm(species, await stationLabel(), post);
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
