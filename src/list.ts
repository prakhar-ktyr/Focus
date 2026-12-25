import {
  defaultBans,
  siteGroups,
  browserGroups,
  appGroups,
  matches,
  normalizeSite,
  optionalDomains,
  validateBans,
  type Bans,
  type AppEntry,
} from './bans.js';
import { untilLabel } from './format.js';
import { protectedUntil, type Action, type State } from './policy.js';

const get = (id: string) => document.getElementById(id)!;
const modal = get('banList') as HTMLDialogElement;
const siteInput = get('domain') as HTMLInputElement;
let draft: Bans;
// Sites and apps outside the built-in groups stay listed when unticked, until the dialog closes.
let customSites: string[] = [];
let customApps: AppEntry[] = [];
let locked = false;
// When the ban list can be edited again, or Infinity while blocks run back to back.
let lockedUntil = 0;
let apps = false;
const builtInSite = (id: string) => siteGroups.some((g) => g[1] === id);
const builtInApp = (id: string) => [...browserGroups, ...appGroups].some((g) => g[1] === id);

function option(
  parent: HTMLElement,
  title: string,
  subtitle: string,
  checked: boolean,
  toggle: (on: boolean) => void,
) {
  const row = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.disabled = locked;
  box.onchange = () => {
    toggle(box.checked);
    counts();
  };
  const name = document.createElement('span');
  name.textContent = title;
  if (subtitle) {
    const small = document.createElement('small');
    small.textContent = subtitle;
    name.append(small);
  }
  row.append(box, name);
  parent.append(row);
}
function group(label: string) {
  const title = document.createElement('h3');
  title.textContent = label;
  const grid = document.createElement('div');
  grid.className = 'choices';
  get('choices').append(title, grid);
  return grid;
}
function counts() {
  get('showSites').textContent = 'Websites · ' + draft.sites.length;
  get('showApps').textContent = 'Mac apps · ' + draft.apps.length;
}
function render() {
  get('choices').replaceChildren();
  get('choices').scrollTop = 0;
  get('addSite').hidden = apps || locked;
  get('pickApp').hidden = !apps || locked;
  get('saveBans').hidden = locked;
  get('defaultBans').hidden = locked;
  get('showApps').setAttribute('aria-pressed', String(apps));
  get('showSites').setAttribute('aria-pressed', String(!apps));
  counts();
  get('banInfo').textContent =
    (apps
      ? 'The Mac companion hides selected apps during protection. Chrome stays available.'
      : 'Each site includes its subdomains. With YouTube blocked, a task can still open its tutorial, YouTube Studio or all of YouTube while its timer runs.') +
    (!locked
      ? ''
      : lockedUntil === Infinity
        ? ' You can edit it once protection ends.'
        : ' You can edit it after ' + untilLabel(lockedUntil) + '.');
  const site = (parent: HTMLElement, name: string, id: string, subtitle: string) =>
    option(parent, name, subtitle, draft.sites.includes(id), (on) => {
      draft.sites = draft.sites.filter((x) => x !== id);
      if (on) draft.sites.push(id);
    });
  const app = (parent: HTMLElement, { name, id }: AppEntry) =>
    option(
      parent,
      name,
      '',
      draft.apps.some((x) => x.id === id),
      (on) => {
        draft.apps = draft.apps.filter((x) => x.id !== id);
        if (on) draft.apps.push({ id, name });
      },
    );
  if (!apps) {
    if (customSites.length) {
      const custom = group('Your sites');
      for (const d of customSites) site(custom, d, d, '');
    }
    const common = group('Social and streaming');
    for (const [name, id, ...aliases] of siteGroups) site(common, name, id, [id, ...aliases].join(', '));
  } else {
    if (customApps.length) {
      const custom = group('Your apps');
      for (const entry of customApps) app(custom, entry);
    }
    for (const [label, items] of [
      ['Other browsers', browserGroups],
      ['Entertainment and messaging', appGroups],
    ] as const) {
      const parent = group(label);
      for (const [name, id] of items) app(parent, { name, id });
    }
  }
}

export function initBanList(
  current: () => State,
  send: (action: Action) => Promise<boolean>,
  error: (message: string) => void,
) {
  get('bans').onclick = () => {
    const state = current();
    if (!state) return;
    draft = structuredClone(state.bans);
    customSites = draft.sites.filter((d) => !builtInSite(d));
    customApps = draft.apps.filter((a) => !builtInApp(a.id));
    locked = !!state.until;
    lockedUntil = protectedUntil(state, Date.now());
    apps = false;
    get('error').hidden = true;
    siteInput.value = '';
    render();
    modal.showModal();
  };
  get('showSites').onclick = () => {
    apps = false;
    get('error').hidden = true;
    render();
  };
  get('showApps').onclick = () => {
    apps = true;
    get('error').hidden = true;
    render();
  };
  get('defaultBans').onclick = () => {
    draft = defaultBans();
    render();
  };
  function addSite() {
    const site = normalizeSite(siteInput.value);
    if (!draft.sites.includes(site)) draft.sites.unshift(site);
    if (!builtInSite(site) && !customSites.includes(site)) customSites.unshift(site);
    siteInput.value = '';
    get('error').hidden = true;
    render();
  }
  get('addSite').onsubmit = (e) => {
    e.preventDefault();
    try {
      addSite();
    } catch (err) {
      error((err as Error).message);
    }
  };
  get('pickApp').onclick = async () => {
    const ok = await chrome.runtime.sendMessage({ type: 'pickApp' });
    if (!ok) error('Connect the updated Mac companion in Protected hours before choosing an app.');
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session' || !changes.pickedApp || !modal.open || !apps || locked) return;
    const entry = changes.pickedApp.newValue as AppEntry;
    if (!entry?.id) return;
    try {
      const group = [...browserGroups, ...appGroups].find((g) => g.slice(1).includes(entry.id));
      const id = group?.[1] ?? entry.id;
      const name = group?.[0] ?? entry.name;
      if (!draft.apps.some((a) => a.id === id))
        draft = validateBans({ ...draft, apps: [...draft.apps, { name, id }] });
      if (!group && !customApps.some((a) => a.id === id)) customApps.unshift({ id, name });
      get('error').hidden = true;
      render();
    } catch (err) {
      error((err as Error).message);
    }
  });
  get('saveBans').onclick = async () => {
    try {
      if (siteInput.value.trim()) addSite();
      const bans = validateBans(draft);
      const before = optionalDomains(current().bans);
      const extra = optionalDomains(bans);
      const origins = matches(extra);
      if (origins.length && !(await chrome.permissions.request({ origins })))
        throw Error('Chrome needs access to the added domains to protect open tabs.');
      if (await send({ type: 'bans', bans })) {
        modal.close();
        const removed = matches(before.filter((d) => !extra.includes(d)));
        if (removed.length) await chrome.permissions.remove({ origins: removed });
      }
    } catch (err) {
      error((err as Error).message);
    }
  };
}
