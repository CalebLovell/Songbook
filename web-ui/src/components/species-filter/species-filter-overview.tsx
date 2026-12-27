import { Download, type LucideIcon, RotateCcw, Upload } from "lucide-react";
import { useId, useRef } from "react";

import { Card } from "~/components/ui/card.tsx";
import { JOINED_CONTROL_CLASS } from "~/components/ui/joined-control.ts";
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

// Fixed text, so it stands from the first frame. Numbers that depend on the
// station belong in the cards below.
const CHECK_DESCRIPTIONS: Record<SpeciesCheck, string> = {
	location:
		"Only species found near the station at this time of year are saved. Off lets everything through, with many false alarms from birds on other continents.",
	rare: "A species that's rare here this week needs a clearer call to be saved. Works only while Location is on.",
};

/** Location or the rare species check: one switch row in its own card. */
export function CheckCard({
	check,
	on,
	onCheck,
}: {
	check: SpeciesCheck;
	/** null while loading. */
	on: boolean | null;
	onCheck: (check: SpeciesCheck, on: boolean) => void;
}) {
	const labelId = useId();
	return (
		<Card
			as="section"
			aria-busy={on === null}
			aria-label={CHECK_TITLES[check]}
			className="shrink-0 p-0"
		>
			<div className={SWITCH_ROW_CLASS} data-check={check}>
				<div className="min-w-0 flex-1">
					<div id={labelId} className="font-semibold">
						{CHECK_TITLES[check]}
					</div>
					<p className={STEP_DESCRIPTION_CLASS}>{CHECK_DESCRIPTIONS[check]}</p>
				</div>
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

/** Import, Export and Reset as one joined control. */
export function ListTools({
	onImport,
	onExport,
	onReset,
	loading = false,
	lists,
}: {
	/** Import and Export too, on the Exceptions tab. */
	lists: boolean;
	onImport: (text: string) => void;
	onExport: () => void;
	onReset: () => void;
	loading?: boolean;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	return (
		<div inert={loading} className={cn(JOINED_CONTROL_CLASS, LIST_TOOLS_CLASS)}>
			<input
				ref={inputRef}
				className="sr-only"
				aria-label="Import lists file"
				tabIndex={-1}
				type="file"
				accept=".txt,.json,text/plain,application/json"
				onChange={async (event) => {
					const file = event.target.files?.[0];
					if (file) onImport(await file.text());
					event.target.value = "";
				}}
			/>
			{lists ? (
				<>
					<ListTool
						icon={Upload}
						label="Import"
						onClick={() => inputRef.current?.click()}
					/>
					<ListTool icon={Download} label="Export" onClick={onExport} />
				</>
			) : null}
			<ListTool
				icon={RotateCcw}
				label="Reset all filters"
				ariaLabel="Reset all filters"
				onClick={onReset}
			/>
		</div>
	);
}

const LIST_TOOLS_CLASS = "h-8.5 pointer-coarse:h-9 shrink-0 text-sm";
const LIST_TOOL_CLASS =
	"flex flex-auto items-center justify-center gap-2 whitespace-nowrap px-3 @max-[21rem]:gap-1 @max-[21rem]:px-1.5 font-medium hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent [&+&]:border-input [&+&]:border-l";

function ListTool({
	icon: Icon,
	label,
	ariaLabel,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	ariaLabel?: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={ariaLabel ?? `${label} lists`}
			className={LIST_TOOL_CLASS}
			onClick={onClick}
		>
			<Icon className="size-4 shrink-0" aria-hidden="true" />
			{label}
		</button>
	);
}
