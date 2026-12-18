import { appIDs } from './bans.js';
import { currentTask, endOfLock, studyLink, type Action, type State } from './policy.js';
import { upcoming } from './schedule.js';

let port: chrome.runtime.Port | undefined;
let ready = false;
let version = 0;
let last = '';
type Options = {
  dispatch: (action: Action) => Promise<State>;
  dashboard: () => Promise<unknown>;
  openResource: (url: string) => Promise<void>;
};

export function notifyMenu(state: State) {
  if (!port || !ready) return;
  const now = Date.now();
  const task = currentTask(state);
  const snapshot = {
    apps: appIDs(state.bans),
    // The helper blocks apps in these windows while Chrome is closed. Companions
    // from Focus 0.4 and earlier need weekday and weekend hours instead, so they
    // report app protection as unavailable until Focus.app is updated.
    windows: upcoming(state.schedule, now),
    title: task?.title ?? '',
    note: task?.note ?? '',
    until: state.until,
    session: state.session,
    // Companions built before session lengths only offer ten minutes.
    proposedEnd: endOfLock(state, now, now + 600000),
    minutes: state.minutes,
    plannedEnd: endOfLock(state, now, now + state.minutes * 60000),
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

export function pickApp() {
  if (!ready || !port || version !== 2) return false;
  port.postMessage({ type: 'pick' });
  return true;
}
export async function hideMenu(state: State) {
  if (state.until) return;
  if (ready && port && version === 2) port.postMessage({ type: 'disconnect' });
  else await disconnect();
}
async function disconnect() {
  await chrome.storage.local.set({ useMenu: false });
  port?.disconnect();
  port = undefined;
  ready = false;
  await chrome.storage.session.set({ menu: 'off', macVersion: 0, guardStatus: false });
}

export async function connectMenu({ dispatch, dashboard, openResource }: Options) {
  if (port) return;
  last = '';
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
        const state = await dispatch(type === 'start' ? { type, minutes } : { type }).catch(() =>
          dispatch({ type: 'read' }),
        );
        const url = studyLink(state);
        if ((type === 'start' || type === 'resume') && url) await openResource(url);
        break;
      }
    }
  });
}
