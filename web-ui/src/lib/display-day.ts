import { createServerFn } from "@tanstack/react-start";

import type { CollageSource } from "~/lib/collage-birds.ts";
import { readDisplayDay } from "~/lib/display-day.server.ts";
import type { ShownDay } from "~/lib/today.ts";

export type DisplayDay = { day: ShownDay; species: CollageSource[] };

export const getDisplayDay = createServerFn({ method: "GET" }).handler(() =>
	readDisplayDay(),
);
