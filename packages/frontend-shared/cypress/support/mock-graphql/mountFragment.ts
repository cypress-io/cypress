import type { ClientTestContext } from './clientTestContext'
import { makeClientTestContext } from './clientTestContext'
import '@testing-library/cypress/add-commands'
import type { MountingOptions } from '@vue/test-utils'
import type { CyMountOptions } from 'cypress/vue'
import { mount } from 'cypress/vue'
import { mount as mountReact } from 'cypress/react'
import type { MountOptions as ReactMountOptions, MountReturn as ReactMountReturn } from 'cypress/react'
import urql, { useQuery } from '@urql/vue'
import type { TypedDocumentNode } from '@urql/vue'
import { createElement, useEffect, useRef } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Provider as UrqlProvider, useQuery as useReactQuery } from 'urql'
import type { FragmentDefinitionNode } from 'graphql'
import { print } from 'graphql'
import { testUrqlClient } from './clientTestUrqlClient'
import type { SubscriptionHook, MutationResolverCallback as MutationResolver } from './clientTestUrqlClient'
import type { Component } from 'vue'
import { computed, watch, defineComponent, h, toRaw } from 'vue'
import { each } from 'lodash'
import type { ResultOf, VariablesOf } from '@graphql-typed-document-node/core'
import { getOperationNameFromDocument } from './clientTestUtils'

// Shared by the Vue and React mounts, so `cy.stubMutationResolver` and
// `cy.stubSubscriptionEvent` work whichever framework mounted the component
const mutationResolvers: Map<string, MutationResolver<any>> = new Map()

function stubMutationResolver<T extends TypedDocumentNode<any, any>> (
  document: T,
  resolver: MutationResolver<T>,
) {
  const definition = document.definitions[0]

  if (definition.kind === 'OperationDefinition' && definition.name) {
    mutationResolvers.set(definition.name.value, resolver)
  } else {
    throw new Error('only use mutation documents in stubMutationResolver first argument')
  }
}

const subscriptionHooks: Map<string, SubscriptionHook> = new Map()

function registerSubscriptionHook (name: string, hook: SubscriptionHook) {
  subscriptionHooks.set(name, hook)
}

function getFragmentName (source: TypedDocumentNode<any, any>) {
  return (source.definitions[0] as FragmentDefinitionNode).name.value
}

/**
 * `fragment FlakyInformationProject on CurrentProject { ... }` becomes
 * `query MountFragmentTest { testFragmentMember { ...FlakyInformationProject } }`
 * followed by the fragment. The test schema resolves `testFragmentMember` (or
 * `testFragmentMemberList`) to the `cy.gqlStub` entry for the fragment's type.
 */
function makeFragmentQuery (source: TypedDocumentNode<any, any>, fieldName: string, variableTypes?: Record<string, string>) {
  let queryVariablesSegment = ''

  if (variableTypes) {
    queryVariablesSegment = Object.entries(variableTypes).map(([name, type]) => `$${name}: ${type}`).join(',')
    queryVariablesSegment = `(${queryVariablesSegment})`
  }

  return `
    query MountFragmentTest${queryVariablesSegment} {
      ${fieldName} {
        ...${getFragmentName(source)}
      }
    }
    ${print(source)}
  `
}

function logFragment (source: TypedDocumentNode<any, any>, gql: unknown) {
  Cypress.log({
    displayName: 'gql',
    message: getFragmentName(source),
    consoleProps () {
      return JSON.parse(JSON.stringify({
        gql,
        source: print(source),
      }))
    },
  })?.end()
}

function throwGraphQLError (err: unknown) {
  cy.log('GraphQL Error', err).then(() => {
    throw err
  })
}

export interface MountFnOptions {
  plugins?: (() => any)[]
}

