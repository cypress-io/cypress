import { beforeEach, describe, expect, it } from 'vitest'
import { execute, parse } from 'graphql'
import { CT_FRAMEWORKS, resolveComponentFrameworkDefinition } from '@packages/scaffold-config'
import type { DataContext } from '../../../src'
import { graphqlSchema } from '../../../graphql/schema'
import { createTestDataContext } from '../helper'

describe('WizardFrontendFramework', () => {
  let ctx: DataContext

  const querySupportedBundlers = async () => {
    return execute({
      schema: graphqlSchema,
      document: parse('{ wizard { framework { supportedBundlers { type } } } }'),
      contextValue: ctx,
    })
  }

  const react = () => {
    const definition = CT_FRAMEWORKS.find(({ type }) => type === 'react')

    if (!definition) {
      throw new Error('Expected a React framework definition')
    }

    return resolveComponentFrameworkDefinition(definition)
  }

  beforeEach(() => {
    ctx = createTestDataContext('open')
  })

  describe('supportedBundlers', () => {
    it('lists the bundlers of the chosen framework', async () => {
      ctx.coreData.wizard.chosenFramework = react()

      const { data, errors } = await querySupportedBundlers()

      expect(errors).toBeUndefined()
      expect(data).toEqual({ wizard: { framework: { supportedBundlers: [{ type: 'webpack' }, { type: 'vite' }] } } })
    })

    it('reports a bundler Cypress does not support', async () => {
      ctx.coreData.wizard.chosenFramework = {
        ...react(),
        // @ts-expect-error - a third-party framework definition is not type-checked at runtime
        supportedBundlers: ['parcel'],
      }

      const { errors } = await querySupportedBundlers()

      expect(errors?.map(({ message }) => message)).toEqual(['Invalid bundler: parcel'])
    })
  })
})
