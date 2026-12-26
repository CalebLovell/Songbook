import { APP_VERSION } from "~/lib/app-version.ts";
import { BUNDLED_PHOTOS } from "~/lib/bundled-photos.ts";
import {
	PAINTED_BOUNDS,
	PAINTED_FLIGHT_SLUGS,
	PAINTED_SLUGS,
	type PaintedBounds,
} from "~/lib/painted-species.ts";
import { REFERENCE_PHOTOS } from "~/lib/reference-photos.ts";

export type IllustrationPose = "perched" | "flight";

export const ARTWORK_PREFERENCES = ["illustrations", "photos"] as const;
export type ArtworkPreference = (typeof ARTWORK_PREFERENCES)[number];
export const DEFAULT_ARTWORK_PREFERENCE: ArtworkPreference = "illustrations";

// BirdNET+ V3 renamed these birds; their artwork is filed under the old name.
const RENAMED_SPECIES: Record<string, string> = {
	"Anarhynchus nivosus": "Charadrius nivosus",
	"Astur cooperii": "Accipiter cooperii",
	"Hesperiphona vespertina": "Coccothraustes vespertinus",
	"Icterus bullockiorum": "Icterus bullockii",
	"Larus smithsonianus": "Larus argentatus",
	"Leuconotopicus villosus": "Dryobates villosus",
	"Nannus hiemalis": "Troglodytes hiemalis",
	"Nannus pacificus": "Troglodytes pacificus",
};

function slugify(sciName: string): string {
	const name = sciName.trim();
	return (RENAMED_SPECIES[name] ?? name).toLowerCase().replaceAll(/\s+/g, "-");
}

export function isPainted(sciName: string): boolean {
	return PAINTED_SLUGS.has(slugify(sciName));
}

export function illustrationUrlFor(
	sciName: string,
	pose: IllustrationPose = "perched",
	photos: Record<string, string> = REFERENCE_PHOTOS,
	version: string | null = APP_VERSION,
): string | null {
	const slug = slugify(sciName);
	if (!PAINTED_SLUGS.has(slug)) return photoFor(slug, photos);
	const flight = pose === "flight" && PAINTED_FLIGHT_SLUGS.has(slug);
	return `/illustrations/${slug}${flight ? "-2" : ""}.webp${releaseQuery(version)}`;
}

export function releaseQuery(version: string | null): string {
	return version ? `?v=${encodeURIComponent(version)}` : "";
}

export function paintingStem(imageUrl: string): string | null {
	return (
		imageUrl.match(/^\/illustrations\/([a-z0-9-]+)\.webp(?:\?[^#]*)?$/)?.[1] ??
		null
	);
}

export function isPhotoUrl(url: string): boolean {
	return url.startsWith("https://") || url.startsWith("/photos/");
}

export function photoInPlaceOfPainting(
	imageUrl: string,
	photos: Record<string, string> = REFERENCE_PHOTOS,
): string {
	const slug = paintingStem(imageUrl)?.replace(/-2$/, "");
	if (!slug) return imageUrl;
	return photoFor(slug, photos) ?? imageUrl;
}

function photoFor(slug: string, photos: Record<string, string>): string | null {
	if (BUNDLED_PHOTOS.has(slug)) return `/photos/${slug}.webp`;
	return photos[slug] ?? null;
}

/** The species' photo at its source: a web address other sites can load. */
export function linkedPhotoFor(sciName: string): string | null {
	return REFERENCE_PHOTOS[slugify(sciName)] ?? null;
}

export function paintedBoundsFor(imageUrl: string): PaintedBounds | null {
	const stem = paintingStem(imageUrl);
	return (stem && PAINTED_BOUNDS[stem]) || null;
}
