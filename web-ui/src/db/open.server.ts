import { DatabaseSync } from "node:sqlite";

const BUSY_TIMEOUT_MS = 5000;

export function openDetectionsDatabase(
	databasePath: string,
	{ readOnly }: { readOnly: boolean },
): DatabaseSync {
	const database = new DatabaseSync(databasePath, { readOnly });
	// Not the constructor's `timeout` option: that needs Node 22.16, and engines allows 22.13.
	database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
	return database;
}
