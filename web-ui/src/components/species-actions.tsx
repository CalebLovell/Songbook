import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import { FilteredRecordingPill } from "~/components/filtered-recording-pill.tsx";
import { RecordingButton } from "~/components/recording-button.tsx";
import { Button } from "~/components/ui/button.tsx";
import type { SpeciesLink } from "~/lib/species-link.ts";

type SpeciesActionsProps = {
	audioUrl?: string | null;
	voiceFiltered?: boolean;
	speciesLink: SpeciesLink | null;
	comName: string;
	size?: "compact" | "sm";
	children?: ReactNode;
};

export const SPECIES_ACTION_BUTTON = {
	size: "xs",
	className:
		"max-sm:h-7 max-sm:px-3 max-sm:text-xs max-sm:[&_svg:not([class*='size-'])]:size-3.5",
} as const;

function SpeciesActions({
	audioUrl,
	voiceFiltered = false,
	speciesLink,
	comName,
	size = "compact",
	children,
}: SpeciesActionsProps) {
	const sizing =
		size === "compact" ? SPECIES_ACTION_BUTTON : { size: "sm" as const };
	return (
		<div
			className={
				audioUrl !== undefined
					? "relative z-10 flex w-full flex-wrap items-center justify-start gap-2"
					: "relative z-10 flex flex-wrap items-center gap-2"
			}
		>
			{audioUrl === null && voiceFiltered ? (
				<FilteredRecordingPill />
			) : (
				audioUrl !== undefined && (
					<RecordingButton
						audioUrl={audioUrl}
						speciesName={comName}
						variant="default"
						{...sizing}
					/>
				)
			)}
			{speciesLink && (
				<Button variant="outline" {...sizing} icon={ExternalLink} asChild>
					<a
						href={speciesLink.href}
						target="_blank"
						rel="noreferrer"
						aria-label={`${comName} on ${speciesLink.site}`}
					>
						{speciesLink.site}
					</a>
				</Button>
			)}
			{children}
		</div>
	);
}

export { SpeciesActions };
