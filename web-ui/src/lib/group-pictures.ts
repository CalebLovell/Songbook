import { illustrationUrlFor } from "~/lib/illustrations.ts";

/** Paintings shown per species group. */
export const PICTURES_SHOWN = 3;

export type GroupPicture = {
	sciName: string;
	comName: string;
	imageUrl: string;
};

type Kind = {
	/** The word for it in the group's description. */
	word: string;
	/** Shown until the station has heard one. */
	usual: string;
	/** What counts as one: whole genera, or single species. */
	names: readonly string[];
};

// One picture per kind of animal the group's description names, in its order
// (station/tools/build_species_groups.py), so the pictures match the words.
// A group not listed here shows its icon.
export const GROUP_KINDS: Readonly<Record<string, readonly Kind[]>> = {
	birds: [
		{
			word: "songbirds",
			usual: "Cardinalis cardinalis",
			// The familiar ones: a crow is a songbird too, but doesn't look the part.
			names: [
				"Baeolophus",
				"Cardinalis",
				"Erithacus",
				"Haemorhous",
				"Icterus",
				"Junco",
				"Melospiza",
				"Passerina",
				"Pheucticus",
				"Piranga",
				"Poecile",
				"Setophaga",
				"Sialia",
				"Spinus",
				"Thryothorus",
				"Turdus",
				"Zonotrichia",
			],
		},
		{
			word: "owls",
			usual: "Bubo virginianus",
			names: [
				"Aegolius",
				"Asio",
				"Athene",
				"Bubo",
				"Glaucidium",
				"Megascops",
				"Micrathene",
				"Psiloscops",
				"Strix",
				"Surnia",
				"Tyto",
			],
		},
		{
			word: "woodpeckers",
			usual: "Melanerpes carolinus",
			names: [
				"Colaptes",
				"Dryobates",
				"Dryocopus",
				"Leuconotopicus",
				"Melanerpes",
				"Picoides",
				"Sphyrapicus",
			],
		},
	],
	wild_mammals: [
		{
			word: "squirrels",
			usual: "Sciurus carolinensis",
			names: ["Sciurus", "Tamiasciurus"],
		},
		{
			word: "chipmunks",
			usual: "Tamias striatus",
			names: ["Neotamias", "Tamias"],
		},
		// The species, not the genus: a wolf isn't a coyote.
		{ word: "coyotes", usual: "Canis latrans", names: ["Canis latrans"] },
	],
	domestic: [
		{ word: "dogs", usual: "Canis familiaris", names: ["Canis familiaris"] },
		{ word: "cats", usual: "Felis catus", names: ["Felis catus"] },
		{ word: "cattle", usual: "Bos taurus", names: ["Bos taurus"] },
	],
	human_nature: [
		{ word: "sirens", usual: "Siren", names: ["Siren"] },
		{ word: "engines", usual: "Engine", names: ["Engine"] },
		{ word: "trains", usual: "Train", names: ["Train"] },
	],
	insects: [
		{ word: "crickets", usual: "Gryllus pennsylvanicus", names: ["Gryllus"] },
		{
			word: "katydids",
			usual: "Pterophylla camellifolia",
			names: ["Pterophylla"],
		},
		{ word: "cicadas", usual: "Neotibicen canicularis", names: ["Neotibicen"] },
	],
	frogs_toads: [
		{
			word: "spring peepers",
			usual: "Pseudacris crucifer",
			names: ["Pseudacris crucifer"],
		},
		{
			word: "bullfrogs",
			usual: "Lithobates catesbeianus",
			names: ["Lithobates catesbeianus"],
		},
		{
			word: "tree frogs",
			usual: "Dryophytes versicolor",
			names: ["Dryophytes"],
		},
	],
	reptiles: [
		{ word: "rattlesnakes", usual: "Crotalus horridus", names: ["Crotalus"] },
		{ word: "geckos", usual: "Gekko gecko", names: ["Gekko"] },
		{
			word: "alligators",
			usual: "Alligator mississippiensis",
			names: ["Alligator mississippiensis"],
		},
	],
	fish: [
		{ word: "catfish", usual: "Ariopsis felis", names: ["Ariopsis felis"] },
		{ word: "carp", usual: "Cyprinus carpio", names: ["Cyprinus carpio"] },
		{ word: "eels", usual: "Anguilla rostrata", names: ["Anguilla"] },
	],
};

type PictureRow = {
	sciName: string;
	comName: string;
	group: string | null;
	history: { detections: number };
};

/**
 * The paintings beside each group: for each kind its description names, the
 * painted species the station has heard most, or the usual one if it has heard none.
 */
export function groupPictures(
	rows: readonly PictureRow[],
): Map<string, GroupPicture[]> {
	const pictures = new Map<string, GroupPicture[]>();
	for (const [group, kinds] of Object.entries(GROUP_KINDS)) {
		const painted = rows.filter(
			(row) => row.group === group && illustrationUrlFor(row.sciName),
		);
		const chosen = kinds.flatMap((kind) => {
			const names = new Set(kind.names);
			let best: PictureRow | undefined;
			for (const row of painted) {
				const genus = row.sciName.split(" ")[0] ?? "";
				if (!names.has(row.sciName) && !names.has(genus)) continue;
				const more = row.history.detections - (best?.history.detections ?? -1);
				if (more > 0 || (more === 0 && row.sciName === kind.usual)) best = row;
			}
			const imageUrl = best && illustrationUrlFor(best.sciName);
			return best && imageUrl
				? [{ sciName: best.sciName, comName: best.comName, imageUrl }]
				: [];
		});
		if (chosen.length > 0) pictures.set(group, chosen.slice(0, PICTURES_SHOWN));
	}
	return pictures;
}
