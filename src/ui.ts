import { lasting, startLabel, untilLabel as time } from './format.js';
import { initHours } from './hours.js';
import { initBanList } from './list.js';
import { openResource } from './resource.js';
import {
  API,
  bannedLink,
  currentTask,
  formatLength,
  formatSpent,
  isStudio,
  lesson,
  nextBlock,
  nextOnce,
  offersStudio,
  opensYouTube,
  parseTasks,
  permittedStudio,
  permittedYouTube,
  protectedUntil,
  sameState,
  studioURL,
  studyLink,
  timeSpent,
  totalStudied,
  validLength,
  watchURL,
  youTubeBanned,
  youTubeBlocked,
  type Action,
  type State,
} from './policy.js';
import { wholeDays } from './schedule.js';
import { promiseText, statusText } from './words.js';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const dialog = (id: string) => el<HTMLDialogElement>(id);
const visible = (id: string, show: boolean) => (el(id).hidden = !show);
const text = (id: string, value: string) => (el(id).textContent = value);
// The dialog on top, when one dialog opens another.
const topDialog = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
// A blocked website sends its tab here. YouTube and YouTube Studio say so, as a task can open them.
let arrived = ['#blocked', '#youtube', '#studio'].includes(location.hash) ? location.hash : '';
const presets = document.querySelectorAll<HTMLButtonElement>('[data-time]');
const newTasks = el<HTMLTextAreaElement>('newTasks');
let state: State;
// The selected session length. NaN while the custom length is incomplete.
let minutes = 10;
let custom = false;
// The session length last saved, from this page or the menu bar.
let savedMinutes = 0;
let busy = false;
// A change saved while this page waits for a reply, for example from the menu bar.
let pending: unknown;
let displayedMinute = 0;
let listKey = '';
let editing = '';
// The running worker's API when it differs from this page's. The oldest workers don't send one.
let workerAPI: number | undefined;

function error(message: string) {
  const box = el('error');
  // Show the message next to the control that caused it.
  const target = topDialog() ?? document.activeElement?.closest('.card');
  if (target?.id === 'banList') target.querySelector('#choices')!.before(box);
  else if (target?.tagName === 'DIALOG') target.append(box);
  else if (target) target.after(box);
  else document.body.append(box);
  text('error', message);
  visible('error', true);
  box.scrollIntoView({ block: 'nearest' });
}

// The main action, or adding a task when there is none to start.
function focusMain() {
  const start = el<HTMLButtonElement>('start');
  (start.disabled ? newTasks : start).focus();
}

// Keep keyboard focus when the control that had it disappears, as Take a break does.
// Chrome moves focus off a hidden control only later, so check the control itself.
function keepFocus(before: Element | null) {
  if (!(before instanceof HTMLElement) || before === document.body) return;
  const active = document.activeElement;
  if (active && active !== document.body && active !== before) return;
  const usable = before.isConnected && !before.matches(':disabled') && before.getClientRects().length > 0;
  if (usable) return;
  const open = topDialog();
  if (open) open.querySelector<HTMLElement>('.close')?.focus();
  else focusMain();
}

async function send(action: Action): Promise<boolean> {
  if (busy || !el('upgrade').hidden) return false;
  busy = true;
  if (action.type !== 'read') visible('error', false);
  const focused = document.activeElement;
  try {
    const result = await chrome.runtime.sendMessage(action);
    if (!result?.state) throw Error(result?.error || 'Focus could not apply this change.');
    // Unpacked files can change while Chrome is still running the previous
    // service worker. Only a current worker understands these tasks and bans.
    if (result.api !== API) {
      workerAPI = result.api;
      for (const open of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) open.close();
      document.querySelector('nav')!.hidden = true;
      document.querySelector('main')!.hidden = true;
      visible('upgrade', true);
      return false;
    }
    state = result.state;
    document.querySelector('nav')!.hidden = false;
    render();
    keepFocus(focused);
    return true;
  } catch (e) {
    error(e instanceof Error ? e.message : 'Unable to reach Focus. Reload this page.');
    return false;
  } finally {
    busy = false;
    if (pending !== undefined) {
      const missed = !sameState(pending, state);
      pending = undefined;
      if (missed) void send({ type: 'read' });
    }
  }
}

