// Pick discovery: household likes, promoting a post to the menu, shopping
// checkoffs, and the media proxy for the curated videos.
//
// Every query is scoped by the caller's household_id (from the session, never
// the request), and every write bumps the household sync version.

import {
	DISCOVER_POSTS,
	MATCH_LIKES,
	buildSavedEntries,
	getDiscoverPost,
	type DiscoverLiker,
	type DiscoverPost,
	type DiscoverPostState,
	type SavedEntry
} from '$lib/discover';
import { cleanTag } from '$lib/menu';
import { fail, ok, type Result, type SessionUser } from './auth';
import { discard, mimeOf } from './body';
import { createDish, deleteDish, getDish, type DishDetail } from './dishes';
import { listMembers } from './household';
import { bumpHouseholdSyncVersion } from './sync';

const SHOP_KEY_MAX = 60;

const postNotFound = () => fail(404, 'That recipe is not in Discover.');

// --- State ------------------------------------------------------------------

export type DiscoverState = {
	posts: readonly DiscoverPost[];
	/** Every post someone in the household likes, matches first. */
	saved: SavedEntry[];
	/** The saved posts that two or more members like. */
	matches: SavedEntry[];
	/** Keys of the shopping list items that are checked off. */
	shopChecks: string[];
	memberCount: number;
};

type LikeRow = { post_id: string; user_id: string; name: string; created_at: string };

export async function getDiscoverState(db: D1Database, user: SessionUser): Promise<DiscoverState> {
	const [members, { results: likes }, { results: promotions }, { results: checks }] =
		await Promise.all([
			listMembers(db, user.householdId),
			db
				.prepare(
					`SELECT l.post_id, l.user_id, u.name, l.created_at
					 FROM pick_likes l JOIN users u ON u.id = l.user_id AND u.household_id = l.household_id
					 WHERE l.household_id = ? ORDER BY l.created_at, l.rowid`
				)
				.bind(user.householdId)
				.all<LikeRow>(),
			db
				.prepare('SELECT post_id, dish_id FROM pick_promotions WHERE household_id = ?')
				.bind(user.householdId)
				.all<{ post_id: string; dish_id: string }>(),
			db
				.prepare(
					`SELECT item_key FROM pick_shop_checks
					 WHERE household_id = ? AND checked = 1 ORDER BY item_key`
				)
				.bind(user.householdId)
				.all<{ item_key: string }>()
		]);

	const dishByPost = new Map(promotions.map((row) => [row.post_id, row.dish_id]));
	const byPost = new Map<string, DiscoverPostState>();
	for (const like of likes) {
		const state = byPost.get(like.post_id) ?? {
			postId: like.post_id,
			likedBy: [],
			likedByMe: false,
			promotedDishId: dishByPost.get(like.post_id) ?? null,
			latestLikedAt: like.created_at
		};
		state.likedBy.push({ id: like.user_id, name: like.name });
		state.likedByMe ||= like.user_id === user.id;
		state.latestLikedAt = like.created_at;
		byPost.set(like.post_id, state);
	}

	const saved = buildSavedEntries(DISCOVER_POSTS, [...byPost.values()]);
	return {
		posts: DISCOVER_POSTS,
		saved,
		matches: saved.filter((entry) => entry.isMatch),
		shopChecks: checks.map((row) => row.item_key),
		memberCount: members.length
	};
}

// --- Likes ------------------------------------------------------------------

export type DiscoverLikeResult = {
	postId: string;
	likedBy: DiscoverLiker[];
	likedByMe: boolean;
	isMatch: boolean;
	/** True only for the like that turned the post into a match. */
	justMatched: boolean;
};

export async function setDiscoverLike(
	db: D1Database,
	user: SessionUser,
	postId: unknown,
	liked: unknown
): Promise<Result<DiscoverLikeResult>> {
	const post = getDiscoverPost(postId);
	if (!post) return postNotFound();
	if (typeof liked !== 'boolean') return fail(400, 'Say whether you like this recipe.');

	const write = liked
		? db
				.prepare(
					`INSERT INTO pick_likes (household_id, post_id, user_id, created_at)
					 VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`
				)
				.bind(user.householdId, post.id, user.id, new Date().toISOString())
		: db
				.prepare('DELETE FROM pick_likes WHERE household_id = ? AND post_id = ? AND user_id = ?')
				.bind(user.householdId, post.id, user.id);
	// One transaction, so of two simultaneous likes only one sees itself make the match.
	const [{ meta }, { results }] = await db.batch<DiscoverLiker>([
		write,
		db
			.prepare(
				`SELECT u.id, u.name
				 FROM pick_likes l JOIN users u ON u.id = l.user_id AND u.household_id = l.household_id
				 WHERE l.household_id = ? AND l.post_id = ? ORDER BY l.created_at, l.rowid`
			)
			.bind(user.householdId, post.id)
	]);
	await bumpHouseholdSyncVersion(db, user.householdId);

	const likedBy = results.map(({ id, name }) => ({ id, name }));
	return ok({
		postId: post.id,
		likedBy,
		likedByMe: liked,
		isMatch: likedBy.length >= MATCH_LIKES,
		justMatched: liked && meta.changes > 0 && likedBy.length === MATCH_LIKES
	});
}

