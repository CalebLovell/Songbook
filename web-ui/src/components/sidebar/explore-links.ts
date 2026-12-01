import { linkOptions } from "@tanstack/react-router";
import { CalendarRange, Feather, Lightbulb, Sun } from "lucide-react";

export const EXPLORE_LINKS = [
	{ label: "Today", icon: Sun, link: linkOptions({ to: "/today" }) },
	{
		label: "Timeline",
		icon: CalendarRange,
		link: linkOptions({
			to: "/timeline",
			activeOptions: { includeSearch: false },
		}),
	},
	{
		label: "All Birds",
		icon: Feather,
		link: linkOptions({ to: "/birds", activeOptions: { exact: true } }),
	},
	{ label: "Learn", icon: Lightbulb, link: linkOptions({ to: "/learn" }) },
] as const;
