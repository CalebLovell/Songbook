import { type RefObject, useEffect, useState } from "react";

import type { ShownCollageBird } from "~/lib/collage-birds.ts";
import type { CollageMask } from "~/lib/collage-layout.ts";
import { maskForBird } from "~/lib/collage-masks.ts";

const RESIZE_SETTLE_MS = 150;

export function useElementSize(ref: RefObject<HTMLElement | null>) {
	const [size, setSize] = useState<{ width: number; height: number } | null>(
		null,
	);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		let settle: ReturnType<typeof setTimeout> | undefined;
		let measured = false;
		const observer = new ResizeObserver(([entry]) => {
			const width = Math.floor(entry.contentRect.width);
			const height = Math.floor(entry.contentRect.height);
			const apply = () =>
				setSize((previous) =>
					previous?.width === width && previous.height === height
						? previous
						: { width, height },
				);
			clearTimeout(settle);
			if (measured) settle = setTimeout(apply, RESIZE_SETTLE_MS);
			else apply();
			measured = true;
		});
		observer.observe(element);
		return () => {
			clearTimeout(settle);
			observer.disconnect();
		};
	}, [ref]);
	return size;
}

export function useMasks(birds: ShownCollageBird[]): {
	birds: ShownCollageBird[];
	masks: CollageMask[];
} | null {
	const [masks, setMasks] = useState<{
		birds: ShownCollageBird[];
		masks: CollageMask[];
	} | null>(null);
	useEffect(() => {
		let cancelled = false;
		Promise.all(birds.map(maskForBird)).then((loaded) => {
			if (!cancelled) setMasks({ birds, masks: loaded });
		});
		return () => {
			cancelled = true;
		};
	}, [birds]);
	return masks;
}
