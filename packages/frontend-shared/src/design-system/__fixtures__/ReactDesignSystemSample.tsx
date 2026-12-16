/** @jsxImportSource react */
import Button from '@cypress-design/react-button'
import { IconActionAddCircleLarge } from '@cypress-design/react-icon'

export function ReactDesignSystemSample () {
  return (
    <section data-cy="react-design-system">
      <IconActionAddCircleLarge data-cy="react-icon" fillColor="indigo-500" strokeColor="white" />
      <Button data-cy="react-button" variant="indigo-dark" size="32">
        Run 3 specs
      </Button>
    </section>
  )
}
