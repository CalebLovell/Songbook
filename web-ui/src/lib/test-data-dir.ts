// For tests that load the database module, which opens the station's database
// on import: import this first so that is a scratch file, not ~/songbook-data.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

if (process.env.SONGBOOK_DATA_DIR === undefined) {
	const directory = path.join(tmpdir(), "songbook-web-ui-tests");
	mkdirSync(directory, { recursive: true });
	process.env.SONGBOOK_DATA_DIR = directory;
}
