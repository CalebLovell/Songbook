import type { ReactNode } from "react";

import { Badge } from "~/components/ui/badge.tsx";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";
import { STATUS_CHIP, STATUS_PRESENTATION } from "./species-filter-table.tsx";

// The pieces every Overview card shares: a numbered heading and the On/Off switch.

export const STEP_DESCRIPTION_CLASS =
	"m-0 mt-1 text-muted-foreground text-sm leading-relaxed";
// Off is the table's Never red, so a switched-off check reads as off at a glance.
export const OFF_CLASS =
	"data-[state=on]:bg-[color-mix(in_oklab,var(--clay)_20%,var(--paper-raised))] data-[state=on]:text-destructive";
const RECOMMENDED_CLASS = STATUS_PRESENTATION.custom.className;

export function StepNumber({ step }: { step: number }) {
	return (
		<span
			aria-hidden="true"
			className="grid size-6.5 shrink-0 place-items-center rounded-full bg-primary font-bold text-[13px] text-primary-foreground tabular-nums"
		>
			{step}
		</span>
	);
}

/** Number, title (an h2), an optional Recommended pill, then one muted line under the title. */
export function StepHeading({
	step,
	title,
	titleId,
	recommended = false,
	description,
	action,
}: {
	step: number;
	title: string;
	titleId: string;
	recommended?: boolean;
	description: ReactNode;
	action?: ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-center gap-page">
			<StepNumber step={step} />
			<div className="min-w-0 flex-1 basis-60">
				<h2
					id={titleId}
					className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold text-base"
				>
					<span className="sr-only">Check {step}: </span>
					{title}
					{recommended ? (
						<Badge
							variant="ghost"
							className={`${STATUS_CHIP} ${RECOMMENDED_CLASS} text-xs`}
						>
							Recommended
						</Badge>
					) : null}
				</h2>
				{description}
			</div>
			{action ? <div className="ml-auto max-w-full">{action}</div> : null}
		</div>
	);
}

/** On/Off as two joined segments; Off is drawn in light red while it's chosen. */
export function OnOffSwitch({
	labelId,
	on,
	onChange,
}: {
	labelId?: string;
	on: boolean;
	onChange?: (on: boolean) => void;
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			aria-labelledby={labelId}
			className="shrink-0"
			value={on ? "on" : "off"}
			onValueChange={(next) => {
				if (next && next !== (on ? "on" : "off")) onChange?.(next === "on");
			}}
		>
			<ToggleGroupItem value="on">On</ToggleGroupItem>
			<ToggleGroupItem value="off" className={OFF_CLASS}>
				Off
			</ToggleGroupItem>
		</ToggleGroup>
	);
}
