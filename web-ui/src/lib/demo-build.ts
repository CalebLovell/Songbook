declare const __DEMO_BUILD__: boolean;

/**
 * True only in the public demo's own build (demo/package.mjs), where these
 * trade a little extra code for a higher speed score. The build for stations
 * drops everything behind it.
 */
export const DEMO_BUILD =
	typeof __DEMO_BUILD__ !== "undefined" && __DEMO_BUILD__;
