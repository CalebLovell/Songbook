import { useMutation } from "@tanstack/react-query";
import {
	Download,
	Link2,
	type LucideIcon,
	MapPin,
	PenLine,
	Power,
	RadioTower,
	RefreshCw,
	RotateCcw,
	SlidersHorizontal,
	Upload,
} from "lucide-react";
import { Fragment, useState } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { HEALTH_FIGURE_CLASS as FIGURE_CLASS } from "~/components/health/health-figure.ts";
import { PageHeaderCard } from "~/components/page-header-card.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { InfoTip } from "~/components/ui/info-tip.tsx";
import { PageWrap } from "~/components/ui/page-wrap.tsx";
import { ShellBar, ShellSized, ShellText } from "~/components/ui/shell.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group.tsx";
import {
	type HealthAction,
	type HealthCardView,
	type HealthTone,
	healthCards,
} from "~/lib/health-cards.ts";
import { describeAudioProblem, type StationHealth } from "~/lib/health-data.ts";
import { PAGE_HEADERS } from "~/lib/page-headers.ts";
import { byName, type StationNetwork } from "~/lib/station-address.ts";
import type { UpdateState } from "~/lib/updates-data.ts";
import { useAddressVisit } from "~/lib/use-address-visit.ts";
import { errorMessage } from "~/lib/utils.ts";
import { AddressDialog, type AddressReserving } from "./address-dialog.tsx";
import { BackupButton, BackupSize } from "./backup-dialog.tsx";
import { DetectionButton, type DetectionEditing } from "./detection-dialog.tsx";
import { RestoreButton } from "./restore-dialog.tsx";
import {
	LocationDialog,
	type StationEditing,
	StationNameDialog,
} from "./station-dialogs.tsx";
import { STATION_MAP_CLASS, StationMap } from "./station-map.tsx";

export type PowerAction = "reboot" | "poweroff";

export type HealthHandlers = {
	onRestartBirdnet: () => Promise<{ message: string }>;
	onPower: (action: PowerAction) => Promise<{ message: string }>;
	onCheckUpdates: () => Promise<UpdateState>;
	onCheckAudio: () => Promise<StationHealth>;
	onInstallUpdate: () => Promise<void>;
	station: StationEditing | null;
	detection: DetectionEditing | null;
	automaticUpdates: AutomaticUpdates | null;
	onReserveAddress: AddressReserving["save"];
};

export type AutomaticUpdates = {
	automatic: boolean;
	save: (automatic: boolean) => Promise<unknown>;
};

const GRID_CLASS =
	"grid grid-cols-1 gap-page @3xl:grid-cols-2 @6xl:grid-cols-3 @min-[125rem]:grid-cols-4";

// Where the station is, beside the Location card's button.
const PLACE_CLASS =
	"-my-0.5 min-w-0 text-right text-sm leading-tight wrap-anywhere";

const CARD_TONE_CLASS: Partial<Record<HealthTone, string>> = {
	problem: "border-toast-error-line",
	warning: "border-toast-warning-line",
	setup: "border-toast-warning-line",
};

const HEADER_TONE_CLASS: Partial<Record<HealthTone, string>> = {
	problem: "border-toast-error-line bg-toast-error-fill [&>h2]:text-clay",
	warning: "border-toast-warning-line bg-toast-warning-fill [&>h2]:text-bark",
	setup: "border-toast-warning-line bg-toast-warning-fill [&>h2]:text-bark",
};

const PROBLEM_TITLE_CLASS: Record<HealthTone, string> = {
	ok: "text-ink",
	problem: "text-clay",
	warning: "text-bark",
	setup: "text-ink",
	unknown: "text-ink",
};

const POWER_COPY: Record<
	PowerAction,
	{
		title: string;
		description: string;
		confirm: string;
		pending: string;
		destructive: boolean;
	}
> = {
	reboot: {
		title: "Restart the Pi?",
		description:
			"The station stops listening for a minute or two while the Pi starts again, then carries on by itself.",
		confirm: "Restart the Pi",
		pending: "Restarting the Pi…",
		destructive: false,
	},
	poweroff: {
		title: "Shut down the Pi?",
		description:
			"The station stops listening until the Pi is unplugged and plugged back in. Shut down before unplugging it, to keep its memory card safe.",
		confirm: "Shut down",
		pending: "Shutting down…",
		destructive: true,
	},
};

