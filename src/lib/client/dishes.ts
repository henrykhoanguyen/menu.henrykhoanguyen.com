// Typed client for the dish, label and photo APIs used by the Menu screen.
// Photos are shrunk with compressImage before they leave the device.

import { api, type ApiResult } from '$lib/api';
import type { Dish, DishDetail, DishLink, LabelCount, Photo, TagCount } from '$lib/server/dishes';
import {
	MAX_UPLOAD_BYTES,
	compressImage,
	cropAndCompressImage,
	type EncodeOptions,
	type PhotoCrop
} from './image';

export type { Dish, DishDetail, DishLink, LabelCount, Photo, TagCount };

export type Labels = { labels: LabelCount[]; tags: TagCount[] };

/** The editable fields of a dish, as POST /api/dishes and PATCH accept them. */
export type DishInput = {
	name: string;
	label: string | null;
	plateStyle: string;
	plateShape: string;
	notes: string | null;
	steps: string[];
	links: DishLink[];
	tags: string[];
};

const dishPath = (id: string) => `/api/dishes/${encodeURIComponent(id)}`;

/** GET /api/dishes with a query string from buildDishQuery (may be empty). */
export async function listDishes(query = ''): Promise<ApiResult<Dish[]>> {
	const result = await api<{ dishes: Dish[] }>(`/api/dishes${query ? `?${query}` : ''}`);
	return result.ok ? { ok: true, data: result.data.dishes } : result;
}

export const getDish = (id: string) => api<DishDetail>(dishPath(id));

export const createDish = (input: DishInput) =>
	api<DishDetail>('/api/dishes', { method: 'POST', body: input });

export const updateDish = (
	id: string,
	input: Partial<DishInput> & { coverPhotoId?: string | null }
) => api<DishDetail>(dishPath(id), { method: 'PATCH', body: input });

export const deleteDish = (id: string) =>
	api<{ deleted: true }>(dishPath(id), { method: 'DELETE' });

export const listLabels = () => api<Labels>('/api/labels');

// --- Photos -------------------------------------------------------------------

const UPLOADABLE = ['image/webp', 'image/jpeg', 'image/png'];

export type PreparedPhoto = { blob: Blob; width: number | null; height: number | null };

/**
 * Shrinks a picked file to WebP for upload. If this browser can't decode or
 * re-encode it, a file that is already small and in a served format goes up
 * as it is; anything else is refused with a message.
 */
export async function preparePhoto(
	file: Blob,
	options: Pick<EncodeOptions, 'preserveAlpha'> = {}
): Promise<PreparedPhoto> {
	try {
		const { blob, width, height } = await compressImage(file, options);
		return { blob, width, height };
	} catch (err) {
		if (UPLOADABLE.includes(file.type) && file.size <= MAX_UPLOAD_BYTES) {
			return { blob: file, width: null, height: null };
		}
		throw err instanceof Error ? err : new Error('That photo could not be read.');
	}
}

/**
 * Crops a cover photo to the square framed on its plate, then shrinks it like
 * preparePhoto. If this browser can't crop, it falls back to preparePhoto and
 * the plate centres the photo itself. A food cutout passes `preserveAlpha` so
 * the plate's glaze shows through around the food.
 */
export async function prepareCroppedPhoto(
	file: Blob,
	crop: PhotoCrop,
	options: Pick<EncodeOptions, 'preserveAlpha'> = {}
): Promise<PreparedPhoto> {
	try {
		const { blob, width, height } = await cropAndCompressImage(file, crop, options);
		return { blob, width, height };
	} catch {
		return preparePhoto(file, options);
	}
}

/** Downloads a saved photo so it can be cropped again. */
export async function fetchPhoto(url: string): Promise<Blob> {
	let response: Response;
	try {
		response = await fetch(url, { credentials: 'same-origin' });
	} catch {
		throw new Error("You're offline. Check your connection and try again.");
	}
	if (!response.ok) throw new Error('That photo couldn’t be loaded. Try again.');
	return response.blob();
}

export type PhotoTarget = {
	kind: 'dish_cover' | 'dish_step';
	dishId: string;
	sortOrder?: number;
	/** The photo is a transparent food cutout, served on top of the plate. */
	isCutout?: boolean;
};

/** POST /api/photos with an already prepared photo. */
export async function uploadPhoto(
	photo: PreparedPhoto,
	target: PhotoTarget
): Promise<ApiResult<Photo>> {
	const form = new FormData();
	form.set('kind', target.kind);
	form.set('dishId', target.dishId);
	if (target.sortOrder !== undefined) form.set('sortOrder', String(target.sortOrder));
	if (target.isCutout) form.set('isCutout', '1');
	if (photo.width) form.set('width', String(photo.width));
	if (photo.height) form.set('height', String(photo.height));
	const ext =
		photo.blob.type === 'image/webp' ? 'webp' : photo.blob.type === 'image/png' ? 'png' : 'jpg';
	form.set('file', photo.blob, `photo.${ext}`);

	let response: Response;
	try {
		response = await fetch('/api/photos', {
			method: 'POST',
			body: form,
			headers: { accept: 'application/json' },
			credentials: 'same-origin'
		});
	} catch {
		return { ok: false, status: 0, error: "You're offline. Check your connection and try again." };
	}
	const data: unknown = await response.json().catch(() => null);
	if (response.ok) return { ok: true, data: data as Photo };
	const message = (data as { error?: unknown } | null)?.error;
	return {
		ok: false,
		status: response.status,
		error: typeof message === 'string' ? message : 'The photo didn’t upload. Try again.'
	};
}

/** Compresses `file` and uploads it in one go. */
export async function compressAndUpload(
	file: Blob,
	target: PhotoTarget
): Promise<ApiResult<Photo>> {
	let prepared: PreparedPhoto;
	try {
		prepared = await preparePhoto(file);
	} catch (err) {
		return { ok: false, status: 0, error: (err as Error).message };
	}
	return uploadPhoto(prepared, target);
}

export const deletePhoto = (id: string) =>
	api<{ deleted: true }>(`/api/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
