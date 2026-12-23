// Protected hours: blocks that repeat on days of the week or run once on chosen dates.
export type Block = {
  // Days of the week of a weekly block, 0 for Sunday. Empty for a one-time block.
  days: number[];
  // Local dates (YYYY-MM-DD) of a one-time block, in order. Empty for a weekly block.
  dates: string[];
  // Local times. An end that is not after the start falls on the next day, so a
  // block can run overnight. An all-day block runs from 00:00 to 24:00.
  start: string;
  end: string;
  on: boolean;
  // A one-time block set to start after a delay. Its times can have seconds, so it
  // starts exactly when the delay is over.
  delayed?: true;
};
export type Schedule = Block[];
export type Window = { start: number; end: number };
// Focus 0.4 and earlier kept one set of hours for weekdays and one for weekends.
type Hours = { enabled: boolean; start: string; end: string };
export type LegacySchedule = { weekdays: Hours; weekends: Hours };

export const MAX_BLOCKS = 30;
export const MAX_DATES = 62;
// One-time blocks can be planned up to a year ahead.
export const MAX_DAYS_AHEAD = 366;
// The Mac helper receives this many days of windows for when Chrome is closed.
export const HELPER_DAYS = 28;
export const WEEKDAYS = [1, 2, 3, 4, 5];
export const WEEKENDS = [0, 6];
export const ALL_DAY = { start: '00:00', end: '24:00' };

const pad = (n: number) => String(n).padStart(2, '0');
export const dateKey = (date: Date) =>
  date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
export function parseDate(key: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dateKey(date) === key ? date : undefined;
}
export function startOfDay(time: number) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
export const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

function at(date: Date, time: string) {
  const [hours, minutes, seconds = 0] = time.split(':').map(Number);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes, seconds).getTime();
}
export const isAllDay = (block: Pick<Block, 'start' | 'end'>) =>
  block.start === ALL_DAY.start && block.end === ALL_DAY.end;
export const overnight = (block: Pick<Block, 'start' | 'end'>) => block.end <= block.start;
export const appliesOn = (block: Block, date: Date) =>
  block.days.includes(date.getDay()) || block.dates.includes(dateKey(date));

// The window of a block that starts on `date`.
export function windowOn(block: Block, date: Date): Window {
  return { start: at(date, block.start), end: at(overnight(block) ? addDays(date, 1) : date, block.end) };
}

// The local time of `when`, with its seconds only if it has any.
function timeOf(when: number) {
  const date = new Date(when);
  const seconds = date.getSeconds();
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + (seconds ? ':' + pad(seconds) : '');
}

// The block that starts at `from` and lasts `minutes`, or for the rest of that day.
// Undefined in the hour that repeats when clocks go back, as a local time can't say
// which of the two it means.
export function delayedBlock(from: number, minutes?: number): Block | undefined {
  const start = Math.ceil(from / 1000) * 1000;
  const date = startOfDay(start);
  const end = minutes === undefined ? addDays(date, 1).getTime() : start + minutes * 60000;
  const times = { start: timeOf(start), end: timeOf(end) };
  const block: Block = {
    days: [],
    dates: [dateKey(date)],
    // The rest of a day that starts at midnight is all of it.
    ...(times.start === times.end ? ALL_DAY : times),
    on: true,
    delayed: true,
  };
  const w = windowOn(block, date);
  return w.start === start && w.end === end ? block : undefined;
}

// Windows of enabled blocks that start on `count` days from `first`, earliest first.
// A time that daylight saving skips moves an hour later, so a block inside the
// skipped hour can end before it starts. It does not run that day.
export function windows(schedule: Schedule, first: Date, count: number): Window[] {
  const list: Window[] = [];
  for (let i = 0; i < count; i++) {
    const date = addDays(first, i);
    for (const block of schedule) {
      if (!block.on || !appliesOn(block, date)) continue;
      const w = windowOn(block, date);
      if (w.end > w.start) list.push(w);
    }
  }
  return list.sort((a, b) => a.start - b.start);
}

// A window from one midnight to another, as all-day blocks run.
export const wholeDays = (w: Window) =>
  startOfDay(w.start).getTime() === w.start && startOfDay(w.end).getTime() === w.end;

