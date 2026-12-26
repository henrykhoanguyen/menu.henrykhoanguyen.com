import { describe, expect, it } from 'vitest';
import {
	PBKDF2_ITERATIONS,
	fromBase64Url,
	generateToken,
	hashPassword,
	sha256Hex,
	timingSafeEqual,
	toBase64Url,
	verifyPassword
} from './crypto';

describe('password hashing', () => {
	it('uses the documented PBKDF2 format with 100k iterations and a 16-byte salt', async () => {
		const stored = await hashPassword('correct horse battery staple');
		const [scheme, iterations, salt, hash] = stored.split('$');
		expect(scheme).toBe('pbkdf2_sha256');
		expect(Number(iterations)).toBe(100_000);
		expect(PBKDF2_ITERATIONS).toBe(100_000);
		expect(fromBase64Url(salt)).toHaveLength(16);
		expect(fromBase64Url(hash)).toHaveLength(32);
		expect(stored).not.toMatch(/[+/=]/);
	});

	it('verifies the right password and rejects the wrong one', async () => {
		const stored = await hashPassword('correct horse battery staple');
		await expect(verifyPassword('correct horse battery staple', stored)).resolves.toBe(true);
		await expect(verifyPassword('correct horse battery stapler', stored)).resolves.toBe(false);
		await expect(verifyPassword('', stored)).resolves.toBe(false);
	});

	it('salts every hash', async () => {
		const [a, b] = await Promise.all([hashPassword('same'), hashPassword('same')]);
		expect(a).not.toBe(b);
		await expect(verifyPassword('same', a)).resolves.toBe(true);
		await expect(verifyPassword('same', b)).resolves.toBe(true);
	});

	it('honours the iteration count stored in the hash', async () => {
		const stored = await hashPassword('pw-12345');
		const [, , salt] = stored.split('$');
		const key = await crypto.subtle.importKey(
			'raw',
			new TextEncoder().encode('pw-12345'),
			'PBKDF2',
			false,
			['deriveBits']
		);
		const bits = await crypto.subtle.deriveBits(
			{ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64Url(salt), iterations: 1000 },
			key,
			256
		);
		const legacy = `pbkdf2_sha256$1000$${salt}$${toBase64Url(new Uint8Array(bits))}`;
		await expect(verifyPassword('pw-12345', legacy)).resolves.toBe(true);
	});

	it.each([
		'',
		'plain',
		'bcrypt$10$abc$def',
		'pbkdf2_sha256$abc$AAAA$AAAA',
		'pbkdf2_sha256$0$AAAA$AAAA',
		'pbkdf2_sha256$200000$AAAA$AAAA',
		'pbkdf2_sha256$1000$AAAA$AAAA',
		'pbkdf2_sha256$1000$!!$@@'
	])('rejects malformed stored hash %j', async (stored) => {
		await expect(verifyPassword('anything', stored)).resolves.toBe(false);
	});
});

describe('tokens', () => {
	it('generates 32-byte base64url tokens', () => {
		const token = generateToken();
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(fromBase64Url(token)).toHaveLength(32);
		expect(new Set(Array.from({ length: 50 }, generateToken)).size).toBe(50);
	});

	it('hashes with SHA-256 hex', async () => {
		await expect(sha256Hex('abc')).resolves.toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);
	});

	it('round-trips base64url', () => {
		const bytes = new Uint8Array([0, 251, 255, 62, 63, 1]);
		expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
	});

	it('compares bytes in constant shape', () => {
		expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
		expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
		expect(timingSafeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
	});
});