// --- Promote to menu --------------------------------------------------------

export type PromoteResult = { dish: DishDetail; alreadyPromoted: boolean };

async function promotedDish(
	db: D1Database,
	householdId: string,
	postId: string
): Promise<DishDetail | null> {
	const dishId = await db
		.prepare('SELECT dish_id FROM pick_promotions WHERE household_id = ? AND post_id = ?')
		.bind(householdId, postId)
		.first<string>('dish_id');
	return dishId ? getDish(db, householdId, dishId) : null;
}

/** Adds the post to the menu as a dish, or returns the dish it already became. */
export async function promoteDiscoverPost(
	db: D1Database,
	user: SessionUser,
	postId: unknown
): Promise<Result<PromoteResult>> {
	const post = getDiscoverPost(postId);
	if (!post) return postNotFound();

	const existing = await promotedDish(db, user.householdId, post.id);
	if (existing) return ok({ dish: existing, alreadyPromoted: true });

	const created = await createDish(db, user, {
		name: post.name,
		label: post.cuisine,
		tags: post.ingredients,
		steps: post.steps,
		notes: `${post.tagline} Ready in about ${post.prepMinutes} minutes.`,
		plateStyle: post.plateStyle,
		plateShape: post.plateShape
	});
	if (!created.ok) return created;

	const { meta } = await db
		.prepare(
			`INSERT INTO pick_promotions (household_id, post_id, dish_id, promoted_by, created_at)
			 VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`
		)
		.bind(user.householdId, post.id, created.value.id, user.id, new Date().toISOString())
		.run();
	if (!meta.changes) {
		// Someone else promoted it in the meantime: keep their dish, drop this one.
		await deleteDish(db, null, user.householdId, created.value.id);
		const winner = await promotedDish(db, user.householdId, post.id);
		return winner
			? ok({ dish: winner, alreadyPromoted: true })
			: fail(409, 'That recipe just changed. Try again.');
	}
	await bumpHouseholdSyncVersion(db, user.householdId);
	return ok({ dish: created.value, alreadyPromoted: false });
}

// --- Shopping list ----------------------------------------------------------

export async function setShopItemChecked(
	db: D1Database,
	user: SessionUser,
	itemKey: unknown,
	checked: unknown
): Promise<Result<{ itemKey: string; checked: boolean }>> {
	const key = typeof itemKey === 'string' ? cleanTag(itemKey) : '';
	if (!key) return fail(400, 'Say which item to check off.');
	if (key.length > SHOP_KEY_MAX) {
		return fail(400, `Keep each item to ${SHOP_KEY_MAX} characters or fewer.`);
	}
	if (typeof checked !== 'boolean') return fail(400, 'Say whether the item is checked off.');
	await db
		.prepare(
			`INSERT INTO pick_shop_checks (household_id, item_key, checked, updated_at)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT (household_id, item_key)
			 DO UPDATE SET checked = excluded.checked, updated_at = excluded.updated_at`
		)
		.bind(user.householdId, key, checked ? 1 : 0, new Date().toISOString())
		.run();
	await bumpHouseholdSyncVersion(db, user.householdId);
	return ok({ itemKey: key, checked });
}

/** Unchecks everything on the household's shopping list. */
export async function clearCheckedShopItems(
	db: D1Database,
	user: SessionUser
): Promise<Result<{ cleared: number }>> {
	const { meta } = await db
		.prepare('DELETE FROM pick_shop_checks WHERE household_id = ? AND checked = 1')
		.bind(user.householdId)
		.run();
	await bumpHouseholdSyncVersion(db, user.householdId);
	return ok({ cleared: meta.changes });
}

// --- Media proxy ------------------------------------------------------------

export type DiscoverMediaKind = 'video' | 'poster';

const MEDIA = {
	video: { type: 'video/mp4', ext: 'mp4', file: '720.mp4' },
	poster: { type: 'image/jpeg', ext: 'jpg', file: 'thumb-720-0.jpg' }
} as const;

