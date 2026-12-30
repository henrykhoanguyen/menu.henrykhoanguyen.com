import { expect, it } from 'vitest';
import { mealTimeFor } from './meals';

it('picks the local date and the slot for the hour', () => {
	const at = (hour: number, minute = 0) => mealTimeFor(new Date(2026, 11, 30, hour, minute));
	expect(at(0)).toEqual({ mealDate: '2026-12-30', slot: 'breakfast' });
	expect(at(10, 59).slot).toBe('breakfast');
	expect(at(11).slot).toBe('lunch');
	expect(at(15, 59).slot).toBe('lunch');
	expect(at(16).slot).toBe('dinner');
	expect(at(23, 59)).toEqual({ mealDate: '2026-12-30', slot: 'dinner' });
});