export function HealthPage({
	health,
	updates,
	handlers,
}: {
	health: StationHealth | undefined;
	updates: UpdateState | null;
	handlers: HealthHandlers;
}) {
	const visit = useAddressVisit(health?.checks.address);
	return (
		<PageWrap className="@container space-y-page">
			<PageHeaderCard
				icon={RadioTower}
				title={PAGE_HEADERS.station.title}
				description={PAGE_HEADERS.station.description}
			/>
			<div className={GRID_CLASS} aria-busy={!health}>
				{health ? (
					healthCards(health, updates, visit).map((card) => (
						<HealthCard
							key={card.id}
							card={card}
							handlers={handlers}
							reserving={{
								name: health.checks.address.name,
								router: health.checks.address.router,
								save: handlers.onReserveAddress,
							}}
						/>
					))
				) : (
					<HealthCardsSkeleton />
				)}
			</div>
		</PageWrap>
	);
}

function HealthCard({
	card,
	handlers,
	reserving,
}: {
	card: HealthCardView;
	handlers: HealthHandlers;
	reserving: AddressReserving;
}) {
	const titleId = `health-${card.id}`;
	const hasReading = card.figure || card.problem || card.details.length > 0;
	return (
		<Card
			as="section"
			id={card.id}
			aria-labelledby={titleId}
			className={`flex scroll-mt-4 flex-col gap-page overflow-hidden ${CARD_TONE_CLASS[card.tone] ?? ""}`}
		>
			<CardHeader
				titleId={titleId}
				title={card.title}
				className={HEADER_TONE_CLASS[card.tone] ?? ""}
			>
				{card.info ? (
					<InfoTip label={card.title} size="default">
						{card.info.map((line) => (
							<p key={line}>{line}</p>
						))}
					</InfoTip>
				) : null}
			</CardHeader>
			{card.place ? <StationMap place={card.place} /> : null}
			{hasReading ? (
				<div className="flex flex-col gap-2">
					{card.figure ? (
						<p
							className={`m-0 ${FIGURE_CLASS} ${card.tone === "unknown" ? "text-muted-foreground" : ""}`}
						>
							{card.figure}
						</p>
					) : null}
					{card.meter ? (
						<Meter {...card.meter} hot={card.tone === "problem"} />
					) : null}
					{card.problem ? (
						<div>
							<h3
								className={`m-0 font-semibold text-base ${PROBLEM_TITLE_CLASS[card.tone]}`}
							>
								{card.problem.title}
							</h3>
							<p
								className={`m-0 text-sm leading-relaxed ${card.tone === "problem" ? "text-bark" : "text-muted-foreground"}`}
							>
								{card.problem.detail}
							</p>
						</div>
					) : null}
					{card.problem
						? null
						: card.details.map((line) => (
								<p
									key={line}
									className="m-0 text-muted-foreground text-sm leading-relaxed"
								>
									{line}
								</p>
							))}
					{card.actions.some((action) => action.kind === "download-backup") ? (
						<BackupSize />
					) : null}
				</div>
			) : null}
			{card.automaticUpdates ? (
				<AutomaticUpdatesChoice setting={handlers.automaticUpdates} />
			) : null}
			{card.actions.length ? (
				<div
					className={`mt-auto flex gap-page ${card.place ? "items-center justify-between" : "flex-wrap"}`}
				>
					{card.actions.map((action) => (
						<HealthActionButton
							key={action.kind}
							action={action}
							handlers={handlers}
							reserving={reserving}
						/>
					))}
					{card.place ? (
						<div className={PLACE_CLASS}>
							<p className="m-0 font-semibold tabular-nums">
								{card.place.coordinates}
							</p>
							{card.place.timezone ? (
								<p className="m-0 text-muted-foreground">
									{card.place.timezone.split("/").map((part, index) => (
										<Fragment key={part}>
											{index > 0 ? (
												<>
													/<wbr />
												</>
											) : null}
											{part}
										</Fragment>
									))}
								</p>
							) : null}
						</div>
					) : null}
				</div>
			) : null}
		</Card>
	);
}

