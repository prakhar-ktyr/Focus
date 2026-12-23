import { capitalize, dateLabel, hourLabel, lasting, list, startLabel, untilLabel } from './format.js';
import { endOfLock, nextBlock, nextOnce, protectedUntil, type Action, type State } from './policy.js';
import {
  ALL_DAY,
  addDays,
  dateKey,
  delayedBlock,
  isAllDay,
  MAX_BLOCKS,
  MAX_DATES,
  MAX_DAYS_AHEAD,
  nextWindow,
  overnight,
  parseDate,
  startOfDay,
  WEEKDAYS,
  WEEKENDS,
  wholeDays,
  windowOn,
  windows,
  type Block,
  type Window,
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
    return capitalize(
      dates.length <= 2 ? list(dates) : dates[0] + ' and ' + (dates.length - 1) + ' more dates',
    );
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
  const end =
    block.end === '00:00' ? 'midnight' : hourLabel(block.end) + (overnight(block) ? ' next day' : '');
  return hourLabel(block.start) + ' – ' + end;
}
const blockName = (block: Block) => blockDays(block) + ', ' + blockTimes(block);

// A length chosen from a few or typed as hours and minutes. Each button carries its minutes.
type Length = number | 'rest' | undefined;
function lengthChoice(id: string) {
  const buttons = [...get(id).querySelectorAll<HTMLButtonElement>('[data-minutes]')];
  const typed = get(id).querySelector<HTMLElement>('.customTime')!;
  const [hours, minutes] = typed.querySelectorAll('input');
  let chosen: Length;
  let custom = false;
  const fillCustom = (length: number) => {
    hours.value = String(Math.floor(length / 60));
    minutes.value = String(length % 60);
  };
  for (const button of buttons)
    button.onclick = () => {
      const value = button.dataset.minutes!;
      if (value !== 'custom') chosen = value === 'rest' ? value : Number(value);
      else if (!custom) fillCustom(typeof chosen === 'number' ? chosen : 60);
      custom = value === 'custom';
      renderEditor();
      if (custom) hours.select();
    };
  return {
    value: (): Length => (custom ? Number(hours.value) * 60 + Number(minutes.value) : chosen),
    choose(length: Length) {
      chosen = length;
      custom = typeof length === 'number' && !buttons.some((b) => b.dataset.minutes === String(length));
      if (custom) fillCustom(length as number);
    },
    render() {
      const pressed = custom ? 'custom' : String(chosen);
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.minutes === pressed));
      typed.hidden = !custom;
    },
  };
}
// After a delay: when the block starts, or undefined to keep the start it has, and for how long.
const wait = lengthChoice('wait');
const stay = lengthChoice('stay');

let current: () => State;
let send: (action: Action) => Promise<boolean>;
// The block open in the editor as it was saved, and where, or undefined for a new one.
let original: Block | undefined;
let originalIndex = -1;
let on = true;
let mode: 'weekly' | 'once' | 'delay' = 'weekly';
let days: number[] = [];
let dates = new Set<string>();
// The first day of the month the calendar shows.
let month = new Date();

// Protection that a schedule change would lock in now, or 0. Saving first commits
// the windows the stored blocks started, then joins the new schedule's.
function startsNow(schedule: Block[]) {
  const now = Date.now();
  const committed = endOfLock(current(), now);
  const end = endOfLock({ until: committed, schedule }, now);
  return end > committed ? end : 0;
}

// What saving a schedule that locks in protection until `end` does, or ''. Blocks that
// run back to back can carry protection further, but only up to the end of the next
// day locks in at once, and each later day when the day before it begins. So say how
// long protection lasts first, then how much of it can't be undone.
function effect(schedule: Block[], end: number, block?: Block) {
  if (!end) return '';
  const s = current();
  const now = Date.now();
  const on = s.until > now;
  const before = protectedUntil({ until: endOfLock(s, now), schedule: s.schedule }, now);
  const after = protectedUntil({ until: end, schedule }, now);
  // Blocks already carried protection this far, and saving only locks in more of it.
  if (on && after <= before)
    return (
      'locks in protection until ' +
      untilLabel(end) +
      '.' +
      (after > end
        ? ' Your blocks then keep it on ' +
          (after === Infinity ? 'with no end.' : 'until ' + untilLabel(after) + '.')
        : '')
    );
  // Only credit `block` with protection that never ends when it would end without it.
  const others = schedule.filter((b) => b !== block);
  const mine = !!block && protectedUntil({ until: end, schedule: others }, now) !== Infinity;
  const lead =
    after === Infinity
      ? (on ? 'keeps protection on' : 'starts protection now,') +
        ' with no end while ' +
        (mine ? 'this block stays on.' : 'your blocks stay on.')
      : (on ? 'extends protection to ' : 'starts protection now, until ') + untilLabel(after) + '.';
  return (
    lead +
    (after > end
      ? ' It’s locked in right away until ' +
        untilLabel(end) +
        ', then each later day locks in when the day before it begins.'
      : ' No early unlock.')
  );
}

