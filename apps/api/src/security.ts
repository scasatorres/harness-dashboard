import { createHash } from 'node:crypto'

const GOOGLE = 'https://accounts.google.com/gsi/'

/** Hashes of the inline scripts of the page, so no other one can run. */
const inlineScripts = (html: string) =>
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (match) => `'sha256-${createHash('sha256').update(match[1]!).digest('base64')}'`,
  )

/**
 * Headers of the deployed app. The only third party is Google's sign-in button, as
 * its documentation asks: script, style, frame and requests under `gsi/`, popups
 * that can answer, and the origin as referrer.
 */
export function securityHeaders(indexHtml: string): Record<string, string> {
  const csp = [
    "default-src 'self'",
    ["script-src 'self'", `${GOOGLE}client`, ...inlineScripts(indexHtml)].join(' '),
    // Charts and the Google button set styles from script.
    `style-src 'self' 'unsafe-inline' ${GOOGLE}style`,
    `frame-src ${GOOGLE}`,
    `connect-src 'self' ${GOOGLE}`,
    "img-src 'self' data:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  return {
    'Content-Security-Policy': csp.join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  }
}
