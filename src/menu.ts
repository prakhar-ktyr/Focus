import { endOfLock, type Action, type State } from './policy.js';

let port: chrome.runtime.Port | undefined;
let ready = false;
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

export async function hideMenu() {
  await chrome.storage.local.set({ useMenu: false });
  port?.disconnect();
  port = undefined;
  ready = false;
  await chrome.storage.session.set({ menu: 'off' });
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
  connection.onMessage.addListener(async ({ type }) => {
    if (connection !== port) return;
    switch (type) {
      case 'ready':
        ready = true;
        await dispatch({ type: 'read' });
        break;
      case 'synced':
        await chrome.storage.local.set({ useMenu: true });
        await chrome.storage.session.set({ menu: 'connected' });
        break;
      case 'hide':
        await hideMenu();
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