el('reloadFocus').onclick = async () => {
  try {
    await chrome.storage.local.set({ reopenAfterUpdate: Date.now() + 60_000 });
    // Guards from before API 12 go on in their tabs after a reload, covering pages and pausing
    // videos. Tell them to let go first. The new version covers those tabs again.
    if ((workerAPI ?? 0) < 12)
      await chrome.storage.session.set({ guard: { sites: [], until: 0, lesson: '' } });
    chrome.runtime.reload();
  } catch {
    error('Open chrome://extensions and click Reload on Focus for Mac.');
  }
};

function clock(seconds: number) {
  if (!Number.isFinite(seconds)) return '--:--';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const rest = pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
  return hours ? hours + ':' + rest : rest;
}

function tick() {
  if (!state || !el('upgrade').hidden) return;
  const session = state.session;
  const now = Date.now();
  // Keep the projected end time accurate even if the page was left open.
  if (displayedMinute !== Math.floor(now / 60000)) {
    render();
    return;
  }
  const seconds = session
    ? Math.max(0, Math.ceil((session.ends - (session.pausedAt || now)) / 1000))
    : validLength(minutes)
      ? minutes * 60
      : NaN;
  text('clock', clock(seconds));
  el('dial').classList.toggle('long', seconds >= 3600);
  text('clockLabel', session?.pausedAt ? 'On a break' : session ? 'Remaining' : 'Duration');
  const progress = session
    ? Math.max(0, Math.min(1, 1 - (seconds * 1000) / (session.ends - session.started)))
    : 0;
  el('dial').style.setProperty('--progress', progress * 100 + '%');
  // A session that just ran out ends in the worker.
  if (state.until && (state.until <= now || (session && seconds === 0))) void send({ type: 'read' });
}

function render() {
  const { until, session, schedule } = state;
  const task = currentTask(state);
  const now = Date.now();
  const link = studyLink(state, now);
  displayedMinute = Math.floor(now / 60000);
  if (state.minutes !== savedMinutes) initLength();
  const locked = until > now;
  const paused = !!session?.pausedAt;
  const valid = validLength(minutes);
  // Protection can outlast its committed end while blocks run back to back.
  const end = protectedUntil(state, now);
  const next = nextBlock(state, now);
  // Finished or removed tasks mean the list was used before.
  const used = state.completed > 0 || state.history.length > 0;
  document.querySelector('main')!.hidden = false;
  document.body.classList.toggle('locked', locked);
  text('status', statusText(state, now));
  visible('later', !locked);
  text('later', nextOnce(state, now) >= 0 ? 'Change' : next ? 'Turn on sooner' : 'Turn on later');
  // The notice explains this protection only, not a later one, and goes once a task opens the site.
  const opened =
    arrived === '#studio'
      ? permittedStudio(state) || permittedYouTube(state)
      : arrived === '#youtube' && permittedYouTube(state);
  if (!locked || opened) arrived = '';
  visible('blockedNotice', !!arrived);
  text('blockedText', blockedText(end));
  text(
    'label',
    paused
      ? 'On a break'
      : session
        ? 'In progress'
        : task
          ? 'Current task'
          : used
            ? 'No tasks left'
            : 'No tasks yet',
  );
  text('title', task?.title ?? (session ? 'What’s next?' : 'Ready for a new task?'));
  text(
    'note',
    task
      ? task.note ||
          (opensYouTube(state)
            ? 'YouTube opens while the timer runs.'
            : offersStudio(state.bans) && isStudio(task.url)
              ? 'YouTube Studio opens while the timer runs.'
              : 'Pick one small step to get started.')
      : session
        ? 'Add a task below to keep going.' + (paused ? '' : ' Your timer keeps running.')
        : used
          ? 'Add a task below to keep going.'
          : 'Add one or more tasks below to get started.',
  );
  void coverage();
  if (dialog('settings').open) void menuStatus();
  hours.refresh();
  text(
    'start',
    paused
      ? 'Resume →'
      : !task
        ? 'Add a task'
        : !session
          ? 'Start ' + (valid ? formatLength(minutes) : 'session') + ' →'
          : link
            ? 'Return to task →'
            : 'Mark done ✓',
  );
  el<HTMLButtonElement>('start').disabled = !!task && !session && !valid;
  // What the session, or pressing Start, means for the ban list.
  text('promise', promiseText(state, minutes, now));
  const spent = task ? timeSpent(state, task, now) : 0;
  text('spent', formatSpent(spent) + ' studied');
  visible('spent', spent > 0);
  text('videoLabel', lesson(state) ? 'Study tutorial' : 'Add tutorial');
  text('complete', state.completed + (state.completed === 1 ? ' task done' : ' tasks done'));
  text(
    'summary',
    next
      ? 'Next block · ' + startLabel(next.start, now, wholeDays(next))
      : end === Infinity
        ? 'Your blocks keep protection on'
        : schedule.some((block) => block.on)
          ? end
            ? 'No blocks once protection ends'
            : 'No blocks coming up'
          : 'Automatic protection is off',
  );
  text(
    'addHint',
    'Put a link after a title to attach it.' +
      (youTubeBanned(state.bans)
        ? ' A YouTube video becomes its tutorial' +
          (offersStudio(state.bans) ? ', and studio.youtube.com opens YouTube Studio.' : '.')
        : '') +
      ' Shift-Return starts a new line.',
  );
  visible('edit', !!task);
  visible('durations', !!task && !session);
  visible('customTime', !!task && !session && custom);
  visible('active', !!session);
  visible('break', !!session && !paused);
  visible('dial', !!task || !!session);
  visible('done', !!task && (!session || paused || !!link));
  // A link to a banned site would only open the blocked page.
  visible('resource', !!task?.url && !session && !(locked && bannedLink(task.url, state.bans)));
  visible('video', !!task);
  for (const b of presets)
    b.setAttribute('aria-pressed', String(!custom && minutes === Number(b.dataset.time)));
  el('custom').setAttribute('aria-pressed', String(custom));
  renderTasks();
  if (dialog('notes').open) youTubeHelp();
  if (dialog('videos').open) renderLesson();
  if (dialog('history').open) renderHistory();
  tick();
}

