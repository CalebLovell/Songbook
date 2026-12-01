import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Paintbrush, Send } from "lucide-react";
import { useState } from "react";

import { CardHeader } from "~/components/card-header.tsx";
import { HEALTH_FIGURE_CLASS as FIGURE_CLASS } from "~/components/health/health-figure.ts";
import { Button } from "~/components/ui/button.tsx";
import { Card } from "~/components/ui/card.tsx";
import { ConfirmDialog } from "~/components/ui/confirm-dialog.tsx";
import { ShellSized, ShellText } from "~/components/ui/shell.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import {
	requestEveryPaintingFn,
	unpaintedCountQuery,
} from "~/lib/painting-requests.ts";
import { PAGE_QUERY } from "~/lib/query-client.ts";
import { useSkeletonMinimum } from "~/lib/use-skeleton-minimum.ts";

const HEADING_ID = "paintings-heading";

export function PaintingsCard() {
	const unpaintedCount = useSkeletonMinimum(
		useQuery({ ...PAGE_QUERY, ...unpaintedCountQuery }).data,
	);
	const [confirming, setConfirming] = useState(false);
	const requestEveryPainting = useServerFn(requestEveryPaintingFn);
	const request = useMutation({
		mutationFn: () => requestEveryPainting(),
		onSuccess: ({ failed }) => {
			setConfirming(false);
			if (failed > 0) toast.error("Some requests failed. Try again.");
			else toast.success("Requests sent.");
		},
		onError: (cause) => {
			console.error(cause);
			toast.error("Something went wrong. Try again.");
		},
	});
	const done = request.isSuccess && request.data.failed === 0;
	const button = (
		<Button
			type="button"
			variant="outline"
			size="default"
			icon={done ? Check : Paintbrush}
			disabled={done || !unpaintedCount}
			onClick={() => setConfirming(true)}
		>
			{done ? "Requested" : "Request paintings"}
		</Button>
	);

	return (
		<Card
			as="section"
			id="paintings"
			aria-labelledby={HEADING_ID}
			className="flex scroll-mt-4 flex-col gap-page overflow-hidden"
		>
			<CardHeader titleId={HEADING_ID} title="Paintings" />
			<div className="flex flex-col gap-2">
				{unpaintedCount === undefined ? (
					<>
						<ShellText className={FIGURE_CLASS} barClassName="w-40" />
						<ShellText
							className="text-sm leading-relaxed"
							barClassName="w-4/5"
						/>
					</>
				) : (
					<>
						<p className={`m-0 ${FIGURE_CLASS}`}>{figureFor(unpaintedCount)}</p>
						<p className="m-0 text-muted-foreground text-sm leading-relaxed">
							{detailFor(unpaintedCount)}
						</p>
					</>
				)}
			</div>
			<div className="mt-auto flex flex-wrap gap-page">
				{unpaintedCount === undefined ? (
					<ShellSized>{button}</ShellSized>
				) : (
					button
				)}
			</div>
			{confirming && unpaintedCount ? (
				<ConfirmDialog
					title="Request every missing painting?"
					description={describeRequests(unpaintedCount)}
					confirmIcon={Send}
					confirmLabel={request.isPending ? "Sending…" : "Send requests"}
					pending={request.isPending}
					onCancel={() => setConfirming(false)}
					onConfirm={() => request.mutate()}
				/>
			) : null}
		</Card>
	);
}

function figureFor(unpaintedCount: number): string {
	if (unpaintedCount === 0) return "All painted";
	return `${unpaintedCount.toLocaleString()} unpainted ${unpaintedCount === 1 ? "bird" : "birds"}`;
}

function detailFor(unpaintedCount: number): string {
	return unpaintedCount === 0
		? "Every bird heard here has a painting."
		: "Heard here, with no painting yet.";
}

function describeRequests(unpaintedCount: number): string {
	return unpaintedCount === 1
		? "A request goes out for the one bird heard here that has no painting yet."
		: `A request goes out for each of the ${unpaintedCount.toLocaleString()} birds heard here that have no painting yet.`;
}
