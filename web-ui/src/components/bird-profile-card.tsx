import type { ReactNode } from "react";

import { SpeciesImage } from "~/components/species-image.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ShellBar, ShellText } from "~/components/ui/shell.tsx";
import { cn } from "~/lib/utils.ts";

const PROFILE_CARD_CLASS =
	"grid overflow-hidden p-0 sm:grid-cols-[11.5rem_minmax(0,1fr)]";
const PROFILE_PORTRAIT_CLASS =
	"flex h-34 items-center justify-center overflow-hidden p-4 pb-0 sm:h-38 sm:self-center sm:pb-4";
const PROFILE_TEXT_CLASS =
	"flex min-w-0 flex-col justify-center gap-3 p-4 sm:min-h-39 sm:justify-between sm:pl-0";

function ProfileCardFrame({
	portrait,
	busy,
	className,
	children,
}: {
	portrait: ReactNode;
	busy?: boolean;
	className?: string;
	children: ReactNode;
}) {
	return (
		<Card
			as="section"
			aria-label="Bird profile"
			aria-busy={busy || undefined}
			className={cn(PROFILE_CARD_CLASS, className)}
		>
			<div className={PROFILE_PORTRAIT_CLASS}>{portrait}</div>
			{children}
		</Card>
	);
}

function ProfileName({ comName, sciName }: KnownBird) {
	return (
		<div className="min-w-0">
			<h1 className="font-bold text-2xl text-moss sm:text-3xl">{comName}</h1>
			<p className="text-bark text-xs italic">{sciName}</p>
		</div>
	);
}

export function BirdProfileCard({
	imageUrl,
	comName,
	sciName,
	line,
	actions,
	className,
}: {
	imageUrl: string | null;
	comName: string;
	sciName: string;
	line: ReactNode;
	actions: ReactNode;
	className?: string;
}) {
	return (
		<ProfileCardFrame
			className={className}
			portrait={
				<SpeciesImage
					imageUrl={imageUrl}
					sciName={sciName}
					alt={comName}
					glyphClassName="size-16"
					cropToPainting
				/>
			}
		>
			<div className={PROFILE_TEXT_CLASS}>
				<ProfileName comName={comName} sciName={sciName} />
				<div className="text-muted-foreground text-sm tabular-nums">{line}</div>
				{actions}
			</div>
		</ProfileCardFrame>
	);
}

type KnownBird = { comName: string; sciName: string };

function ProfileTextShell({
	bird,
	actions,
}: {
	bird?: KnownBird;
	actions: ReactNode;
}) {
	return (
		<div aria-hidden="true" className={PROFILE_TEXT_CLASS}>
			{bird ? (
				<ProfileName {...bird} />
			) : (
				<div className="min-w-0">
					<ShellText
						className="font-bold text-2xl sm:text-3xl"
						barClassName="w-64 max-w-full"
					/>
					<ShellText className="text-xs" barClassName="w-32" />
				</div>
			)}
			<ShellText className="text-sm" barClassName="w-80 max-w-full" />
			<div className="relative z-10 flex flex-wrap items-center gap-2">
				{actions}
			</div>
		</div>
	);
}

export function BirdProfileCardShell({
	bird,
	actions,
	className,
}: {
	/** Shown right away when the page already knows it. */
	bird?: KnownBird & { imageUrl: string | null };
	actions: ReactNode;
	className?: string;
}) {
	return (
		<ProfileCardFrame
			busy
			className={className}
			portrait={
				bird ? (
					<SpeciesImage
						imageUrl={bird.imageUrl}
						sciName={bird.sciName}
						alt=""
						glyphClassName="size-16"
						cropToPainting
					/>
				) : (
					<ShellBar className="size-full rounded-md" />
				)
			}
		>
			<ProfileTextShell bird={bird} actions={actions} />
		</ProfileCardFrame>
	);
}
