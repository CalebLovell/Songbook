import "@tanstack/react-start/server-only";

import { rm } from "node:fs/promises";
import path from "node:path";

import { commonNameSafe } from "~/lib/audio.ts";
import { isDemo } from "~/lib/demo.server.ts";
import { demoPoolClip } from "~/lib/demo-clips.server.ts";

export type DetectionClipIdentity = {
	date: string;
	commonName: string;
	fileName: string;
};

function isSafePathSegment(value: string): boolean {
	return (
		value.length > 0 &&
		value !== "." &&
		value !== ".." &&
		!value.includes("/") &&
		!value.includes("\\")
	);
}

export function resolveDetectionClipPath(
	root: string,
	clip: DetectionClipIdentity,
): string | null {
	const resolvedRoot = path.resolve(root);
	const commonName = commonNameSafe(clip.commonName);
	if (isDemo()) return demoPoolClip(resolvedRoot, commonName, clip.fileName);
	if (![clip.date, commonName, clip.fileName].every(isSafePathSegment)) {
		return null;
	}
	const candidate = path.resolve(
		resolvedRoot,
		"By_Date",
		clip.date,
		commonName,
		clip.fileName,
	);

	return candidate.startsWith(`${resolvedRoot}${path.sep}`) ? candidate : null;
}

export async function removeClipFile(
	root: string,
	clip: DetectionClipIdentity,
): Promise<"deleted" | "missing" | "failed"> {
	// A demo clip is shared by many detections; the demo never deletes.
	if (isDemo()) return "failed";
	const filePath = resolveDetectionClipPath(root, clip);
	if (!filePath) return "failed";
	try {
		await rm(filePath);
		return "deleted";
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT"
			? "missing"
			: "failed";
	}
}
