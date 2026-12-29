import { useMutation } from "@tanstack/react-query";
import { Check, Copy, X } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { Button } from "~/components/ui/button.tsx";
import { MODAL_ACTIONS_CLASS } from "~/components/ui/confirm-dialog.tsx";
import { ModalDialog } from "~/components/ui/modal-dialog.tsx";
import { toast } from "~/components/ui/toaster.tsx";
import { copyText } from "~/lib/copy-text.ts";
import type { StationNetwork } from "~/lib/station-address.ts";
import { errorMessage } from "~/lib/utils.ts";
import { DialogBody } from "./station-dialogs.tsx";

const TOAST_ID = "health-address";

export type AddressReserving = {
	name: string;
	router: string | null;
	save: (number: string) => Promise<unknown>;
};

function Detail({ label, value }: { label: string; value: string }) {
	const row = useRef<HTMLDivElement>(null);
	return (
		<div
			ref={row}
			className="flex items-center justify-between gap-2 px-3 py-1.5 odd:bg-meadow"
		>
			<dt className="text-muted-foreground text-sm">{label}</dt>
			<dd className="m-0 flex items-center gap-2 font-semibold text-sm tabular-nums">
				{value}
				<Button
					type="button"
					variant="outline"
					size="icon-sm"
					icon={Copy}
					aria-label={`Copy ${label.toLowerCase()}`}
					onClick={async () => {
						if (row.current && (await copyText(value, row.current)))
							toast.success("Copied to clipboard", { id: TOAST_ID });
					}}
				/>
			</dd>
		</div>
	);
}

function Step({ children }: { children: ReactNode }) {
	return <li className="pl-1 leading-relaxed">{children}</li>;
}

/** The one step a station can't do itself: the router decides its number. */
export function AddressDialog({
	network,
	reserving,
	onClose,
}: {
	network: StationNetwork;
	reserving: AddressReserving;
	onClose: () => void;
}) {
	const save = useMutation({
		mutationFn: () => reserving.save(network.number),
		onSuccess: () => {
			toast.success("Saved.", { id: TOAST_ID });
			onClose();
		},
		onError: (error) =>
			toast.error(errorMessage(error, "This couldn't be saved."), {
				id: TOAST_ID,
			}),
	});
	return (
		<ModalDialog
			title={`Keep ${network.number}`}
			className="max-w-lg"
			onClose={onClose}
		>
			<DialogBody>
				<p className="m-0 text-muted-foreground text-sm leading-relaxed">
					The router decides this number, so it is kept there. It only has to be
					done once, unless the router is replaced.
				</p>
				<ol className="m-0 flex list-decimal flex-col gap-2 pl-5 text-sm">
					<Step>
						Open the router's app
						{reserving.router ? (
							<>
								, or its page at{" "}
								<a
									href={`http://${reserving.router}`}
									target="_blank"
									rel="noreferrer"
									className="font-medium underline underline-offset-2"
								>
									{reserving.router}
								</a>
							</>
						) : null}
						.
					</Step>
					<Step>
						Find <b>Address reservation</b>. It may be under Advanced or DHCP,
						or be called DHCP reservation or static IP.
					</Step>
					<Step>Pick the station from the list, or type in these:</Step>
				</ol>
				<dl className="m-0 overflow-hidden rounded-md border border-line">
					<Detail label="Name" value={reserving.name.replace(/\.local$/, "")} />
					<Detail label="IP address" value={network.number} />
					<Detail label="MAC address" value={network.mac.toUpperCase()} />
				</dl>
			</DialogBody>
			<div className={MODAL_ACTIONS_CLASS}>
				<Button
					type="button"
					variant="outline"
					size="lg"
					icon={X}
					onClick={onClose}
				>
					Not now
				</Button>
				<Button
					type="button"
					size="lg"
					icon={Check}
					loading={save.isPending}
					onClick={() => save.mutate()}
				>
					It's reserved
				</Button>
			</div>
		</ModalDialog>
	);
}
