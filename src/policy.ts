import { defaultBans, domains, hasBanLists, includesSite, validateBans, type Bans } from './bans.js';
export type Hours = { enabled: boolean; start: string; end: string };
export type Schedule = { weekdays: Hours; weekends: Hours };
export type Task = { id: string; title: string; note: string; url: string; video?: string };
export type NewTask = Pick<Task, 'title' | 'note' | 'url'>;
export type State = {
  schedule: Schedule;
  bans: Bans;
  // Tasks stay in the order they were added. Any of them can be current, and
  // switching, finishing or removing one never stops the timer.
  tasks: Task[];
  current?: string;
  // Only an expired lock can be removed.
  until: number;
  session?: { started: number; ends: number; pausedAt?: number };
  extra?: { task: string; video: string };
  // The most recent session length, offered again by the dashboard and menu bar.
  minutes: number;
  completed: number;
};

// The dashboard compares this with the running worker. Chrome can serve new
// files to a page while the previous service worker is still running.
export const API = 4;
// There is no early unlock, so cap a single session to limit a mistyped length.
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 8 * 60;
export const MAX_ADD = 100;
export const MAX_TASKS = 500;

export type Action =
  | { type: 'read' | 'pause' | 'resume' | 'stop' | 'done' | 'removeVideo' }
  | { type: 'bans'; bans: Bans }
  | { type: 'start'; minutes: number }
  | { type: 'schedule'; schedule: Schedule }
  | { type: 'add'; tasks: NewTask[] }
  | ({ type: 'edit'; id: string } & NewTask)
  | { type: 'select' | 'delete'; id: string }
  | { type: 'video'; link: string };

export const initial = (): State => ({
  schedule: {
    weekdays: { enabled: false, start: '20:00', end: '21:30' },
    weekends: { enabled: false, start: '06:00', end: '16:00' },
  },
  bans: defaultBans(),
  tasks: [
    {
      id: 'two-sum',
      title: 'Two Sum in TypeScript',
      url: 'https://leetcode.com/problems/two-sum/',
      note: 'Start with two loops. Which pair in [2, 7, 11, 15] adds up to 9?',
    },
    {
      id: 'event-loop',
      title: 'Trace the JavaScript event loop',
      url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Event_loop',
      note: 'Predict the order of a log, a resolved promise and a timer. Run it to check.',
    },
    {
      id: 'story',
      title: 'Rehearse a project story',
      url: '',
      note: 'Write three bullets about a problem, your decision and its result. Tell the story in two minutes.',
    },
  ],
  current: 'two-sum',
  until: 0,
  minutes: 10,
  completed: 0,
});

function youTubeID(url: URL): string | undefined {
  const host = url.hostname.replace(/^(www|m)\./, '');
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com' && url.pathname === '/watch'
        ? url.searchParams.get('v')
        : null;
  return id && /^[\w-]{11}$/.test(id) && ['http:', 'https:'].includes(url.protocol) ? id : undefined;
}

export function videoID(link: string): string {
  let id: string | undefined;
  try {
    id = youTubeID(new URL(link.trim()));
  } catch {
    /* Not a web address. */
  }
  if (!id) throw Error('Paste a YouTube watch or youtu.be link to one video.');
  return id;
}

export const watchURL = (id: string) => 'https://www.youtube.com/watch?v=' + id;
const lessonHost = new URL(watchURL('')).hostname;

// chrome.storage returns objects with sorted keys, so compare without key order.
const sortedKeys = (_: string, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value;
export const sameState = (a: unknown, b: unknown) =>
  JSON.stringify(a, sortedKeys) === JSON.stringify(b, sortedKeys);

export const currentTask = (state: Pick<State, 'tasks' | 'current'>) =>
  state.tasks.find((task) => task.id === state.current);

export const validLength = (minutes: unknown): minutes is number =>
  Number.isInteger(minutes) && (minutes as number) >= MIN_MINUTES && (minutes as number) <= MAX_MINUTES;

export function formatLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? hours + ' hr' : '', rest ? rest + ' min' : ''].filter(Boolean).join(' ');
}

