import {
	Bird,
	Bug,
	createLucideIcon,
	Fish,
	type LucideIcon,
	PawPrint,
	Siren,
	Turtle,
} from "lucide-react";

import groupGenera from "~/lib/species-group-genera.json" with { type: "json" };

// Lucide has no frog, so this one is drawn to match its bug and turtle: a
// sitting frog from the side, on the same 24px grid.
const Frog = createLucideIcon("frog", [
	[
		"path",
		{
			d: "M12 6.5a3 3 0 0 1 6 0c2.2.3 4 1.5 4 3.3 0 2-2 3.2-5 3.2h-2",
			key: "head",
		},
	],
	[
		"path",
		{ d: "M12 6.5C7 8 2 13 2 17.5A2.5 2.5 0 0 0 4.5 20H14", key: "back" },
	],
	[
		"path",
		{
			d: "M11 20c2.5-2 2.5-6.5-1.5-6.5-2.3 0-3.5 1.5-3.5 3.5",
			key: "hind-leg",
		},
	],
	["path", { d: "M17.5 13v5a2 2 0 0 0 2 2H21", key: "front-leg" }],
	["path", { d: "M15 7h.01", key: "eye" }],
]);

// One icon per kind of sound, the same on every page. Mammals share the paw,
// wild or domestic: no single animal stands for all of them.
const GROUP_ICONS: Record<string, LucideIcon> = {
	birds: Bird,
	wild_mammals: PawPrint,
	domestic: PawPrint,
	human_nature: Siren,
	insects: Bug,
	frogs_toads: Frog,
	reptiles: Turtle,
	fish: Fish,
};

const ICON_BY_GENUS = new Map(
	Object.entries(groupGenera).flatMap(([group, genera]) =>
		genera.map((genus) => [genus, groupIcon(group)] as const),
	),
);

/** The icon for a species group. */
export function groupIcon(groupKey: string): LucideIcon {
	return GROUP_ICONS[groupKey] ?? PawPrint;
}

/** The icon for a species without a picture; a bird unless its genus says otherwise. */
export function speciesIcon(sciName: string): LucideIcon {
	const name = sciName.trim();
	// Sounds such as "Motor vehicle" have no genus, so the whole name is listed.
	return (
		ICON_BY_GENUS.get(name) ??
		ICON_BY_GENUS.get(name.split(/\s+/)[0] ?? "") ??
		Bird
	);
}
