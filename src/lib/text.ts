// Text clean-up shared by the server's parsers and the form helpers.

/** Trimmed, with every run of whitespace as one space. */
export const collapse = (value: string) => value.trim().replace(/\s+/g, ' ');

/** `value` collapsed and cut to `max` characters; '' for anything but text. */
export function clampText(value: unknown, max: number): string {
	return typeof value === 'string' ? collapse(value).slice(0, max).trim() : '';
}

/** An HTML tag or comment opener. */
export const HTML_TAG = /<[/!]?[a-z-][^<>]*>/gi;

/** `value` with HTML tags and control characters replaced by spaces. */
export const stripMarkup = (value: string) => value.replace(HTML_TAG, ' ').replace(/\p{Cc}/gu, ' ');

/** The text items of a list, or [] when it isn't one. */
export function textList(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === 'string')
		: [];
}

/** `bytes` as a base64 data URL, built in chunks so a large photo can't overflow the stack. */
export function toDataUrl(type: string, bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return `data:${type};base64,${btoa(binary)}`;
}
