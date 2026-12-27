export const LEARN_POOLS = ["common", "uncommon", "rare", "all"] as const;
export type LearnPool = (typeof LEARN_POOLS)[number];

export type FamiliarityPool = Exclude<LearnPool, "all">;

export const LEARN_POOL_LABELS: Record<LearnPool, string> = {
	common: "Common",
	uncommon: "Uncommon",
	rare: "Rare",
	all: "All",
};

export const COMMON_SHARE = 1 / 3;
export const COMMON_FLOOR = 20;
export const SETTLING_DAYS = 7;

export type PoolThresholds = {
	rareMax: number;
	commonMin: number;
};

export function commonMinimum(
	detectionCounts: Iterable<number>,
	rareMax: number,
): number {
	const lowest = Math.max(COMMON_FLOOR, rareMax + 1);
	const ranked = [...detectionCounts]
		.filter((count) => count > rareMax)
		.sort((a, b) => b - a);
	const cutoff = ranked[Math.ceil(ranked.length * COMMON_SHARE) - 1];
	return Math.max(lowest, cutoff ?? lowest);
}

export function familiarityPool(
	detections: number,
	{ rareMax, commonMin }: PoolThresholds,
): FamiliarityPool {
	if (detections <= rareMax) return "rare";
	if (detections >= commonMin) return "common";
	return "uncommon";
}

/** One short line per pool, stating the cutoffs in use now. */
export function learnPoolDescriptions({
	rareMax,
	commonMin,
}: PoolThresholds): Record<LearnPool, string> {
	const heard = (range: string) => `Heard ${range} times`;
	const between =
		rareMax + 1 === commonMin - 1
			? `${rareMax + 1}`
			: `${(rareMax + 1).toLocaleString("en-US")} to ${(commonMin - 1).toLocaleString("en-US")}`;
	return {
		common: `${heard(commonMin.toLocaleString("en-US"))} or more`,
		uncommon:
			commonMin - 1 > rareMax ? heard(between) : "None at this station yet",
		rare: rareMax === 1 ? "Heard once" : `${heard(String(rareMax))} or fewer`,
		all: "Every bird with a recording",
	};
}
