/** Google Identity Services, loaded only by the access screen of the deployed copy. */
const SCRIPT = 'https://accounts.google.com/gsi/client'
const TIMEOUT_MS = 10_000

interface GoogleId {
  initialize(options: { client_id: string; ux_mode: 'popup'; callback: (answer: { credential: string }) => void }): void
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } }
  }
}

/** The page sends no referrer; Google needs to know which site shows its button. */
function allowOriginReferrer(): void {
  document.querySelector('meta[name="referrer"]')?.remove()
  const meta = document.createElement('meta')
  meta.name = 'referrer'
  meta.content = 'strict-origin-when-cross-origin'
  document.head.append(meta)
}

function load(): Promise<GoogleId> {
  const loaded = window.google?.accounts?.id
  if (loaded) return Promise.resolve(loaded)
  allowOriginReferrer()
  return new Promise((done, fail) => {
    const script = document.createElement('script')
    const give = () => {
      clearTimeout(timer)
      // Removed so that trying again asks for it again.
      script.remove()
      fail(new Error('google'))
    }
    const timer = setTimeout(give, TIMEOUT_MS)
    script.src = SCRIPT
    script.async = true
    script.onload = () => {
      const id = window.google?.accounts?.id
      if (!id) return give()
      clearTimeout(timer)
      done(id)
    }
    script.onerror = give
    document.head.append(script)
  })
}

let initialized: GoogleId | null = null
let receive: (credential: string) => void = () => {}

/** Draws Google's own button in `parent`; it opens a popup and hands over an ID token. */
export async function renderGoogleButton(
  parent: HTMLElement,
  clientId: string,
  onCredential: (credential: string) => void,
): Promise<void> {
  const google = await load()
  receive = onCredential
  if (initialized !== google) {
    google.initialize({ client_id: clientId, ux_mode: 'popup', callback: (answer) => receive(answer.credential) })
    initialized = google
  }
  const chosen = document.documentElement.dataset.theme
  const dark = chosen ? chosen === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
  parent.replaceChildren()
  google.renderButton(parent, {
    type: 'standard',
    theme: dark ? 'filled_black' : 'outline',
    size: 'large',
    shape: 'rectangular',
    text: 'signin_with',
    locale: 'es',
    width: Math.min(320, parent.parentElement?.clientWidth || 320),
  })
}
