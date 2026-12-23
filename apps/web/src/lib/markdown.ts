import MarkdownIt from 'markdown-it'

// Vault reports are shown as written: no embedded HTML, no images (they would
// call out to the network) and only web or mail links.
const md = new MarkdownIt({ html: false, linkify: false }).disable('image')

md.validateLink = (url) => /^(https?:\/\/|mailto:)/i.test(url.trim())

md.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  tokens[index]!.attrSet('target', '_blank')
  tokens[index]!.attrSet('rel', 'noopener noreferrer')
  return self.renderToken(tokens, index, options)
}

// Report headings sit under the "Informe de la sesión" heading (h3).
md.core.ruler.push('demote-headings', (state) => {
  for (const token of state.tokens) {
    if (token.type === 'heading_open' || token.type === 'heading_close') {
      token.tag = `h${Math.min(6, Number(token.tag.slice(1)) + 2)}`
    }
  }
})

/** Safe to use with v-html: everything that is not Markdown comes out escaped. */
export const renderMarkdown = (source: string): string => md.render(source)

export const safeUrl = (url: string): string | undefined => (/^https?:\/\//i.test(url) ? url : undefined)
