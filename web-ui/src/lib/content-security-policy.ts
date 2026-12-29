const REFERENCE_PHOTO_ORIGIN = "https://inaturalist-open-data.s3.amazonaws.com";

const ALWAYS = [
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
];

export function contentSecurityPolicy({
	nonce,
	name,
	dev,
}: {
	nonce: string;
	/** The station's own name, which a page opened by number asks for. */
	name: string;
	dev: boolean;
}) {
	if (dev) return ALWAYS.join("; ");
	return [
		"default-src 'self'",
		`script-src 'self' 'nonce-${nonce}'`,
		"style-src 'self' 'unsafe-inline'",
		`img-src 'self' data: blob: ${REFERENCE_PHOTO_ORIGIN}`,
		"media-src 'self' blob:",
		`connect-src 'self' http://${name}:*`,
		...ALWAYS,
	].join("; ");
}

export const PERMISSIONS_POLICY =
	"camera=(), microphone=(), payment=(), usb=(), geolocation=()";
