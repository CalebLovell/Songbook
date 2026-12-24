import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
	loadSettingsPageData,
	resetPreferences,
	restartStation,
	saveDetectionSettings,
	savePreferences,
	saveStationSettings,
	saveUpdateSettings,
} from "./settings.server.ts";
import {
	detectionSettingsSchema,
	preferencesSchema,
	stationSettingsSchema,
	updateSettingsSchema,
} from "./settings-data.ts";

export const getSettingsPage = createServerFn({ method: "GET" }).handler(() =>
	loadSettingsPageData(),
);

export const saveStationSettingsFn = createServerFn({ method: "POST" })
	.validator(stationSettingsSchema)
	.handler(({ data }) => saveStationSettings(data));

export const saveDetectionSettingsFn = createServerFn({ method: "POST" })
	.validator(detectionSettingsSchema)
	.handler(({ data }) => saveDetectionSettings(data));

export const savePreferencesFn = createServerFn({ method: "POST" })
	.validator(preferencesSchema)
	.handler(({ data }) => savePreferences(data));

export const resetPreferencesFn = createServerFn({ method: "POST" }).handler(
	() => resetPreferences(),
);

export const saveUpdateSettingsFn = createServerFn({ method: "POST" })
	.validator(updateSettingsSchema)
	.handler(({ data }) => saveUpdateSettings(data));

export const restartStationFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			card: z
				.enum(["station", "detection", "highlights", "artwork", "updates"])
				.optional(),
		}),
	)
	.handler(({ data }) => restartStation(data.card));
