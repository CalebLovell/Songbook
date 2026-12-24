import type { AnyRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { isDemo } from "~/lib/demo.server.ts";
import { refreshAllData } from "~/lib/query-client.ts";
import {
	readArtworkPreference,
	readSiteName,
} from "~/lib/settings-config.server.ts";

const getSiteInfo = createServerFn({ method: "GET" }).handler(async () => ({
	demo: isDemo(),
	siteName: await readSiteName(),
	artwork: await readArtworkPreference(),
}));

type SiteInfo = Awaited<ReturnType<typeof getSiteInfo>>;

let router: AnyRouter | null = null;
let known: SiteInfo | null = null;
let inFlight: Promise<SiteInfo> | null = null;
let wasForgotten = false;

export function registerSiteInfoRouter(next: AnyRouter) {
	router = next;
}

function fetchSiteInfo(): Promise<SiteInfo> {
	if (inFlight) return inFlight;
	const request: Promise<SiteInfo> = getSiteInfo()
		.then((info) => {
			if (inFlight === request) known = info;
			return info;
		})
		.finally(() => {
			if (inFlight === request) inFlight = null;
		});
	inFlight = request;
	return request;
}

function infoSentWithPage(): SiteInfo | null {
	if (wasForgotten) return null;
	const root = router?.state.matches.find(
		(match) => match.routeId === "__root__",
	);
	return root?.context?.site ?? null;
}

const sameInfo = (a: SiteInfo, b: SiteInfo) =>
	a.siteName === b.siteName && a.artwork === b.artwork;

export async function siteInfoForNavigation(): Promise<SiteInfo> {
	if (typeof window === "undefined") return getSiteInfo();

	const shown = known ?? infoSentWithPage();
	if (!shown) return fetchSiteInfo();

	fetchSiteInfo().then(
		(fresh) => {
			if (!sameInfo(fresh, shown) && router) {
				void refreshAllData(router, router.options.context.queryClient);
			}
		},
		() => {},
	);
	return shown;
}

export function forgetSiteInfo() {
	known = null;
	inFlight = null;
	wasForgotten = true;
}
