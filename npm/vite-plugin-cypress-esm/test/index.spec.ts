import fs from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { HtmlTagDescriptor } from 'vite'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { CypressEsm } from '../src'

const MODULE_CACHE_URL = new URL('../client/moduleCache.js', import.meta.url)
const COMPONENT_INDEX_HTML_URL = new URL('../cypress/support/component-index.html', import.meta.url)

// The debug flag passed to the runtime depends on the DEBUG env var, which is irrelevant here
const stripDebugFlag = (code: string) => code.replace(/, (?:true|false|undefined)\)/g, ')')

const transform = (code: string, id = '/src/entry.ts'): string | undefined => {
  const plugin = CypressEsm()

  if (!(plugin.transform instanceof Function)) {
    throw new Error('transform is not a function')
  }

  // Safe because the plugin's transform hook is synchronous and returns either nothing or `{ code }`
  const result = plugin.transform.call({} as any, code, id, { moduleType: extname(id.split('?')[0]).slice(1).toLowerCase(), rawId: id, attributes: {} }) as { code: string } | undefined

  return result && stripDebugFlag(result.code)
}

const transformIndexHtml = async (html: string): Promise<{ html: string, tags: HtmlTagDescriptor[] }> => {
  const hook = CypressEsm().transformIndexHtml

  if (!(hook instanceof Function)) {
    throw new Error('transformIndexHtml is not a function')
  }

  // Safe because the hook never reads its plugin context
  const result = await hook.call({} as any, html, { path: '/index.html', filename: '/project/index.html' })

  if (!result || typeof result === 'string' || Array.isArray(result)) {
    throw new Error('transformIndexHtml did not return { html, tags }')
  }

  return { html: stripDebugFlag(result.html), tags: result.tags }
}

describe('CypressEsm', () => {
  describe('non-JS assets', () => {
    it('leaves asset modules untransformed', () => {
      for (const id of [
        '/src/image.svg',
        '/src/image.png',
        '/src/photo.jpg',
        '/src/photo.jpeg',
        '/src/anim.gif',
        '/src/scan.tiff',
        '/src/image.webp',
        '/src/data.json',
        '/src/README.md',
        '/src/notes.txt',
        '/src/feed.xml',
        '/src/page.html',
        '/src/page.htm',
        '/src/page.xhtml',
        '/src/style.css',
        '/src/style.less',
        '/src/style.scss',
        '/src/style.sass',
        '/src/style.css?inline',
        '/src/Image.SVG',
        '/src/Style.Css?raw',
      ]) {
        expect(transform('import a from \'./a\'', id), id).toBeUndefined()
      }
    })

    it('transforms modules whose extension only starts with an asset extension', () => {
      for (const id of ['/src/page.mdx', '/src/style.css.ts', '/src/data.jsonc', '/src/svg.ts']) {
        expect(transform('import a from \'./a\'', id), id).toContain('__cypressModule')
      }
    })

    it('leaves static and dynamic imports of assets alone, regardless of case', () => {
      const code = [
        'import css from \'./style.CSS?inline\'',
        'import svg from \'./image.svg?raw\'',
        'const png = import(\'./img.PNG\')',
      ].join('\n')

      expect(transform(code)).toEqual(code)
    })

    it('maps imports of modules whose extension only starts with an asset extension', () => {
      const code = transform('import doc from \'./doc.mdx\'\nconst m = import(\'./data.jsonc\')')

      expect(code).toContain('import * as cypress__src_entry_ts_1 from \'./doc.mdx\';')
      expect(code).toContain('__cypressDynamicModule(\'/src/entry.ts\', import(\'./data.jsonc\')')
    })
  })

  describe('module identifier', () => {
    it('replaces every character that is not a letter or digit, keeping letter case', () => {
      expect(transform('import a from \'./a\'', '/src/My-Comp2.tsx')).toContain('import * as cypress__src_My_Comp2_tsx_1 from \'./a\';')
    })
  })

  describe('import declaration splitting', () => {
    it('splits a default import from a following named import block', () => {
      const code = transform('import Def, { A, B as C } from \'./m\'')

      expect(code).toEqual([
        'import * as cypress__src_entry_ts_1 from \'./m\';',
        'const Def = __cypressModule(\'/src/entry.ts#./m\', cypress__src_entry_ts_1);',
        'const { A, B: C } = __cypressModule(\'/src/entry.ts#./m\', cypress__src_entry_ts_1);',
      ].join(''))
    })

    it('splits a named import block from a following namespace import', () => {
      const code = transform('import TheDefault, { Named }, * as Everything from \'module\'')

      expect(code).toEqual([
        'import * as cypress__src_entry_ts_1 from \'module\';',
        'const TheDefault = __cypressModule(\'/src/entry.ts#module\', cypress__src_entry_ts_1);',
        'const { Named } = __cypressModule(\'/src/entry.ts#module\', cypress__src_entry_ts_1);',
        'const Everything = __cypressModule(\'/src/entry.ts#module\', cypress__src_entry_ts_1);',
      ].join(''))
    })

    it('does not split on commas inside a named import block', () => {
      const code = transform('import {\n  A,\n  B as C,\n} from \'./m\'')

      expect(code).toEqual([
        'import * as cypress__src_entry_ts_1 from \'./m\';',
        'const {  A,  B: C,} = __cypressModule(\'/src/entry.ts#./m\', cypress__src_entry_ts_1);',
      ].join(''))
    })
  })

  describe('transformIndexHtml', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('injects the browser module cache as an inline module script', async () => {
      const { tags } = await transformIndexHtml(await readFile(COMPONENT_INDEX_HTML_URL, 'utf-8'))

      expect(tags).toEqual([{
        tag: 'script',
        attrs: { type: 'module' },
        children: await readFile(MODULE_CACHE_URL, 'utf-8'),
      }])
    })

    it('leaves an index.html without imports unchanged', async () => {
      const indexHtml = await readFile(COMPONENT_INDEX_HTML_URL, 'utf-8')

      const { html } = await transformIndexHtml(indexHtml)

      expect(html).toEqual(indexHtml)
    })

    it('remaps static and dynamic imports in inline module scripts', async () => {
      const { html } = await transformIndexHtml([
        '<body>',
        '  <div data-cy-root></div>',
        '  <script type="module">',
        '    import { mount } from \'cypress/react\'',
        '    const routes = import(\'./routes\')',
        '  </script>',
        '</body>',
      ].join('\n'))

      expect(html).toEqual([
        '<body>',
        '  <div data-cy-root></div>',
        '  <script type="module">',
        '    import * as cypress_index_1 from \'cypress/react\';const { mount } = __cypressModule(\'index#cypress/react\', cypress_index_1);',
        '    const routes = __cypressDynamicModule(\'index\', import(\'./routes\'))',
        '  </script>',
        '</body>',
      ].join('\n'))
    })

    // Serving the page without the module cache would leave every remapped
    // import calling an undefined `__cypressModule`
    it('rejects with the read error when the module cache cannot be read', async () => {
      const readError = await readFile('/project/node_modules/@cypress/vite-plugin-cypress-esm/client/moduleCache.js', 'utf-8').catch((err: unknown) => err)

      expect(readError).toMatchObject({ code: 'ENOENT' })

      const indexHtml = await readFile(COMPONENT_INDEX_HTML_URL, 'utf-8')
      const readFileSpy = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(readError)

      await expect(transformIndexHtml(indexHtml)).rejects.toBe(readError)
      expect(readFileSpy).toHaveBeenCalledWith(fileURLToPath(MODULE_CACHE_URL), 'utf-8')
    })
  })
})