// Why the site that sent its tab here is blocked, or how the current task opens it.
function blockedText(end: number) {
  if (arrived !== '#blocked' && opensYouTube(state)) return 'YouTube opens while this task’s timer runs.';
  if (arrived === '#studio') return studioHelp();
  return (
    'That site is on your ban list. ' +
    (end === Infinity
      ? 'Your blocks keep it blocked with no end set.'
      : 'It stays blocked until ' + time(end) + '.')
  );
}
// How to open YouTube Studio when it was blocked.
function studioHelp() {
  const linked = isStudio(currentTask(state)?.url ?? '');
  const other = state.tasks.find((task) => isStudio(task.url));
  return (
    'YouTube Studio opens while ' +
    (linked
      ? 'this task’s timer runs.'
      : 'the timer runs on a task that links to it' +
        (other
          ? ', such as “' + other.title + '”.'
          : '. Put studio.youtube.com after a task’s title to link it.'))
  );
}

// Offer the most recent session length again, including a custom one.
function initLength() {
  savedMinutes = state.minutes;
  minutes = state.minutes;
  custom = ![...presets].some((b) => Number(b.dataset.time) === minutes);
  if (custom) fillCustom(minutes);
}
function fillCustom(value: number) {
  input('customHours').value = String(Math.floor(value / 60));
  input('customMinutes').value = String(value % 60);
}
function readCustom() {
  return Math.round(Number(input('customHours').value || 0) * 60 + Number(input('customMinutes').value || 0));
}
for (const b of presets)
  b.onclick = () => {
    minutes = Number(b.dataset.time);
    custom = false;
    render();
  };
el('custom').onclick = () => {
  if (!input('customHours').value && !input('customMinutes').value)
    fillCustom(validLength(minutes) ? minutes : 60);
  custom = true;
  minutes = readCustom();
  render();
  input('customHours').select();
};
el('customTime').oninput = () => {
  minutes = readCustom();
  render();
};
for (const b of document.querySelectorAll<HTMLButtonElement>('dialog .close'))
  b.onclick = () => b.closest('dialog')!.close();
el('dismissBlocked').onclick = () => {
  arrived = '';
  history.replaceState(null, '', location.pathname);
  render();
  focusMain();
};
// An error shown in a dialog should not still be there when it opens again.
for (const d of document.querySelectorAll('dialog'))
  d.addEventListener('close', () => {
    if (d.contains(el('error'))) visible('error', false);
  });