function AutomaticUpdatesChoice({
	setting,
}: {
	setting: AutomaticUpdates | null;
}) {
	const labelId = "health-automatic-updates";
	const mutation = useMutation({
		mutationFn: (automatic: boolean) =>
			setting ? setting.save(automatic) : Promise.resolve(),
		onSuccess: (_, automatic) =>
			toast.success(
				automatic
					? "Updates now install by themselves overnight."
					: "Updates now wait for you to press Install.",
				{ id: "health-automatic-updates" },
			),
		onError: (error) =>
			toast.error(errorMessage(error, "Couldn't change automatic updates."), {
				id: "health-automatic-updates",
			}),
	});
	const automatic = mutation.isPending
		? mutation.variables
		: (setting?.automatic ?? true);
	return (
		<div className="flex items-center justify-between gap-page">
			<div>
				<p id={labelId} className="m-0 font-semibold text-base">
					Install automatically
				</p>
				<p className="m-0 text-muted-foreground text-sm leading-relaxed">
					Overnight, between 3 and 5 AM. Off, updates wait for Install.
				</p>
			</div>
			<ToggleGroup
				type="single"
				variant="outline"
				className="shrink-0"
				aria-labelledby={labelId}
				disabled={!setting || mutation.isPending}
				value={automatic ? "on" : "off"}
				onValueChange={(next) => {
					if (next) mutation.mutate(next === "on");
				}}
			>
				<ToggleGroupItem value="on">On</ToggleGroupItem>
				<ToggleGroupItem value="off">Off</ToggleGroupItem>
			</ToggleGroup>
		</div>
	);
}

function Meter({
	usedPercent,
	threshold,
	hot,
}: {
	usedPercent: number;
	threshold: number | null;
	hot: boolean;
}) {
	return (
		<div aria-hidden="true" className="relative h-2 rounded-full bg-track">
			<span
				className={`absolute inset-y-0 left-0 rounded-full ${hot ? "bg-clay" : "bg-moss"}`}
				style={{ width: `${Math.min(100, usedPercent)}%` }}
			/>
			{threshold !== null ? (
				<span
					className="absolute -inset-y-1 w-0.5 rounded-full bg-ink opacity-50"
					style={{ left: `${threshold}%` }}
				/>
			) : null}
		</div>
	);
}

function HealthActionButton({
	action,
	handlers,
	reserving,
}: {
	action: HealthAction;
	handlers: HealthHandlers;
	reserving: AddressReserving;
}) {
	if (action.kind === "tune-detection")
		return <DetectionButton editing={handlers.detection} />;
	if (action.kind === "restore-backup")
		return <RestoreButton primary={action.primary} />;
	if (action.kind === "restart-birdnet")
		return (
			<RestartBirdnetButton
				primary={action.primary}
				onRestart={handlers.onRestartBirdnet}
			/>
		);
	if (action.kind === "edit-name" || action.kind === "edit-location")
		return (
			<StationEditButton
				kind={action.kind}
				primary={action.primary}
				check={action.kind === "edit-location" && action.check === true}
				editing={handlers.station}
			/>
		);
	if (action.kind === "open-by-name")
		return (
			<Button asChild size="default" icon={Link2}>
				<a href={byName(action.name, window.location.href)}>
					Open {action.name}
				</a>
			</Button>
		);
	if (action.kind === "reserve-address")
		return (
			<ReserveAddressButton network={action.network} reserving={reserving} />
		);
	if (action.kind === "download-backup") return <BackupButton />;
	if (action.kind === "check-updates")
		return (
			<CheckUpdatesButton
				busy={action.busy}
				onCheck={handlers.onCheckUpdates}
			/>
		);
	if (action.kind === "check-audio")
		return <CheckAudioButton onCheck={handlers.onCheckAudio} />;
	if (action.kind === "install-update")
		return (
			<InstallUpdateButton
				version={action.version}
				onInstall={handlers.onInstallUpdate}
			/>
		);
	return <PowerButton action={action.kind} onPower={handlers.onPower} />;
}

