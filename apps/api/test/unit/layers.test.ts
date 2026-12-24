import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = fileURLToPath(new URL('../../src/', import.meta.url))

/** Every module a file of the layer names: static, re-exported, side-effect, dynamic or required. */
async function imports(layer: string) {
  const files = (await readdir(src + layer, { recursive: true })).filter((f) => f.endsWith('.ts'))
  const found: { file: string; module: string }[] = []
  for (const file of files) {
    const code = await readFile(`${src}${layer}/${file}`, 'utf8')
    for (const match of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g))
      found.push({ file: `${layer}/${file}`, module: match[1]! })
  }
  return found
}

describe('layers', () => {
  it.each([
    ['services', /(^express($|\/))|\/http(\/|$)/],
    ['data', /(^express($|\/))|\/(http|services)(\/|$)/],
  ])('%s imports neither express nor the layers above it', async (layer, forbidden) => {
    const all = await imports(layer)
    expect(all.length).toBeGreaterThan(0)
    expect(all.filter((i) => forbidden.test(i.module))).toEqual([])
  })

  it.each(['http/controllers', 'http/routes'])('%s does not import data', async (layer) => {
    const all = await imports(layer)
    expect(all.length).toBeGreaterThan(0)
    expect(all.filter((i) => /\/data(\/|$)/.test(i.module))).toEqual([])
  })
})
