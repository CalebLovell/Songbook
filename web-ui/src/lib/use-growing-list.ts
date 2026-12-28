import { startTransition, useEffect, useState } from "react";

import { DEMO_BUILD } from "~/lib/demo-build.ts";

const FIRST = DEMO_BUILD ? 20 : Number.POSITIVE_INFINITY;
const STEP = 20;

/** In the demo, shows a long list's first items at once and adds the rest a few at a time, so the page never stalls on it. */
export function useGrowingList<T>(items: readonly T[]): readonly T[] {
	const [shown, setShown] = useState(FIRST);
	const more = shown < items.length;
	useEffect(() => {
		if (!more) return;
		const timer = setTimeout(() =>
			startTransition(() => setShown(shown + STEP)),
		);
		return () => clearTimeout(timer);
	}, [more, shown]);
	return more ? items.slice(0, shown) : items;
}
