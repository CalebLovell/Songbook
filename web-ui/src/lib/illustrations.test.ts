import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";

import { BUNDLED_PHOTOS } from "./bundled-photos.ts";
import {
	illustrationUrlFor,
	isPainted,
	isPhotoUrl,
	paintedBoundsFor,
	photoInPlaceOfPainting,
} from "./illustrations.ts";
import { PAINTED_SLUGS } from "./painted-species.ts";

const PHOTO = "https://inaturalist-open-data.s3.amazonaws.com/x.jpg";

test("painting wins over photo", () => {
	const photos = { "cardinalis-cardinalis": PHOTO };
	assert.equal(
		illustrationUrlFor("Cardinalis cardinalis", "perched", photos),
		"/illustrations/cardinalis-cardinalis.webp",
	);
});

test("unpainted species falls back to photo", () => {
	const photos = { "turdus-nonexistens": PHOTO };
	assert.equal(
		illustrationUrlFor("Turdus nonexistens", "perched", photos),
		PHOTO,
	);
	assert.equal(
		illustrationUrlFor("Turdus nonexistens", "flight", photos),
		PHOTO,
	);
});

test("unknown species is null", () => {
	assert.equal(illustrationUrlFor("Turdus nonexistens", "perched", {}), null);
});

test("isPhotoUrl tells photos from paintings", () => {
	assert.equal(isPhotoUrl(PHOTO), true);
	assert.equal(isPhotoUrl("/illustrations/x.webp"), false);
});

test("a release version is part of the painting URL, so a repaint is fetched anew", () => {
	assert.equal(
		illustrationUrlFor("Cardinalis cardinalis", "perched", {}, "1.48.0"),
		"/illustrations/cardinalis-cardinalis.webp?v=1.48.0",
	);
	assert.equal(
		illustrationUrlFor(
			"Turdus nonexistens",
			"perched",
			{ "turdus-nonexistens": PHOTO },
			"1.48.0",
		),
		PHOTO,
	);
});

test("a versioned painting URL still finds its bounds and its photo", () => {
	const url = "/illustrations/cardinalis-cardinalis.webp?v=1.48.0";
	assert.deepEqual(
		paintedBoundsFor(url),
		paintedBoundsFor("/illustrations/cardinalis-cardinalis.webp"),
	);
	assert.notEqual(paintedBoundsFor(url), null);
	assert.equal(
		photoInPlaceOfPainting("/illustrations/x-2.webp?v=1", { x: PHOTO }),
		PHOTO,
	);
});

test("birds renamed by BirdNET+ V3 keep their painting", () => {
	assert.equal(isPainted("Leuconotopicus villosus"), true);
	assert.equal(
		illustrationUrlFor("Leuconotopicus villosus", "perched", {}, null),
		"/illustrations/dryobates-villosus.webp",
	);
});

test("the American Herring Gull, split by BirdNET+ V3, keeps the Herring Gull painting", () => {
	assert.equal(
		illustrationUrlFor("Larus smithsonianus", "perched", {}, null),
		"/illustrations/larus-argentatus.webp",
	);
});

test("an unpainted species shows its bundled photo before its linked one", () => {
	const slug = [...BUNDLED_PHOTOS].find((name) => !PAINTED_SLUGS.has(name));
	assert.ok(slug);
	const sciName = slug.replace("-", " ");
	assert.equal(
		illustrationUrlFor(sciName, "perched", { [slug]: PHOTO }),
		`/photos/${slug}.webp`,
	);
});

test("every bundled photo has its file, and every file is listed", () => {
	const files = readdirSync(new URL("../../public/photos", import.meta.url));
	assert.deepEqual(
		files.map((file) => file.replace(/\.webp$/, "")).sort(),
		[...BUNDLED_PHOTOS].sort(),
	);
});
