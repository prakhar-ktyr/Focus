import { startLabel, untilLabel as time } from './format.js';
import { initHours } from './hours.js';
import { initBanList } from './list.js';
import { openResource } from './resource.js';
import {
  API,
  currentTask,
  endOfLock,
  formatLength,
  formatSpent,
  lesson,
  nextStart,
  parseTasks,
  sameState,
  studyLink,
  timeSpent,
  totalStudied,
  validLength,
  watchURL,
  type Action,
  type State,
} from './policy.js';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const dialog = (id: string) => el<HTMLDialogElement>(id);
const visible = (id: string, show: boolean) => (el(id).hidden = !show);
const text = (id: string, value: string) => (el(id).textContent = value);
// The dialog on top, when one dialog opens another.
const topDialog = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
// A blocked website sends its tab here.
let arrivedBlocked = location.hash === '#blocked';
const presets = document.querySelectorAll<HTMLButtonElement>('[data-time]');
const newTasks = el<HTMLTextAreaElement>('newTasks');
let state: State;
// The selected session length. NaN while the custom length is incomplete.
let minutes = 10;
let custom = false;
let lengthReady = false;
let busy = false;
// A change saved while this page waits for a reply, for example from the menu bar.
let pending: unknown;
let displayedMinute = 0;
let listKey = '';
let editing = '';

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
}

