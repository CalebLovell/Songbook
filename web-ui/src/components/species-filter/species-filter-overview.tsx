import { RotateCcw } from "lucide-react";
import { useId } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ShellSized } from "~/components/ui/shell.tsx";
import { cn } from "~/lib/utils.ts";
import {
	OnOffSwitch,
	STEP_DESCRIPTION_CLASS,
	SWITCH_ROW_CLASS,
} from "./species-filter-steps.tsx";

export type SpeciesCheck = "location" | "rare";

export const CHECK_TITLES: Record<SpeciesCheck, string> = {
	location: "Location",
	rare: "Rare species",
};

// One short line, so it fits beside the switch on a phone too.
const CHECK_DESCRIPTIONS: Record<SpeciesCheck, string> = {
	location: "Saves only species found nearby.",
	rare: "Rare species need a clearer call.",
};
const RARE_NEEDS_LOCATION = "Works only while Location is on.";

const CHECKS: readonly SpeciesCheck[] = ["location", "rare"];

/** Location and the rare species check, a card each, side by side where there's room. */
export function CheckCards({
	on,
	onCheck,
}: {
	/** null while loading. */
	on: Record<SpeciesCheck, boolean> | null;
	onCheck: (check: SpeciesCheck, on: boolean) => void;
}) {
	return (
		<div className="@container shrink-0">
			<div className="grid @2xl:grid-cols-2 grid-cols-1 gap-page">
				{CHECKS.map((check) => (
					<CheckCard
						key={check}
						check={check}
						on={on ? on[check] : null}
						description={
							check === "rare" && on?.location === false
								? RARE_NEEDS_LOCATION
								: CHECK_DESCRIPTIONS[check]
						}
						onCheck={onCheck}
					/>
				))}
			</div>
		</div>
	);
}

function CheckCard({
	check,
	on,
	description,
	onCheck,
}: {
	check: SpeciesCheck;
	on: boolean | null;
	description: string;
	onCheck: (check: SpeciesCheck, on: boolean) => void;
}) {
	const labelId = useId();
	return (
		<Card
			as="section"
			aria-busy={on === null}
			aria-labelledby={labelId}
			data-check={check}
			className="min-w-0 p-0"
		>
			<CardHeader
				title={CHECK_TITLES[check]}
				titleId={labelId}
				className="mx-0 mt-0"
			/>
			<div className={SWITCH_ROW_CLASS}>
				<p className={cn(STEP_DESCRIPTION_CLASS, "min-w-0 flex-1")}>
					{description}
				</p>
				{on === null ? (
					<ShellSized className="rounded-md">
						<OnOffSwitch on />
					</ShellSized>
				) : (
					<OnOffSwitch
						labelId={labelId}
						on={on}
						onChange={(next) => onCheck(check, next)}
					/>
				)}
			</div>
		</Card>
	);
}

/** All filters and exceptions back to their defaults. */
export function ResetFiltersButton({
	onReset,
	loading = false,
}: {
	onReset: () => void;
	loading?: boolean;
}) {
	return (
		<Button
			type="button"
			variant="outline"
			size="lg"
			icon={RotateCcw}
			inert={loading}
			className="px-3 max-md:flex-1"
			onClick={onReset}
		>
			Reset all filters
		</Button>
	);
}
