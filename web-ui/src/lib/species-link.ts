import ebirdCodes from "~/lib/ebird-codes.json";
import inaturalistTaxa from "~/lib/inaturalist-taxa.json";

const EBIRD_CODES: Record<string, string> = {
	...ebirdCodes,
	"Amblyornis newtoniana": "golbow1",
	"Brachypodius melanocephalos": "blhbul1",
	"Leucolia violiceps": "vichum",
};

const INATURALIST_TAXA: Record<string, number> = inaturalistTaxa;

export const SOUND_CLASSES = new Set([
	// BirdNET+ V3's Anthropogenic, Geophony and Music classes
	"Aircraft",
	"Boat",
	"Chainsaw",
	"Engine",
	"Explosion",
	"Fire",
	"Fireworks",
	"Gun",
	"Hammer",
	"Motor vehicle",
	"Music",
	"Power tool",
	"Sawing",
	"Siren",
	"Train",
	"Vehicle horn",
	// and people
	"Homo sapiens",
	"Human",
]);

export type SpeciesLink = { href: string; site: "eBird" | "iNaturalist" };

export function speciesLinkFor(sciName: string): SpeciesLink | null {
	const code = EBIRD_CODES[sciName];
	if (code) return { href: `https://ebird.org/species/${code}`, site: "eBird" };
	if (SOUND_CLASSES.has(sciName)) return null;
	const taxon = INATURALIST_TAXA[sciName];
	const href = taxon
		? `https://www.inaturalist.org/taxa/${taxon}`
		: `https://www.inaturalist.org/taxa/search?q=${encodeURIComponent(sciName)}`;
	return { href, site: "iNaturalist" };
}
