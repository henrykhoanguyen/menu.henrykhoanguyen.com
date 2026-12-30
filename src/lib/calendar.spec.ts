import { describe, expect, it } from 'vitest';
import {
	MAX_LOOKAHEAD_MONTHS,
	MAX_MEAL_PHOTOS,
	MEAL_SLOTS,
	addDaysIso,
	addMonthsIso,
	buildMonthGrid,
	buildWeek,
	formatDayHeading,
	formatMonthTitle,
	formatShortDate,
	isMealSlot,
	isValidMealDate,
	isWithinPlanWindow,
	maxPlanDateIso,
	todayIso,
	weekdayHeaders
} from './calendar';

// Local-time constructors: todayIso reads the device calendar, not UTC.
const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe('constants', () => {
	it('has four slots, six months of lookahead and five photos', () => {
		expect(MEAL_SLOTS).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
		expect(MAX_LOOKAHEAD_MONTHS).toBe(6);
		expect(MAX_MEAL_PHOTOS).toBe(5);
		expect(isMealSlot('dinner')).toBe(true);
		expect(isMealSlot('brunch')).toBe(false);
	});
});

describe('isValidMealDate', () => {
	it('accepts real calendar dates', () => {
		expect(isValidMealDate('2026-12-25')).toBe(true);
		expect(isValidMealDate('2028-02-29')).toBe(true);
		expect(isValidMealDate('2000-02-29')).toBe(true);
	});

	it('rejects impossible dates and other shapes', () => {
		for (const value of [
			'2026-02-29',
			'1900-02-29',
			'2026-04-31',
			'2026-13-01',
			'2026-00-10',
			'2026-01-00',
			'2026-1-5',
			'2026-12-25T00:00:00Z',
			' 2026-12-25',
			'',
			null,
			20261225
		]) {
			expect(isValidMealDate(value), String(value)).toBe(false);
		}
	});
});

describe('todayIso', () => {
	it('uses the local calendar day, even just before and after midnight', () => {
		expect(todayIso(local(2026, 12, 25, 0))).toBe('2026-12-25');
		expect(todayIso(new Date(2026, 11, 25, 23, 59, 59))).toBe('2026-12-25');
		expect(todayIso(local(2027, 1, 1, 0))).toBe('2027-01-01');
	});
});

describe('date arithmetic', () => {
	it('adds days across months, years and leap days', () => {
		expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
		expect(addDaysIso('2027-02-28', 1)).toBe('2027-03-01');
		expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
	});

	it('adds months and clamps to the end of shorter months', () => {
		expect(addMonthsIso('2026-08-31', 6)).toBe('2027-02-28');
		expect(addMonthsIso('2027-08-31', 6)).toBe('2028-02-29');
		expect(addMonthsIso('2026-12-31', 6)).toBe('2027-06-30');
		expect(addMonthsIso('2026-03-31', -1)).toBe('2026-02-28');
		expect(addMonthsIso('2026-12-25', 6)).toBe('2027-06-25');
	});
});

describe('the 6-month plan window', () => {
	const now = local(2026, 12, 25);

	it('ends six calendar months after today', () => {
		expect(maxPlanDateIso(now)).toBe('2027-06-25');
		expect(maxPlanDateIso(local(2026, 8, 31))).toBe('2027-02-28');
		expect(maxPlanDateIso(local(2027, 8, 31))).toBe('2028-02-29');
		expect(maxPlanDateIso(local(2026, 12, 31))).toBe('2027-06-30');
	});

	it('allows the past and up to the boundary, but not a day beyond', () => {
		expect(isWithinPlanWindow('1999-01-01', now)).toBe(true);
		expect(isWithinPlanWindow('2026-12-25', now)).toBe(true);
		expect(isWithinPlanWindow('2027-06-25', now)).toBe(true);
		expect(isWithinPlanWindow('2027-06-26', now)).toBe(false);
		expect(isWithinPlanWindow('2028-01-01', now)).toBe(false);
		expect(isWithinPlanWindow('2027-02-30', now)).toBe(false);
	});
});

