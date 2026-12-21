import "@tanstack/react-start/server-only";

import path from "node:path";

import { clipsDir } from "./station-paths.server.ts";

export { clipsDir };

const EXTENSION_MIME: Record<string, string> = {
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".flac": "audio/flac",
	".ogg": "audio/ogg",
};

export function resolveClipFile(relativePath: string): string | null {
	const root = clipsDir();
	const resolved = path.resolve(root, relativePath);
	if (resolved !== root && !resolved.startsWith(root + path.sep)) {
		return null;
	}
	return resolved;
}

export function mimeTypeFor(filePath: string): string {
	return (
		EXTENSION_MIME[path.extname(filePath).toLowerCase()] ??
		"application/octet-stream"
	);
}
