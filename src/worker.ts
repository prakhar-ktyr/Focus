import { domains, isYouTube, matches, optionalDomains } from './bans.js';
import { lasting } from './format.js';
import { pickApp, notifyMenu, connectMenu, hideMenu, reconnectMenu } from './menu.js';
import { focusTabs, openResource, watchResources } from './resource.js';
import {
  API,
  currentTask,
  formatLength,
  initial,
  nextStart,
  offersStudio,
  opensYouTube,
  permittedStudio,
  permittedVideo,
  permittedYouTube,
  protectedUntil,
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
// Signing in to Google, even for Gmail, passes through this address. It only forwards.
const signIn = ['accounts.youtube.com'];
const studio = '^https?://studio[.]youtube[.]com/';

function rules(state: State): chrome.declarativeNetRequest.Rule[] {
  if (!state.until) return [];
  const type = dnr.RuleActionType;
  const resource = dnr.ResourceType;
  const result: chrome.declarativeNetRequest.Rule[] = [];
  const block = (id: number, requestDomains: string[], extensionPath: string) => {
    // Chrome refuses a rule without any domains.
    if (!requestDomains.length) return;
    const condition = { requestDomains, excludedRequestDomains: signIn };
    result.push(
      {
        id,
        priority: 1,
        condition: { ...condition, resourceTypes: [resource.MAIN_FRAME] },
        action: { type: type.REDIRECT, redirect: { extensionPath } },
      },
      {
        id: id + 1,
        priority: 1,
        condition: { ...condition, resourceTypes: [resource.SUB_FRAME] },
        action: { type: type.BLOCK },
      },
    );
  };
  const sites = domains(state.bans);
  const others = sites.filter((site) => !isYouTube(site));
  block(1, others, '/blocked.html');
  // The rest is about YouTube, which the running task can open altogether.
  if (permittedYouTube(state)) return result;
  // Its notice can say that a task opens it.
  block(7, sites.filter(isYouTube), '/blocked.html?youtube');
  const video = permittedVideo(state);
  if (video)
    result.push(
      {
        id: 3,
        priority: 2,
        action: { type: type.ALLOW },
        condition: {
          regexFilter: '^https://www[.]youtube[.]com/watch[?]v=' + video + '$',
          isUrlFilterCaseSensitive: true,
          resourceTypes: [resource.MAIN_FRAME],
        },
      },
      // Links in the lesson's description open through YouTube's redirect page. It
      // only forwards to them, and the ban list still applies where they lead.
      {
        id: 4,
        priority: 2,
        action: { type: type.ALLOW },
        condition: {
          regexFilter: '^https://www[.]youtube[.]com/redirect[?]',
          isUrlFilterCaseSensitive: true,
          resourceTypes: [resource.MAIN_FRAME],
        },
      },
    );
  if (permittedStudio(state))
    result.push(
      // Studio signs in through YouTube's sign-in page. It only forwards, and the ban list
      // still applies where it leads.
      {
        id: 5,
        priority: 2,
        action: { type: type.ALLOW },
        condition: {
          regexFilter: studio + '|^https://www[.]youtube[.]com/signin[?]',
          isUrlFilterCaseSensitive: true,
          resourceTypes: [resource.MAIN_FRAME],
        },
      },
      // Frames inside Studio, such as the preview of a video.
      {
        id: 6,
        priority: 2,
        action: { type: type.ALLOW },
        condition: {
          initiatorDomains: ['studio.youtube.com'],
          requestDomains: ['youtube.com'],
          resourceTypes: [resource.SUB_FRAME],
        },
      },
    );
  else if (offersStudio(state.bans))
    // Its notice says how to open Studio, rather than until when it is blocked.
    result.push({
      id: 5,
      priority: 2,
      action: { type: type.REDIRECT, redirect: { extensionPath: '/blocked.html?studio' } },
      condition: {
        regexFilter: studio,
        isUrlFilterCaseSensitive: true,
        resourceTypes: [resource.MAIN_FRAME],
      },
    });
  return result;
}

function guardState(state: State, now = Date.now()) {
  const video = permittedVideo(state);
  // When protection really ends, which blocks that run back to back can carry
  // past `until`. -1 when they keep it on with no end.
  const lasts = protectedUntil(state, now);
  return {
    sites: domains(state.bans),
    until: state.until,
    lasts: lasts === Infinity ? -1 : lasts,
    lesson: video ? watchURL(video) : '',
    // Whether YouTube Studio may open now. Left out when no task can open it.
    studio: offersStudio(state.bans) ? permittedStudio(state) : undefined,
    // The sites that the current task opens while its timer runs.
    opens: opensYouTube(state) ? domains(state.bans).filter(isYouTube) : undefined,
    // When the running timer ends. A paused one opens nothing.
    ends: state.session?.pausedAt ? undefined : state.session?.ends,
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
  // Attach to tabs opened before Focus was added or reloaded, or before a custom domain was added.
  const tabs = await chrome.tabs.query({ url: matches(sites) });
  for (const { id: tabId } of tabs)
    if (tabId !== undefined)
      void chrome.scripting
        .executeScript({ target: { tabId, allFrames: true }, files: ['guard.js'] })
        .catch(() => {});
}

let lastGuard = '';
let nextAlarm: number | undefined;

async function enforce(state: State, now: number) {
  const guard = guardState(state, now);
  const key = JSON.stringify(guard);
  if (key !== lastGuard) {
    await dnr.updateDynamicRules({ removeRuleIds: [1, 2, 3, 4, 5, 6, 7, 8], addRules: rules(state) });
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

// A session that ran out, not one that was stopped, ends with a notification.
// One that ended long ago, while Chrome was closed, ends quietly.
function finished(before: StoredState | undefined, after: State, now: number) {
  const session = before?.session;
  if (!session || session.pausedAt || after.session || session.ends > now || now - session.ends > 5 * 60000)
    return;
  const task = currentTask(after);
  const minutes = Math.round((session.ends - session.started) / 60000);
  const end = protectedUntil(after, now);
  void chrome.notifications
    .create('session', {
      type: 'basic',
      iconUrl: 'focus.png',
      title: 'Session complete',
      message:
        (task ? task.title + ' · ' : '') +
        formatLength(Math.max(1, minutes)) +
        '. ' +
        (end ? 'Your ban list stays on ' + lasting(end, now) + '.' : 'Your ban list is off.'),
    })
    .catch(() => {});
}
chrome.notifications.onClicked.addListener((id) => {
  void chrome.notifications.clear(id);
  void dashboard();
});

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
    // Only once the ended session is saved, or a failed action would announce it again.
    finished(saved as StoredState | undefined, state, now);
    await enforce(state, now);
    notifyMenu(state);
    return state;
  });
  queue = run.catch(() => {});
  return run;
}

async function dashboard() {
  const tabs = (await focusTabs()).filter((c) => c.documentUrl?.startsWith(base));
  // A blocked site's tab has become a dashboard too. Prefer a plain one.
  const existing = tabs.find((c) => c.documentUrl === base) ?? tabs[0];
  if (!existing) return chrome.tabs.create({ url: base });
  await chrome.tabs.update(existing.tabId, { active: true });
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
watchResources();
chrome.runtime.onMessage.addListener(
  (
    action:
      | Action
      | { type: 'guard' | 'dashboard' | 'connectMenu' | 'reconnectMenu' | 'hideMenu' | 'pickApp' },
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
      if (action.type === 'connectMenu' || action.type === 'reconnectMenu' || action.type === 'hideMenu') {
        const options = { dispatch, dashboard, openResource };
        const operation =
          action.type === 'connectMenu'
            ? connectMenu(options)
            : action.type === 'reconnectMenu'
              ? reconnectMenu(options)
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