describe('buildMonthGrid', () => {
	it('starts December 2026 on Monday Nov 30 for Monday weeks', () => {
		const cells = buildMonthGrid(2026, 12, 'mon', '2026-12-25');
		expect(cells).toHaveLength(35);
		expect(cells[0]).toEqual({ date: '2026-11-30', day: 30, inMonth: false, isToday: false });
		expect(cells[1].date).toBe('2026-12-01');
		expect(cells.at(-1)?.date).toBe('2027-01-03');
		expect(cells.filter((c) => c.isToday).map((c) => c.date)).toEqual(['2026-12-25']);
		expect(cells.filter((c) => c.inMonth)).toHaveLength(31);
	});

	it('starts December 2026 on Sunday Nov 29 for Sunday weeks', () => {
		const cells = buildMonthGrid(2026, 12, 'sun', '2026-12-25');
		expect(cells).toHaveLength(35);
		expect(cells[0].date).toBe('2026-11-29');
		expect(cells[2].date).toBe('2026-12-01');
		expect(cells.at(-1)?.date).toBe('2027-01-02');
	});

	it('uses six rows when the month spills over', () => {
		// August 2026 starts on a Saturday.
		const sun = buildMonthGrid(2026, 8, 'sun', '2026-12-25');
		expect(sun).toHaveLength(42);
		expect(sun[6].date).toBe('2026-08-01');
		const mon = buildMonthGrid(2026, 8, 'mon', '2026-12-25');
		expect(mon).toHaveLength(42);
		expect(mon[5].date).toBe('2026-08-01');
		expect(mon.at(-1)?.date).toBe('2026-09-06');
	});

	it('pads a four-week February to five rows', () => {
		// February 2026 starts on a Sunday and has 28 days.
		const cells = buildMonthGrid(2026, 2, 'sun', '2026-12-25');
		expect(cells).toHaveLength(35);
		expect(cells[0].date).toBe('2026-02-01');
		expect(cells[28]).toMatchObject({ date: '2026-03-01', inMonth: false });
	});

	it('includes Feb 29 in a leap year', () => {
		const cells = buildMonthGrid(2028, 2, 'mon', '2028-02-29');
		expect(cells.filter((c) => c.inMonth)).toHaveLength(29);
		expect(cells.find((c) => c.isToday)?.date).toBe('2028-02-29');
	});

	it('always begins on the chosen weekday', () => {
		for (let month = 1; month <= 12; month++) {
			const mon = buildMonthGrid(2027, month, 'mon', '2026-12-25');
			const sun = buildMonthGrid(2027, month, 'sun', '2026-12-25');
			expect(new Date(`${mon[0].date}T12:00:00Z`).getUTCDay()).toBe(1);
			expect(new Date(`${sun[0].date}T12:00:00Z`).getUTCDay()).toBe(0);
			expect([35, 42]).toContain(mon.length);
			expect([35, 42]).toContain(sun.length);
		}
	});
});

describe('buildWeek', () => {
	const span = (date: string, weekStart: 'mon' | 'sun') => {
		const week = buildWeek(date, weekStart, '2026-12-30');
		expect(week).toHaveLength(7);
		return [week[0].date, week[6].date];
	};

	it('crosses the year boundary for both week starts', () => {
		expect(span('2026-12-30', 'mon')).toEqual(['2026-12-28', '2027-01-03']);
		expect(span('2026-12-30', 'sun')).toEqual(['2026-12-27', '2027-01-02']);
		// Sunday closes a Monday week but opens a Sunday one.
		expect(span('2027-01-03', 'mon')).toEqual(['2026-12-28', '2027-01-03']);
		expect(span('2027-01-03', 'sun')).toEqual(['2027-01-03', '2027-01-09']);
	});

	it('crosses month boundaries, including a leap February', () => {
		expect(span('2028-03-01', 'sun')).toEqual(['2028-02-27', '2028-03-04']);
		expect(buildWeek('2028-03-01', 'mon').map((c) => c.day)).toEqual([28, 29, 1, 2, 3, 4, 5]);
	});
});

describe('formatting', () => {
	it('names months and days without timezone drift', () => {
		expect(formatMonthTitle(2026, 12)).toBe('December 2026');
		expect(formatMonthTitle(2027, 1)).toBe('January 2027');
		expect(formatDayHeading('2026-12-25', '2026-12-01')).toBe('Friday, December 25');
		expect(formatDayHeading('2027-01-01', '2026-12-25')).toBe('Friday, January 1, 2027');
		expect(formatShortDate('2026-12-25', '2026-12-25')).toBe('Dec 25');
	});

	it('orders weekday headers by week start', () => {
		expect(weekdayHeaders('mon').map((d) => d.short)).toEqual([
			'Mon',
			'Tue',
			'Wed',
			'Thu',
			'Fri',
			'Sat',
			'Sun'
		]);
		expect(weekdayHeaders('sun')[0]).toEqual({ short: 'Sun', long: 'Sunday' });
	});
});