async function save(schedule: Block[], confirmed = false, block?: Block) {
  const end = startsNow(schedule);
  if (end && !confirmed && !confirm('This ' + effect(schedule, end, block) + ' Continue?')) return false;
  return send({ type: 'schedule', schedule });
}

function row(block: Block, index: number) {
  const schedule = current().schedule;
  const name = blockName(block);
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
    if (!(await save(next, false, next[index]))) toggle.checked = block.on;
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
  info.onclick = () => openEditor(block, index);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.dataset.key = 'remove:' + index;
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remove ' + name);
  remove.onclick = () => {
    if (confirm('Remove “' + name + '”?')) void save(schedule.filter((_, i) => i !== index));
  };
  item.append(toggle, info, remove);
  return item;
}

// Rebuild a list without losing keyboard focus inside it. A removed row's control
// passes focus to the row that takes its place, or to `fallback`.
function rebuild(parent: HTMLElement, children: HTMLElement[], fallback?: HTMLElement) {
  const active = document.activeElement as HTMLElement | null;
  const key = active && parent.contains(active) ? active.dataset.key : undefined;
  parent.replaceChildren(...children);
  if (!key) return;
  const same = parent.querySelector<HTMLElement>('[data-key="' + CSS.escape(key) + '"]');
  const kind = parent.querySelectorAll<HTMLElement>('[data-key^="' + CSS.escape(key.split(':')[0]) + ':"]');
  (same ?? kind[kind.length - 1] ?? fallback)?.focus();
}
const addButton = () => get<HTMLButtonElement>('addBlock');

// Where a block's next window starts, worded as the dashboard words it.
const startsAt = (w: Window, now = Date.now()) => startLabel(w.start, now, wholeDays(w));

function renderList() {
  const s = current();
  const now = Date.now();
  const full = s.schedule.length >= MAX_BLOCKS;
  addButton().disabled = full;
  rebuild(
    get('blocks'),
    s.schedule.map(row),
    full ? settings.querySelector<HTMLElement>('.close')! : addButton(),
  );
  get('noBlocks').hidden = !!s.schedule.length && !full;
  text(
    'noBlocks',
    full
      ? 'You have ' + MAX_BLOCKS + ' blocks, the most Focus keeps. Remove one to add another.'
      : 'No blocks yet.',
  );
  // Changes can't end protection before its committed end, but blocks that run
  // back to back can carry it further.
  const end = protectedUntil(s, now);
  const next = nextBlock(s, now);
  text(
    'effect',
    (end
      ? 'Protection is on ' +
        lasting(end, now) +
        (end === s.until
          ? '. Changing or removing blocks can’t shorten it. '
          : '. Changing or removing blocks can’t end it before ' + untilLabel(s.until, now) + '. ')
      : '') +
      (next
        ? 'The next block starts ' + startsAt(next, now) + '.'
        : end
          ? ''
          : 'No blocks are coming up. Add one or switch one on.'),
  );
}

// Show a block's dates and times, which are entered without seconds.
function fill(block: Block) {
  dates = new Set(block.dates);
  const allDay = isAllDay(block);
  input('allDay').checked = allDay;
  input('blockStart').value = allDay ? '09:00' : block.start.slice(0, 5);
  input('blockEnd').value = allDay ? '17:00' : block.end.slice(0, 5);
  const first = parseDate(block.dates[0] ?? '') ?? new Date();
  month = new Date(first.getFullYear(), first.getMonth(), 1);
}

