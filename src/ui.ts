import { initBanList } from './list.js';
import { hasBanLists } from './bans.js';
import { openResource } from './resource.js';
import { endOfLock, lesson, nextStart, watchURL, type Action, type Hours, type State } from './policy.js';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const dialog = (id: string) => el<HTMLDialogElement>(id);
const visible = (id: string, show: boolean) => (el(id).hidden = !show);
const text = (id: string, value: string) => (el(id).textContent = value);
const time = (when: number) => new Date(when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const durationButtons = document.querySelectorAll<HTMLButtonElement>('[data-time]');
let state: State;
let minutes = 10;
let busy = false;
let displayedMinute = 0;

function error(message: string) {
  const target = document.querySelector('dialog[open]') ?? document.body;
  if (target.id === 'banList') target.querySelector('#choices')!.before(el('error'));
  else target.append(el('error'));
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
    // service worker. Only that worker can confirm which bans it enforces.
    if (!hasBanLists(result.state.bans)) {
      document.querySelector<HTMLDialogElement>('dialog[open]')?.close();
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

function tick() {
  if (!state || !el('upgrade').hidden) return;
  const session = state.session;
  const now = Date.now();
  // Keep the projected end time accurate even if the page was left open.
  if (displayedMinute !== Math.floor(now / 60000)) {
    render();
    if (dialog('settings').open) preview();
    return;
  }
  const seconds = session
    ? Math.max(0, Math.ceil((session.ends - (session.pausedAt || now)) / 1000))
    : minutes * 60;
  text('clock', [Math.floor(seconds / 60), seconds % 60].map((x) => String(x).padStart(2, '0')).join(':'));
  text('clockLabel', session?.pausedAt ? 'On a break' : session ? 'Remaining' : 'Minutes');
  const progress = session
    ? Math.max(0, Math.min(1, 1 - (seconds * 1000) / (session.ends - session.started)))
    : 0;
  el('dial').style.setProperty('--progress', progress * 100 + '%');
  if (state.until && (state.until <= now || seconds === 0)) void send({ type: 'read' });
}

function render() {
  const { tasks, until, session, schedule } = state;
  const task = tasks[0];
  const now = Date.now();
  displayedMinute = Math.floor(now / 60000);
  const locked = until > now;
  const paused = !!session?.pausedAt;
  const end = endOfLock(state, now, now + minutes * 60000);
  const next = nextStart(schedule, now);
  document.querySelector('main')!.hidden = false;
  document.body.classList.toggle('locked', locked);
  text('status', locked ? 'Protected until ' + time(until) : 'Protection off');
  text('label', !task ? 'Queue complete' : paused ? 'On a break' : session ? 'In progress' : 'Up next');
  text('title', task?.title ?? 'Ready for a new task?');
  text(
    'note',
    task
      ? task.note || 'Pick one small step to get started.'
      : 'Add a task and its first step to your study queue.',
  );
  text('count', String(tasks.length));
  void coverage();
  if (dialog('settings').open) void menuStatus();
  text(
    'start',
    !task
      ? 'Add a task'
      : !session
        ? 'Start ' + minutes + ' min →'
        : paused
          ? 'Resume →'
          : task.url
            ? 'Return to task →'
            : 'Mark done ✓',
  );
  text(
    'promise',
    !task && !locked
      ? 'Scheduled protection works even with an empty queue.'
      : session || !task
        ? 'Your ban list stays active until ' + time(until) + ', including during breaks.'
        : 'Starting activates your ban list until ' + time(end) + '. No early unlock.',
  );
  text('videoLabel', lesson(state) ? 'Study tutorial' : 'Add tutorial');
  text('complete', state.completed + (state.completed === 1 ? ' task done' : ' tasks done'));
  text(
    'summary',
    next
      ? 'Next window · ' + new Date(next).toLocaleDateString([], { weekday: 'short' }) + ' at ' + time(next)
      : 'Automatic protection is off',
  );
  visible('edit', !!task);
  visible('durations', !!task && !session);
  visible('active', !!session);
  visible('break', !!session && !paused);
  visible('dial', !!task);
  visible('done', !!task && (!session || !!task.url));
  visible('resource', !!task?.url && !session);
  visible('video', !!task);
  for (const b of durationButtons) b.setAttribute('aria-pressed', String(minutes === Number(b.dataset.time)));
  if (dialog('videos').open) renderLesson();
  if (dialog('tasks').open) renderTasks();
  tick();
}

for (const b of durationButtons)
  b.onclick = () => {
    minutes = Number(b.dataset.time);
    render();
  };
for (const b of document.querySelectorAll<HTMLButtonElement>('.close'))
  b.onclick = () => b.closest('dialog')!.close();

el('start').onclick = async () => {
  if (!state.tasks.length) return showTasks();
  if (state.session && !state.session.pausedAt) {
    const task = state.tasks[0];
    if (task.url) return void openResource(task.url);
    return void send({ type: 'done' });
  }
  const ok = await send(state.session ? { type: 'resume' } : { type: 'start', minutes });
  if (ok && state.tasks[0]?.url) await openResource(state.tasks[0].url);
};
el('resource').onclick = () => openResource(state.tasks[0].url);
el('break').onclick = () => send({ type: 'pause' });
el('stop').onclick = () => send({ type: 'stop' });
el('done').onclick = () => send({ type: 'done' });
el('edit').onclick = () => {
  input('next').value = state.tasks[0].note;
  dialog('notes').showModal();
};
el('update').onsubmit = async (event) => {
  event.preventDefault();
  if (await send({ type: 'note', note: input('next').value })) dialog('notes').close();
};

function renderTasks() {
  el('list').replaceChildren();
  state.tasks.forEach((task, index) => {
    const row = document.createElement('div');
    row.className = 'task';
    const select = document.createElement('button');
    select.textContent = task.title;
    select.setAttribute('aria-current', String(index === 0));
    select.onclick = async () => {
      if (!index || (await send({ type: 'select', id: task.id }))) dialog('tasks').close();
    };
    const remove = document.createElement('button');
    remove.textContent = '×';
    remove.className = 'remove';
    remove.setAttribute('aria-label', 'Remove ' + task.title);
    remove.onclick = () => {
      if (confirm('Remove “' + task.title + '” from your queue?')) void send({ type: 'delete', id: task.id });
    };
    row.append(select, remove);
    el('list').append(row);
  });
}
function showTasks() {
  renderTasks();
  dialog('tasks').showModal();
}
el('queue').onclick = showTasks;
el<HTMLFormElement>('add').onsubmit = async (event) => {
  event.preventDefault();
  const form = el<HTMLFormElement>('add');
  const data = new FormData(form);
  if (
    await send({
      type: 'add',
      title: String(data.get('title')),
      note: String(data.get('note')),
      url: String(data.get('url')),
    })
  ) {
    form.reset();
    if (state.tasks.length === 1) dialog('tasks').close();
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

function getHours(key: string): Hours {
  return { enabled: input(key).checked, start: input(key + 'Start').value, end: input(key + 'End').value };
}
function schedule() {
  return { weekdays: getHours('weekdays'), weekends: getHours('weekends') };
}
function preview() {
  const now = Date.now();
  const end = endOfLock({ ...state, schedule: schedule() }, now);
  text(
    'effect',
    end
      ? 'After saving, protection stays on until ' + time(end) + '. You can’t shorten a running block.'
      : 'A protected window cannot be shortened once it begins. Choose start and end times on the same day.',
  );
}
el('hours').onclick = async () => {
  for (const [key, hours] of Object.entries(state.schedule)) {
    input(key).checked = hours.enabled;
    input(key + 'Start').value = hours.start;
    input(key + 'End').value = hours.end;
  }
  preview();
  const incognito = await chrome.extension.isAllowedIncognitoAccess();
  text(
    'profiles',
    'This Chrome profile only. Incognito access is ' +
      (incognito ? 'enabled.' : 'off. Enable it in Chrome’s extension details if needed.') +
      ' Other profiles and browsers have separate settings.',
  );
  await menuStatus();
  dialog('settings').showModal();
};
el('schedule').oninput = preview;
el('schedule').onsubmit = async (event) => {
  event.preventDefault();
  if (await send({ type: 'schedule', schedule: schedule() })) dialog('settings').close();
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.state && !busy) void send({ type: 'read' });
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
