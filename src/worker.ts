import { domains, matches, optionalDomains } from './bans.js';
import { pickApp, notifyMenu, connectMenu, hideMenu } from './menu.js';
import { openResource } from './resource.js';
import {
  API,
  initial,
  nextStart,
  permittedVideo,
  sameState,
  update,
  watchURL,
  type Action,
  type State,
  type StoredState,
} from './policy.js';

const dnr = chrome.declarativeNetRequest;
const base = chrome.runtime.getURL('index.html');
const read = { type: 'read' } as const;

function rules(state: State): chrome.declarativeNetRequest.Rule[] {
  const sites = domains(state.bans);
  if (!state.until || !sites.length) return [];
  const type = dnr.RuleActionType;
  const resource = dnr.ResourceType;
  const result: chrome.declarativeNetRequest.Rule[] = [
    {
      id: 1,
      priority: 1,
      condition: { requestDomains: sites, resourceTypes: [resource.MAIN_FRAME] },
      action: { type: type.REDIRECT, redirect: { extensionPath: '/blocked.html' } },
    },
    {
      id: 2,
      priority: 1,
      condition: { requestDomains: sites, resourceTypes: [resource.SUB_FRAME] },
      action: { type: type.BLOCK },
    },
  ];
  const video = permittedVideo(state);
  if (video)
    result.push({
      id: 3,
      priority: 2,
      action: { type: type.ALLOW },
      condition: {
        regexFilter: '^https://www[.]youtube[.]com/watch[?]v=' + video + '$',
        isUrlFilterCaseSensitive: true,
        resourceTypes: [resource.MAIN_FRAME],
      },
    });
  return result;
}

function guardState(state: State) {
  const video = permittedVideo(state);
  return {
    sites: domains(state.bans),
    until: state.until,
    lesson: video ? watchURL(video) : '',
    ends: state.session?.ends,
  };
}

const dynamicID = 'focus-custom-sites';
let priorSites: string | undefined;

async function registerSites(state: State) {
  const sites = domains(state.bans);
  const key = JSON.stringify(sites);
  if (priorSites === key) return;
  const extra = matches(optionalDomains(state.bans));
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [dynamicID] });
  if (extra.length) {
    const spec: chrome.scripting.RegisteredContentScript = {
      id: dynamicID,
      js: ['guard.js'],
      matches: extra,
      runAt: 'document_start',
      allFrames: true,
    };
    if (registered.length) await chrome.scripting.updateContentScripts([spec]);
    else await chrome.scripting.registerContentScripts([spec]);
  } else if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: [dynamicID] });
  priorSites = key;
  if (!sites.length) return;
  // Attach to tabs opened before the extension or a custom domain was added.
  const tabs = await chrome.tabs.query({ url: matches(sites) });
  for (const tab of tabs)
    if (tab.id !== undefined) {
      void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['guard.js'] }).catch(() => {});
    }
}

let lastGuard = '';
let nextAlarm: number | undefined;

async function enforce(state: State, now: number) {
  const guard = guardState(state);
  const key = JSON.stringify(guard);
  if (key !== lastGuard) {
    await dnr.updateDynamicRules({ removeRuleIds: [1, 2, 3], addRules: rules(state) });
    await chrome.action.setBadgeText({ text: state.until ? 'ON' : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#17624b' });
    await chrome.storage.session.set({ guard });
    lastGuard = key;
  }
  const boundary = [state.until, state.session?.ends, nextStart(state.schedule, now)]
    .filter((n): n is number => !!n && n > now)
    .sort((a, b) => a - b)[0];
  if (boundary !== nextAlarm) {
    if (boundary) await chrome.alarms.create('boundary', { when: boundary });
    else await chrome.alarms.clear('boundary');
    nextAlarm = boundary;
  }
}

// Serialise all UI actions, tab checks and wake events, including the disk write.
let queue: Promise<unknown> = Promise.resolve();
function dispatch(action: Action): Promise<State> {
  const run = queue.then(async () => {
    const { state: saved } = await chrome.storage.local.get('state');
    const now = Date.now();
    const state = update((saved as StoredState | undefined) ?? initial(), action, now);
    if (action.type === 'bans') {
      const origins = matches(optionalDomains(state.bans));
      if (origins.length && !(await chrome.permissions.contains({ origins })))
        throw Error('Grant access to each selected website to save the list.');
    }
    await registerSites(state);
    if (!sameState(saved, state)) await chrome.storage.local.set({ state });
    await enforce(state, now);
    notifyMenu(state);
    return state;
  });
  queue = run.catch(() => {});
  return run;
}

async function dashboard() {
  const tabs = await chrome.tabs.query({ url: base + '*' }).catch(() => []);
  // A blocked site's tab has become a dashboard too. Prefer a plain one.
  const existing = tabs.find((t) => t.url === base) ?? tabs.find((t) => t.id !== undefined);
  if (!existing) return chrome.tabs.create({ url: base });
  await chrome.tabs.update(existing.id!, { active: true });
  await chrome.windows.update(existing.windowId, { focused: true });
}

chrome.action.onClicked.addListener(() => void dashboard());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const { reopenAfterUpdate } = await chrome.storage.local.get('reopenAfterUpdate');
  if (reopenAfterUpdate) await chrome.storage.local.remove('reopenAfterUpdate');
  if (reason === 'install' || (typeof reopenAfterUpdate === 'number' && reopenAfterUpdate > Date.now())) {
    await dashboard();
  }
});
chrome.alarms.onAlarm.addListener(() => void dispatch(read));
chrome.runtime.onStartup.addListener(() => void dispatch(read));
chrome.runtime.onMessage.addListener(
  (
    action: Action | { type: 'guard' | 'dashboard' | 'connectMenu' | 'hideMenu' | 'pickApp' },
    sender,
    reply,
  ) => {
    if (sender.id !== chrome.runtime.id) return;
    if (action.type === 'guard') {
      dispatch(read)
        .then((s) => reply(guardState(s)))
        .catch(() => reply(null));
    } else if (action.type === 'dashboard') {
      void dashboard();
      return;
    } else if (sender.url?.split('#')[0] === base) {
      if (action.type === 'pickApp') {
        reply(pickApp());
        return;
      }
      if (action.type === 'connectMenu' || action.type === 'hideMenu') {
        const operation =
          action.type === 'connectMenu'
            ? connectMenu({ dispatch, dashboard, openResource })
            : dispatch(read).then(hideMenu);
        operation.then(() => reply(true)).catch(() => reply(false));
        return true;
      }
      dispatch(action as Action)
        .then((state) => reply({ state, api: API }))
        .catch((error) => reply({ error: error.message }));
    } else return;
    return true;
  },
);

async function boot() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' });
  if (!(await chrome.alarms.get('reconcile')))
    await chrome.alarms.create('reconcile', { periodInMinutes: 1 });
  await dispatch(read);
  const { useMenu } = await chrome.storage.local.get('useMenu');
  if (useMenu) await connectMenu({ dispatch, dashboard, openResource });
}
void boot();
