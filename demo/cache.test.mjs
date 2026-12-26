// node --test demo/cache.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { AnswerCache } from "./cache.mjs";

const settle = () => new Promise((resume) => setTimeout(resume, 20));

function setUp({ maxBytes = 1000 } = {}) {
	const clock = { now: 0 };
	let made = 0;
	const cache = new AnswerCache({ maxBytes, pauseMs: 0, now: () => clock.now });
	const load = async () => ({ cacheable: true, body: Buffer.alloc(400), id: ++made });
	return { cache, clock, load, made: () => made };
}
const AGES = { freshMs: 10, keepMs: 100 };

test("a fresh answer is reused, an aging one is replaced behind the visit", async () => {
	const { cache, clock, load } = setUp();
	assert.equal((await cache.get("a", AGES, load)).id, 1);
	clock.now = 9;
	assert.equal((await cache.get("a", AGES, load)).id, 1);
	clock.now = 50;
	assert.equal((await cache.get("a", AGES, load)).id, 1);
	await settle();
	assert.equal((await cache.get("a", AGES, load)).id, 2);
	clock.now = 500;
	assert.equal((await cache.get("a", AGES, load)).id, 3);
});

test("visits at the same moment share one load", async () => {
	const { cache, load, made } = setUp();
	await Promise.all([cache.get("a", AGES, load), cache.get("a", AGES, load)]);
	assert.equal(made(), 1);
});

test("a failed answer is passed on but not kept", async () => {
	const { cache, load } = setUp();
	const failed = async () => ({ cacheable: false, body: Buffer.alloc(1), id: "failed" });
	assert.equal((await cache.get("a", AGES, failed)).id, "failed");
	assert.equal((await cache.get("a", AGES, load)).id, 1);
});

test("rounds made ahead are never given out twice", async () => {
	const { cache, load } = setUp();
	await cache.restock("round", 3, load);
	await settle();
	const ids = [];
	for (let i = 0; i < 8; i++) ids.push((await cache.take("round", 3, load)).id);
	assert.equal(new Set(ids).size, 8);
});

test("the least recently used answer goes when the cache is full", async () => {
	const { cache, load } = setUp();
	await cache.get("a", AGES, load);
	await cache.get("b", AGES, load);
	await cache.get("a", AGES, load);
	await cache.get("c", AGES, load);
	assert.equal((await cache.get("a", AGES, load)).id, 1);
	assert.equal((await cache.get("b", AGES, load)).id, 4);
});
