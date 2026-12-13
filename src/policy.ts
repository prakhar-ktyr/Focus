import { defaultBans, domains, hasBanLists, includesSite, validateBans, type Bans } from './bans.js';
export type Hours = { enabled: boolean; start: string; end: string };
export type Schedule = { weekdays: Hours; weekends: Hours };
export type Task = { id: string; title: string; note: string; url: string; video?: string };
export type State = {
  schedule: Schedule;
  bans: Bans;
  tasks: Task[];
  // The first task is the selected one. Only an expired lock can be removed.
  until: number;
  session?: { started: number; ends: number; pausedAt?: number };
  extra?: { task: string; video: string };
  completed: number;
};

export type Action =
  | { type: 'read' | 'pause' | 'resume' | 'stop' | 'done' | 'removeVideo' }
  | { type: 'bans'; bans: Bans }
  | { type: 'start'; minutes: number }
  | { type: 'schedule'; schedule: Schedule }
  | { type: 'add'; title: string; note: string; url: string }
  | { type: 'select' | 'delete'; id: string }
  | { type: 'note'; note: string }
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
  until: 0,
  completed: 0,
});

export function videoID(link: string): string {
  const url = new URL(link.trim());
  const host = url.hostname.replace(/^(www|m)\./, '');
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1)
      : host === 'youtube.com' && url.pathname === '/watch'
        ? url.searchParams.get('v')
        : null;
  if (!id || !/^[\w-]{11}$/.test(id) || !['http:', 'https:'].includes(url.protocol))
    throw Error('Paste a YouTube watch or youtu.be link to one video.');
  return id;
}

export const watchURL = (id: string) => 'https://www.youtube.com/watch?v=' + id;

export function lesson(state: State): string | undefined {
  const task = state.tasks[0];
  return state.extra && state.extra.task === task?.id ? state.extra.video : task?.video;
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
export type StoredState = Omit<State, 'bans'> & { bans?: Partial<Bans> | null };

function migrate(current: StoredState): State {
  const { bans, ...rest } = structuredClone(current);
  if (hasBanLists(bans)) return { ...rest, bans };
  const defaults = defaultBans();
  return {
    ...rest,
    bans: {
      sites: Array.isArray(bans?.sites) ? bans.sites : defaults.sites,
      apps: Array.isArray(bans?.apps) ? bans.apps : defaults.apps,
    },
  };
}

export function update(current: StoredState, action: Action, now: number): State {
  const s = migrate(current);
  advance(s, now);
  const task = s.tasks[0];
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
      if (!task || s.session || ![10, 25, 50].includes(action.minutes))
        throw Error('Choose a task and a session length.');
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
      if (s.tasks.shift()) s.completed++;
      delete s.session;
      break;
    case 'select':
    case 'delete': {
      const index = s.tasks.findIndex((t) => t.id === action.id);
      if (index < 0) throw Error('That task is no longer in the queue.');
      if (index === 0) delete s.session;
      const [selected] = s.tasks.splice(index, 1);
      if (action.type === 'select') {
        delete s.session;
        s.tasks.unshift(selected);
      }
      break;
    }
    case 'add': {
      const title = action.title.trim();
      const url = action.url.trim();
      if (!title || title.length > 100 || action.note.length > 280)
        throw Error('Enter a short task title and next step.');
      if (url) {
        const parsed = new URL(url);
        if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password)
          throw Error('Use a web address without sign-in information.');
        if (includesSite(parsed.hostname, domains(s.bans)))
          throw Error('Use a study resource here. Attach a YouTube video separately.');
      }
      s.tasks.push({ id: crypto.randomUUID(), title, url, note: action.note.trim() });
      break;
    }
    case 'note':
      if (!task || action.note.length > 280) throw Error('Keep the next step under 280 characters.');
      task.note = action.note.trim();
      break;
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
