import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { openWritableDetectionsDb, sqlite } from "~/db/index.ts";
import { extractedDir } from "~/lib/audio.server.ts";
import { requireUnlocked } from "~/lib/auth.ts";
import {
	correctDetection,
	countReviewQueue,
	deleteDetectionDirectly,
	loadReviewPage,
	loadSpeciesCatalog,
	markDetectionUnsure,
	recategorizeDetection,
} from "~/lib/review.server.ts";
import { reviewSearchSchema, type SpeciesOption } from "~/lib/review-data.ts";
import { readHighlightThresholds } from "~/lib/settings-config.server.ts";

const rowIdSchema = z.object({ rowId: z.number().int().positive() });

export const getReviewPage = createServerFn({ method: "GET" })
	.middleware([requireUnlocked])
	.validator(reviewSearchSchema)
	.handler(async ({ data }) =>
		loadReviewPage(
			sqlite,
			extractedDir(),
			data,
			(await readHighlightThresholds()).rareMax,
		),
	);
export const getReviewCount = createServerFn({ method: "GET" })
	.middleware([requireUnlocked])
	.handler(async () =>
		countReviewQueue(sqlite, (await readHighlightThresholds()).rareMax),
	);
export const getReviewSpecies = createServerFn({ method: "GET" })
	.middleware([requireUnlocked])
	.handler(() => loadSpeciesCatalog());
export const confirmReviewDetection = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(rowIdSchema)
	.handler(({ data }) => {
		const writable = openWritableDetectionsDb();
		try {
			correctDetection(writable, data.rowId);
			return { ok: true };
		} finally {
			writable.close();
		}
	});
export const markReviewDetectionUnsure = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(rowIdSchema)
	.handler(({ data }) => {
		const writable = openWritableDetectionsDb();
		try {
			markDetectionUnsure(writable, data.rowId);
			return { ok: true };
		} finally {
			writable.close();
		}
	});
export const recategorizeReviewDetection = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(
		rowIdSchema.extend({
			sciName: z.string().max(200),
			comName: z.string().max(200),
		}),
	)
	.handler(async ({ data }) => {
		const writable = openWritableDetectionsDb();
		try {
			return await recategorizeDetection(
				writable,
				extractedDir(),
				data.rowId,
				data as SpeciesOption,
				loadSpeciesCatalog(),
			);
		} finally {
			writable.close();
		}
	});
export const deleteReviewDetection = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(rowIdSchema)
	.handler(async ({ data }) => {
		const writable = openWritableDetectionsDb();
		try {
			return await deleteDetectionDirectly(
				writable,
				extractedDir(),
				data.rowId,
			);
		} finally {
			writable.close();
		}
	});

export const reviewCountQuery = queryOptions({
	queryKey: ["review-count"],
	queryFn: () => getReviewCount(),
});
