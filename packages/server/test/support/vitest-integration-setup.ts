import { vi } from 'vitest'

// Vite resolves `graphql` in workspace TypeScript to its ESM build, while node
// hands externalized packages the CJS build; `graphql` rejects types shared
// across the two realms when the schema is built.
vi.mock('graphql', async () => {
  const { createRequire } = await import('module')

  return createRequire(import.meta.url)('graphql')
})

// The same split gives data-context's `import { Server } from 'ws'` the ESM
// wrapper of the `ws` it resolves, which has no `Server` export.
const dataContextWs = await vi.hoisted(async () => {
  const { createRequire } = await import('module')
  const path = await import('path')
  const dataContextPackageJson = createRequire(import.meta.url).resolve('@packages/data-context/package.json')
  const requireFromDataContext = createRequire(dataContextPackageJson)
  const wsDir = path.dirname(requireFromDataContext.resolve('ws/package.json'))

  return { wrapperPath: path.join(wsDir, 'wrapper.mjs'), cjs: requireFromDataContext('ws') }
})

vi.mock(dataContextWs.wrapperPath, () => ({ ...dataContextWs.cjs, default: dataContextWs.cjs }))
