import assert from "node:assert/strict";
import type { NetworkInterfaceInfo } from "node:os";
import test from "node:test";

import {
	isLocalHost,
	isLocalVisit,
	isNearbyAddress,
} from "./visit-source.server.ts";

const visit = (headers: Record<string, string>, peer?: string) =>
	isLocalVisit(new Headers(headers), peer);

test("a browser on the home network gets in", () => {
	assert.equal(visit({ host: "songbook.local" }, "192.168.1.20"), true);
	assert.equal(visit({ host: "192.168.1.30:80" }, "::ffff:192.168.1.20"), true);
	assert.equal(visit({ host: "[fd00::5]:3000" }, "fd00::1"), true);
	assert.equal(visit({ host: "songbook.local" }), true);
});

test("the updater's health check and a developer's own machine get in", () => {
	assert.equal(visit({ host: "127.0.0.1" }, "127.0.0.1"), true);
	assert.equal(visit({ host: "localhost:5199" }, "::1"), true);
});

test("a tunnel or proxy on the Pi is refused, though it connects from the Pi", () => {
	for (const header of [
		"cf-connecting-ip",
		"x-forwarded-for",
		"x-forwarded-proto",
		"x-real-ip",
		"forwarded",
	]) {
		assert.equal(
			visit({ host: "localhost", [header]: "203.0.113.9" }, "127.0.0.1"),
			false,
			header,
		);
	}
});

test("a public name is refused even with no proxy headers", () => {
	assert.equal(visit({ host: "birds.example.com" }, "127.0.0.1"), false);
	assert.equal(visit({ host: "birds.example.com" }, "192.168.1.20"), false);
});

test("a visit through a forwarded port is refused", () => {
	assert.equal(visit({ host: "198.51.100.4" }, "203.0.113.9"), false);
	assert.equal(visit({ host: "songbook.local" }, "2001:db8:9::1"), false);
});

test("names a home network hands out count as local", () => {
	for (const host of [
		"songbook",
		"songbook.local",
		"Songbook.Local.",
		"songbook-2.lan:80",
		"songbook.home.arpa",
		"songbook.fritz.box",
		"songbook.attlocal.net",
	]) {
		assert.equal(isLocalHost(host), true, host);
	}
	for (const host of ["local.example.com", "notlocal.com", "lan.example"]) {
		assert.equal(isLocalHost(host), false, host);
	}
});

const entry = (
	family: "IPv4" | "IPv6",
	address: string,
	prefix: number,
): NetworkInterfaceInfo =>
	({ family, address, cidr: `${address}/${prefix}` }) as NetworkInterfaceInfo;

test("a neighbour with a public address counts by the station's own subnet", () => {
	const interfaces = () => ({
		eth0: [
			entry("IPv4", "198.51.100.10", 24),
			entry("IPv6", "2001:db8:1:2::10", 128),
		],
	});
	assert.equal(isNearbyAddress("198.51.100.77", interfaces), true);
	assert.equal(isNearbyAddress("198.51.101.77", interfaces), false);
	assert.equal(isNearbyAddress("2001:db8:1:2:aaaa::1", interfaces), true);
	assert.equal(isNearbyAddress("2001:db8:1:3::1", interfaces), false);
});

test("private, link-local and VPN addresses are nearby", () => {
	for (const ip of [
		"10.0.0.5",
		"172.31.255.254",
		"169.254.3.4",
		"100.101.102.103",
		"fe80::1%wlan0",
	]) {
		assert.equal(
			isNearbyAddress(ip, () => ({})),
			true,
			ip,
		);
	}
	for (const ip of ["172.32.0.1", "8.8.8.8", "2606:4700::1111"]) {
		assert.equal(
			isNearbyAddress(ip, () => ({})),
			false,
			ip,
		);
	}
});
