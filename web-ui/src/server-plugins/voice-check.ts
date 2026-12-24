import { definePlugin } from "nitro";

import { isDemo } from "~/lib/demo.server.ts";
import { keepCheckingNewBestClips } from "~/lib/voice-check.server.ts";

export default definePlugin(() => {
	// The demo's clips were checked for voices when they were picked, and
	// its songbook.db is rebuilt from scratch.
	if (isDemo()) return;
	keepCheckingNewBestClips();
});
