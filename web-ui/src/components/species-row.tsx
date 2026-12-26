import { SpeciesImage } from "~/components/species-image.tsx";

export function SpeciesThumbnail({
	imageUrl,
	comName,
	sciName,
}: {
	imageUrl: string | null;
	comName: string;
	sciName: string;
}) {
	return (
		<div className="flex size-10 shrink-0 items-center justify-center overflow-hidden">
			<SpeciesImage
				imageUrl={imageUrl}
				alt=""
				title={comName}
				sciName={sciName}
				glyphClassName="size-5"
			/>
		</div>
	);
}
