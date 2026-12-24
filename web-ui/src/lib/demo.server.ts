/**
 * The public demo station (demo/ at the repository root): sample data,
 * everyone sees everything, nothing can be changed. Set SONGBOOK_DEMO=1 on
 * the server; a station never sets it.
 */
export function isDemo(): boolean {
	return process.env.SONGBOOK_DEMO === "1";
}
