import { addDays, startOfDay } from './schedule.js';

const DAY = 86400000;
// Whole days from today's date to the date of `when`. Rounding absorbs daylight saving.
const daysAway = (when: number, now: number) =>
  Math.round((startOfDay(when).getTime() - startOfDay(now).getTime()) / DAY);
const weekday = (date: Date, form: 'short' | 'long') => date.toLocaleDateString([], { weekday: form });
// Dates half a year or more away name their year, as a block can be planned a year ahead.
const year = (date: Date, now: number) =>
  Math.abs(daysAway(date.getTime(), now)) > 180 ? ('numeric' as const) : undefined;
const monthDay = (date: Date, now: number) =>
  date.toLocaleDateString([], { month: 'short', day: 'numeric', year: year(date, now) });
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const clockTime = (when: number) =>
  new Date(when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// A local time of day such as 20:30, in the user's format.
export function hourLabel(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return clockTime(new Date(2000, 0, 1, hours, minutes).getTime());
}

// When something ends: "9:30 PM", "9:30 PM tomorrow", "Sat 9:30 PM" or "Dec 28, 9:30 PM".
// Midnight reads as the end of the day before it, so an all-day block ends at "the end of Sunday".
export function untilLabel(when: number, now = Date.now()) {
  const date = new Date(when);
  const days = daysAway(when, now);
  if (days >= 1 && date.getHours() === 0 && date.getMinutes() === 0) {
    const last = addDays(startOfDay(when), -1);
    if (days === 1) return 'midnight';
    return 'the end of ' + (days <= 7 ? weekday(last, 'long') : monthDay(last, now));
  }
  const time = clockTime(when);
  if (days === 0) return time;
  if (days === 1) return time + ' tomorrow';
  if (days > 1 && days < 7) return weekday(date, 'short') + ' ' + time;
  return monthDay(date, now) + ', ' + time;
}

// How long protection lasts, to follow "Protected" or "Your ban list is on".
// Infinity means blocks run back to back with no end, as every day all day does.
export const lasting = (end: number, now = Date.now()) =>
  end === Infinity ? 'while your blocks stay on' : 'until ' + untilLabel(end, now);

// When something starts: "today at 9:00 PM", "tomorrow at 6:00 AM", "Sat at 9:00 AM" or "Dec 28 at 9:00 AM".
// Something that lasts all day starts on just the day, such as "Sunday".
export function startLabel(when: number, now = Date.now(), allDay = false) {
  const date = new Date(when);
  const days = daysAway(when, now);
  const whole = allDay && days > 0;
  const day =
    days === 0
      ? 'today'
      : days === 1
        ? 'tomorrow'
        : days < 7
          ? weekday(date, whole ? 'long' : 'short')
          : monthDay(date, now);
  return whole ? day : day + ' at ' + clockTime(when);
}

// A calendar date: "today", "tomorrow" or "Sat, Dec 19". Capitalize it to start a sentence.
export function dateLabel(date: Date, now = Date.now()) {
  const days = daysAway(date.getTime(), now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: year(date, now),
  });
}

export const list = (items: string[]) =>
  new Intl.ListFormat([], { style: 'long', type: 'conjunction' }).format(items);