function openCurrent() {
  const url = studyLink(state, Date.now());
  if (url) void openResource(url, state);
}
el('start').onclick = async (event) => {
  // The second click of a double click would otherwise finish the next task too.
  if (event.detail > 1) return;
  const task = currentTask(state);
  if (state.session?.pausedAt) {
    if (await send({ type: 'resume' })) openCurrent();
    return;
  }
  if (!task) return newTasks.focus();
  if (state.session) return studyLink(state, Date.now()) ? openCurrent() : void send({ type: 'done' });
  if (await send({ type: 'start', minutes })) openCurrent();
};
el('resource').onclick = openCurrent;
el('break').onclick = () => send({ type: 'pause' });
el('stop').onclick = () => send({ type: 'stop' });
el('done').onclick = (event) => {
  if (event.detail <= 1) void send({ type: 'done' });
};
el('edit').onclick = () => {
  const task = currentTask(state);
  if (!task) return;
  editing = task.id;
  input('taskTitle').value = task.title;
  input('next').value = task.note;
  input('taskLink').value = task.url;
  input('youTube').checked = !!task.youTube;
  linkHelp();
  youTubeHelp();
  dialog('notes').showModal();
};
// What opening all of YouTube means, or when that can be turned on. Like the ban list, it can't
// be loosened during protection.
function youTubeHelp() {
  const saved = !!state.tasks.find((task) => task.id === editing)?.youTube;
  const end = protectedUntil(state, Date.now());
  const box = input('youTube');
  visible('youTubeOption', youTubeBanned(state.bans));
  box.disabled = !!end && !saved;
  text(
    'youTubeHelp',
    !end || box.checked
      ? 'Nothing on YouTube is blocked then, including Shorts and recommendations.'
      : 'You can turn this on ' +
          (saved ? 'again ' : '') +
          (end === Infinity ? 'once protection ends.' : 'after ' + time(end) + '.'),
  );
}
input('youTube').onchange = youTubeHelp;
// One click links a task to YouTube Studio, which a YouTube ban otherwise blocks.
function linkHelp() {
  visible('studioLink', offersStudio(state.bans) && !isStudio(input('taskLink').value));
}
input('taskLink').oninput = linkHelp;
input('taskLink').onchange = () => {
  // An address typed without https:// is still a link.
  const typed = input('taskLink').value.trim();
  if (/^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(typed)) input('taskLink').value = 'https://' + typed;
  linkHelp();
};
el('studioLink').onclick = () => {
  input('taskLink').value = studioURL;
  linkHelp();
  el('update').querySelector<HTMLElement>('.primary')!.focus();
};
el('update').onsubmit = async (event) => {
  event.preventDefault();
  const changes = {
    id: editing,
    title: input('taskTitle').value,
    note: input('next').value,
    url: input('taskLink').value,
    youTube: youTubeBanned(state.bans) ? input('youTube').checked : undefined,
  };
  if (await send({ type: 'edit', ...changes })) dialog('notes').close();
};

function renderTasks() {
  const { tasks } = state;
  text('count', String(tasks.length));
  text(
    'taskHint',
    !tasks.length
      ? ''
      : state.session?.pausedAt
        ? 'Switch anytime. Your break keeps the timer paused.'
        : state.session
          ? 'Switch anytime. Your timer keeps running.'
          : 'Choose any task to work on.',
  );
  const now = Date.now();
  const times = tasks.map((task) => {
    const spent = timeSpent(state, task, now);
    return spent ? formatSpent(spent) : '';
  });
  const banned = youTubeBanned(state.bans);
  const key = JSON.stringify([tasks, state.current, times, banned]);
  if (key === listKey) return;
  listKey = key;
  const list = el('list');
  // Rebuilding the rows would otherwise drop keyboard focus.
  const active = document.activeElement as HTMLElement | null;
  const focused = active && list.contains(active) ? active.dataset.key : undefined;
  const index = [...list.children].findIndex((row) => active && row.contains(active));
  list.replaceChildren(
    ...tasks.map((task, i) => {
      const row = document.createElement('li');
      row.className = 'task';
      const pick = document.createElement('button');
      pick.className = 'pick';
      pick.dataset.key = 'pick:' + task.id;
      pick.setAttribute('aria-current', String(task.id === state.current));
      const name = document.createElement('span');
      name.textContent = task.title;
      pick.append(name);
      if (times[i]) {
        const time = document.createElement('span');
        time.className = 'spent';
        time.textContent = times[i];
        pick.append(time);
      }
      const detail = [banned && task.youTube ? 'Opens YouTube' : '', task.note].filter(Boolean).join(' · ');
      if (detail) {
        const note = document.createElement('small');
        note.textContent = detail;
        pick.append(note);
      }
      pick.onclick = () => {
        if (task.id !== state.current) void send({ type: 'select', id: task.id });
      };
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.dataset.key = 'remove:' + task.id;
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + task.title);
      remove.onclick = () => {
        if (confirm('Remove “' + task.title + '” from your tasks?'))
          void send({ type: 'delete', id: task.id });
      };
      row.append(pick, remove);
      return row;
    }),
  );
  if (focused) {
    const picks = list.querySelectorAll<HTMLElement>('.pick');
    const same = list.querySelector<HTMLElement>('[data-key="' + CSS.escape(focused) + '"]');
    (same ?? picks[Math.min(index, picks.length - 1)] ?? newTasks).focus();
  }
}