function StationEditButton({
	kind,
	primary,
	check,
	editing,
}: {
	kind: "edit-name" | "edit-location";
	primary: boolean;
	check: boolean;
	editing: StationEditing | null;
}) {
	const [open, setOpen] = useState(false);
	const name = kind === "edit-name";
	const verb = check ? "Check" : primary ? "Set" : "Change";
	const label = `${verb} ${name ? "name" : "location"}`;
	return (
		<>
			<Button
				type="button"
				variant={primary ? "default" : "outline"}
				size="default"
				icon={name ? PenLine : MapPin}
				disabled={!editing}
				onClick={() => setOpen(true)}
			>
				{label}
			</Button>
			{open && editing ? (
				name ? (
					<StationNameDialog editing={editing} onClose={() => setOpen(false)} />
				) : (
					<LocationDialog editing={editing} onClose={() => setOpen(false)} />
				)
			) : null}
		</>
	);
}

function ReserveAddressButton({
	network,
	reserving,
}: {
	network: StationNetwork;
	reserving: AddressReserving;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button
				type="button"
				size="default"
				icon={Link2}
				onClick={() => setOpen(true)}
			>
				Keep this address
			</Button>
			{open ? (
				<AddressDialog
					network={network}
					reserving={reserving}
					onClose={() => setOpen(false)}
				/>
			) : null}
		</>
	);
}

function CheckAudioButton({
	onCheck,
}: {
	onCheck: HealthHandlers["onCheckAudio"];
}) {
	const check = useMutation({
		mutationFn: onCheck,
		onSuccess: (health) => {
			const { problem } = health.checks.audio;
			if (problem)
				toast.error(describeAudioProblem(problem).title, {
					id: "health-audio",
				});
			else toast.success("Audio input is working.", { id: "health-audio" });
		},
		onError: (error) =>
			toast.error(errorMessage(error, "Couldn't check the audio input."), {
				id: "health-audio",
			}),
	});
	return (
		<Button
			type="button"
			variant="default"
			size="default"
			icon={RefreshCw}
			loading={check.isPending}
			onClick={() => check.mutate()}
		>
			Check again
		</Button>
	);
}

function CheckUpdatesButton({
	busy,
	onCheck,
}: {
	busy: boolean;
	onCheck: HealthHandlers["onCheckUpdates"];
}) {
	const check = useMutation({
		mutationFn: onCheck,
		onSuccess: (result) => {
			if (result.state === "failed")
				toast.error(result.message ?? "Couldn't look for updates.", {
					id: "health-updates",
				});
			else
				toast.success(
					result.message ??
						(result.latest &&
						result.latest.version !== result.installed?.version
							? "An update is available."
							: "Up to date."),
					{ id: "health-updates" },
				);
		},
		onError: (error) =>
			toast.error(errorMessage(error, "Couldn't look for updates."), {
				id: "health-updates",
			}),
	});
	return (
		<Button
			type="button"
			variant="outline"
			size="default"
			icon={RefreshCw}
			loading={check.isPending || busy}
			onClick={() => check.mutate()}
		>
			Check for updates
		</Button>
	);
}

function InstallUpdateButton({
	version,
	onInstall,
}: {
	version: string;
	onInstall: HealthHandlers["onInstallUpdate"];
}) {
	const [asking, setAsking] = useState(false);
	const install = useMutation({
		mutationFn: onInstall,
		onSettled: () => setAsking(false),
		onError: (error) =>
			toast.error(errorMessage(error, "Couldn't start the update."), {
				id: "health-updates",
			}),
	});
	return (
		<>
			<Button
				type="button"
				size="default"
				icon={Download}
				loading={install.isPending}
				onClick={() => setAsking(true)}
			>
				Install {version}
			</Button>
			{asking ? (
				<ConfirmDialog
					title={`Install ${version}?`}
					description="The station installs the new release and restarts. Recording stops for about a minute, and this page comes back when the station does. If the new version doesn't start, the station goes back to the one it has now."
					confirmLabel="Install now"
					confirmIcon={Download}
					pending={install.isPending}
					onCancel={() => setAsking(false)}
					onConfirm={() => install.mutate()}
				/>
			) : null}
		</>
	);
}

function RestartBirdnetButton({
	primary,
	onRestart,
}: {
	primary: boolean;
	onRestart: HealthHandlers["onRestartBirdnet"];
}) {
	const restart = useMutation({
		mutationFn: onRestart,
		onMutate: () =>
			toast.loading("Restarting BirdNET…", { id: "restart-birdnet" }),
		onSuccess: (result) =>
			toast.success(result.message, { id: "restart-birdnet" }),
		onError: (error) =>
			toast.warning(errorMessage(error, "BirdNET could not be restarted."), {
				id: "restart-birdnet",
				duration: 10_000,
			}),
	});
	return (
		<Button
			type="button"
			variant={primary ? "default" : "outline"}
			size="default"
			icon={RefreshCw}
			loading={restart.isPending}
			onClick={() => restart.mutate()}
		>
			Restart BirdNET
		</Button>
	);
}

