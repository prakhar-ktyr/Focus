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
import type { Action, State } from './policy.js';

const get = (id: string) => document.getElementById(id)!;
const modal = get('banList') as HTMLDialogElement;
const siteInput = get('domain') as HTMLInputElement;
let draft: Bans;
let locked = false;
let apps = false;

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
      : 'Each site includes its subdomains. Blocking YouTube still allows a chosen tutorial during study.') +
    (locked ? ' Edit after this window ends.' : '');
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
    const extra = draft.sites.filter((d) => !siteGroups.some((g) => g[1] === d));
    if (extra.length) {
      const custom = group('Your sites');
      for (const d of extra) site(custom, d, d, '');
    }
    const common = group('Social and streaming');
    for (const [name, id, ...aliases] of siteGroups) site(common, name, id, [id, ...aliases].join(', '));
  } else {
    const extra = draft.apps.filter((a) => ![...browserGroups, ...appGroups].some((g) => g[1] === a.id));
    if (extra.length) {
      const custom = group('Your apps');
      for (const entry of extra) app(custom, entry);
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
    locked = !!state.until;
    apps = false;
    get('error').hidden = true;
    siteInput.value = '';
    render();
    modal.showModal();
  };
  get('showSites').onclick = () => {
    apps = false;
    render();
  };
  get('showApps').onclick = () => {
    apps = true;
    render();
  };
  get('defaultBans').onclick = () => {
    draft = defaultBans();
    render();
  };
  function addSite() {
    const site = normalizeSite(siteInput.value);
    if (!draft.sites.includes(site)) draft.sites.unshift(site);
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
      if (!draft.apps.some((a) => a.id === id))
        draft = validateBans({ ...draft, apps: [...draft.apps, { name: group?.[0] ?? entry.name, id }] });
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
