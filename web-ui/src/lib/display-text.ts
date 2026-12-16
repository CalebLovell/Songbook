import type { DisplayDay } from "~/lib/display-day.ts";
import { plural } from "~/lib/number-format.ts";

export const NO_BIRDS_YET = "No birds yet";

/** The two lines over the birds, the same on every kind of display. */
export function displayText({ day, species }: DisplayDay) {
	const detections = species.reduce((sum, bird) => sum + bird.count, 0);
	const number = (value: number) => value.toLocaleString("en-US");
	return {
		title: `${number(species.length)} species ${day}`,
		note: `${number(detections)} ${plural(detections, "detection")}`,
	};
}
