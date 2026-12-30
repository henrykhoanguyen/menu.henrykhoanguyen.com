// Calendar maths for the meal log. Dates travel as plain 'YYYY-MM-DD' strings
// (the same shape as meal_logs.meal_date) and all arithmetic happens on those
// parts via Date.UTC, so a user's timezone can never shift a meal by a day.
// Shared by the API (validation) and the calendar UI (grids and headings).

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const SLOT_LABELS: Record<MealSlot, string> = {
	breakfast: 'Breakfast',
	lunch: 'Lunch',
	dinner: 'Dinner',
	snack: 'Snack'
};

// prettier-ignore
export const MONTH_LABELS = [
	'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
] as const;

export type WeekStart = 'mon' | 'sun';

/** Meals can be planned this many calendar months ahead of today. */
const MAX_LOOKAHEAD_MONTHS = 6;
export const MAX_MEAL_PHOTOS = 5;
/** Diary entries per page. */
export const TIMELINE_PAGE_SIZE = 30;

export const isMealSlot = (value: unknown): value is MealSlot =>
	typeof value === 'string' && (MEAL_SLOTS as readonly string[]).includes(value);

export const isWeekStart = (value: unknown): value is WeekStart =>
	value === 'mon' || value === 'sun';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** 'YYYY-MM-DD' from calendar parts; `month` is 1-12. */
const toIso = (year: number, month: number, day: number) =>
	`${pad(year, 4)}-${pad(month)}-${pad(day)}`;

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** [year, month (1-12), day] of a valid date string, or null. */
export function parseIso(value: unknown): [number, number, number] | null {
	if (typeof value !== 'string') return null;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
	return [year, month, day];
}

/** A real calendar date written as 'YYYY-MM-DD' (no 2026-02-30, no times). */
export const isValidMealDate = (value: unknown): value is string => parseIso(value) !== null;

