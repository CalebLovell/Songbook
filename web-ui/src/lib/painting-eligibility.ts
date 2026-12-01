import { isPainted } from "~/lib/illustrations.ts";
import { SOUND_CLASSES } from "~/lib/species-link.ts";

export function canRequestPainting(sciName: string | null): boolean {
	return !!sciName && !SOUND_CLASSES.has(sciName) && !isPainted(sciName);
}
