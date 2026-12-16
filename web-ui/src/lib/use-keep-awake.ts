import { useEffect } from "react";

/**
 * Keeps the screen on while the page shows. Browsers only offer this over
 * HTTPS; on plain HTTP the device's own sleep setting decides.
 */
export function useKeepAwake() {
	useEffect(() => {
		if (!("wakeLock" in navigator)) return;
		let lock: WakeLockSentinel | null = null;
		let left = false;
		// The browser drops the lock whenever the page is hidden.
		const hold = async () => {
			if (document.visibilityState !== "visible") return;
			const held = await navigator.wakeLock.request("screen").catch(() => null);
			if (left) held?.release();
			else lock = held;
		};
		hold();
		document.addEventListener("visibilitychange", hold);
		return () => {
			left = true;
			document.removeEventListener("visibilitychange", hold);
			lock?.release();
		};
	}, []);
}