// `later` starts a new block with a delay, as the dashboard does.
function openEditor(block?: Block, index = -1, later = false) {
  original = block;
  originalIndex = block ? index : -1;
  const draft: Block = block ?? { days: [], dates: [], start: '09:00', end: '17:00', on: true };
  on = draft.on;
  mode = draft.delayed || (later && !block) ? 'delay' : draft.dates.length ? 'once' : 'weekly';
  days = [...draft.days];
  fill(draft);
  if (draft.delayed) {
    const { start, end } = windowOn(draft, parseDate(draft.dates[0])!);
    // On dates then shows what the delay comes to, even one changed since.
    dates.clear();
    wait.choose(undefined);
    stay.choose(draft.end === '00:00' || isAllDay(draft) ? 'rest' : (end - start) / 60000);
  } else {
    wait.choose(30);
    stay.choose(50);
  }
  text('blockHeading', block ? 'Edit block' : later ? 'Turn on protection' : 'New block');
  get('removeBlock').hidden = !block;
  renderEditor();
  editor.showModal();
}

// Close the editor. The row that opened it was rebuilt, so return to the one in its place.
function closeEditor(index: number) {
  editor.close();
  if (!settings.open) return;
  const rows = get('blocks').querySelectorAll<HTMLElement>('.info');
  (rows[Math.min(index, rows.length - 1)] ?? addButton()).focus();
}

// The block After a delay describes, or the reason it cannot be saved yet.
function delayed(): Block | string {
  const [starts, lasts] = [wait.value(), stay.value()];
  const valid = (length: Length) =>
    typeof length === 'number' && Number.isInteger(length) && length > 0 && length < 24 * 60;
  if (starts !== undefined && !valid(starts)) return 'Choose a delay from 1 minute to under 24 hours.';
  if (lasts !== 'rest' && !valid(lasts)) return 'Choose a length from 1 minute to under 24 hours.';
  const start =
    starts === undefined
      ? windowOn(original!, parseDate(original!.dates[0])!).start
      : Date.now() + Number(starts) * 60000;
  const block = delayedBlock(start, lasts === 'rest' ? undefined : lasts);
  return block ? { ...block, on } : 'The clocks change around then. Choose the times with On dates.';
}

// The block the editor describes, or the reason it cannot be saved yet.
function edited(): Block | string {
  if (mode === 'delay') return delayed();
  const once = mode === 'once';
  const allDay = input('allDay').checked;
  const start = allDay ? ALL_DAY.start : input('blockStart').value;
  const end = allDay ? ALL_DAY.end : input('blockEnd').value;
  if (!once && !days.length) return 'Choose at least one day.';
  if (once && !dates.size) return 'Choose at least one date.';
  if (once && dates.size > MAX_DATES) return 'Choose up to ' + MAX_DATES + ' dates for one block.';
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

// Whether `b` is the block the editor opened, perhaps since switched on or off
// elsewhere or with a date that has passed.
function sameBlock(b: Block | undefined): boolean {
  if (!b || !original) return false;
  return (
    b.start === original.start &&
    b.end === original.end &&
    b.days.join() === original.days.join() &&
    b.dates.every((d) => original!.dates.includes(d))
  );
}

// Where the schedule now holds the block the editor opened, or -1.
function originalAt(schedule: Block[]) {
  if (!original) return -1;
  return sameBlock(schedule[originalIndex]) ? originalIndex : schedule.findIndex(sameBlock);
}

// The schedule with the edited block in place of the one the editor opened. The
// editor doesn't switch blocks on or off, so the block keeps its switch as it is now.
function withEdited(block: Block) {
  const schedule = [...current().schedule];
  const index = originalAt(schedule);
  if (index >= 0) {
    block.on = schedule[index].on;
    schedule[index] = block;
  } else schedule.push(block);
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
  get<HTMLButtonElement>('nextMonth').disabled =
    year * 12 + index >= last.getFullYear() * 12 + last.getMonth();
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
    button.setAttribute(
      'aria-label',
      date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }),
    );
    button.disabled = date < today || date > last;
    if (key === dateKey(today)) button.setAttribute('aria-current', 'date');
    cells.push(button);
  }
  rebuild(get('calendar'), cells);
  const picked = [...dates].sort().map((k) => dateLabel(parseDate(k)!));
  text(
    'picked',
    picked.length > 6
      ? picked.length + ' dates, from ' + picked[0] + ' to ' + picked.at(-1)
      : picked.length
        ? capitalize(list(picked))
        : 'Choose one or more dates.',
  );
}

