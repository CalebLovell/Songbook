import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ExceptionsCard,
	type ExceptionViewRow,
	outcomeText,
} from "~/components/species-filter/species-exceptions.tsx";
import { CheckCards } from "~/components/species-filter/species-filter-overview.tsx";
import { SpeciesFilterPage } from "~/components/species-filter/species-filter-page.tsx";
import type {
	SpeciesFilterPageData,
	SpeciesOutcome,
} from "~/lib/species-filter-data.ts";
import { TestRouter } from "~/lib/test-router.tsx";

function checks(on: Record<"location" | "rare", boolean> | null) {
	return renderToStaticMarkup(<CheckCards on={on} onCheck={() => {}} />);
}

test("Location and Rare species each have a card with its own switch", () => {
	const html = checks({ location: true, rare: false });
	const rareAt = html.indexOf('data-check="rare"');
	const [location, rare] = [html.slice(0, rareAt), html.slice(rareAt)];
	assert.match(location, /data-check="location"/);
	assert.match(location, /aria-checked="true"[^>]*>On</);
	assert.match(rare, /aria-checked="true"[^>]*>Off</);
	assert.doesNotMatch(rare, /only while Location is on/);
	assert.match(
		checks({ location: false, rare: true }),
		/Works only while Location is on/,
	);
});

test("the loading checks show their text and hold only the switches in shells", () => {
	const texts = (html: string) => html.match(/<p[^>]*>.*?<\/p>/g);
	const html = checks(null);
	assert.match(html, /aria-busy="true"/);
	assert.equal(html.match(/role="radiogroup"/g)?.length, 2);
	assert.equal(html.match(/animate-pulse/g)?.length, 2);
	assert.equal(texts(html)?.length, 2);
	assert.deepEqual(texts(html), texts(checks({ location: true, rare: true })));
});

const PAGE: SpeciesFilterPageData = {
	revision: "r1",
	rows: [
		{
			sciName: "Spiza americana",
			comName: "Dickcissel",
			excluded: true,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "birds",
			week: "allowed",
		},
		{
			sciName: "Setophaga pinus",
			comName: "Pine Warbler",
			excluded: false,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "birds",
			week: "rare",
		},
		{
			sciName: "Canis familiaris",
			comName: "Dog",
			excluded: false,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "domestic",
			week: "allowed",
		},
	],
	groups: [
		{
			key: "birds",
			label: "Birds",
			description: "Every bird the model knows.",
			recommended: false,
			default: true,
			enabled: true,
			species: 2,
			unit: "species",
		},
		{
			key: "domestic",
			label: "Domestic mammals",
			description: "Dogs and cats.",
			recommended: false,
			default: false,
			enabled: false,
			species: 1,
			unit: "species",
		},
	],
	locationFilter: true,
	rareSpeciesCheck: true,
	rareMinimum: 0.85,
	week: "ready",
};

function page(data: SpeciesFilterPageData | null = PAGE) {
	return renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<TestRouter>
				<SpeciesFilterPage initialData={data ?? undefined} />
			</TestRouter>
		</QueryClientProvider>,
	);
}

test("one page holds the groups, the checks and the exceptions, in check order", () => {
	const html = page();
	const parts = [
		'data-group="birds"',
		'data-check="location"',
		'data-check="rare"',
		">Exceptions<",
	].map((part) => html.indexOf(part));
	assert.ok(parts.every((index) => index > 0));
	assert.deepEqual(
		[...parts].sort((a, b) => a - b),
		parts,
	);
	assert.match(html, /Reset all filters/);
	assert.match(html, />Add a species</);
});

test("only the species with an exception are listed", () => {
	const whole = page();
	// The groups above draw animals of their own.
	const html = whole.slice(whole.indexOf(">Exceptions<"));
	assert.match(html, /Dickcissel/);
	assert.match(html, /aria-checked="true"[^>]*>Never</);
	assert.match(html, /aria-label="Remove the exception for Dickcissel"/);
	assert.doesNotMatch(html, /Pine Warbler|>Dog</);
});

test("without exceptions the card says the filters decide", () => {
	const none: ExceptionViewRow[] = PAGE.rows.map((row) => ({
		...row,
		excluded: false,
		outcome: { kind: "recorded", group: row.group },
	}));
	const html = renderToStaticMarkup(
		<ExceptionsCard rows={none} onAdd={() => {}} onSet={() => {}} />,
	);
	assert.match(html, />Add a species</);
	assert.match(html, /No exceptions\. The filters decide/);
	assert.doesNotMatch(html, /<ul|<li/);
});

test("an odd list of exceptions ends with an empty row, so its last line is drawn", () => {
	const list = (count: number) =>
		renderToStaticMarkup(
			<ExceptionsCard
				rows={PAGE.rows.slice(0, count).map((row) => ({
					...row,
					excluded: true,
					outcome: { kind: "never" },
				}))}
				onAdd={() => {}}
				onSet={() => {}}
			/>,
		).match(/<li aria-hidden/g)?.length ?? 0;
	assert.deepEqual([1, 2, 3].map(list), [0, 0, 1]);
});

test("a species' status names what happens to it and why", () => {
	const text = (outcome: SpeciesOutcome) =>
		outcomeText(outcome, (key) => (key === "fish" ? "Fish" : null));
	assert.equal(text({ kind: "always" }), "Always saved");
	assert.equal(text({ kind: "never" }), "Never saved");
	assert.equal(text({ kind: "recorded", group: "fish" }), "Saved this week");
	assert.equal(
		text({ kind: "group-off", group: "fish" }),
		"Not saved, Fish ignored",
	);
	assert.equal(text({ kind: "away" }), "Not saved, not found here this week");
	assert.equal(
		text({ kind: "rare", minimum: 0.85 }),
		"Rare here this week, saved from 85%",
	);
});

test("the loading page keeps its four cards", () => {
	const html = page(null);
	assert.equal(html.match(/<section aria-busy="true"/g)?.length, 4);
	assert.doesNotMatch(html, /No exceptions/);
});
