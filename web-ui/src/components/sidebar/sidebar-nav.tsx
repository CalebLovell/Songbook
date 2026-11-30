import { useQuery } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import {
	AudioWaveform,
	type LucideIcon,
	RadioTower,
	SearchCheck,
	Settings,
	SlidersHorizontal,
} from "lucide-react";
import { useId } from "react";

import { AccountCard } from "~/components/sidebar/account-card.tsx";
import { EXPLORE_LINKS } from "~/components/sidebar/explore-links.ts";
import { SidebarStatusBar } from "~/components/sidebar/sidebar-status-bar.tsx";
import { useTabLink } from "~/components/sidebar/tab-spots.ts";
import { ThemeSwitcher } from "~/components/sidebar/theme-switcher.tsx";
import type { HealthAttention } from "~/lib/health-cards.ts";
import { compactCount, plural } from "~/lib/number-format.ts";
import { reviewCountQuery } from "~/lib/review.ts";
import { useHealthMark } from "~/lib/use-health-mark.ts";

const REVIEW_COUNT_INTERVAL_MS = 60_000;

const NAV_ROW_CLASS =
	"group flex min-h-8.5 pointer-coarse:min-h-9.5 items-center gap-2.5 pointer-coarse:gap-3 rounded-(--radius) px-3 text-[0.875rem] text-[color-mix(in_oklab,var(--ink)_70%,var(--moss)_30%)] pointer-coarse:text-[1rem] no-underline hover:bg-meadow hover:text-ink data-[status=active]:bg-[color-mix(in_oklab,var(--moss)_10%,var(--meadow))] data-[status=active]:text-ink";

function NavIcon({ icon: Icon }: { icon: LucideIcon }) {
	return (
		<Icon
			aria-hidden="true"
			className="pointer-coarse:size-4.5 size-4 flex-none opacity-75 group-data-[status=active]:opacity-100"
		/>
	);
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
	const linkProps = {
		className: NAV_ROW_CLASS,
		onClick: onNavigate,
	};

	const { auth } = useRouteContext({ from: "__root__" });
	const id = useId();
	const healthMark = useHealthMark(auth.unlocked);
	const { data: reviewCount } = useQuery({
		...reviewCountQuery,
		enabled: auth.unlocked,
		refetchInterval: REVIEW_COUNT_INTERVAL_MS,
	});

	return (
		<div className="flex flex-1 flex-col px-3">
			<nav
				className="mt-1 flex flex-col gap-0.5"
				aria-labelledby={`${id}-explore`}
			>
				<SectionLabel id={`${id}-explore`}>Explore</SectionLabel>
				{EXPLORE_LINKS.map((tab) => (
					<ExploreNavLink key={tab.label} tab={tab} onNavigate={onNavigate} />
				))}
			</nav>

			{auth.unlocked ? (
				<nav
					className="mt-3 flex flex-col gap-0.5"
					aria-labelledby={`${id}-manage`}
				>
					<SectionLabel id={`${id}-manage`}>Manage</SectionLabel>
					<Link
						to="/review"
						search={{ page: 1 }}
						activeOptions={{ includeSearch: false }}
						{...linkProps}
					>
						<NavIcon icon={SearchCheck} />
						Verify Birds
						{reviewCount ? (
							<NavCount
								className="ml-auto"
								count={reviewCount}
								label={`${reviewCount} ${plural(reviewCount, "bird")} to verify`}
								tone="neutral"
							/>
						) : null}
					</Link>
					<Link
						to="/detections"
						search={{ page: 1, sort: "recorded", direction: "desc" }}
						activeOptions={{ includeSearch: false }}
						{...linkProps}
					>
						<NavIcon icon={AudioWaveform} />
						All Detections
					</Link>
					<Link to="/station" {...linkProps}>
						<NavIcon icon={RadioTower} />
						Station Health
						{healthMark ? (
							<NavCount
								className="ml-auto"
								count={healthMark.count}
								label={healthMark.label}
								tone={healthMark.broken ? "broken" : "warning"}
							/>
						) : null}
					</Link>
					<Link
						to="/species-filter"
						search={{ page: 1, sort: "species", direction: "asc" }}
						activeOptions={{ includeSearch: false }}
						{...linkProps}
					>
						<NavIcon icon={SlidersHorizontal} />
						Species Filter
					</Link>
					<Link to="/settings" {...linkProps}>
						<NavIcon icon={Settings} />
						Settings
					</Link>
				</nav>
			) : null}

			<div className="mt-auto flex flex-col gap-4 pt-4">
				<AccountCard onNavigate={onNavigate} />
				<ThemeSwitcher />
				<SidebarStatusBar className="-mx-3 px-6" />
			</div>
		</div>
	);
}

function ExploreNavLink({
	tab,
	onNavigate,
}: {
	tab: (typeof EXPLORE_LINKS)[number];
	onNavigate?: () => void;
}) {
	return (
		<Link
			{...useTabLink(tab.link)}
			className={NAV_ROW_CLASS}
			onClick={onNavigate}
		>
			<NavIcon icon={tab.icon} />
			{tab.label}
		</Link>
	);
}

export function NavDot({
	attention,
	className = "",
}: {
	attention: HealthAttention;
	className?: string;
}) {
	return (
		<span
			role="img"
			aria-label={attention.label}
			title={attention.label}
			className={`size-2 shrink-0 rounded-full ${attention.broken ? "bg-clay" : "bg-sand"} ${className}`}
		/>
	);
}

const NAV_COUNT_TONES = {
	neutral: "bg-line text-ink",
	warning: "bg-toast-warning-fill text-bark",
	broken: "bg-clay text-paper-raised",
} as const;

function NavCount({
	count,
	label,
	tone,
	className = "",
}: {
	count: number;
	label: string;
	tone: keyof typeof NAV_COUNT_TONES;
	className?: string;
}) {
	return (
		<span
			title={label}
			className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 font-semibold text-[0.75rem] tabular-nums ${NAV_COUNT_TONES[tone]} ${className}`}
		>
			<span aria-hidden="true">{compactCount(count)}</span>
			<span className="sr-only">{label}</span>
		</span>
	);
}

function SectionLabel({ id, children }: { id: string; children: string }) {
	return (
		<h2
			id={id}
			className="m-0 -mx-3 flex items-center gap-2 pb-2 font-bold text-[0.69rem] text-kicker leading-none"
		>
			<span aria-hidden="true" className="h-px w-6 bg-line" />
			{children}
			<span aria-hidden="true" className="h-px flex-1 bg-line" />
		</h2>
	);
}
