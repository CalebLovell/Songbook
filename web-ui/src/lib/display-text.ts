import type { DisplayDay } from "~/lib/display-day.ts";
import { plural } from "~/lib/number-format.ts";

export const NO_BIRDS_YET = "No birds yet";

/** The counts beside the logo, the same on every kind of display. */
export function displayText({ day, species }: DisplayDay) {
	const detections = species.reduce((sum, bird) => sum + bird.count, 0);
	const number = (value: number) => value.toLocaleString("en-US");
	return {
		/** Named only when the birds shown are yesterday's. */
		day: day === "yesterday" ? "Yesterday" : null,
		detections: number(detections),
		detectionsWord: plural(detections, "detection"),
		species: number(species.length),
		speciesWord: "species",
	};
}

/** What List and Activity say at the top, where the collage has its counts. */
export const VIEW_TITLES = {
	list: "Busiest first",
	activity: "Hour by hour",
} as const;
