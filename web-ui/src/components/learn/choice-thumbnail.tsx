import { SpeciesImage } from "~/components/species-image.tsx";
import type { LearnChoice } from "~/lib/learn-round.ts";

export function ChoiceThumbnail({ choice }: { choice: LearnChoice }) {
	return (
		<span className="flex size-10 shrink-0 items-center justify-center overflow-hidden">
			<SpeciesImage
				imageUrl={choice.imageUrl}
				sciName={choice.sciName}
				alt=""
				glyphClassName="size-5"
			/>
		</span>
	);
}
