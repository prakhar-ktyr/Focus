import {
  defaultBans,
  domains,
  hasBanLists,
  includesSite,
  isYouTube,
  validateBans,
  type Bans,
} from './bans.js';
import {
  addDays,
  continuesUntil,
  dateKey,
  fromLegacy,
  nextWindow,
  parseDate,
  prune,
  startOfDay,
  validateSchedule,
  windowOn,
  windows,
  WEEKDAYS,
  WEEKENDS,
  type LegacySchedule,
  type Schedule,
  type Window,
} from './schedule.js';
export { nextStart } from './schedule.js';
// `youTube` opens all of YouTube while the task's timer runs. `spent` is its study time in milliseconds.
export type Task = {
  id: string;
  title: string;
  note: string;
  url: string;
  video?: string;
  youTube?: boolean;
  spent?: number;
};
export type NewTask = Pick<Task, 'title' | 'note' | 'url' | 'youTube'>;
// A task that left the list: finished, or removed after some study time.
export type Finished = { id: string; title: string; spent: number; ended: number; done: boolean };
type Session = { started: number; ends: number; pausedAt?: number; counted?: number };
export type State = {
  schedule: Schedule;
  bans: Bans;
  // Tasks stay in the order they were added. Any of them can be current, and
  // switching, finishing or removing one never stops the timer.
  tasks: Task[];
  current?: string;
  // Only an expired lock can be removed.
  until: number;
  // Resuming moves `started` and `ends` forward by the break, so `now - started`
  // is time studied. `counted` is the part of it already added to tasks.
  session?: Session;
  extra?: { task: string; video: string };
  // The most recent session length, offered again by the dashboard and menu bar.
  minutes: number;
  completed: number;
  // Kept until the user clears it, oldest first.
  history: Finished[];
  // Study time of the oldest history entries dropped beyond MAX_HISTORY.
  earlier?: number;
};

// The dashboard compares this with the running worker. Chrome can serve new
// files to a page while the previous service worker is still running.
export const API = 13;
// There is no early unlock, so cap a single session to limit a mistyped length.
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 8 * 60;
export const MAX_ADD = 100;
export const MAX_TASKS = 500;
export const MAX_HISTORY = 1000;

export type Action =
  | { type: 'read' | 'pause' | 'resume' | 'stop' | 'done' | 'removeVideo' | 'clearHistory' }
  | { type: 'bans'; bans: Bans }
  | { type: 'start'; minutes: number }
  | { type: 'schedule'; schedule: Schedule | LegacySchedule }
  | { type: 'add'; tasks: NewTask[] }
  | ({ type: 'edit'; id: string } & NewTask)
  | { type: 'select' | 'delete'; id: string }
  | { type: 'video'; link: string };

export const initial = (): State => ({
  // Two suggestions to switch on, both off at first.
  schedule: [
    { days: [...WEEKDAYS], dates: [], start: '20:00', end: '21:30', on: false },
    { days: [...WEEKENDS], dates: [], start: '06:00', end: '16:00', on: false },
  ],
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
  history: [],
});

// A trailing dot names the same host, as in youtube.com. for youtube.com.
const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, '');

