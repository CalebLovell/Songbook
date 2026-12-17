import "@tanstack/react-start/server-only";

import { count, desc, eq, max, min, sql } from "drizzle-orm";

import { db } from "~/db/index.ts";
import { detections } from "~/db/schema.ts";
import type { DisplayBird, DisplayDayDetail } from "~/lib/display-day.ts";
import { stationToday } from "~/lib/station-time.ts";
import { addDays } from "~/lib/timeline-window.ts";

async function speciesOn(date: string): Promise<DisplayBird[]> {
	const total = count();
	const birds = await db
		.select({
			comName: detections.Com_Name,
			sciName: detections.Sci_Name,
			count: total,
			firstHeard: min(detections.Time),
			lastHeard: max(detections.Time),
		})
		.from(detections)
		.where(eq(detections.Date, date))
		.groupBy(detections.Com_Name)
		.orderBy(desc(total), detections.Com_Name);
	if (birds.length === 0) return [];
	const hour = sql<string>`substr(${detections.Time}, 1, 2)`;
	const hours = await db
		.select({ comName: detections.Com_Name, hour, count: count() })
		.from(detections)
		.where(eq(detections.Date, date))
		.groupBy(detections.Com_Name, hour);
	const byName = new Map<string, number[]>();
	for (const row of hours) {
		const counts = byName.get(row.comName) ?? Array<number>(24).fill(0);
		const index = Number(row.hour);
		if (index >= 0 && index < 24) counts[index] = row.count;
		byName.set(row.comName, counts);
	}
	return birds.map((bird) => ({
		...bird,
		firstHeard: bird.firstHeard ?? "",
		lastHeard: bird.lastHeard ?? "",
		hourCounts: byName.get(bird.comName) ?? Array<number>(24).fill(0),
	}));
}

/** Today's birds, or yesterday's until the first one today, as on the Today page. */
export async function readDisplayDay(): Promise<DisplayDayDetail> {
	const today = stationToday();
	const species = await speciesOn(today);
	if (species.length > 0) return { day: "today", species };
	const before = await speciesOn(addDays(today, -1));
	return { day: before.length > 0 ? "yesterday" : "today", species: before };
}
