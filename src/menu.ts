import { appIDs } from './bans.js';
import { endOfLock, type Action, type State } from './policy.js';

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
  const snapshot = {
    apps: appIDs(state.bans),
    schedule: state.schedule,
    title: state.tasks[0]?.title ?? '',
    note: state.tasks[0]?.note ?? '',
    until: state.until,
    session: state.session,
    proposedEnd: endOfLock(state, now, now + 600000),
  };
  const next = JSON.stringify({ ...snapshot, proposedEnd: Math.floor(snapshot.proposedEnd / 60000) });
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
        const state = await dispatch(type === 'start' ? { type, minutes: 10 } : { type }).catch(() =>
          dispatch({ type: 'read' }),
        );
        if ((type === 'start' || type === 'resume') && state.tasks[0]?.url)
          await openResource(state.tasks[0].url);
        break;
      }
    }
  });
}