/** Today on the device's local calendar. */
export function todayIso(now: Date = new Date()): string {
	return toIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** `months` later (or earlier), clamped to the last day of a shorter month. */
export function addMonthsIso(date: string, months: number): string {
	const parts = parseIso(date);
	if (!parts) throw new RangeError(`Not a date: ${date}`);
	const [year, month, day] = parts;
	const index = year * 12 + (month - 1) + months;
	const y = Math.floor(index / 12);
	const m = (index % 12) + 1;
	return toIso(y, m, Math.min(day, daysInMonth(y, m)));
}

export function addDaysIso(date: string, days: number): string {
	const parts = parseIso(date);
	if (!parts) throw new RangeError(`Not a date: ${date}`);
	const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
	return toIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The furthest date a meal can be planned for: today + 6 months. */
export function maxPlanDateIso(now: Date = new Date()): string {
	return addMonthsIso(todayIso(now), MAX_LOOKAHEAD_MONTHS);
}

/** Any past date, or a future one no more than 6 months out. */
export function isWithinPlanWindow(mealDate: string, now: Date = new Date()): boolean {
	return isValidMealDate(mealDate) && mealDate <= maxPlanDateIso(now);
}

/** 0 = Sunday ... 6 = Saturday. */
function weekdayOf(date: string): number {
	const parts = parseIso(date);
	if (!parts) throw new RangeError(`Not a date: ${date}`);
	return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
}

/** How many days `date` falls after the first day of its week. */
const weekOffset = (date: string, weekStart: WeekStart) =>
	(weekdayOf(date) - (weekStart === 'mon' ? 1 : 0) + 7) % 7;

export type DayCell = { date: string; day: number; inMonth: boolean; isToday: boolean };

/** `count` days from `start`; `inMonth` marks those in the same month as `anchor`. */
function dayCells(start: string, count: number, anchor: string, today: string): DayCell[] {
	const month = anchor.slice(0, 7);
	return Array.from({ length: count }, (_, i) => {
		const date = addDaysIso(start, i);
		return {
			date,
			day: Number(date.slice(8)),
			inMonth: date.startsWith(month),
			isToday: date === today
		};
	});
}

/**
 * Whole weeks covering the month (`month` is 1-12), starting on Monday or
 * Sunday. Always 5 or 6 rows (35 or 42 cells) so the grid height stays calm.
 */
export function buildMonthGrid(
	year: number,
	month: number,
	weekStart: WeekStart,
	today: string = todayIso()
): DayCell[] {
	const first = toIso(year, month, 1);
	const offset = weekOffset(first, weekStart);
	const rows = Math.max(5, Math.ceil((offset + daysInMonth(year, month)) / 7));
	return dayCells(addDaysIso(first, -offset), rows * 7, first, today);
}

/** The seven days of the week containing `date`; `inMonth` is relative to `date`. */
export function buildWeek(
	date: string,
	weekStart: WeekStart,
	today: string = todayIso()
): DayCell[] {
	return dayCells(addDaysIso(date, -weekOffset(date, weekStart)), 7, date, today);
}

/** Adds what the calendar shows on each day: its meals, its state and its spoken label. */
export function markCells(
	cells: DayCell[],
	view: {
		mealCounts: Record<string, number>;
		selectedDate: string;
		maxDate: string;
		today: string;
	}
) {
	const { mealCounts, selectedDate, maxDate, today } = view;
	return cells.map((cell) => {
		const count = mealCounts[cell.date] ?? 0;
		const disabled = cell.date > maxDate;
		const label = [formatDayHeading(cell.date, today)];
		if (cell.isToday) label.push('today');
		if (count) label.push(`${count} ${count === 1 ? 'meal' : 'meals'}`);
		if (disabled) label.push('too far ahead to plan');
		return {
			...cell,
			count,
			disabled,
			selected: cell.date === selectedDate,
			planned: cell.date > today,
			label: label.join(', ')
		};
	});
}

// Formatting goes through UTC so the device timezone never moves the day.
const utcDate = (year: number, month: number, day: number) =>
	new Date(Date.UTC(year, month - 1, day, 12));

/** 'December 2026'. */
export function formatMonthTitle(year: number, month: number, locale = 'en-US'): string {
	return utcDate(year, month, 1).toLocaleDateString(locale, {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});
}

/** 'Friday, December 25'; adds the year when it isn't `today`'s year. */
export function formatDayHeading(date: string, today: string = todayIso(), locale = 'en-US') {
	const parts = parseIso(date);
	if (!parts) return date;
	return utcDate(...parts).toLocaleDateString(locale, {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
		year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
		timeZone: 'UTC'
	});
}

/** 'Dec 25' (with the year when it differs from `today`'s). */
export function formatShortDate(date: string, today: string = todayIso(), locale = 'en-US') {
	const parts = parseIso(date);
	if (!parts) return date;
	return utcDate(...parts).toLocaleDateString(locale, {
		month: 'short',
		day: 'numeric',
		year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
		timeZone: 'UTC'
	});
}

const WEEKDAYS = [
	{ short: 'Sun', long: 'Sunday' },
	{ short: 'Mon', long: 'Monday' },
	{ short: 'Tue', long: 'Tuesday' },
	{ short: 'Wed', long: 'Wednesday' },
	{ short: 'Thu', long: 'Thursday' },
	{ short: 'Fri', long: 'Friday' },
	{ short: 'Sat', long: 'Saturday' }
];

/** Column headers for the month grid, in week order. */
export function weekdayHeaders(weekStart: WeekStart): { short: string; long: string }[] {
	return weekStart === 'mon' ? [...WEEKDAYS.slice(1), WEEKDAYS[0]] : [...WEEKDAYS];
}

/** First and last date shown by a month grid, for fetching its meals. */
export function gridRange(cells: DayCell[]): { from: string; to: string } {
	return { from: cells[0].date, to: cells[cells.length - 1].date };
}

/** Compare (year, month) pairs: negative when a is earlier. */
export const compareMonths = (a: [number, number], b: [number, number]) =>
	a[0] * 12 + a[1] - (b[0] * 12 + b[1]);