export const registerMountFn = ({ plugins }: MountFnOptions = {}) => {
  Cypress.Commands.add(
    'mount',
    // @ts-expect-error - TODO: the generic mount signature does not match the mount command type
    <C extends Parameters<typeof mount>[0]>(comp: C, options: Parameters<typeof mount>[1] = {}) => {
      options.global = options.global || {}
      options.global.stubs = options.global.stubs || {}
      if (!Array.isArray(options.global.stubs)) {
        options.global.stubs.transition = false
        options.global.stubs['transition-group'] = false
      }

      options.global.plugins = options.global.plugins || []
      each(plugins, (pluginFn: () => any) => {
        options?.global?.plugins?.push(pluginFn())
      })

      const context = makeClientTestContext()

      options.global.plugins.push({
        install (app) {
          app.use(urql, testUrqlClient(context, undefined, mutationResolvers, registerSubscriptionHook))
        },
      })

      // @ts-expect-error - TODO: the generic mount signature does not match the mount command type
      return mount(comp, options)
    },
  )

  function mountFragment<T extends TypedDocumentNode<any, any>> (source: T, options: MountFragmentConfig<T>, list: boolean = false): Cypress.Chainable<any> {
    let hasMounted = false
    const context = makeClientTestContext()
    const fieldName = list ? 'testFragmentMemberList' : 'testFragmentMember'

    const mountingOptions: MountingOptions<any, any> = {
      global: {
        stubs: {
          transition: false,
          'transition-group': false,
        },
        plugins: [
          {
            install (app) {
              app.use(urql, testUrqlClient(context, options.onResult, mutationResolvers, registerSubscriptionHook))
            },
          },
        ],
      },
    }

    each(plugins, (pluginFn: () => any) => {
      mountingOptions?.global?.plugins?.push(pluginFn())
    })

    const query = makeFragmentQuery(source, fieldName, options.variableTypes)

    return mount(defineComponent({
      name: `MountFragment`,
      setup () {
        const result = useQuery({
          variables: options.variables,
          query,
        })

        if (!options.expectError) {
          watch(result.error, (o) => {
            if (result.error.value) {
              throwGraphQLError(toRaw(result.error.value))
            }
          })
        }

        return {
          gql: computed(() => result.data.value?.[fieldName]),
        }
      },
      render: (props) => {
        if (props.gql && !hasMounted) {
          hasMounted = true
          logFragment(source, toRaw(props.gql))
        }

        return props.gql ? options.render(props.gql) : h('div')
      },
    }), mountingOptions)
  }

  function stubSubscriptionEvent<T extends TypedDocumentNode<any, any>> (
    document: T,
    emitEvent: () => ResultOf<T>,
  ) {
    const name = getOperationNameFromDocument(document, 'subscription')

    Cypress.log({
      name: 'subscription event',
      message: name,
      consoleProps: () => {
        return {
          document,
        }
      },
    })

    const hook = subscriptionHooks.get(name)

    if (hook) {
      hook(emitEvent())
    } else {
      const error = `No subscription hook found for ${name}`

      cy.log('GraphQL Error', error).then(() => {
        throw error
      })
    }
  }

  Cypress.Commands.add('mountFragment', mountFragment)

  Cypress.Commands.add('stubMutationResolver', stubMutationResolver)

  Cypress.Commands.add('stubSubscriptionEvent', stubSubscriptionEvent)

  Cypress.Commands.add('mountFragmentList', (source, options) => {
    return mountFragment(source, options, true)
  })

  // eslint-disable-next-line mocha/no-root-hooks -- called from the component support files, so it applies to every spec
  beforeEach(() => {
    mutationResolvers.clear()
  })
}

function getElementName (element: ReactNode) {
  if (element && typeof element === 'object' && 'type' in element) {
    const { type } = element

    if (typeof type === 'string') {
      return type
    }

    if (typeof type === 'function') {
      return ('displayName' in type && typeof type.displayName === 'string' ? type.displayName : undefined) || type.name || 'Component'
    }
  }

  return 'Component'
}

interface ReactFragmentProps {
  query: string
  variables: unknown
  fieldName: string
  source: TypedDocumentNode<any, any>
  expectError?: boolean
  render: (frag: any) => ReactNode
}

