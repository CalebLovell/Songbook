import { z } from "zod";

import { commonNameSafe } from "~/lib/audio.ts";
import { pageParam } from "~/lib/search-schema.ts";

export const reviewSearchSchema = z.object({ page: pageParam });
export type ReviewSearch = z.output<typeof reviewSearchSchema>;
export const REVIEW_PAGE_SIZE = 10;
export type SpeciesOption = { sciName: string; comName: string };

export type ReviewChange =
	| { kind: "correct"; rowId: number }
	| { kind: "unsure"; rowId: number }
	| { kind: "delete"; rowId: number }
	| { kind: "recategorize"; rowId: number; species: SpeciesOption };

export const REVIEW_OUTCOMES: Record<ReviewChange["kind"], string> = {
	correct: "Marked correct.",
	unsure: "Marked not sure.",
	delete: "Deleted.",
	recategorize: "Bird changed.",
};

export const UNSURE_NOTE =
	"Marked as not sure in review. This may be a different bird.";

export const UNSURE_SPECIES_NOTE =
	"Every recording of this bird is marked as not sure. It may not have been here.";

// What follows the species in a clip's name: <P>-<date>-songbook-[RTSP_<n>-]<time>.<ext>.
// On the Pi the time is HH:MM:SS; dev clips on Windows write HH-MM-SS.
const CLIP_NAME_REST =
	/^\d+-\d{4}-\d{2}-\d{2}-songbook-(?:RTSP_\d+-)?\d{2}[:-]\d{2}[:-]\d{2}\.[a-z0-9]+$/i;

/** The clip's name under its new species, keeping the rest; null for a name
 * that isn't a Songbook clip of the old species. */
export function recategorizedFileName(
	fileName: string,
	oldCommonName: string,
	newCommonName: string,
): string | null {
	const prefix = `${commonNameSafe(oldCommonName)}-`;
	if (!fileName.startsWith(prefix)) return null;
	const rest = fileName.slice(prefix.length);
	return CLIP_NAME_REST.test(rest)
		? `${commonNameSafe(newCommonName)}-${rest}`
		: null;
}
