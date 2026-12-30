// One-tap meal logging: today on the device's calendar, in the slot that suits
// the hour.

import { api } from '$lib/api';
import { todayIso, type MealSlot } from '$lib/calendar';
import type { MealLog } from '$lib/server/meals';

/** The date and slot a meal cooked right now belongs to, in local time. */
export function mealTimeFor(now: Date): { mealDate: string; slot: MealSlot } {
	const hour = now.getHours();
	return {
		mealDate: todayIso(now),
		slot: hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : 'dinner'
	};
}

export const logDishNow = (dishId: string) =>
	api<MealLog>('/api/meals', { method: 'POST', body: { ...mealTimeFor(new Date()), dishId } });