function MountFragmentReact ({ query, variables, fieldName, source, expectError, render }: ReactFragmentProps) {
  const [result] = useReactQuery({ query, variables })
  const hasLogged = useRef(false)
  const gql = result.data?.[fieldName]

  useEffect(() => {
    if (!expectError && result.error) {
      throwGraphQLError(result.error)
    }
  }, [expectError, result.error])

  useEffect(() => {
    if (gql && !hasLogged.current) {
      hasLogged.current = true
      logFragment(source, gql)
    }
  }, [gql, source])

  return gql ? render(gql) : createElement('div')
}

/**
 * The React commands mount inside urql's React `Provider` with the same test
 * client, stubbed schema and `cy.gqlStub` registry as the Vue mounts. Mount one
 * framework per test: `cypress/vue` and `cypress/react` each unmount only
 * their own component before the next mount.
 */
export const registerReactMountFn = () => {
  function mountWithClient (element: ReactElement, options: ReactMountOptions = {}, onResult?: (result: any, ctx: ClientTestContext) => any): Cypress.Chainable<ReactMountReturn> {
    const client = testUrqlClient(makeClientTestContext(), onResult, mutationResolvers, registerSubscriptionHook)
    const withClient = (node: ReactNode) => createElement(UrqlProvider, { value: client }, node)

    // cypress/react's `rerender` renders exactly what it's given, so each one
    // goes back through the Provider to keep the same client and graphcache
    const wrapMounted = (mounted: ReactMountReturn, component: ReactNode, type: 'mount' | 'rerender'): Cypress.Chainable<ReactMountReturn> => {
      if (options.log !== false) {
        Cypress.log({ name: type, type: 'parent', message: [`<${getElementName(component)} ... />`] })
      }

      return cy.wrap<ReactMountReturn>({
        component,
        rerender: (next) => mounted.rerender(withClient(next)).then((remounted) => wrapMounted(remounted, next, 'rerender')),
      }, { log: false })
    }

    return mountReact(withClient(element), { ...options, log: false })
    .then((mounted) => wrapMounted(mounted, element, 'mount'))
  }

  Cypress.Commands.add('mountReact', (element: ReactElement, options: ReactMountOptions = {}) => {
    return mountWithClient(element, options)
  })

  function mountFragmentReact<T extends TypedDocumentNode<any, any>> (source: T, options: ReactMountFragmentConfig<T> | ReactMountFragmentListConfig<T>, list: boolean = false) {
    const fieldName = list ? 'testFragmentMemberList' : 'testFragmentMember'
    const { variableTypes, variables, onResult, expectError, render, ...mountOptions } = options

    const element = createElement(MountFragmentReact, {
      query: makeFragmentQuery(source, fieldName, variableTypes),
      variables,
      fieldName,
      source,
      expectError,
      render,
    })

    return mountWithClient(element, mountOptions, onResult)
  }

  Cypress.Commands.add('mountFragmentReact', (source, options) => {
    return mountFragmentReact(source, options)
  })

  Cypress.Commands.add('mountFragmentListReact', (source, options) => {
    return mountFragmentReact(source, options, true)
  })

  // eslint-disable-next-line mocha/no-root-hooks -- called from the component support files, so it applies to every spec
  beforeEach(() => {
    mutationResolvers.clear()
  })
}

type MountFragmentConfig<T extends TypedDocumentNode<any, any>> = {
  /**
   * Dictionary of GQL variable names to their GQL data type (String, Boolean!, etc)
   * for any variables that are used in the fragment.
   * This should be used in conjunction with `variables`
   */
  variableTypes?: Record<keyof VariablesOf<T>, string>
  /**
   * Dictionary of variable names to their values for any variables that are used in the
   * fragment. This should be used in conjunction with `variableTypes`
   */
  variables?: VariablesOf<T>
  /**
   * When we are mounting a GraphQL Fragment, we can use `onResult`
   * to intercept the result and modify the contents on the fragment
   * before rendering the component
   */
  onResult?: (result: ResultOf<T>, ctx: ClientTestContext) => ResultOf<T> | void
  /**
   * Render is passed the result of the "frag" and mounts the component under test
   */
  render: (frag: Exclude<ResultOf<T>, undefined>) => import('vue').VNode
  expectError?: boolean
} & CyMountOptions<unknown>