/** How long Mixkit may take to start answering; the video itself can stream for longer. */
const MEDIA_TIMEOUT_MS = 10_000;

type ByteRange = { start: number; end: number | null } | { suffix: number };

/** A single `bytes=` range; null (send the whole file) for anything else. */
function parseRange(header: string | null): ByteRange | null {
	const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header?.trim() ?? '');
	if (!match) return null;
	const [, start, end] = match;
	if (!start) return end ? { suffix: Number(end) } : null;
	if (end && Number(end) < Number(start)) return null;
	return { start: Number(start), end: end ? Number(end) : null };
}

const rangeHeaderOf = (range: ByteRange) =>
	'suffix' in range ? `bytes=-${range.suffix}` : `bytes=${range.start}-${range.end ?? ''}`;

function mediaHeaders(kind: DiscoverMediaKind, extra: Record<string, string | null>): Headers {
	const headers = new Headers({
		'content-type': MEDIA[kind].type,
		'cache-control': 'private, max-age=86400',
		'x-content-type-options': 'nosniff'
	});
	if (kind === 'video') headers.set('accept-ranges', 'bytes');
	for (const [name, value] of Object.entries(extra)) if (value) headers.set(name, value);
	return headers;
}

const rangeNotSatisfiable = (contentRange: string | null) =>
	new Response(null, {
		status: 416,
		headers: {
			'cache-control': 'private, no-store',
			...(contentRange ? { 'content-range': contentRange } : {})
		}
	});

/** Our own copy from R2, when one was uploaded for this post. */
async function serveOverride(
	bucket: R2Bucket,
	key: string,
	kind: DiscoverMediaKind,
	range: ByteRange | null
): Promise<Response | null> {
	if (!range) {
		const object = await bucket.get(key);
		if (!object) return null;
		return new Response(object.body, {
			headers: mediaHeaders(kind, { 'content-length': String(object.size) })
		});
	}

	const head = await bucket.head(key);
	if (!head) return null;
	const { size } = head;
	const start = 'suffix' in range ? Math.max(0, size - range.suffix) : range.start;
	const end = 'suffix' in range ? size - 1 : Math.min(range.end ?? size - 1, size - 1);
	if (start > end) return rangeNotSatisfiable(`bytes */${size}`);
	const length = end - start + 1;
	const object = await bucket.get(key, { range: { offset: start, length } });
	if (!object) return null;
	return new Response(object.body, {
		status: 206,
		headers: mediaHeaders(kind, {
			'content-length': String(length),
			'content-range': `bytes ${start}-${end}/${size}`
		})
	});
}

/**
 * A post's video or poster: the R2 override when there is one, otherwise the
 * catalog's Mixkit file. The URL is built only from the catalog, and redirects
 * are never followed, so a request can't steer the fetch anywhere else. Ranges
 * are passed on because iOS Safari won't play a video without 206 responses.
 */
export async function serveDiscoverMedia(
	bucket: R2Bucket | null,
	postId: string,
	kind: DiscoverMediaKind,
	rangeHeader: string | null,
	fetchImpl: typeof fetch = fetch
): Promise<Result<Response>> {
	const post = getDiscoverPost(postId);
	if (!post) return postNotFound();
	const { type, ext, file } = MEDIA[kind];
	const range = kind === 'video' ? parseRange(rangeHeader) : null;

	if (bucket) {
		const override = await serveOverride(bucket, `discover/${post.id}.${ext}`, kind, range);
		if (override) return ok(override);
	}

	const unavailable = () => fail(502, 'Couldn’t load that recipe’s media.');
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), MEDIA_TIMEOUT_MS);
	let response: Response;
	try {
		response = await fetchImpl(
			`https://assets.mixkit.co/videos/${post.mixkitId}/${post.mixkitId}-${file}`,
			{
				headers: { accept: type, ...(range ? { range: rangeHeaderOf(range) } : {}) },
				redirect: 'manual',
				signal: controller.signal
			}
		);
	} catch {
		return unavailable();
	} finally {
		clearTimeout(timer);
	}

	const contentRange = response.headers.get('content-range');
	if (range && response.status === 416) {
		await discard(response);
		return ok(rangeNotSatisfiable(contentRange));
	}
	// A server may ignore the range and send the whole file as a 200.
	const partial = range !== null && response.status === 206 && contentRange !== null;
	if ((!partial && response.status !== 200) || !response.body || mimeOf(response) !== type) {
		await discard(response);
		return unavailable();
	}
	return ok(
		new Response(response.body, {
			status: response.status,
			headers: mediaHeaders(kind, {
				'content-length': response.headers.get('content-length'),
				'content-range': partial ? contentRange : null
			})
		})
	);
}
