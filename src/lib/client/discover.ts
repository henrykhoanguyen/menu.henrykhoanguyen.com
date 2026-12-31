// Typed client for the Pick discovery APIs.

import { api } from '$lib/api';
import type { DiscoverLikeResult, DiscoverState, PromoteResult } from '$lib/server/discover';

export type { DiscoverLikeResult, DiscoverState, PromoteResult };

export const getDiscover = () => api<DiscoverState>('/api/discover');

export const likePost = (postId: string, liked: boolean) =>
	api<DiscoverLikeResult>('/api/discover/likes', { method: 'POST', body: { postId, liked } });

/** Adds the post to the menu, or returns the dish it already became. */
export const promotePost = (postId: string) =>
	api<PromoteResult>('/api/discover/promote', { method: 'POST', body: { postId } });

export const checkShopItem = (itemKey: string, checked: boolean) =>
	api<{ itemKey: string; checked: boolean }>('/api/discover/shop', {
		method: 'POST',
		body: { itemKey, checked }
	});

export const clearCheckedItems = () =>
	api<{ cleared: number }>('/api/discover/shop', {
		method: 'POST',
		body: { action: 'clear_checked' }
	});