const markdownLink = /\[([^\]]*)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/i;
const bareLink = /https?:\/\/[^\s<>"]+/i;

// Keep balanced parentheses, as in Wikipedia links, but not sentence punctuation.
function trimLink(link: string) {
  const count = (url: string, c: string) => url.split(c).length - 1;
  let url = link.replace(/[.,;:!?]+$/, '');
  while (url.endsWith(')') && count(url, ')') > count(url, '('))
    url = url.slice(0, -1).replace(/[.,;:!?]+$/, '');
  return url.endsWith(']') && !url.includes('[') ? url.slice(0, -1) : url;
}

function linkTitle(link: string): string {
  try {
    const url = new URL(link);
    const path = decodeURI(url.pathname).replace(/\/+$/, '');
    return (url.hostname.replace(/^www\./, '') + path).slice(0, 100);
  } catch {
    return link.slice(0, 100);
  }
}

// One task per line. The first link on a line becomes its resource, so a pasted
// list of titles, bare links or Markdown links works without further editing.
export function parseTasks(text: string): NewTask[] {
  const tasks: NewTask[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // Accept pasted bullets and checklists.
    let line = raw
      .trim()
      .replace(/^[-*•]\s+/, '')
      .replace(/^\[[ xX]?\]\s+/, '');
    let url = '';
    const markdown = line.match(markdownLink);
    const bare = markdown ? null : line.match(bareLink);
    if (markdown) {
      url = markdown[2];
      line = line.replace(markdown[0], ' ' + markdown[1] + ' ');
    } else if (bare) {
      url = trimLink(bare[0]);
      // Drop brackets and punctuation attached to the link.
      let start = bare.index!;
      let stop = start + url.length;
      while (start > 0 && '(<['.includes(line[start - 1])) start--;
      while (stop < line.length && ')>].,;:!?'.includes(line[stop])) stop++;
      line = line.slice(0, start) + ' ' + line.slice(stop);
    }
    let title = line.replace(/\s+/g, ' ').trim();
    if (url) title = title.replace(/^[-–—:|·•]+\s*|\s*[-–—:|·•]+$/g, '');
    if (title || url) tasks.push({ title: title || linkTitle(url), note: '', url });
  }
  return tasks;
}

export function lesson(state: State): string | undefined {
  const task = currentTask(state);
  return state.extra && state.extra.task === task?.id ? state.extra.video : task?.video;
}

// Start and Return to task open the task's resource, or else its lesson.
export function studyLink(state: State): string {
  const video = lesson(state);
  return currentTask(state)?.url || (video ? watchURL(video) : '');
}

export function permittedVideo(state: State): string | undefined {
  return state.until && state.session && !state.session.pausedAt ? lesson(state) : undefined;
}

function at(date: Date, time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes).getTime();
}

export function hoursFor(schedule: Schedule, date: Date) {
  const day = date.getDay();
  const hours = day === 0 || day === 6 ? schedule.weekends : schedule.weekdays;
  return hours.enabled ? { start: at(date, hours.start), end: at(date, hours.end) } : undefined;
}

export function nextStart(schedule: Schedule, now: number): number | undefined {
  const date = new Date(now);
  for (let i = 0; i <= 7; i++) {
    const window = hoursFor(schedule, date);
    if (window && window.start > now) return window.start;
    date.setDate(date.getDate() + 1);
  }
}

// Resolve overlaps up front so that restarting the browser cannot replenish
// the tutorial allowance partway through a continuous protected window.
export function endOfLock(s: State, now: number, proposedEnd = 0): number {
  let end = Math.max(s.until, proposedEnd);
  const date = new Date(now);
  for (let i = 0; i < 2; i++) {
    const window = hoursFor(s.schedule, date);
    if (window && window.start <= Math.max(end, now) && window.end > now) end = Math.max(end, window.end);
    date.setDate(date.getDate() + 1);
  }
  return end > now ? end : 0;
}

export function advance(s: State, now: number) {
  if (s.until <= now) {
    s.until = 0;
    delete s.extra;
    delete s.session;
  }
  s.until = endOfLock(s, now);
  if (s.session && s.session.ends <= now && !s.session.pausedAt) delete s.session;
}

function validateHours(h: Hours) {
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (typeof h.enabled !== 'boolean' || !clock.test(h.start) || !clock.test(h.end) || h.start >= h.end)
    throw Error('Choose a start and a later end on the same day.');
}

// Older profiles have no ban list. Preserve any category already saved, including [].
// They also kept the selected task first in a queue and had no session length.
export type StoredState = Omit<State, 'bans' | 'minutes'> & { bans?: Partial<Bans> | null; minutes?: number };

function migrate(stored: StoredState): State {
  const { bans, minutes, ...rest } = structuredClone(stored);
  const defaults = defaultBans();
  const s: State = {
    ...rest,
    minutes: validLength(minutes) ? minutes : 10,
    bans: hasBanLists(bans)
      ? bans
      : {
          sites: Array.isArray(bans?.sites) ? bans.sites : defaults.sites,
          apps: Array.isArray(bans?.apps) ? bans.apps : defaults.apps,
        },
  };
  if (!s.tasks.some((t) => t.id === s.current)) {
    if (s.tasks.length) s.current = s.tasks[0].id;
    else delete s.current;
  }
  return s;
}

