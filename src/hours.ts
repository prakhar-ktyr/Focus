import { dateLabel, hourLabel, list, startLabel, untilLabel } from './format.js';
import { endOfLock, nextBlock, sameState, type Action, type State } from './policy.js';
import {
  ALL_DAY,
  addDays,
  continuesUntil,
  dateKey,
  isAllDay,
  MAX_BLOCKS,
  MAX_DAYS_AHEAD,
  nextStart,
  overnight,
  parseDate,
  startOfDay,
  WEEKDAYS,
  WEEKENDS,
  windows,
  type Block,
} from './schedule.js';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => get<HTMLInputElement>(id);
const text = (id: string, value: string) => (get(id).textContent = value);
const settings = get<HTMLDialogElement>('settings');
const editor = get<HTMLDialogElement>('blockDialog');

// The locale's first day of the week, 0 for Sunday.
function firstDay() {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const day = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
    if (day) return day % 7;
  } catch {
    /* Start weeks on Monday. */
  }
  return 1;
}
const week = Array.from({ length: 7 }, (_, i) => (firstDay() + i) % 7);
// 1 January 2023 was a Sunday.
const dayName = (day: number, form: 'narrow' | 'short' | 'long') =>
  new Date(2023, 0, 1 + day).toLocaleDateString([], { weekday: form });
const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((d) => b.includes(d));

export function blockDays(block: Block, now = Date.now()) {
  if (block.dates.length) {
    const dates = block.dates.map((key) => dateLabel(parseDate(key)!, now));
    return dates.length <= 2 ? list(dates) : dates[0] + ' and ' + (dates.length - 1) + ' more dates';
  }
  const days = week.filter((d) => block.days.includes(d));
  if (sameDays(days, WEEKDAYS)) return 'Weekdays';
  if (sameDays(days, WEEKENDS)) return 'Weekends';
  if (days.length === 7) return 'Every day';
  if (days.length === 1) return 'Every ' + dayName(days[0], 'long');
  // Three or more days in a row read as a range, such as Mon–Sat.
  const runs: number[][] = [];
  for (const d of days) {
    const run = runs.at(-1);
    if (run && week.indexOf(d) === week.indexOf(run.at(-1)!) + 1) run.push(d);
    else runs.push([d]);
  }
  return list(
    runs.flatMap((run) =>
      run.length > 2
        ? [dayName(run[0], 'short') + '–' + dayName(run.at(-1)!, 'short')]
        : run.map((d) => dayName(d, 'short')),
    ),
  );
}

export function blockTimes(block: Pick<Block, 'start' | 'end'>) {
  if (isAllDay(block)) return 'All day';
  // A block that ends at 00:00 ends at midnight, at the close of the day it starts.
  const end = block.end === '00:00' ? 'midnight' : hourLabel(block.end) + (overnight(block) ? ' next day' : '');
  return hourLabel(block.start) + ' – ' + end;
}

let current: () => State;
let send: (action: Action) => Promise<boolean>;
// The block open in the editor as it was saved, or undefined for a new one.
let original: Block | undefined;
let on = true;
let once = false;
let days: number[] = [];
let dates = new Set<string>();
// The first day of the month the calendar shows.
let month = new Date();

// Protection that a schedule change would start or extend now, or 0.
function startsNow(schedule: Block[]) {
  const s = current();
  const now = Date.now();
  const end = endOfLock({ until: s.until, schedule }, now);
  return end > endOfLock(s, now) ? end : 0;
}

// How back-to-back blocks carry protection on after `end`, as a sentence, or ''.
// Every day all day never stops: each day that starts locks in the next.
function afterwards(schedule: Block[], end: number, block: string) {
  const until = continuesUntil(schedule, end);
  if (!until) return '';
  return (
    ' While ' +
    block +
    ' stays on, protection ' +
    (until === Infinity
      ? 'never ends: each new day locks in the next.'
      : 'then continues until ' + untilLabel(until) + '.')
  );
}

async function save(schedule: Block[], confirmed = false) {
  const end = startsNow(schedule);
  if (end && !confirmed) {
    const lead = current().until > Date.now() ? 'This extends protection to ' : 'This starts protection now, until ';
    const more = afterwards(schedule, end, 'the block');
    if (!confirm(lead + untilLabel(end) + '.' + more + ' A running block can’t be shortened. Continue?')) return false;
  }
  return send({ type: 'schedule', schedule });
}

