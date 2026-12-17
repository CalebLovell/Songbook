import { createServerFn } from "@tanstack/react-start";

import type { CollageSource } from "~/lib/collage-birds.ts";
import { readDisplayDay } from "~/lib/display-day.server.ts";
import type { ShownDay } from "~/lib/today.ts";

export type DisplayDay = { day: ShownDay; species: CollageSource[] };

/** One bird on the display, with what its page there shows. */
export type DisplayBird = CollageSource & {
	hourCounts: number[];
	/** HH:MM:SS, station time. */
	firstHeard: string;
	lastHeard: string;
};

export type DisplayDayDetail = { day: ShownDay; species: DisplayBird[] };

export const getDisplayDay = createServerFn({ method: "GET" }).handler(() =>
	readDisplayDay(),
);
