// The demo's answer cache. Only demo/serve.mjs uses it: a station has none.

/** Holds answers up to a total size, dropping the least recently used first. */
export class AnswerCache {
	#entries = new Map();
	#loading = new Map();
	#stock = new Map();
	#background = new Map();
	#bytes = 0;
	#queue = Promise.resolve();

	/** `pauseMs` is the gap between background loads, so visitors' requests get a turn. */
	constructor({ maxBytes, pauseMs = 250, now = Date.now }) {
		this.maxBytes = maxBytes;
		this.pauseMs = pauseMs;
		this.now = now;
	}

	/**
	 * The answer for `key`. Younger than `freshMs`: as is. Younger than `keepMs`:
	 * as is, while a newer one loads in the background. Otherwise: loaded now.
	 */
	async get(key, { freshMs, keepMs }, load) {
		const entry = this.#entries.get(key);
		const age = entry ? this.now() - entry.at : Number.POSITIVE_INFINITY;
		if (age >= keepMs) return this.#load(key, load);
		this.#entries.delete(key);
		this.#entries.set(key, entry);
		if (age >= freshMs) this.#inBackground(key, () => this.#load(key, load));
		return entry.answer;
	}

	/** Loads `key` ahead of a visit, unless it's still fresh. */
	async warm(key, { freshMs }, load) {
		const entry = this.#entries.get(key);
		if (entry && this.now() - entry.at < freshMs) return;
		await this.#inBackground(key, () => this.#load(key, load));
	}

	/** For answers that must differ each time (a quiz round): each one is given
	 * out once, from up to `size` made ahead. */
	async take(key, size, load) {
		const next = () => this.#stock.get(key)?.shift();
		let answer = next();
		// One may be on its way already.
		if (!answer) {
			await this.#background.get(`stock ${key}`);
			answer = next() ?? (await load());
		}
		void this.restock(key, size, load);
		return answer;
	}

	async restock(key, size, load) {
		await this.#inBackground(`stock ${key}`, async () => {
			const stock = this.#stock.get(key) ?? [];
			this.#stock.set(key, stock);
			if (stock.length >= size) return;
			const answer = await load();
			if (!answer.cacheable) return;
			stock.push(answer);
			if (stock.length < size) setImmediate(() => this.restock(key, size, load));
		});
	}

	/** One at a time, and never the same key twice in the queue. */
	#inBackground(key, work) {
		const queued = this.#background.get(key);
		if (queued) return queued;
		const done = this.#queue.then(async () => {
			try {
				await work();
			} catch (error) {
				console.error("[demo] a background load failed:", error);
			} finally {
				this.#background.delete(key);
			}
		});
		this.#background.set(key, done);
		this.#queue = done.then(() => new Promise((resume) => setTimeout(resume, this.pauseMs)));
		return done;
	}

	/** Visitors asking for the same thing at once share one load. */
	#load(key, load) {
		const loading = this.#loading.get(key);
		if (loading) return loading;
		const started = load()
			.then((answer) => {
				if (answer.cacheable) this.#store(key, answer);
				return answer;
			})
			.finally(() => this.#loading.delete(key));
		this.#loading.set(key, started);
		return started;
	}

	#store(key, answer) {
		this.#drop(key);
		this.#entries.set(key, { answer, at: this.now() });
		this.#bytes += answer.body.length;
		for (const oldest of this.#entries.keys()) {
			if (this.#bytes <= this.maxBytes) break;
			this.#drop(oldest);
		}
	}

	#drop(key) {
		const entry = this.#entries.get(key);
		if (!entry) return;
		this.#entries.delete(key);
		this.#bytes -= entry.answer.body.length;
	}
}