function row(block: Block, index: number) {
  const schedule = current().schedule;
  const name = blockDays(block) + ', ' + blockTimes(block);
  const item = document.createElement('li');
  item.className = 'block';
  item.classList.toggle('off', !block.on);
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.setAttribute('role', 'switch');
  toggle.checked = block.on;
  toggle.dataset.key = 'switch:' + index;
  toggle.setAttribute('aria-label', name);
  toggle.onchange = async () => {
    const next = schedule.map((b, i) => (i === index ? { ...b, on: toggle.checked } : b));
    if (!(await save(next))) toggle.checked = block.on;
  };
  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'info';
  info.dataset.key = 'edit:' + index;
  info.setAttribute('aria-label', 'Edit ' + name);
  const title = document.createElement('span');
  title.textContent = blockDays(block);
  const times = document.createElement('small');
  times.textContent = blockTimes(block) + (block.on ? '' : ' · Off');
  info.append(title, times);
  info.onclick = () => openEditor(block);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remove ' + name);
  remove.onclick = () => {
    if (confirm('Remove “' + name + '”?')) void save(schedule.filter((_, i) => i !== index));
  };
  item.append(toggle, info, remove);
  return item;
}

// Rebuild a list without losing keyboard focus inside it.
function rebuild(parent: HTMLElement, children: HTMLElement[]) {
  const active = document.activeElement as HTMLElement | null;
  const key = active && parent.contains(active) ? active.dataset.key : undefined;
  parent.replaceChildren(...children);
  if (key) parent.querySelector<HTMLElement>('[data-key="' + CSS.escape(key) + '"]')?.focus();
}

function renderList() {
  const s = current();
  const now = Date.now();
  rebuild(get('blocks'), s.schedule.map(row));
  get('noBlocks').hidden = !!s.schedule.length;
  get<HTMLButtonElement>('addBlock').disabled = s.schedule.length >= MAX_BLOCKS;
  const next = nextBlock(s, now);
  text(
    'effect',
    (s.until > now
      ? 'Protection is on until ' + untilLabel(s.until) + '. Changing or removing blocks can’t shorten it. '
      : '') +
      (next
        ? 'The next block starts ' + startLabel(next) + '.'
        : s.until > now
          ? ''
          : 'No blocks are coming up. Add one or switch one on.'),
  );
}

function openEditor(block?: Block) {
  original = block;
  const draft = block ?? { days: [], dates: [], start: '09:00', end: '17:00', on: true };
  on = draft.on;
  once = draft.dates.length > 0;
  days = [...draft.days];
  dates = new Set(draft.dates);
  const allDay = isAllDay(draft);
  input('allDay').checked = allDay;
  input('blockStart').value = allDay ? '09:00' : draft.start;
  input('blockEnd').value = allDay ? '17:00' : draft.end;
  const first = parseDate(draft.dates[0] ?? '') ?? new Date();
  month = new Date(first.getFullYear(), first.getMonth(), 1);
  text('blockHeading', block ? 'Edit block' : 'New block');
  renderEditor();
  editor.showModal();
}

// The block the editor describes, or the reason it cannot be saved yet.
function edited(): Block | string {
  const allDay = input('allDay').checked;
  const start = allDay ? ALL_DAY.start : input('blockStart').value;
  const end = allDay ? ALL_DAY.end : input('blockEnd').value;
  if (!once && !days.length) return 'Choose at least one day.';
  if (once && !dates.size) return 'Choose at least one date.';
  if (!start || !end) return 'Choose a start and an end time.';
  if (start === end) return 'Choose different start and end times, or All day.';
  return {
    days: once ? [] : [...days].sort((a, b) => a - b),
    dates: once ? [...dates].sort() : [],
    start,
    end,
    on,
  };
}

function withEdited(block: Block) {
  const schedule = [...current().schedule];
  const index = original ? schedule.findIndex((b) => sameState(b, original)) : -1;
  if (index >= 0) schedule[index] = block;
  else schedule.push(block);
  return schedule;
}

function chip(label: string, key: string, pressed: boolean, toggle: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset.key = key;
  button.setAttribute('aria-pressed', String(pressed));
  button.onclick = () => {
    toggle();
    renderEditor();
  };
  return button;
}

