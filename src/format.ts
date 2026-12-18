import { addDays, startOfDay } from './schedule.js';

const DAY = 86400000;
// Whole days from today's date to the date of `when`. Rounding absorbs daylight saving.
const daysAway = (when: number, now: number) =>
  Math.round((startOfDay(when).getTime() - startOfDay(now).getTime()) / DAY);
const weekday = (date: Date, form: 'short' | 'long') => date.toLocaleDateString([], { weekday: form });
const monthDay = (date: Date) => date.toLocaleDateString([], { month: 'short', day: 'numeric' });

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
    return 'the end of ' + (days <= 7 ? weekday(last, 'long') : monthDay(last));
  }
  const time = clockTime(when);
  if (days === 0) return time;
  if (days === 1) return time + ' tomorrow';
  if (days > 1 && days < 7) return weekday(date, 'short') + ' ' + time;
  return monthDay(date) + ', ' + time;
}

// When something starts: "today at 9:00 PM", "tomorrow at 6:00 AM", "Sat at 9:00 AM" or "Dec 28 at 9:00 AM".
// A start at midnight is just the day, such as "Sunday", as all-day blocks begin.
export function startLabel(when: number, now = Date.now()) {
  const date = new Date(when);
  const days = daysAway(when, now);
  const midnight = days > 0 && date.getHours() === 0 && date.getMinutes() === 0;
  const day =
    days === 0
      ? 'today'
      : days === 1
        ? 'tomorrow'
        : days < 7
          ? weekday(date, midnight ? 'long' : 'short')
          : monthDay(date);
  return midnight ? day : day + ' at ' + clockTime(when);
}

// A calendar date: "Today", "Tomorrow" or "Sat, Dec 19".
export function dateLabel(date: Date, now = Date.now()) {
  const days = daysAway(date.getTime(), now);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export const list = (items: string[]) =>
  new Intl.ListFormat([], { style: 'long', type: 'conjunction' }).format(items);