// Finished tasks, newest first, with the time spent on each.
function day(when: number) {
  const date = new Date(when);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === new Date().toDateString()) return 'today';
  if (date.toDateString() === yesterday.toDateString()) return 'yesterday';
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return 'on ' + date.toLocaleDateString([], { year, month: 'short', day: 'numeric' });
}
function renderHistory() {
  const { history, completed } = state;
  text('studied', formatSpent(totalStudied(state, Date.now())));
  text('finished', String(completed));
  text('finishedLabel', completed === 1 ? 'task done' : 'tasks done');
  visible('pastEmpty', !history.length);
  el<HTMLButtonElement>('clearHistory').disabled = !history.length && !completed;
  const key = JSON.stringify(history);
  if (key === el('past').dataset.key) return;
  el('past').dataset.key = key;
  el('past').replaceChildren(
    ...[...history].reverse().map((item) => {
      const row = document.createElement('li');
      const title = document.createElement('span');
      title.textContent = item.title;
      const time = document.createElement('span');
      time.className = 'spent';
      time.textContent = formatSpent(item.spent);
      const status = document.createElement('small');
      status.textContent = (item.done ? 'Done ' : 'Removed ') + day(item.ended);
      row.append(title, time, status);
      return row;
    }),
  );
}
el('showHistory').onclick = () => {
  renderHistory();
  dialog('history').showModal();
};
el('clearHistory').onclick = () => {
  if (
    confirm(
      'Clear your history? This removes finished and removed tasks with their study time, and sets tasks done to 0. Tasks still in your list keep their time.',
    )
  )
    void send({ type: 'clearHistory' });
};

function addLabel() {
  const count = parseTasks(newTasks.value).length;
  text('addTasks', count > 1 ? 'Add ' + count + ' tasks' : 'Add task');
}
newTasks.oninput = addLabel;
newTasks.onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    el<HTMLFormElement>('add').requestSubmit();
  }
};
el<HTMLFormElement>('add').onsubmit = async (event) => {
  event.preventDefault();
  const tasks = parseTasks(newTasks.value);
  if (!tasks.length) return newTasks.focus();
  if (await send({ type: 'add', tasks })) {
    newTasks.value = '';
    addLabel();
    newTasks.focus();
  }
};

// Without a YouTube ban, or for a task that opens all of YouTube, a lesson is just a saved video.
const lessonLimited = () => youTubeBlocked(state) && !opensYouTube(state);
function renderLesson() {
  const video = lesson(state);
  const active = !!state.session && !state.session.pausedAt;
  const limited = lessonLimited();
  const canAdd = !limited || (active && !state.extra && !video);
  const end = protectedUntil(state, Date.now());
  text('videoHeading', video ? 'Study tutorial' : 'Add tutorial');
  text(
    'videoInfo',
    !youTubeBanned(state.bans) || opensYouTube(state)
      ? video
        ? 'This video opens when you start the task. ' +
          (opensYouTube(state)
            ? 'The task opens all of YouTube, so other videos play too.'
            : 'YouTube isn’t on your ban list, so other videos play too.')
        : 'Save a YouTube video for this task. It opens when you start.'
      : !state.until
        ? video
          ? 'This video opens when you start the task. During protection, only this exact video plays.'
          : 'Save a video for this task. During protection, only this exact video plays.'
        : !active
          ? video
            ? 'Start or resume this task to watch its lesson. Other YouTube pages stay blocked.'
            : 'Start this task to choose one extra lesson. Other YouTube pages stay blocked.'
          : video
            ? 'Only this video can play during this task. Recommendations and autoplay stay off.'
            : state.extra
              ? 'You already chose an extra lesson while protection is on. It stays with its original task.'
              : 'Choose one extra lesson. You can’t change it ' +
                (end === Infinity ? 'while your blocks stay on.' : 'until ' + time(end) + '.'),
  );
  visible('watch', !!video && (active || !youTubeBlocked(state)));
  visible('detach', !!video && !limited);
  visible('linkEntry', canAdd);
  input('link').disabled = !canAdd;
  text('saveLink', limited ? 'Use this lesson and open ↗' : video ? 'Replace lesson' : 'Save lesson');
}
el('video').onclick = () => {
  const video = lesson(state);
  // Show the saved video, so replacing it starts from what is there.
  input('link').value = video && !lessonLimited() ? watchURL(video) : '';
  renderLesson();
  dialog('videos').showModal();
};
el('attach').onsubmit = async (event) => {
  event.preventDefault();
  const limited = lessonLimited();
  if (await send({ type: 'video', link: input('link').value })) {
    dialog('videos').close();
    if (limited) void openResource(watchURL(lesson(state)!), state);
  }
};
el('watch').onclick = () => {
  dialog('videos').close();
  void openResource(watchURL(lesson(state)!), state);
};
el('detach').onclick = () => send({ type: 'removeVideo' });