function renderCalendar() {
  const today = startOfDay(Date.now());
  const last = addDays(today, MAX_DAYS_AHEAD);
  const year = month.getFullYear();
  const index = month.getMonth();
  text('monthName', month.toLocaleDateString([], { month: 'long', year: 'numeric' }));
  get<HTMLButtonElement>('prevMonth').disabled =
    year * 12 + index <= today.getFullYear() * 12 + today.getMonth();
  get<HTMLButtonElement>('nextMonth').disabled = year * 12 + index >= last.getFullYear() * 12 + last.getMonth();
  const cells: HTMLElement[] = week.map((d) => {
    const head = document.createElement('abbr');
    head.textContent = dayName(d, 'narrow');
    head.title = dayName(d, 'long');
    return head;
  });
  for (let i = 0; i < (month.getDay() - week[0] + 7) % 7; i++) cells.push(document.createElement('span'));
  const count = new Date(year, index + 1, 0).getDate();
  for (let day = 1; day <= count; day++) {
    const date = new Date(year, index, day);
    const key = dateKey(date);
    const button = chip(String(day), 'date:' + key, dates.has(key), () => {
      if (!dates.delete(key)) dates.add(key);
    });
    button.setAttribute('aria-label', date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }));
    button.disabled = date < today || date > last;
    if (key === dateKey(today)) button.setAttribute('aria-current', 'date');
    cells.push(button);
  }
  rebuild(get('calendar'), cells);
  const picked = [...dates].sort().map((k) => dateLabel(parseDate(k)!));
  text('picked', picked.length ? list(picked) : 'Choose one or more dates.');
}

function renderEditor() {
  get('weekly').setAttribute('aria-pressed', String(!once));
  get('once').setAttribute('aria-pressed', String(once));
  get('dayPicker').hidden = once;
  get('datePicker').hidden = !once;
  rebuild(
    get('dayChips'),
    week.map((d) =>
      chip(dayName(d, 'short'), 'day:' + d, days.includes(d), () => {
        days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
      }),
    ),
  );
  for (const preset of document.querySelectorAll<HTMLButtonElement>('[data-days]'))
    preset.setAttribute('aria-pressed', String(sameDays(days, preset.dataset.days!.split(',').map(Number))));
  if (once) renderCalendar();
  const allDay = input('allDay').checked;
  get('timeRange').hidden = allDay;
  input('blockStart').disabled = allDay;
  input('blockEnd').disabled = allDay;
  const [from, to] = [input('blockStart').value, input('blockEnd').value];
  get('nextDay').hidden = allDay || !from || !to || to >= from;
  const block = edited();
  const button = get<HTMLButtonElement>('saveBlock');
  button.disabled = typeof block === 'string';
  if (typeof block === 'string') {
    text('blockEffect', block);
    button.textContent = 'Save block';
    return;
  }
  const now = Date.now();
  const schedule = withEdited(block);
  const end = on ? startsNow(schedule) : 0;
  // When this block runs, even if it is switched off.
  const probe = [{ ...block, on: true }];
  const next = nextStart(probe, now);
  const running = windows(probe, addDays(startOfDay(now), -1), 3).some((w) => w.start <= now && w.end > now);
  // A one-time block whose last window has ended would vanish on save.
  button.disabled = !next && !running;
  button.textContent = end ? 'Save and start now' : 'Save block';
  text(
    'blockEffect',
    !next && !running
      ? 'That time has already passed. Choose a later time or another date.'
      : !on
        ? 'This block is off. Switch it on in the list when you want it.'
        : end
          ? (current().until > now ? 'Saving extends protection to ' : 'Saving starts protection now, until ') +
            untilLabel(end) +
            '. It can’t be shortened once it starts.' +
            afterwards(schedule, end, 'this block')
          : running
            ? 'It is already covered by the protection that runs until ' + untilLabel(current().until) + '.'
            : 'It starts ' + startLabel(next!) + (isAllDay(block) ? ' and runs all day.' : '.'),
  );
}

export function initHours(state: () => State, sender: (action: Action) => Promise<boolean>) {
  current = state;
  send = sender;
  get('addBlock').onclick = () => openEditor();
  get('weekly').onclick = () => {
    once = false;
    renderEditor();
  };
  get('once').onclick = () => {
    once = true;
    renderEditor();
  };
  for (const preset of document.querySelectorAll<HTMLButtonElement>('[data-days]'))
    preset.onclick = () => {
      days = preset.dataset.days!.split(',').map(Number);
      renderEditor();
    };
  get('prevMonth').onclick = () => {
    month = new Date(month.getFullYear(), month.getMonth() - 1, 1);
    renderEditor();
  };
  get('nextMonth').onclick = () => {
    month = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    renderEditor();
  };
  get('blockForm').oninput = renderEditor;
  get('cancelBlock').onclick = () => editor.close();
  get<HTMLFormElement>('blockForm').onsubmit = async (event) => {
    event.preventDefault();
    const block = edited();
    if (typeof block === 'string') return;
    if (await save(withEdited(block), true)) editor.close();
  };
  return {
    open() {
      renderList();
      settings.showModal();
    },
    // Keep both dialogs current when the state or the minute changes.
    refresh() {
      if (settings.open) renderList();
      if (editor.open) renderEditor();
    },
  };
}