type MountFragmentListConfig<T extends TypedDocumentNode<any, any>> = {
  /**
   * @default 2
   */
  count?: number
  variableTypes?: Record<keyof VariablesOf<T>, string>
  variables?: VariablesOf<T>
  render: (frag: Exclude<ResultOf<T>, undefined>[]) => import('vue').VNode
  onResult?: (result: ResultOf<T>, ctx: ClientTestContext) => ResultOf<T> | void
  expectError?: boolean
} & CyMountOptions<unknown>

type ReactMountFragmentConfig<T extends TypedDocumentNode<any, any>> = {
  variableTypes?: Record<keyof VariablesOf<T>, string>
  variables?: VariablesOf<T>
  onResult?: (result: ResultOf<T>, ctx: ClientTestContext) => ResultOf<T> | void
  /**
   * Render is passed the result of the "frag" and returns the React element under test
   */
  render: (frag: Exclude<ResultOf<T>, undefined>) => ReactNode
  expectError?: boolean
} & ReactMountOptions

type ReactMountFragmentListConfig<T extends TypedDocumentNode<any, any>> = Omit<ReactMountFragmentConfig<T>, 'render'> & {
  render: (frag: Exclude<ResultOf<T>, undefined>[]) => ReactNode
}

declare global {
  namespace Cypress {
    interface Chainable {
      /**
       * Install all vue plugins and globals then mount
       */
      mount<Props = any>(comp: Component<Props>, options?: CyMountOptions<Props>): Cypress.Chainable<any>
      /**
       * Mount a React element inside urql's React Provider, with the test GraphQL client
       */
      mountReact(element: ReactElement, options?: ReactMountOptions): Cypress.Chainable<ReactMountReturn>
      /**
       * React variant of `mountFragment`: `render` returns a React element
       */
      mountFragmentReact<T extends TypedDocumentNode<any, any>>(
        fragment: T,
        config: ReactMountFragmentConfig<T>
      ): Cypress.Chainable<ReactMountReturn>
      /**
       * React variant of `mountFragmentList`: `render` returns a React element
       */
      mountFragmentListReact<T extends TypedDocumentNode<any, any>>(
        fragment: T,
        config: ReactMountFragmentListConfig<T>
      ): Cypress.Chainable<ReactMountReturn>
      /**
       * Mount helper for a component with a GraphQL fragment
       */
      mountFragment<T extends TypedDocumentNode<any, any>>(
        fragment: T,
        config: MountFragmentConfig<T>
      ): Cypress.Chainable<any>

      /**
       * mock a mutation resolver when needed to spy on it or modify the result
       * @param document
       * @param resolver
       */
      stubMutationResolver<T extends TypedDocumentNode<any, any>>(
        document: T,
        resolver: MutationResolver<T>
      ): Cypress.Chainable<ClientTestContext>
      /**
       * Mount helper for a component with a GraphQL fragment, as a list
       */
      mountFragmentList<T extends TypedDocumentNode<any, any>>(
        fragment: T,
        config: MountFragmentListConfig<T>
      ): Cypress.Chainable<any>

      /**
       * Helper to register an event to be returned when testing subscriptions
       * @param document document type for the subscription
       * @param emitEvent callback that you must call with the document result to pass to the subscription event
       *
       * Example:
       * cy.stubSubscriptionEvent(DebugPendingRunSplash_SpecsDocument, () => {
       *   return {
       *     __typename: 'Subscription' as const,
       *     cloudNode: {
       *       __typename: 'CloudRun' as const,
       *       id: 'fake',
       *       totalSpecs: total,
       *       completedSpecs: completed,
       *       scheduledToCompleteAt,
       *     },
       *   }
       * })
       *
       */
      stubSubscriptionEvent<T extends TypedDocumentNode<any, any>>(
        document: T,
        emitEvent: () => ResultOf<T>
      ): Cypress.Chainable<ClientTestContext>
    }
  }
}