const hours = initHours(() => state, send);
el('later').onclick = () => hours.later();
el('hours').onclick = async () => {
  const incognito = await chrome.extension.isAllowedIncognitoAccess();
  text(
    'profiles',
    'This Chrome profile only. Incognito access is ' +
      (incognito ? 'enabled.' : 'off. Enable it in Chrome’s extension details if needed.') +
      ' Other profiles and browsers have separate settings.',
  );
  await menuStatus();
  hours.open();
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.state) return;
  if (busy) pending = changes.state.newValue ?? null;
  else void send({ type: 'read' });
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void send({ type: 'read' });
});
initBanList(() => state, send, error);
async function coverage() {
  const { menu, macVersion, guardStatus } = await chrome.storage.session.get([
    'menu',
    'macVersion',
    'guardStatus',
  ]);
  if (!state) return;
  const appCount = state.bans.apps.length;
  const linked = menu === 'connected' && Number(macVersion) >= 2;
  text(
    'coverage',
    state.bans.sites.length +
      ' sites · ' +
      (!appCount
        ? 'No app bans'
        : linked && guardStatus === true
          ? appCount + ' app groups'
          : linked
            ? 'App protection unavailable'
            : 'Mac app not connected'),
  );
}
void send({ type: 'read' });
setInterval(tick, 1000);

async function menuStatus() {
  const { menu, guardStatus, guardReason } = await chrome.storage.session.get([
    'menu',
    'guardStatus',
    'guardReason',
  ]);
  // A companion that can't protect apps can be replaced at any time.
  const broken = menu === 'connected' && guardStatus === false;
  const end = state ? protectedUntil(state, Date.now()) : 0;
  text(
    'menu',
    broken
      ? 'Reconnect Mac'
      : menu === 'connected'
        ? 'Disconnect Mac'
        : menu === 'connecting'
          ? 'Connecting…'
          : 'Connect menu bar',
  );
  text(
    'menuHelp',
    broken
      ? (guardReason || 'App protection isn’t running.') + ' Update Focus.app if needed, then reconnect.'
      : menu === 'connected'
        ? end
          ? 'App protection stays on ' + lasting(end) + '. You can disconnect after that.'
          : 'Connected. Disconnecting stops future app protection.'
        : menu === 'unavailable'
          ? 'Open Focus.app and prepare the extension, then try again.'
          : 'Connect Focus.app to hide banned apps during protected hours, even after quitting Chrome.',
  );
  el<HTMLButtonElement>('menu').disabled =
    menu === 'connecting' || (menu === 'connected' && !broken && !!state?.until);
}
el('menu').onclick = async () => {
  const { menu, guardStatus } = await chrome.storage.session.get(['menu', 'guardStatus']);
  const type = menu !== 'connected' ? 'connectMenu' : guardStatus === false ? 'reconnectMenu' : 'hideMenu';
  await chrome.runtime.sendMessage({ type });
  await menuStatus();
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (
    area === 'session' &&
    (changes.menu || changes.macVersion || changes.guardStatus || changes.guardReason)
  ) {
    void menuStatus();
    void coverage();
  }
});