function PowerButton({
	action,
	onPower,
}: {
	action: PowerAction;
	onPower: HealthHandlers["onPower"];
}) {
	const [asking, setAsking] = useState(false);
	const copy = POWER_COPY[action];
	const power = useMutation({
		mutationFn: () => onPower(action),
		onSuccess: (result) => {
			setAsking(false);
			toast.success(result.message, { id: "power" });
		},
		onError: (error) => {
			setAsking(false);
			toast.warning(errorMessage(error, "The Pi didn't respond. Try again."), {
				id: "power",
				duration: 10_000,
			});
		},
	});
	const Icon = action === "reboot" ? RotateCcw : Power;
	return (
		<>
			<Button
				type="button"
				variant="outline"
				size="default"
				icon={Icon}
				className={copy.destructive ? "text-clay" : ""}
				onClick={() => setAsking(true)}
			>
				{copy.confirm}
			</Button>
			{asking ? (
				<ConfirmDialog
					title={copy.title}
					description={copy.description}
					confirmLabel={power.isPending ? copy.pending : copy.confirm}
					confirmIcon={Icon}
					destructive={copy.destructive}
					pending={power.isPending}
					onCancel={() => setAsking(false)}
					onConfirm={() => power.mutate()}
				/>
			) : null}
		</>
	);
}

type SkeletonButton = { label: string; icon: LucideIcon };

const SKELETON_CARDS: {
	title: string;
	meter?: boolean;
	map?: boolean;
	buttons: SkeletonButton[];
}[] = [
	{ title: "Name", buttons: [{ label: "Change name", icon: PenLine }] },
	{ title: "Address", buttons: [] },
	{
		title: "Location",
		map: true,
		buttons: [{ label: "Change location", icon: MapPin }],
	},
	{ title: "Audio input", buttons: [] },
	{
		title: "Power supply",
		buttons: [
			{ label: "Restart the Pi", icon: RotateCcw },
			{ label: "Shut down", icon: Power },
		],
	},
	{
		title: "BirdNET model",
		buttons: [
			{ label: "Restart BirdNET", icon: RefreshCw },
			{ label: "Tune detection", icon: SlidersHorizontal },
		],
	},
	{ title: "Storage", meter: true, buttons: [] },
	{
		title: "Updates",
		buttons: [{ label: "Check for updates", icon: RefreshCw }],
	},
	{
		title: "Backups",
		buttons: [
			{ label: "Download a backup", icon: Download },
			{ label: "Restore a backup", icon: Upload },
		],
	},
];

function HealthCardsSkeleton() {
	return (
		<>
			{SKELETON_CARDS.map(({ title, meter, map, buttons }) => (
				<Card
					key={title}
					as="section"
					aria-label={title}
					className="flex flex-col gap-page"
				>
					<CardHeader title={title} />
					{map ? (
						<ShellBar className={`${STATION_MAP_CLASS} rounded-none`} />
					) : (
						<div className="flex flex-col gap-2">
							<ShellText className={FIGURE_CLASS} barClassName="w-40" />
							{meter ? <ShellBar className="h-2 w-full rounded-full" /> : null}
							<ShellText
								className="text-sm leading-relaxed"
								barClassName="w-4/5"
							/>
						</div>
					)}
					{buttons.length ? (
						<div
							className={`mt-auto flex gap-page ${map ? "items-center justify-between" : "flex-wrap"}`}
						>
							{buttons.map(({ label, icon }) => (
								<ShellSized key={label}>
									<Button
										type="button"
										variant="outline"
										size="default"
										icon={icon}
										tabIndex={-1}
									>
										{label}
									</Button>
								</ShellSized>
							))}
							{map ? (
								<div className={PLACE_CLASS}>
									<ShellText barClassName="w-full" strut="42.4440, −76.5019" />
									<ShellText barClassName="w-full" strut="America/New York" />
								</div>
							) : null}
						</div>
					) : null}
				</Card>
			))}
		</>
	);
}
