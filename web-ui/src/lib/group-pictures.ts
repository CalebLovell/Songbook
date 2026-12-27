import { illustrationUrlFor } from "~/lib/illustrations.ts";

/** Paintings shown per species group. */
export const PICTURES_SHOWN = 3;

export type GroupPicture = {
	sciName: string;
	comName: string;
	imageUrl: string;
};

// The animals beside each group: the best-known one of each kind its
// description names first, in the same order
// (station/tools/build_species_groups.py), so the pictures match the words.
// A group not listed here shows its icon.
export const GROUP_ANIMALS: Readonly<Record<string, readonly string[]>> = {
	birds: ["Cardinalis cardinalis", "Bubo virginianus", "Dryocopus pileatus"],
	wild_mammals: ["Sciurus carolinensis", "Canis latrans", "Tamias striatus"],
	domestic: ["Canis familiaris", "Felis catus", "Bos taurus"],
	human_nature: ["Siren", "Engine", "Train"],
	insects: [
		"Gryllus pennsylvanicus",
		"Pterophylla camellifolia",
		"Neotibicen canicularis",
	],
	frogs_toads: [
		"Pseudacris crucifer",
		"Lithobates catesbeianus",
		"Dryophytes versicolor",
	],
	reptiles: ["Crotalus horridus", "Gekko gecko", "Alligator mississippiensis"],
	fish: ["Ariopsis felis", "Cyprinus carpio", "Anguilla rostrata"],
};

/** The paintings beside each group, by group key. */
export function groupPictures(
	rows: readonly { sciName: string; comName: string }[],
): Map<string, GroupPicture[]> {
	const names = new Map(rows.map((row) => [row.sciName, row.comName]));
	return new Map(
		Object.entries(GROUP_ANIMALS).map(([group, animals]) => [
			group,
			animals.flatMap((sciName) => {
				const comName = names.get(sciName);
				const imageUrl = illustrationUrlFor(sciName);
				return comName && imageUrl ? [{ sciName, comName, imageUrl }] : [];
			}),
		]),
	);
}
