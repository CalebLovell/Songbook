import "@tanstack/react-start/server-only";

import { readdirSync } from "node:fs";
import path from "node:path";
import { crc32 } from "node:zlib";

const pools = new Map<string, string[]>();

/**
 * The demo station's detections share a small pool of clips per species, in
 * <clips>/pool/<species>/ (written by demo/build.py). A detection plays
 * the one its file name hashes to, the same pick build.py makes.
 */
export function demoPoolClip(
	root: string,
	speciesDir: string,
	fileName: string,
): string | null {
	if (!speciesDir || speciesDir.includes("/") || speciesDir.includes("\\")) {
		return null;
	}
	if (speciesDir === "." || speciesDir === "..") return null;
	const folder = path.join(path.resolve(root), "pool", speciesDir);
	let names = pools.get(folder);
	if (!names) {
		try {
			names = readdirSync(folder).sort();
		} catch {
			names = [];
		}
		pools.set(folder, names);
	}
	if (names.length === 0) return null;
	return path.join(folder, names[crc32(fileName) % names.length]);
}
