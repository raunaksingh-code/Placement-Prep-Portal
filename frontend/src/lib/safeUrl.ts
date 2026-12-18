// Only let http(s) links reach an href. A `javascript:` or `data:` link saved
// in a profile (or arriving in a news feed) would otherwise run script when
// clicked. Returns undefined for anything unsafe, so the link is not rendered.
export function safeUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}
