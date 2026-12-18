/** @jsxImportSource react */
import Button from '@cypress-design/react-button'
import { IconActionAddCircleLarge } from '@cypress-design/react-icon'
import Tabs from '@cypress-design/react-tabs'
import Textbox from '@cypress-design/react-textbox'

const specTabs = [
  { id: 'specs', label: 'Specs', 'aria-controls': 'specs-panel' },
  { id: 'runs', label: 'Runs', 'aria-controls': 'runs-panel' },
]

export function ReactDesignSystemSample () {
  return (
    <section data-cy="react-design-system">
      <IconActionAddCircleLarge data-cy="react-icon" fillColor="indigo-500" strokeColor="white" />
      <Button data-cy="react-button" variant="indigo-dark" size="32">
        Run 3 specs
      </Button>
      <Tabs data-cy="react-tabs" tabs={specTabs} activeId="specs" />
      <Textbox data-cy="react-textbox" defaultValue="cypress/e2e/login.cy.ts" />
      <Textbox data-cy="react-textbox-disabled" defaultValue="cypress/e2e/checkout.cy.ts" disabled />
    </section>
  )
}
