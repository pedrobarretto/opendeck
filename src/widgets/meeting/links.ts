export type Provider = 'Meet' | 'Zoom' | 'Teams' | 'Webex'
export type Link = { url: string; provider: Provider | undefined; host: string }

const under = (host: string, ...domains: string[]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`))

const providerOf = ({ hostname: host, pathname: path }: URL): Provider | undefined => {
  if (host === 'meet.google.com' && /^\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/.+)$/.test(path)) return 'Meet'
  if (under(host, 'zoom.us', 'zoomgov.com', 'zoom.com') && /^\/(j|w|my|s|wc)\/./.test(path)) return 'Zoom'
  if (host === 'teams.microsoft.com' && /^\/(l\/meetup-join|meet|v2)\b/.test(path)) return 'Teams'
  if (host === 'teams.live.com' && path.startsWith('/meet/')) return 'Teams'
  if (under(host, 'webex.com') && /^\/(meet|join|wbxmjs|webappng|[\w-]+\/j\.php)/.test(path)) return 'Webex'
  return undefined
}

/** App links are opened only for apps we know, and only when they point at that app's own servers. */
const nativeProviderOf = (url: URL): Provider | undefined => {
  if (url.protocol === 'zoommtg:' || url.protocol === 'zoomus:') {
    const joins = url.pathname === '/join' && /^\d+$/.test(url.searchParams.get('confno') ?? '')
    return joins && under(url.hostname, 'zoom.us', 'zoomgov.com', 'zoom.com') ? 'Zoom' : undefined
  }
  // Other msteams: links can open chats or offer to install an app.
  if (url.protocol === 'msteams:') return /^msteams:(\/\/teams\.microsoft\.com)?\/(l\/meetup-join|meet)\//.test(url.href) ? 'Teams' : undefined
  return undefined
}

/** The only gate between calendar text, which strangers can write, and `open`. */
export const safeLink = (text: string): Link | undefined => {
  if (!URL.canParse(text)) return undefined
  const url = new URL(text)
  // `https://meet.google.com@example.com` goes to example.com.
  if (url.username || url.password) return undefined
  if (url.protocol === 'https:') return url.hostname ? { url: url.href, provider: providerOf(url), host: url.hostname.replace(/^www\./, '') } : undefined
  const provider = nativeProviderOf(url)
  return provider && { url: url.href, provider, host: provider }
}

/** A known meeting service wins wherever it is found. Any other https link counts only from the url or location field. */
export const meetingLink = (candidates: { from: 'url' | 'location' | 'notes'; url: string }[]) => {
  const links = candidates.flatMap(({ from, url }) => {
    const link = safeLink(url)
    return link ? [{ from, link }] : []
  })
  return (links.find(({ link }) => link.provider) ?? links.find(({ from }) => from !== 'notes'))?.link
}