function renderEditor() {
  for (const id of ['weekly', 'once', 'delay']) get(id).setAttribute('aria-pressed', String(id === mode));
  get('dayPicker').hidden = mode !== 'weekly';
  get('datePicker').hidden = mode !== 'once';
  get('delayPicker').hidden = mode !== 'delay';
  get('timePicker').hidden = mode === 'delay';
  wait.render();
  stay.render();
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
  if (mode === 'once') renderCalendar();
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
  const s = current();
  const schedule = withEdited(block);
  const end = block.on ? startsNow(schedule) : 0;
  // When this block runs, even if it is switched off.
  const probe = [{ ...block, on: true }];
  const next = nextWindow(probe, now);
  const running = windows(probe, addDays(startOfDay(now), -1), 3).some((w) => w.start <= now && w.end > now);
  // How long protection lasts without this block, which may be what carries it
  // on, and with it. Saving first commits the windows the stored blocks started.
  const committed = endOfLock(s, now);
  const base = protectedUntil({ until: committed, schedule: schedule.filter((b) => b !== block) }, now);
  const until = protectedUntil({ until: endOfLock({ until: committed, schedule }, now), schedule }, now);
  const after = until && until !== Infinity ? nextWindow(probe, until - 1) : undefined;
  // A one-time block whose last window has ended would vanish on save.
  button.disabled = !next && !running;
  button.textContent = end ? (s.until > now ? 'Save and extend' : 'Save and start now') : 'Save block';
  // What the block does while protection is on, or when it starts.
  const effectWhileOn = () => {
    if (until > base)
      return (
        (base
          ? 'Protection is already on ' + lasting(base, now) + '. This block then keeps it on '
          : 'This block keeps protection on ') +
        lasting(until, now) +
        '.'
      );
    if (!running && !(next && next.start < until)) {
      const w = next!;
      const starts = 'It starts ' + startsAt(w, now);
      if (mode !== 'delay') return starts + (isAllDay(block) ? ' and runs all day.' : '.');
      // The delay and length don't show when it ends, or that other blocks can carry it on.
      const lasts = protectedUntil({ until: w.end, schedule }, w.start);
      return (
        starts +
        ' and stays on until ' +
        untilLabel(w.end, now) +
        '.' +
        (lasts > w.end
          ? ' Your other blocks then keep protection on ' +
            (lasts === Infinity ? 'with no end.' : 'until ' + untilLabel(lasts, now) + '.')
          : '') +
        ' You can change or remove it until it starts.'
      );
    }
    const on = 'Protection is already on ' + lasting(until, now);
    if (running && !after) return on + ', which covers it.';
    if (until === Infinity) return on + ', so this block changes nothing for now.';
    return (
      on +
      ', so this block changes nothing before then.' +
      (after ? ' After that, it starts ' + startsAt(after, now) + '.' : ' It doesn’t run after that.')
    );
  };
  text(
    'blockEffect',
    !next && !running
      ? 'That time has already passed. Choose a later time or another date.'
      : !block.on
        ? 'This block is off. Switch it on in the list when you want it.'
        : end
          ? 'Saving ' + effect(schedule, end, block)
          : effectWhileOn(),
  );
}

export function initHours(state: () => State, sender: (action: Action) => Promise<boolean>) {
  current = state;
  send = sender;
  get('addBlock').onclick = () => openEditor();
  get('weekly').onclick = () => {
    mode = 'weekly';
    renderEditor();
  };
  get('once').onclick = () => {
    // Show the date and times a delay came to, so they can be set exactly.
    const block = mode === 'delay' && !dates.size ? delayed() : '';
    if (typeof block !== 'string') fill(block);
    mode = 'once';
    renderEditor();
  };
  get('delay').onclick = () => {
    mode = 'delay';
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
  get('removeBlock').onclick = async () => {
    const { schedule } = current();
    const index = originalAt(schedule);
    // A one-time block that is over has already left the list.
    if (index < 0) return editor.close();
    if (!confirm('Remove “' + blockName(schedule[index]) + '”?')) return;
    if (await save(schedule.filter((_, i) => i !== index))) closeEditor(index);
  };
  get<HTMLFormElement>('blockForm').onsubmit = async (event) => {
    event.preventDefault();
    const block = edited();
    if (typeof block === 'string') return;
    const schedule = withEdited(block);
    if (await save(schedule, true, block)) closeEditor(schedule.indexOf(block));
  };
  return {
    open() {
      renderList();
      settings.showModal();
    },
    // Turn protection on after a delay, or change the block already set for later today.
    later() {
      const index = nextOnce(current(), Date.now());
      openEditor(current().schedule[index], index, true);
    },
    // Keep both dialogs current when the state or the minute changes.
    refresh() {
      if (settings.open) renderList();
      if (editor.open) renderEditor();
    },
  };
}
