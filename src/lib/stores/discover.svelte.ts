// The household's Pick likes and shopping checkoffs on this device. Changes
// show at once and are sent one at a time, so a quick like and undo reach the
// server in the order they were tapped. A refetch never overwrites a change
// that is still on its way.

import type { ApiResult } from '$lib/api';
import {
	checkShopItem,
	clearCheckedItems,
	getDiscover,
	likePost,
	promotePost,
	type DiscoverState
} from '$lib/client/discover';
import {
	buildSavedEntries,
	type DiscoverLiker,
	type DiscoverPost,
	type DiscoverPostState
} from '$lib/discover';

export class DiscoverStore {
	readonly posts: readonly DiscoverPost[];
	readonly me: DiscoverLiker | null;

	#likes = $state.raw<DiscoverPostState[]>([]);
	shopChecks = $state.raw<string[]>([]);
	memberCount = $state(0);
	/** Every post someone in the household likes, matches first. */
	saved = $derived.by(() => buildSavedEntries(this.posts, this.#likes));
	matches = $derived.by(() => this.saved.filter((entry) => entry.isMatch));

	#queue: Promise<unknown> = Promise.resolve();
	#pending = 0;
	#writes = 0;
	#refreshing = false;
	/** The server may know something this device doesn't; refetch when idle. */
	#stale = false;

	constructor(initial: DiscoverState, me: DiscoverLiker | null) {
		this.posts = initial.posts;
		this.me = me;
		this.#apply(initial);
	}

	#apply({ saved, shopChecks, memberCount }: DiscoverState) {
		this.#likes = saved.map(({ id, likedBy, likedByMe, promotedDishId, latestLikedAt }) => ({
			postId: id,
			likedBy,
			likedByMe,
			promotedDishId,
			latestLikedAt
		}));
		this.shopChecks = shopChecks;
		this.memberCount = memberCount;
	}

	/** Refetches the state, or does so once the current requests are done. */
	async refresh(): Promise<void> {
		if (this.#pending || this.#refreshing) {
			this.#stale = true;
			return;
		}
		this.#refreshing = true;
		this.#stale = false;
		const writes = this.#writes;
		const result = await getDiscover();
		this.#refreshing = false;
		if (result.ok) {
			if (writes === this.#writes) this.#apply(result.data);
			else this.#stale = true;
		}
		if (this.#stale && !this.#pending) await this.refresh();
	}

	async #write<T>(send: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
		this.#pending++;
		this.#writes++;
		const request = this.#queue.then(send);
		this.#queue = request;
		const result = await request;
		this.#pending--;
		if (!result.ok) this.#stale = true;
		if (this.#stale && !this.#pending) void this.refresh();
		return result;
	}

	#patch(postId: string, change: (state: DiscoverPostState) => Partial<DiscoverPostState>) {
		const current = this.#likes.find((state) => state.postId === postId) ?? {
			postId,
			likedBy: [],
			likedByMe: false,
			promotedDishId: null,
			latestLikedAt: ''
		};
		this.#likes = [
			...this.#likes.filter((state) => state.postId !== postId),
			{ ...current, ...change(current) }
		];
	}

	#setMine(postId: string, liked: boolean) {
		const { me } = this;
		if (!me) return;
		this.#patch(postId, ({ likedBy, latestLikedAt }) => {
			const others = likedBy.filter((liker) => liker.id !== me.id);
			return {
				likedBy: liked ? [...others, { id: me.id, name: me.name }] : others,
				likedByMe: liked,
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- only a timestamp
				latestLikedAt: liked ? new Date().toISOString() : latestLikedAt
			};
		});
	}

	async setLike(postId: string, liked: boolean) {
		this.#setMine(postId, liked);
		const result = await this.#write(() => likePost(postId, liked));
		if (!result.ok) this.#setMine(postId, !liked);
		// With another tap on its way this answer is already old; catch up after it.
		else if (this.#pending) this.#stale = true;
		else {
			const { likedBy, likedByMe } = result.data;
			this.#patch(postId, () => ({ likedBy, likedByMe }));
		}
		return result;
	}

	async promote(postId: string) {
		const result = await this.#write(() => promotePost(postId));
		if (result.ok) this.#patch(postId, () => ({ promotedDishId: result.data.dish.id }));
		return result;
	}

	#setChecked(key: string, checked: boolean) {
		const others = this.shopChecks.filter((item) => item !== key);
		this.shopChecks = checked ? [...others, key] : others;
	}

	async setChecked(key: string, checked: boolean) {
		this.#setChecked(key, checked);
		const result = await this.#write(() => checkShopItem(key, checked));
		if (!result.ok) this.#setChecked(key, !checked);
		return result;
	}

	async clearChecked() {
		const before = this.shopChecks;
		this.shopChecks = [];
		const result = await this.#write(clearCheckedItems);
		if (!result.ok) this.shopChecks = before;
		return result;
	}
}
