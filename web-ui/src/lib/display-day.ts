import { createServerFn } from "@tanstack/react-start";

import type { CollageSource } from "~/lib/collage-birds.ts";
import { readDisplayDay } from "~/lib/display-day.server.ts";
import type { ShownDay } from "~/lib/today.ts";

export type DisplayDay = {
	day: ShownDay;
	species: CollageSource[];
	/** The station date shown, YYYY-MM-DD: it picks the day's flying birds. */
	date?: string;
};

/** One bird on the display, with what its page there shows. */
export type DisplayBird = CollageSource & {
	hourCounts: number[];
	/** HH:MM:SS, station time. */
	firstHeard: string;
	lastHeard: string;
};

/** The shown day's sunrise and sunset, in minutes after midnight, station time. */
export type DisplaySun = { sunrise: number; sunset: number };

export type DisplayDayDetail = {
	day: ShownDay;
	/** The station date shown, YYYY-MM-DD: it picks the day's flying birds. */
	date?: string;
	species: DisplayBird[];
	/** Null with no station location, or a day the sun doesn't rise and set. */
	sun?: DisplaySun | null;
};

export const getDisplayDay = createServerFn({ method: "GET" }).handler(() =>
	readDisplayDay(),
);
