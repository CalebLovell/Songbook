import "@tanstack/react-start/server-only";

import { count, desc, eq } from "drizzle-orm";

import { db } from "~/db/index.ts";
import { detections } from "~/db/schema.ts";
import type { DisplayDay } from "~/lib/display-day.ts";
import { stationToday } from "~/lib/station-time.ts";
import { addDays } from "~/lib/timeline-window.ts";

async function speciesOn(date: string) {
	const total = count();
	return db
		.select({
			comName: detections.Com_Name,
			sciName: detections.Sci_Name,
			count: total,
		})
		.from(detections)
		.where(eq(detections.Date, date))
		.groupBy(detections.Com_Name)
		.orderBy(desc(total), detections.Com_Name);
}

/** Today's birds, or yesterday's until the first one today, as on the Today page. */
export async function readDisplayDay(): Promise<DisplayDay> {
	const today = stationToday();
	const species = await speciesOn(today);
	if (species.length > 0) return { day: "today", species };
	const before = await speciesOn(addDays(today, -1));
	return { day: before.length > 0 ? "yesterday" : "today", species: before };
}