// The first scheduled window that starts after `after`.
export function nextWindow(schedule: Schedule, after: number): Window | undefined {
  if (!schedule.some((block) => block.on)) return;
  const today = startOfDay(after);
  for (let i = 0; i <= MAX_DAYS_AHEAD; i++) {
    const next = windows(schedule, addDays(today, i), 1).find((w) => w.start > after);
    if (next) return next;
  }
}
export const nextStart = (schedule: Schedule, after: number) => nextWindow(schedule, after)?.start;

// Windows that have not ended, joined where they overlap or touch, for the coming days.
export function upcoming(schedule: Schedule, now: number, days = HELPER_DAYS): Window[] {
  const joined: Window[] = [];
  for (const w of windows(schedule, addDays(startOfDay(now), -1), days + 1)) {
    if (w.end <= now) continue;
    const last = joined.at(-1);
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else joined.push({ ...w });
  }
  return joined;
}

// Where back-to-back blocks carry protection on from `end` without a break: the end
// of that run, Infinity when it never stops, as every day all day does, or 0.
// Windows come in order of their start, so the first one after a gap ends the run.
export function continuesUntil(schedule: Schedule, end: number): number {
  if (!schedule.some((block) => block.on)) return 0;
  const first = addDays(startOfDay(end), -1);
  const limit = addDays(startOfDay(end), MAX_DAYS_AHEAD).getTime();
  let reach = end;
  for (let i = 0; i <= MAX_DAYS_AHEAD + 1; i++) {
    for (const w of windows(schedule, addDays(first, i), 1)) {
      if (w.start > reach) return reach > end ? reach : 0;
      reach = Math.max(reach, w.end);
      if (reach > limit) return Infinity;
    }
  }
  return reach > end ? reach : 0;
}

// Drop the dates whose window has ended, and one-time blocks with none left.
export function prune(schedule: Schedule, now: number): Schedule {
  return schedule.flatMap((block) => {
    if (!block.dates.length) return [block];
    const dates = block.dates.filter((key) => {
      const date = parseDate(key);
      return !!date && windowOn(block, date).end > now;
    });
    return dates.length === block.dates.length ? [block] : dates.length ? [{ ...block, dates }] : [];
  });
}

export function fromLegacy(old: Partial<LegacySchedule> | null | undefined): Schedule {
  const pairs: [number[], Hours | undefined][] = [
    [WEEKDAYS, old?.weekdays],
    [WEEKENDS, old?.weekends],
  ];
  return pairs.flatMap(([days, hours]) =>
    hours ? [{ days, dates: [], start: hours.start, end: hours.end, on: hours.enabled }] : [],
  );
}

const clock = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const unreadable = 'Focus could not read this schedule. Reload the page and try again.';

export function validateSchedule(input: unknown, now: number): Schedule {
  // A dashboard opened before an update still sends weekday and weekend hours.
  const list = Array.isArray(input) ? input : fromLegacy(input as LegacySchedule);
  if (list.length > MAX_BLOCKS) throw Error('Keep up to ' + MAX_BLOCKS + ' blocks.');
  const last = addDays(startOfDay(now), MAX_DAYS_AHEAD);
  return list.map((raw: Partial<Block> | null) => {
    const { days, dates, start, end, on, delayed } = raw ?? {};
    if (!Array.isArray(days) || !Array.isArray(dates) || typeof on !== 'boolean') throw Error(unreadable);
    if (typeof start !== 'string' || typeof end !== 'string') throw Error(unreadable);
    if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw Error(unreadable);
    if (dates.length > MAX_DATES) throw Error('Choose up to ' + MAX_DATES + ' dates for one block.');
    for (const key of dates) {
      const date = typeof key === 'string' ? parseDate(key) : undefined;
      if (!date) throw Error(unreadable);
      if (date > last) throw Error('Choose dates within the next year.');
    }
    if (!days.length && !dates.length) throw Error('Choose at least one day or date for each block.');
    if (days.length && dates.length) throw Error(unreadable);
    if (!clock.test(start) || !(clock.test(end) || (end === ALL_DAY.end && start === ALL_DAY.start)))
      throw Error('Choose a start and end time for each block, or All day.');
    if (start === end) throw Error('Choose different start and end times, or All day.');
    return {
      days: [...new Set(days)].sort((a, b) => a - b),
      dates: [...new Set(dates)].sort(),
      start,
      end,
      on,
      ...(delayed && dates.length === 1 ? { delayed: true as const } : {}),
    };
  });
}
