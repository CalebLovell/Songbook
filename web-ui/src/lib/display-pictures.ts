import { shareRead } from "~/lib/shared-read.ts";

export type Drawn<Image> = { key: string; image: Image };

// Drawing 40 paintings takes a Pi a moment, and anyone who can open the
// station can ask. However many displays there are, each size is redrawn this
// often at most, one at a time, and a new size has to wait its turn.
const REDRAW_EVERY_MS = 30_000;
const NEW_SIZE_EVERY_MS = 5_000;
const NEW_SIZES_AT_ONCE = 3;
// Each size has its views and the birds opened on it; a handful of each is plenty.
const SIZES_KEPT = 6;
const PICTURES_KEPT = 16;

/** The latest picture of each place on each screen size in use. */
export class DisplayPictures<Screen, Image> {
	private readonly kept = new Map<
		string,
		{ size: string; read: () => Promise<Image> }
	>();
	private turn: Promise<unknown> = Promise.resolve();
	private spareTurns = NEW_SIZES_AT_ONCE;
	private countedAt: number;

	constructor(
		private readonly draw: (
			screen: Screen,
			drawn: Drawn<Image> | null,
		) => Promise<Drawn<Image>>,
		private readonly now: () => number = Date.now,
	) {
		this.countedAt = now();
	}

	/** `size` names the screen size: only a size not seen yet waits its turn. */
	read(name: string, screen: Screen, size = name): Promise<Image> | null {
		let entry = this.kept.get(name);
		if (!entry) {
			const known = [...this.kept.values()].some((e) => e.size === size);
			if (!known && !this.takeTurn()) return null;
			entry = { size, read: this.readerFor(screen) };
		}
		// Asking moves a picture to the end, so the one left longest goes first.
		this.kept.delete(name);
		this.kept.set(name, entry);
		for (const [oldest] of this.kept) {
			const sizes = new Set([...this.kept.values()].map((e) => e.size));
			if (this.kept.size <= PICTURES_KEPT && sizes.size <= SIZES_KEPT) break;
			this.kept.delete(oldest);
		}
		return entry.read();
	}

	private takeTurn(): boolean {
		const now = this.now();
		const earned = Math.floor((now - this.countedAt) / NEW_SIZE_EVERY_MS);
		if (earned > 0) {
			this.spareTurns = Math.min(NEW_SIZES_AT_ONCE, this.spareTurns + earned);
			this.countedAt = now;
		}
		if (this.spareTurns === 0) return false;
		this.spareTurns--;
		return true;
	}

	private readerFor(screen: Screen): () => Promise<Image> {
		let drawn: Drawn<Image> | null = null;
		const redraw = async () => {
			drawn = await this.draw(screen, drawn);
			return drawn.image;
		};
		return shareRead(
			() => {
				const mine = this.turn.then(redraw, redraw);
				this.turn = mine.catch(() => {});
				return mine;
			},
			{ maxAgeMs: REDRAW_EVERY_MS, now: this.now },
		);
	}
}
