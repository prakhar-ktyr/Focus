import { appIDs, youTubeApp } from './bans.js';
import { currentTask, endOfLock, permittedYouTube, studyLink, type Action, type State } from './policy.js';
import { continuesUntil, upcoming } from './schedule.js';
import { promiseText, statusText } from './words.js';

let port: chrome.runtime.Port | undefined;
let ready = false;
let version = 0;
let last = '';
// Names this Chrome profile to Focus.app, which protects apps for one profile at a time.
let profile = '';
// The end of a run of blocks with no end: the latest time a date can hold.
export const NO_END = 8.64e15;
type Options = {
  dispatch: (action: Action) => Promise<State>;
  dashboard: () => Promise<unknown>;
  openResource: (url: string, state: State) => Promise<void>;
};

// The helper blocks apps in these windows while Chrome is closed. Blocks that run
// back to back can carry the last one past these weeks, so it keeps its real end.
export function helperWindows(state: State, now: number) {
  const windows = upcoming(state.schedule, now);
  const final = windows.at(-1);
  const end = final ? continuesUntil(state.schedule, final.end) : 0;
  if (final && end) final.end = end === Infinity ? NO_END : end;
  return windows;
}

export function notifyMenu(state: State) {
  if (!port || !ready) return;
  const now = Date.now();
  const task = currentTask(state);
  const snapshot = {
    apps: appIDs(state.bans),
    // Apps the current task opens. The helper hides them again when the timer ends, even if
    // Chrome has quit by then. Companions built before this keep them hidden.
    opened: permittedYouTube(state) ? { apps: [youTubeApp], until: state.session!.ends } : undefined,
    // Companions from Focus 0.4 and earlier need weekday and weekend hours instead,
    // so they report app protection as unavailable until Focus.app is updated.
    windows: helperWindows(state, now),
    title: task?.title ?? '',
    note: task?.note ?? '',
    until: state.until,
    session: state.session,
    // Companions built before session lengths only offer ten minutes.
    proposedEnd: endOfLock(state, now, now + 600000),
    minutes: state.minutes,
    plannedEnd: endOfLock(state, now, now + state.minutes * 60000),
    // The menu bar shows what the dashboard says. Relative days such as
    // "tomorrow" change at midnight. The worker's minute alarm then sends them.
    status: statusText(state, now),
    promise: promiseText(state, state.minutes, now),
    profile,
  };
  const next = JSON.stringify({
    ...snapshot,
    proposedEnd: Math.floor(snapshot.proposedEnd / 60000),
    plannedEnd: Math.floor(snapshot.plannedEnd / 60000),
  });
  if (next !== last) {
    port.postMessage(snapshot);
    last = next;
  }
}

// Companions from Focus 0.5 on speak version 2 or later.
export function pickApp() {
  if (!ready || !port || version < 2) return false;
  port.postMessage({ type: 'pick' });
  return true;
}
export async function hideMenu(state: State) {
  if (state.until) return;
  if (ready && port && version >= 2) port.postMessage({ type: 'disconnect' });
  else await disconnect();
}
async function disconnect() {
  await chrome.storage.local.set({ useMenu: false });
  port?.disconnect();
  port = undefined;
  ready = false;
  await chrome.storage.session.set({ menu: 'off', macVersion: 0, guardStatus: false, guardReason: '' });
}

// Start a new companion, such as an updated Focus.app, without changing app protection.
export async function reconnectMenu(options: Options) {
  port?.disconnect();
  port = undefined;
  ready = false;
  await connectMenu(options);
}

export async function connectMenu({ dispatch, dashboard, openResource }: Options) {
  if (port) return;
  last = '';
  if (!profile) {
    const stored = (await chrome.storage.local.get('profile')).profile;
    profile = typeof stored === 'string' && stored ? stored : crypto.randomUUID();
    if (profile !== stored) await chrome.storage.local.set({ profile });
  }
  await chrome.storage.session.set({ menu: 'connecting' });
  const connection = chrome.runtime.connectNative('com.prakharktyr.focus');
  port = connection;
  connection.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (connection !== port) return;
    port = undefined;
    ready = false;
    void chrome.storage.session.set({ menu: 'unavailable', menuFailure: reason || 'Connection lost' });
  });
  connection.onMessage.addListener(async (message) => {
    const type = message.type;
    if (connection !== port) return;
    switch (type) {
      case 'ready':
        version = message.version ?? 1;
        ready = true;
        await dispatch({ type: 'read' });
        break;
      case 'synced':
        await chrome.storage.local.set({ useMenu: true });
        await chrome.storage.session.set({
          menu: 'connected',
          macVersion: version,
          guardStatus: message.guard === true,
          // Why app protection is unavailable, from companions that say.
          guardReason: typeof message.reason === 'string' ? message.reason.slice(0, 200) : '',
        });
        break;
      case 'hide':
        await hideMenu(await dispatch({ type: 'read' }));
        break;
      case 'disconnected':
        await disconnect();
        break;
      case 'picked':
        await chrome.storage.session.set({
          pickedApp: { id: message.id, name: message.name, at: Date.now() },
        });
        break;
      case 'dashboard':
        await dashboard();
        break;
      case 'pause':
      case 'resume':
      case 'stop':
      case 'start': {
        // Only a companion that shows the length sends one.
        const minutes = Number.isInteger(message.minutes) ? message.minutes : 10;
        const state = await dispatch(type === 'start' ? { type, minutes } : { type }).catch(() => undefined);
        // A start that failed, such as one already running, opens nothing.
        const url = state ? studyLink(state, Date.now()) : '';
        if ((type === 'start' || type === 'resume') && state && url) await openResource(url, state);
        if (!state) await dispatch({ type: 'read' });
        break;
      }
    }
  });
}