function youTubeID(url: URL): string | undefined {
  const host = hostOf(url).replace(/^(www|m)\./, '');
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
// Lessons get around a YouTube ban, so they only need limits while YouTube is banned.
export const youTubeBanned = (bans: Bans) => includesSite(lessonHost, domains(bans));
// While protection is on with YouTube banned, YouTube is blocked apart from what the current task
// may open: its lesson, YouTube Studio or all of it.
export const youTubeBlocked = (s: Pick<State, 'bans' | 'until'>) => !!s.until && youTubeBanned(s.bans);

// YouTube Studio is where people upload videos and see their stats and comments. It has no feed,
// so a YouTube ban leaves it to tasks that link to it, unless Studio itself is on the ban list.
const studioHost = 'studio.youtube.com';
export const studioURL = 'https://' + studioHost;
export const offersStudio = (bans: Bans) => youTubeBanned(bans) && !bans.sites.includes(studioHost);
export function isStudio(link: string): boolean {
  try {
    return new URL(link).host === studioHost;
  } catch {
    return false;
  }
}

// The site a link opens, or '' when it isn't a web address.
function siteOf(link: string): string {
  try {
    return hostOf(new URL(link));
  } catch {
    return '';
  }
}
// Whether a task's link opens a site on the ban list.
export const bannedLink = (link: string, bans: Bans) => includesSite(siteOf(link), domains(bans));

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
// YouTube Studio's address also works as people type it, without https://.
const typedStudio = /(?<![\w./@-])studio\.youtube\.com(?:\/[^\s<>"]*)?(?!\.?[\w-])/i;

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
    // Accept pasted bullets, numbered lists and checklists.
    let line = raw
      .trim()
      .replace(/^([-*•]|\d{1,3}[.)])\s+/, '')
      .replace(/^\[[ xX]?\]\s+/, '');
    let url = '';
    const markdown = line.match(markdownLink);
    const bare = markdown ? null : (line.match(bareLink) ?? line.match(typedStudio));
    if (markdown) {
      url = markdown[2];
      line = line.replace(markdown[0], ' ' + markdown[1] + ' ');
    } else if (bare) {
      const found = trimLink(bare[0]);
      url = /^https?:/i.test(found) ? found : 'https://' + found;
      // Drop brackets and punctuation attached to the link.
      let start = bare.index!;
      let stop = start + found.length;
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

// Start and Return to task open the task's resource, or else its lesson. While
// protection is on, a link saved before its site was banned would only show the
// blocked page. Start turns protection on before it opens the link.
export function studyLink(state: State, now: number): string {
  const video = lesson(state);
  const url = currentTask(state)?.url ?? '';
  const permitted = permittedStudio(state) || (permittedYouTube(state) && isYouTube(siteOf(url)));
  const blocked = state.until > now && bannedLink(url, state.bans) && !permitted;
  return (url && !blocked ? url : '') || (video ? watchURL(video) : '');
}

// A task's study time, including the running session's part not yet added to it.
export function timeSpent(state: State, task: Task, now: number): number {
  const session = state.session;
  const running = session && task.id === state.current ? studied(session, now) - (session.counted ?? 0) : 0;
  return (task.spent ?? 0) + Math.max(0, running);
}

export const totalStudied = (state: State, now: number) =>
  state.tasks.reduce((sum, task) => sum + timeSpent(state, task, now), 0) +
  state.history.reduce((sum, item) => sum + item.spent, 0) +
  (state.earlier ?? 0);

export function formatSpent(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  return minutes ? formatLength(minutes) : ms > 0 ? '< 1 min' : '0 min';
}

// A lesson, YouTube Studio and all of YouTube open only while the timer runs on their task.
const running = (state: State) => !!state.until && !!state.session && !state.session.pausedAt;

export function permittedVideo(state: State): string | undefined {
  return running(state) ? lesson(state) : undefined;
}

export function permittedStudio(state: State): boolean {
  return running(state) && offersStudio(state.bans) && isStudio(currentTask(state)?.url ?? '');
}

// Whether the current task opens all of YouTube. Without a YouTube ban there is nothing to open.
export const opensYouTube = (state: Pick<State, 'bans' | 'tasks' | 'current'>) =>
  youTubeBanned(state.bans) && !!currentTask(state)?.youTube;
export const permittedYouTube = (state: State) => running(state) && opensYouTube(state);

// Resolve overlaps up front so that restarting the browser cannot replenish
// the tutorial allowance partway through a continuous protected window.
// A window from yesterday can run past midnight. Only windows that start by
// tomorrow are joined, so a schedule never commits more than that in advance.
export function endOfLock(s: Pick<State, 'until' | 'schedule'>, now: number, proposedEnd = 0): number {
  let end = Math.max(s.until, proposedEnd);
  for (const w of windows(s.schedule, addDays(startOfDay(now), -1), 3))
    if (w.end > now && w.start <= Math.max(end, now)) end = Math.max(end, w.end);
  return end > now ? end : 0;
}

// When protection really ends: its committed end, carried on by blocks that run
// back to back. Infinity when they never stop, as every day all day does. 0 when off.
// `until` can be a proposed end, such as where a session would end.
export function protectedUntil(s: Pick<State, 'until' | 'schedule'>, now: number, until = s.until): number {
  if (until <= now) return 0;
  return Math.max(until, continuesUntil(s.schedule, until));
}

// The next block to start once protection ends. A block that starts just as it
// ends carries it on, so the next one starts after that run.
export function nextBlock(s: Pick<State, 'until' | 'schedule'>, now: number): Window | undefined {
  const end = protectedUntil(s, now);
  return end === Infinity ? undefined : nextWindow(s.schedule, Math.max(now, end - 1));
}

// Where the schedule holds the next block to start, if it runs just once and was set to
// start today or after a delay, or -1. Changing it leaves every other day as it is.
export function nextOnce(s: Pick<State, 'until' | 'schedule'>, now: number): number {
  const start = nextBlock(s, now)?.start;
  return s.schedule.findIndex(
    (b) =>
      b.on &&
      b.dates.length === 1 &&
      (b.delayed || b.dates[0] === dateKey(new Date(now))) &&
      windowOn(b, parseDate(b.dates[0])!).start === start,
  );
}

// Study time is the unpaused part of a session, up to its end.
function studied(session: Session, now: number) {
  return Math.max(0, Math.min(now, session.ends, session.pausedAt ?? now) - session.started);
}

// Add the time studied since the last change to the task that was current then.
function credit(s: State, now: number) {
  const session = s.session;
  if (!session) return;
  const total = studied(session, now);
  const counted = session.counted ?? 0;
  if (total <= counted) return;
  const task = currentTask(s);
  if (task) task.spent = (task.spent ?? 0) + total - counted;
  session.counted = total;
}

export function advance(s: State, now: number) {
  // A running session that ran out adds its last stretch first. A paused one
  // waits for Resume, even after its protection ends.
  const session = s.session;
  if (session && !session.pausedAt && (session.ends <= now || s.until <= now)) {
    credit(s, now);
    delete s.session;
  }
  if (s.until <= now) {
    s.until = 0;
    delete s.extra;
  }
  s.schedule = prune(s.schedule, now);
  s.until = endOfLock(s, now);
}

// Older profiles have no ban list. Preserve any category already saved, including [].
// They also kept the selected task first in a queue and had no session length.
// Profiles before Focus 0.4 have no history. Before 0.5, the schedule was one set
// of hours for weekdays and one for weekends.
export type StoredState = Omit<State, 'bans' | 'minutes' | 'history' | 'schedule'> & {
  bans?: Partial<Bans> | null;
  minutes?: number;
  history?: Finished[];
  schedule?: Schedule | LegacySchedule;
};

function migrate(stored: StoredState): State {
  const { bans, minutes, history, schedule, ...rest } = structuredClone(stored);
  const defaults = defaultBans();
  const s: State = {
    ...rest,
    schedule: Array.isArray(schedule) ? schedule : fromLegacy(schedule),
    minutes: validLength(minutes) ? minutes : 10,
    history: Array.isArray(history) ? history : [],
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

// A link to a banned site is refused, except YouTube Studio and a single YouTube video,
// which becomes the task's lesson. A task that opens all of YouTube can link to any page
// of it. `saved` is the task as it was.
function checkTask(input: NewTask, s: State, saved?: Task): Omit<Task, 'id' | 'spent'> {
  const [title, note, url] = [input.title, input.note, input.url].map((v) => String(v ?? '').trim());
  if (!title) throw Error('Enter a task title.');
  if (title.length > 100) throw Error('Shorten the title to 100 characters or fewer.');
  if (note.length > 280) throw Error('Shorten the next step to 280 characters or fewer.');
  // Left out where a page doesn't offer it, which keeps what the task has.
  const youTube = input.youTube === undefined ? !!saved?.youTube : input.youTube === true;
  // Like the ban list, this can't be loosened during protection.
  if (youTube && !saved?.youTube && s.until && youTubeBanned(s.bans))
    throw Error('You can open all of YouTube for a task after protection ends.');
  const opens = youTube ? { youTube } : {};
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw Error('Use a full web address that starts with https://.');
    }
    if (url.length > 2048) throw Error('Use a shorter web address.');
    if (!['https:', 'http:'].includes(parsed.protocol))
      throw Error('Use a web address that starts with https://.');
    if (parsed.username || parsed.password) throw Error('Use a web address without sign-in information.');
    const banned = domains(s.bans);
    const video = youTubeID(parsed);
    if (video && youTubeBanned(s.bans)) {
      // A new lesson during protection would get around the one extra lesson.
      if (s.until && video !== saved?.video && !youTube)
        throw Error('You can save new YouTube lessons after protection ends.');
      return { title, note, url: '', video, ...opens };
    }
    const host = hostOf(parsed).replace(/^www\./, '');
    const permitted = (isStudio(url) && offersStudio(s.bans)) || (youTube && isYouTube(host));
    if (includesSite(host, banned) && !permitted)
      throw Error(
        host !== studioHost && isYouTube(host)
          ? 'Link to one YouTube video with a youtube.com/watch or youtu.be link, or to studio.youtube.com. For any other page, turn on Open all of YouTube in Edit task.'
          : host + ' is on your ban list. Link a study resource instead.',
      );
  }
  return { title, note, url, ...opens };
}

// Removing the current task selects its neighbour, so a running session carries on.
// A finished task, or a removed one with study time, moves to the history.
function remove(s: State, id: string, done: boolean, now: number) {
  const index = s.tasks.findIndex((t) => t.id === id);
  if (index < 0) throw Error('That task is no longer in your list.');
  const [task] = s.tasks.splice(index, 1);
  if (done || task.spent) {
    s.history.push({ id, title: task.title, spent: task.spent ?? 0, ended: now, done });
    for (const old of s.history.splice(0, s.history.length - MAX_HISTORY))
      if (old.spent) s.earlier = (s.earlier ?? 0) + old.spent;
  }
  if (done) s.completed++;
  if (s.current !== id) return;
  const next = s.tasks[index] ?? s.tasks[index - 1];
  if (next) s.current = next.id;
  else delete s.current;
}

export function update(current: StoredState, action: Action, now: number): State {
  const s = migrate(current);
  advance(s, now);
  // A read changes nothing, or every dashboard refresh would save the state again.
  // Other actions first add the time studied so far to the task that was current.
  if (action.type !== 'read') credit(s, now);
  const task = currentTask(s);
  switch (action.type) {
    case 'read':
      break;
    case 'bans':
      if (s.until) throw Error('You can edit the ban list after protection ends.');
      s.bans = validateBans(action.bans);
      // A YouTube video saved as a plain link becomes the task's lesson, as it
      // would if it were added now, so Start can still open it.
      if (youTubeBanned(s.bans))
        for (const t of s.tasks) {
          let video: string | undefined;
          try {
            video = t.url ? youTubeID(new URL(t.url)) : undefined;
          } catch {
            /* Not a web address. */
          }
          if (video && !t.video) {
            t.video = video;
            t.url = '';
          }
        }
      break;
    case 'schedule':
      // A running block keeps its end. Only later windows change.
      s.schedule = validateSchedule(action.schedule, now);
      break;
    case 'start':
      if (s.session?.pausedAt) throw Error('Resume or stop the paused session first.');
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
      // A break pauses the timer, not the protection. Resuming gives back the
      // time that was left and keeps the ban list on for at least that long.
      if (s.session?.pausedAt) {
        const elapsed = now - s.session.pausedAt;
        s.session.started += elapsed;
        s.session.ends += elapsed;
        delete s.session.pausedAt;
        s.until = endOfLock(s, now, s.session.ends);
      }
      break;
    case 'stop':
      delete s.session;
      break;
    case 'done':
      if (task) remove(s, task.id, true, now);
      break;
    case 'delete':
      remove(s, action.id, false, now);
      break;
    case 'clearHistory':
      s.history = [];
      delete s.earlier;
      s.completed = 0;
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
      const checked = checkTask(action, s, target);
      Object.assign(target, checked);
      if (!checked.youTube) delete target.youTube;
      break;
    }
    case 'video': {
      const video = videoID(action.link);
      if (!task) throw Error('Select a task first.');
      if (!s.until || !youTubeBanned(s.bans) || task.youTube) task.video = video;
      else {
        if (!s.session || s.session.pausedAt) throw Error('Start studying to add a lesson.');
        if (s.extra)
          throw Error('You already chose an extra lesson. You can choose another after protection ends.');
        if (task.video) throw Error('This task’s lesson stays fixed until protection ends.');
        s.extra = { task: task.id, video };
      }
      break;
    }
    case 'removeVideo':
      if (s.until && youTubeBanned(s.bans) && !task?.youTube)
        throw Error('Saved lessons stay fixed until protection ends.');
      if (task) delete task.video;
      break;
    default:
      throw Error('Unknown action.');
  }
  advance(s, now);
  return s;
}
