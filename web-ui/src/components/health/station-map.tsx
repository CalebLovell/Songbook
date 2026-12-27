import { useQuery } from "@tanstack/react-query";
import { geoAzimuthalEquidistant, geoPath } from "d3-geo";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from "react";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";

import { ShellBar } from "~/components/ui/shell.tsx";
import { cn } from "~/lib/utils.ts";

// One zoom at every size, about 7.5 km to a pixel, so a short, wide map shows
// the same region as a tall one rather than a whole continent.
const PIXELS_PER_DEGREE = 15;

/** The map's box, edge to edge under the card's header and shared with the card
 * that waits for it. Short, so the cards beside it barely stretch. */
export const STATION_MAP_CLASS =
	"-mx-page -mt-page min-h-40 flex-1 @3xl:min-h-28";

function formatPlace(latitude: number, longitude: number): string {
	const ns = latitude >= 0 ? "N" : "S";
	const ew = longitude >= 0 ? "E" : "W";
	return `${Math.abs(latitude).toFixed(2)}° ${ns}, ${Math.abs(longitude).toFixed(2)}° ${ew}`;
}

type Outlines = {
	land: GeoJSON.FeatureCollection;
	lakes: GeoJSON.FeatureCollection;
	borders: GeoJSON.MultiLineString;
	regions: GeoJSON.MultiLineString;
};

// Natural Earth at 1:50m: land, lakes, countries and their states or
// provinces, from one file so the lakes and borders line up. Loaded only when
// the map is shown: it's about 1 MB.
async function loadOutlines(): Promise<Outlines> {
	const world = (await import("sane-topojson/dist/world_50m.json"))
		.default as unknown as Topology;
	const object = (name: string) => world.objects[name] as GeometryCollection;
	return {
		land: feature(world, object("land")) as GeoJSON.FeatureCollection,
		lakes: feature(world, object("lakes")) as GeoJSON.FeatureCollection,
		borders: mesh(world, object("countries"), (a, b) => a !== b),
		regions: mesh(world, object("subunits"), (a, b) => a !== b),
	};
}

function useSize(ref: RefObject<HTMLElement | null>): [number, number] {
	const [size, setSize] = useState<[number, number]>([0, 0]);
	useEffect(() => {
		const element = ref.current;
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			setSize([
				Math.round(entry.contentRect.width),
				Math.round(entry.contentRect.height),
			]);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return size;
}

/**
 * The land, lakes and borders around the station. A skeleton stays up until
 * the outlines are here.
 */
export function StationMap({
	place,
}: {
	place: { latitude: number; longitude: number };
}) {
	const box = useRef<HTMLDivElement>(null);
	const [width, height] = useSize(box);
	const outlines = useQuery({
		queryKey: ["map-outlines"],
		queryFn: loadOutlines,
		staleTime: Number.POSITIVE_INFINITY,
	});
	let map: ReactNode = null;
	if (outlines.data && width > 0 && height > 0) {
		const { latitude, longitude } = place;
		const projection = geoAzimuthalEquidistant()
			.rotate([-longitude, -latitude])
			.scale(PIXELS_PER_DEGREE * (180 / Math.PI))
			.translate([width / 2, height / 2])
			.clipAngle(
				Math.min(180, Math.hypot(width, height) / 2 / PIXELS_PER_DEGREE + 1),
			);
		const draw = geoPath(projection);
		const path = (shape: GeoJSON.FeatureCollection | GeoJSON.MultiLineString) =>
			draw(shape) ?? undefined;
		const [x, y] = projection([longitude, latitude]) ?? [width / 2, height / 2];
		map = (
			<svg
				width={width}
				height={height}
				className="absolute inset-0 block"
				role="img"
				aria-label={`Map with the station at ${formatPlace(latitude, longitude)}`}
			>
				<path
					d={path(outlines.data.land)}
					fill="var(--sage)"
					fillOpacity={0.18}
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<path
					d={path(outlines.data.lakes)}
					fill="var(--surface-strong)"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<path
					d={path(outlines.data.regions)}
					fill="none"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.3}
					strokeWidth={0.75}
				/>
				<path
					d={path(outlines.data.borders)}
					fill="none"
					stroke="var(--muted-foreground)"
					strokeOpacity={0.6}
					strokeWidth={1}
				/>
				<circle cx={x} cy={y} r={20} fill="var(--moss)" fillOpacity={0.2} />
				<circle
					cx={x}
					cy={y}
					r={6.5}
					fill="var(--moss)"
					stroke="var(--card)"
					strokeWidth={2}
				/>
			</svg>
		);
	}
	return (
		<div
			ref={box}
			className={cn(
				STATION_MAP_CLASS,
				"relative overflow-hidden border-b bg-surface-strong",
			)}
		>
			{map ?? <ShellBar className="absolute inset-0 rounded-none" />}
		</div>
	);
}
