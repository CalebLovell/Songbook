import { createElement, Fragment, type ReactNode } from "react";

export const PAGE_HEADERS = {
	today: {
		title: "Today",
		description: "A live view of the day's bird activity.",
	},
	birds: {
		title: "All Birds",
		sectionDescription: "Every species this station has recorded.",
		description: (
			detections: ReactNode,
			species: ReactNode,
			oneDetection: boolean,
		) =>
			createElement(
				Fragment,
				null,
				"This station has recorded ",
				detections,
				` total ${oneDetection ? "detection" : "detections"} from `,
				species,
				" species.",
			),
	},
	timeline: {
		description: "Every detection, by species, over the selected time period.",
		missingSection: "Timeline",
		missingDescription: "What this station heard, by day, week, month or year.",
	},
	detections: {
		title: "Detections",
		description: "Browse, filter, and manage every individual detection.",
	},
	review: {
		title: "Verify birds",
		description: "Confirm or correct uncertain detections.",
	},
	learn: {
		title: "Learn the calls",
		description: "A listening quiz built from this station's own recordings.",
	},
	speciesFilter: {
		title: "Filters",
		description:
			"A sound is saved only if it passes Groups, Location and Rare. Exceptions overrule them.",
	},
	station: {
		title: "Station",
		description: "How the station is doing, how it listens, and what it needs.",
	},
	settings: {
		title: "Settings",
		description: "How birds look, sound and get called out across the site.",
	},
} as const;
