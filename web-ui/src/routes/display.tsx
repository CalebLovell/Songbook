import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { DisplayMode } from "~/components/display-mode.tsx";
import { getDisplayDay } from "~/lib/display-day.ts";
import { pageHead } from "~/lib/link-preview.ts";
import { prefetchInBrowser } from "~/lib/query-client.ts";

const displayDayQuery = queryOptions({
	queryKey: ["display-day"],
	queryFn: () => getDisplayDay(),
	refetchInterval: 60_000,
	// A screen on a wall is never the focused window.
	refetchIntervalInBackground: true,
});

export const Route = createFileRoute("/display")({
	head: () =>
		pageHead("Display", "Today's birds, full screen, for a display at home."),
	loader: ({ context }) => {
		prefetchInBrowser(context.queryClient, displayDayQuery);
	},
	component: Display,
});

function Display() {
	const { data: day, isError } = useQuery(displayDayQuery);
	return <DisplayMode day={day} offline={isError} />;
}
