import { describe, expect, it } from 'vitest';
import config from '../svelte.config.js';
import { SECURITY_HEADERS, handle, secure } from './hooks.server';
import { CSP_DIRECTIVES, serializeCsp } from './lib/csp.js';
import { createEvent } from './lib/server/testing';

const html = (headers: HeadersInit = {}) =>
	new Response('<!doctype html>', { headers: { 'content-type': 'text/html', ...headers } });

/** Runs `path` through the hook with no database, as `vite preview` does. */
async function call(path: string, response: Response, origin?: string) {
	const event = createEvent(path, { db: null, origin });
	return handle({ event, resolve: async () => response });
}

describe('secure', () => {
	it('adds the hardening headers to every response', () => {
		const response = secure(new Response('{}'), new URL('https://menu.test/api/x'));
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
			expect(response.headers.get(name)).toBe(value);
		}
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		expect(response.headers.get('permissions-policy')).toBe(
			'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
		);
	});

	it('sends HSTS over HTTPS only', () => {
		const https = secure(new Response(), new URL('https://menu.test/'));
		expect(https.headers.get('strict-transport-security')).toBe(
			'max-age=31536000; includeSubDomains'
		);
		const http = secure(new Response(), new URL('http://localhost:4173/'));
		expect(http.headers.has('strict-transport-security')).toBe(false);
	});

	it('keeps the CSP SvelteKit rendered a page with, nonce and all', () => {
		const page = html({ 'content-security-policy': "script-src 'self' 'nonce-abc'" });
		const response = secure(page, new URL('https://menu.test/'));
		expect(response.headers.get('content-security-policy')).toBe("script-src 'self' 'nonce-abc'");
	});

	it('gives anything else the shared policy', () => {
		const response = secure(new Response('{}'), new URL('https://menu.test/api/x'));
		expect(response.headers.get('content-security-policy')).toBe(serializeCsp());
	});

	it('copies a response whose headers are immutable', () => {
		const original = new Response('ok', { status: 201 });
		const frozen = new Proxy(original, {
			get(target, key) {
				if (key === 'headers') {
					return new Proxy(target.headers, {
						get(headers, prop) {
							if (prop === 'set') {
								return () => {
									throw new TypeError('immutable');
								};
							}
							const value = Reflect.get(headers, prop);
							return typeof value === 'function' ? value.bind(headers) : value;
						}
					});
				}
				const value = Reflect.get(target, key);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});
		const response = secure(frozen, new URL('https://menu.test/'));
		expect(response).not.toBe(frozen);
		expect(response.status).toBe(201);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
	});
});

describe('the hook', () => {
	it('hardens pages, and keeps them out of caches', async () => {
		const response = await call('/', html());
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		expect(response.headers.get('strict-transport-security')).toMatch(/max-age=31536000/);
	});

	it('hardens API errors it answers itself', async () => {
		const response = await call('/api/dishes', new Response('{}'));
		expect(response.status).toBe(503);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
	});

	it('leaves out HSTS on plain-HTTP local previews', async () => {
		const response = await call('/', html(), 'http://localhost:4173');
		expect(response.headers.has('strict-transport-security')).toBe(false);
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
	});
});

describe('the Content Security Policy', () => {
	const policy = serializeCsp();
	const directive = (name: string) =>
		policy
			.split('; ')
			.find((d) => d.startsWith(`${name} `))
			?.split(' ')
			.slice(1);

	it('is what SvelteKit renders pages with', () => {
		expect(config.kit?.csp?.mode).toBe('auto');
		expect(config.kit?.csp?.directives).toBe(CSP_DIRECTIVES);
	});

	it('lets the cutout worker load ONNX Runtime and its model', () => {
		expect(directive('script-src')).toEqual([
			"'self'",
			"'wasm-unsafe-eval'",
			'https://cdn.jsdelivr.net'
		]);
		expect(directive('worker-src')).toEqual(["'self'", 'blob:']);
		// Hugging Face /resolve/ redirects to its *.hf.co CDNs.
		expect(directive('connect-src')).toEqual([
			"'self'",
			'https://huggingface.co',
			'https://*.hf.co',
			'https://cdn.jsdelivr.net'
		]);
	});

	it('allows cutout and photo previews, and Svelte’s inline styles', () => {
		expect(directive('img-src')).toEqual(["'self'", 'blob:', 'data:']);
		expect(directive('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
	});

	it('locks down plugins, framing, base URLs and form targets', () => {
		expect(directive('object-src')).toEqual(["'none'"]);
		expect(directive('frame-ancestors')).toEqual(["'none'"]);
		expect(directive('base-uri')).toEqual(["'self'"]);
		expect(directive('form-action')).toEqual(["'self'"]);
		expect(directive('font-src')).toEqual(["'self'"]);
		expect(directive('manifest-src')).toEqual(["'self'"]);
	});

	it('never allows inline or eval’d scripts', () => {
		expect(directive('script-src')).not.toContain("'unsafe-inline'");
		expect(directive('script-src')).not.toContain("'unsafe-eval'");
	});
});
