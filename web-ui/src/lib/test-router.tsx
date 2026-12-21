import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterContextProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

/** Lets a component with a `Link` render in a test, outside the app's router. */
export function TestRouter({ children }: { children: ReactNode }) {
	const router = createRouter({
		routeTree: createRootRoute(),
		history: createMemoryHistory(),
	});
	return (
		<RouterContextProvider router={router}>{children}</RouterContextProvider>
	);
}
