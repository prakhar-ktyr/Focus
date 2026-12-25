const youTube = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'] as const;
// Each key is an editable entry. Aliases cover the same service or browser edition.
export const siteGroups = [
  ['X / Twitter', 'x.com', 'twitter.com'],
  ['Reddit', 'reddit.com', 'redd.it'],
  ['YouTube', ...youTube],
  ['Instagram', 'instagram.com'],
  ['Facebook', 'facebook.com', 'fb.watch'],
  ['Threads', 'threads.com', 'threads.net'],
  ['TikTok', 'tiktok.com'],
  ['Snapchat', 'snapchat.com'],
  ['Pinterest', 'pinterest.com', 'pin.it'],
  ['Bluesky', 'bsky.app'],
  ['Tumblr', 'tumblr.com'],
  ['Twitch', 'twitch.tv'],
  ['Discord', 'discord.com', 'discord.gg'],
  ['Mastodon', 'mastodon.social'],
  ['Quora', 'quora.com'],
  ['Netflix', 'netflix.com'],
  ['Prime Video', 'primevideo.com'],
  ['LinkedIn', 'linkedin.com'],
  ['WhatsApp', 'whatsapp.com'],
  ['Telegram', 'web.telegram.org'],
] as const;

export const browserGroups = [
  ['Safari', 'com.apple.Safari', 'com.apple.SafariTechnologyPreview'],
  ['Brave', 'com.brave.Browser', 'com.brave.Browser.beta', 'com.brave.Browser.nightly'],
  ['Firefox', 'org.mozilla.firefox', 'org.mozilla.firefoxdeveloperedition', 'org.mozilla.nightly'],
  [
    'Microsoft Edge',
    'com.microsoft.edgemac',
    'com.microsoft.edgemac.Beta',
    'com.microsoft.edgemac.Dev',
    'com.microsoft.edgemac.Canary',
  ],
  ['Arc', 'company.thebrowser.Browser'],
  ['Dia', 'company.thebrowser.dia'],
  ['Opera', 'com.operasoftware.Opera', 'com.operasoftware.OperaGX'],
  ['Vivaldi', 'com.vivaldi.Vivaldi'],
  ['Chromium', 'org.chromium.Chromium'],
  ['Other Chrome editions', 'com.google.Chrome.beta', 'com.google.Chrome.dev', 'com.google.Chrome.canary'],
  ['DuckDuckGo', 'com.duckduckgo.macos.browser'],
  ['Zen', 'app.zen-browser.zen'],
  ['Orion', 'com.kagi.kagimacOS'],
  ['Tor Browser', 'org.torproject.torbrowser'],
  ['Atlas', 'com.openai.atlas'],
];
// YouTube installed as a web app, which the Mac helper knows by its name.
export const youTubeApp = 'web:YouTube';
export const appGroups = [
  ['YouTube', youTubeApp],
  ['TV', 'com.apple.TV'],
  ['Games', 'com.apple.games'],
  ['Chess', 'com.apple.Chess'],
  ['News', 'com.apple.news'],
  ['Steam', 'com.valvesoftware.steam'],
  ['Discord', 'com.hnc.Discord', 'web:Discord'],
  ['iPhone Mirroring', 'com.apple.ScreenContinuity'],
  ['WhatsApp', 'net.whatsapp.WhatsApp', 'web:WhatsApp'],
  ['Telegram', 'ru.keepcoder.Telegram', 'org.telegram.desktop'],
  ['Music', 'com.apple.Music'],
  ['Podcasts', 'com.apple.podcasts'],
  ['Spotify', 'com.spotify.client'],
  ['VLC', 'org.videolan.vlc'],
  ['IINA', 'com.colliderli.iina'],
  ['QuickTime Player', 'com.apple.QuickTimePlayerX'],
];
export type AppEntry = { id: string; name: string };
export type Bans = { sites: string[]; apps: AppEntry[] };

export function hasBanLists(value: Partial<Bans> | null | undefined): value is Bans {
  return Array.isArray(value?.sites) && Array.isArray(value?.apps);
}

export const defaultBans = (): Bans => ({
  sites: siteGroups
    .filter(([, d]) => !['linkedin.com', 'whatsapp.com', 'web.telegram.org'].includes(d))
    .map(([, d]) => d),
  apps: [
    ...browserGroups,
    ...appGroups.filter(([name]) =>
      [
        'YouTube',
        'TV',
        'Games',
        'Chess',
        'News',
        'Steam',
        'Discord',
        'iPhone Mirroring',
        'VLC',
        'IINA',
      ].includes(name),
    ),
  ].map(([name, id]) => ({ id, name })),
});

export function normalizeSite(raw: string): string {
  const value = raw.trim().replace(/^[*][.]/, '');
  let url: URL;
  try {
    url = new URL(value.includes('://') ? value : 'https://' + value);
  } catch {
    throw Error('Enter a domain such as example.com.');
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^www[.]/, '')
    .replace(/[.]$/, '');
  const parts = host.split('.');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Enter a website domain such as example.com, without sign-in details.');
  if (parts.length < 2 || !/[a-z]/.test(parts.at(-1)!))
    throw Error('Enter a website domain such as example.com, not an IP address or local name.');
  if (host.length > 253 || parts.some((p) => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(p)))
    throw Error('Enter one website domain, such as example.com, without wildcards.');
  return siteGroups.find(([, ...hosts]) => hosts.some((h) => h === host))?.[1] ?? host;
}
export function domains(bans: Bans): string[] {
  return [
    ...new Set(
      bans.sites.flatMap((d) => {
        const group = siteGroups.find(([, key]) => key === d);
        return group ? group.slice(1) : [d];
      }),
    ),
  ];
}
const builtIn = new Set(domains(defaultBans()));
export const optionalDomains = (bans: Bans) => domains(bans).filter((d) => !builtIn.has(d));
export const matches = (sites: string[]) => sites.map((site) => '*://*.' + site + '/*');
export const includesSite = (hostname: string, sites: readonly string[]) =>
  sites.some((site) => hostname === site || hostname.endsWith('.' + site));
export const isYouTube = (hostname: string) => includesSite(hostname, youTube);
export function appIDs(bans: Bans): string[] {
  const groups = [...browserGroups, ...appGroups];
  return [...new Set(bans.apps.flatMap(({ id }) => groups.find((g) => g[1] === id)?.slice(1) ?? [id]))];
}
export function validateBans(input: Bans): Bans {
  if (input.sites.length > 150 || input.apps.length > 120)
    throw Error('Limit the list to 150 sites and 120 apps.');
  const sites = [...new Set(input.sites.map(normalizeSite))];
  const apps = [
    ...new Map(
      input.apps.map((app) => {
        if (
          typeof app?.name !== 'string' ||
          typeof app.id !== 'string' ||
          !app.name.trim() ||
          app.name.length > 100 ||
          !/^(web:(YouTube|Discord|WhatsApp)|[\w-]+(\.[\w-]+)+)$/.test(app.id) ||
          app.id.length > 180
        )
          throw Error('Focus could not read that app. Choose it again.');
        if (
          [
            'com.google.chrome',
            'com.apple.finder',
            'com.apple.systempreferences',
            'com.apple.loginwindow',
            'com.apple.dock',
            'com.prakharktyr.focus',
            'com.prakharktyr.focus.guard',
          ].includes(app.id.toLowerCase())
        )
          throw Error('Choose an app other than Chrome, Focus or core system controls.');
        return [app.id.toLowerCase(), { id: app.id, name: app.name.trim() }] as const;
      }),
    ).values(),
  ];
  return { sites, apps };
}
