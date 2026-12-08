# Migrating the app from Vue to React

The Cypress app UI (`packages/app`, `packages/launchpad` and `packages/frontend-shared`) is moving from Vue 3 to React 18 one slice at a time, and every slice ships on its own. Until a page is fully ported, React components render inside Vue pages as islands (see [`ReactIsland`](../packages/frontend-shared/src/react-island/ReactIsland.ts) and the notes in [`frontend-shared/AGENTS.md`](../packages/frontend-shared/AGENTS.md)).

## GraphQL with urql

### One client, one cache

React components use urql's React bindings (the `urql` package) with the same `Client` that `makeUrqlClient` creates for Vue, so both frameworks read and write one graphcache. You don't wire this up yourself: in a Vue app that installed urql with `app.use(urql, client)`, which the app, Launchpad and the component-test mounts all do, every island renders inside urql's React `Provider` holding that client. That means:

- A query that Vue already ran is answered from the cache when React asks for it, and the other way round.
- A subscription, mutation or `pushFragment` update that changes an entity re-renders every Vue and React component that reads it.
- In component tests, the test client that `cy.mount` and `cy.mountFragment` install reaches islands too, so stubbed queries, `cy.stubMutationResolver` and `cy.stubSubscriptionEvent` work for React components as they do for Vue ones.

[`graphqlReact.vue.cy.tsx`](../packages/app/src/graphqlReact.vue.cy.tsx) shows all of this, with a React and a Vue component reading the same query.

### Writing a query in a React component

Tag the document with `gql` from `@urql/core`, run `yarn workspace @packages/data-context build:graphql`, and pass the generated document to the hook:

```tsx
/** @jsxImportSource react */
import { gql } from '@urql/core'
import { useQuery } from 'urql'
import { ProjectTitleDocument } from '../generated/graphql'

gql`
query ProjectTitle {
  currentProject {
    id
    title
  }
}
`

export function ProjectTitle () {
  const [{ data }] = useQuery({ query: ProjectTitleDocument })

  return <h1>{data?.currentProject?.title}</h1>
}
```

Codegen collects `gql` documents from `.tsx` files the same way it does from `.vue` files, and the generated `TypedDocumentNode` types `data` and `variables` for urql's React hooks.

For subscriptions in `packages/app`, use `useSubscription` from [`graphqlReact.ts`](../packages/app/src/graphqlReact.ts) rather than urql's own. It logs each subscription it starts to the `cypress:app:graphql-subscription` [debug namespace](./debug-logs.md), as the Vue wrapper in `graphql.ts` does.

### Versions

`urql` is pinned to 2.2.2, the newest release whose `@urql/core` range accepts the 2.4.4 that the Vue bindings use. 2.2.3 needs `@urql/core` `^2.6.1`, which would install a second core. Upgrade `urql`, `@urql/core` and `@urql/vue` together, and check that `yarn.lock` still holds a single `@urql/core`.

## Operation names are a contract

Port a query, mutation, subscription or fragment with the name it has in Vue. Names leave the app in two ways:

- **Request URLs.** [`urqlExchangeNamedRoute.ts`](../packages/frontend-shared/src/graphql/urqlExchangeNamedRoute.ts) appends `<kind>-<OperationName>` to the GraphQL URL, such as `/__cypress/graphql/query-Debug`. E2E specs intercept these URLs.
- **Cypress Cloud.** Queries for Cloud fields are delegated to Cypress Cloud's `/test-runner-graphql` endpoint, whose router is `packages/dashboard-server/src/routers/addTrGraphqlRouter.ts` in `cypress-services`. It records every operation name in Honeycomb as `graphqlOperation` and tags its database queries with it, so a renamed operation splits its analytics history in two.

The router also keys data-collection events on two names. A rename breaks these silently:

- **`RelevantRunsDataSource_RunsByCommitShas`** records `runDataPolled` (sampled at 0.1%) when the variables include `projectSlug` and `shas`. The query lives in [`RelevantRunsDataSource.ts`](../packages/data-context/src/sources/RelevantRunsDataSource.ts).
- **`Debug_currentProject_cloudProject_cloudProjectBySlug`** records `debugPageViewed` when the variables include `_v0_slug` and `runNumber`. `CloudDataSource.makeOperationName` builds this name from the app's operation name and the path to the Cloud field, so it comes from `query Debug` in [`Debug.vue`](../packages/app/src/pages/Debug.vue). When you port the Debug page, keep the operation name `Debug`, the field path `currentProject.cloudProject.cloudProjectBySlug` and the `runNumber` variable.

Other names that reach Cloud are built the same way, as `<OperationName>_<field path>`, or as `batchTestRunnerExecutionQuery_<fields>` for batched queries, so the rule is the same for all of them: keep the operation name and the shape of the path to the Cloud field.