// A link to a banned site is refused, except a single YouTube video, which becomes
// the task's lesson. `saved` is the lesson the task already has.
function checkTask(input: NewTask, s: State, saved?: string): Omit<Task, 'id'> {
  const [title, note, url] = [input.title, input.note, input.url].map((v) => String(v ?? '').trim());
  if (!title || title.length > 100) throw Error('Keep each task title under 100 characters.');
  if (note.length > 280) throw Error('Keep the next step under 280 characters.');
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw Error('Use a full web address that starts with https://.');
    }
    if (url.length > 2048) throw Error('Use a shorter web address.');
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password)
      throw Error('Use a web address without sign-in information.');
    const banned = domains(s.bans);
    const video = youTubeID(parsed);
    if (video && includesSite(lessonHost, banned)) {
      // A new lesson mid-window would get around the one extra lesson per window.
      if (s.until && video !== saved) throw Error('Save YouTube lessons after this protected window ends.');
      return { title, note, url: '', video };
    }
    if (includesSite(parsed.hostname, banned)) {
      const host = parsed.hostname.replace(/^www\./, '');
      throw Error(
        includesSite(host, ['youtube.com', 'youtu.be'])
          ? 'Link to one YouTube video with a youtube.com/watch or youtu.be link.'
          : host + ' is on your ban list. Link a study resource instead.',
      );
    }
  }
  return { title, note, url };
}

// Removing the current task selects its neighbour, so a running session carries on.
function remove(s: State, id: string) {
  const index = s.tasks.findIndex((t) => t.id === id);
  if (index < 0) throw Error('That task is no longer in your list.');
  s.tasks.splice(index, 1);
  if (s.current !== id) return;
  const next = s.tasks[index] ?? s.tasks[index - 1];
  if (next) s.current = next.id;
  else delete s.current;
}

export function update(current: StoredState, action: Action, now: number): State {
  const s = migrate(current);
  advance(s, now);
  const task = currentTask(s);
  switch (action.type) {
    case 'read':
      break;
    case 'bans':
      if (s.until) throw Error('Edit the ban list after this protected window ends.');
      s.bans = validateBans(action.bans);
      break;
    case 'schedule':
      validateHours(action.schedule.weekdays);
      validateHours(action.schedule.weekends);
      s.schedule = action.schedule;
      break;
    case 'start':
      if (s.session) throw Error('A session is already running.');
      if (!task) throw Error('Choose a task to start.');
      if (!validLength(action.minutes)) throw Error('Choose a length from 5 minutes to 8 hours.');
      s.minutes = action.minutes;
      s.session = { started: now, ends: now + action.minutes * 60000 };
      s.until = endOfLock(s, now, s.session.ends);
      break;
    case 'pause':
      if (s.session && !s.session.pausedAt) s.session.pausedAt = now;
      break;
    case 'resume':
      if (s.session?.pausedAt) {
        const elapsed = now - s.session.pausedAt;
        s.session.started += elapsed;
        s.session.ends = Math.min(s.until, s.session.ends + elapsed);
        delete s.session.pausedAt;
      }
      break;
    case 'stop':
      delete s.session;
      break;
    case 'done':
      if (task) {
        remove(s, task.id);
        s.completed++;
      }
      break;
    case 'delete':
      remove(s, action.id);
      break;
    case 'select':
      if (!s.tasks.some((t) => t.id === action.id)) throw Error('That task is no longer in your list.');
      s.current = action.id;
      break;
    case 'add': {
      const batch = Array.isArray(action.tasks) ? action.tasks : [];
      if (!batch.length) throw Error('Enter a task title.');
      if (batch.length > MAX_ADD) throw Error('Add up to ' + MAX_ADD + ' tasks at a time.');
      if (s.tasks.length + batch.length > MAX_TASKS)
        throw Error('Your list holds up to ' + MAX_TASKS + ' tasks. Remove finished ones first.');
      // Add all lines or none, and name the line to fix.
      const added = batch.map((item) => {
        try {
          return { id: crypto.randomUUID(), ...checkTask(item, s) };
        } catch (e) {
          if (batch.length === 1) throw e;
          const title = String(item?.title ?? '');
          const name = title.length > 40 ? title.slice(0, 39) + '…' : title;
          throw Error('“' + name + '”: ' + (e as Error).message);
        }
      });
      s.tasks.push(...added);
      s.current ??= added[0].id;
      break;
    }
    case 'edit': {
      const target = s.tasks.find((t) => t.id === action.id);
      if (!target) throw Error('That task is no longer in your list.');
      Object.assign(target, checkTask(action, s, target.video));
      break;
    }
    case 'video': {
      const video = videoID(action.link);
      if (!task) throw Error('Select a task first.');
      if (!s.until) task.video = video;
      else {
        if (!s.session || s.session.pausedAt) throw Error('Start studying to add a lesson.');
        if (s.extra) throw Error('The extra lesson for this window is already set.');
        s.extra = { task: task.id, video };
      }
      break;
    }
    case 'removeVideo':
      if (s.until) throw Error('Saved lessons stay fixed during protected hours.');
      if (task) delete task.video;
      break;
    default:
      throw Error('Unknown action.');
  }
  advance(s, now);
  return s;
}