async function send(action: Action): Promise<boolean> {
  if (busy || !el('upgrade').hidden) return false;
  busy = true;
  if (action.type !== 'read') visible('error', false);
  try {
    const result = await chrome.runtime.sendMessage(action);
    if (!result?.state) throw Error(result?.error || 'Focus could not apply this change.');
    // Unpacked files can change while Chrome is still running the previous
    // service worker. Only a current worker understands these tasks and bans.
    if (result.api !== API) {
      for (const open of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) open.close();
      document.querySelector('nav')!.hidden = true;
      document.querySelector('main')!.hidden = true;
      visible('upgrade', true);
      return false;
    }
    state = result.state;
    document.querySelector('nav')!.hidden = false;
    render();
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
  const link = studyLink(state);
  const now = Date.now();
  displayedMinute = Math.floor(now / 60000);
  if (!lengthReady) initLength();
  const locked = until > now;
  const paused = !!session?.pausedAt;
  const valid = validLength(minutes);
  const end = valid ? endOfLock(state, now, now + minutes * 60000) : 0;
  const next = nextStart(schedule, Math.max(now, until));
  // The time a break keeps for later, in whole minutes.
  const left = session
    ? formatLength(Math.max(1, Math.ceil((session.ends - (session.pausedAt ?? now)) / 60000)))
    : '';
  document.querySelector('main')!.hidden = false;
  document.body.classList.toggle('locked', locked);
  text('status', locked ? 'Protected until ' + time(until) : 'Protection off');
  // The notice explains this protection only, not a later one.
  if (!locked) arrivedBlocked = false;
  visible('blockedNotice', arrivedBlocked);
  text('blockedText', 'That site is on your ban list. It stays blocked until ' + time(until) + '.');
  text('label', paused ? 'On a break' : session ? 'In progress' : task ? 'Current task' : 'No tasks yet');
  text('title', task?.title ?? (session ? 'What’s next?' : 'Ready for a new task?'));
  text(
    'note',
    task
      ? task.note || 'Pick one small step to get started.'
      : session
        ? 'Add a task below to keep going.' + (paused ? '' : ' Your timer keeps running.')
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
  let promise: string;
  if (paused)
    promise = locked
      ? 'Your ban list stays active until ' + time(until) + '. Resume anytime to finish the last ' + left + '.'
      : 'Your ban list is off during this break. Resuming turns it back on for the last ' + left + '.';
  else if (session) promise = 'Your ban list stays active until ' + time(until) + ', including during breaks.';
  else if (!task)
    promise = locked
      ? 'Your ban list is on until ' + time(until) + '.'
      : 'Scheduled protection works even with an empty list.';
  else if (!valid) promise = 'Choose a length from 5 minutes to 8 hours.';
  else if (!locked) promise = 'Starting activates your ban list until ' + time(end) + '. No early unlock.';
  // Protection that is already on can outlast the session, such as an all-day block.
  else if (Math.floor(end / 60000) <= Math.floor(until / 60000))
    promise = 'Protection is already on until ' + time(until) + ', so starting only runs the timer.';
  else promise = 'Starting extends protection to ' + time(end) + '. No early unlock.';
  text('promise', promise);
  const spent = task ? timeSpent(state, task, now) : 0;
  text('spent', formatSpent(spent) + ' studied');
  visible('spent', spent > 0);
  text('videoLabel', lesson(state) ? 'Study tutorial' : 'Add tutorial');
  text('complete', state.completed + (state.completed === 1 ? ' task done' : ' tasks done'));
  text(
    'summary',
    next
      ? 'Next block · ' + startLabel(next)
      : schedule.some((block) => block.on)
        ? 'No blocks coming up'
        : 'Automatic protection is off',
  );
  visible('edit', !!task);
  visible('durations', !!task && !session);
  visible('customTime', !!task && !session && custom);
  visible('active', !!session);
  visible('break', !!session && !paused);
  visible('dial', !!task || !!session);
  visible('done', !!task && (!session || paused || !!link));
  visible('resource', !!task?.url && !session);
  visible('video', !!task);
  for (const b of presets)
    b.setAttribute('aria-pressed', String(!custom && minutes === Number(b.dataset.time)));
  el('custom').setAttribute('aria-pressed', String(custom));
  renderTasks();
  if (dialog('videos').open) renderLesson();
  if (dialog('history').open) renderHistory();
  tick();
}

// Offer the most recent session length again, including a custom one.
function initLength() {
  lengthReady = true;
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
  arrivedBlocked = false;
  history.replaceState(null, '', location.pathname);
  render();
};
// An error shown in a dialog should not still be there when it opens again.
for (const d of document.querySelectorAll('dialog'))
  d.addEventListener('close', () => {
    if (d.contains(el('error'))) visible('error', false);
  });

function openCurrent() {
  const url = studyLink(state);
  if (url) void openResource(url);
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
  if (state.session) return studyLink(state) ? openCurrent() : void send({ type: 'done' });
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
  dialog('notes').showModal();
};
el('update').onsubmit = async (event) => {
  event.preventDefault();
  const changes = {
    id: editing,
    title: input('taskTitle').value,
    note: input('next').value,
    url: input('taskLink').value,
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
  const key = JSON.stringify([tasks, state.current, times]);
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
      if (task.note) {
        const note = document.createElement('small');
        note.textContent = task.note;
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
      'Clear your history? This removes finished tasks and resets tasks done. Tasks in your list keep their study time.',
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

function renderLesson() {
  const video = lesson(state);
  const active = !!state.session && !state.session.pausedAt;
  const canAdd = !state.until || (active && !state.extra && !video);
  text(
    'videoInfo',
    !state.until
      ? 'Save a video for this task. Only the exact lesson opens during protected study.'
      : !active
        ? 'Start or resume this task to watch a lesson. YouTube feeds stay off.'
        : video
          ? 'Only this video can play during this task. Recommendations and autoplay stay off.'
          : state.extra
            ? 'You already chose the extra lesson for this window. It stays with its original task.'
            : 'Choose one extra lesson for this protected window. You cannot change it until ' +
              time(state.until) +
              '.',
  );
  visible('watch', !!video && active);
  visible('detach', !!video && !state.until);
  visible('linkEntry', canAdd);
  input('link').disabled = !canAdd;
  text('saveLink', state.until ? 'Use this lesson and open ↗' : video ? 'Replace lesson' : 'Save lesson');
}
el('video').onclick = () => {
  input('link').value = '';
  renderLesson();
  dialog('videos').showModal();
};
el('attach').onsubmit = async (event) => {
  event.preventDefault();
  if (await send({ type: 'video', link: input('link').value })) {
    dialog('videos').close();
    if (state.until) void openResource(watchURL(lesson(state)!));
  }
};
el('watch').onclick = () => {
  dialog('videos').close();
  void openResource(watchURL(lesson(state)!));
};
el('detach').onclick = () => send({ type: 'removeVideo' });

const hours = initHours(() => state, send);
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
  const connected = menu === 'connected' && macVersion === 2 && guardStatus !== false;
  text(
    'coverage',
    state.bans.sites.length +
      ' sites · ' +
      (!appCount ? 'No app bans' : connected ? appCount + ' app groups' : 'Mac protection offline'),
  );
}
void send({ type: 'read' });
setInterval(tick, 1000);

async function menuStatus() {
  const { menu, guardStatus } = await chrome.storage.session.get(['menu', 'guardStatus']);
  text(
    'menu',
    menu === 'connected' ? 'Disconnect Mac' : menu === 'connecting' ? 'Connecting…' : 'Connect menu bar',
  );
  text(
    'menuHelp',
    menu === 'connected'
      ? guardStatus !== true
        ? 'Mac protection unavailable. Update Focus.app and reconnect.'
        : state.until
          ? 'App protection stays on until this window ends.'
          : 'Connected. Disconnecting stops future app protection.'
      : menu === 'unavailable'
        ? 'Open Focus.app and prepare the extension, then try again.'
        : 'Connect Focus.app to hide banned apps during protected hours, even after quitting Chrome.',
  );
  el<HTMLButtonElement>('menu').disabled = menu === 'connecting' || (menu === 'connected' && !!state?.until);
}
el('menu').onclick = async () => {
  const { menu } = await chrome.storage.session.get('menu');
  await chrome.runtime.sendMessage({ type: menu === 'connected' ? 'hideMenu' : 'connectMenu' });
  await menuStatus();
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && (changes.menu || changes.macVersion || changes.guardStatus)) {
    void menuStatus();
    void coverage();
  }
});
