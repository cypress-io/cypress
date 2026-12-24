import ListRowHeader from './ListRowHeader.vue'
import { faker } from '@faker-js/faker'
import { IconFileChangesAdded, IconActionAdd } from '@cypress-design/vue-icon'
// tslint:disable-next-line: no-implicit-dependencies - unsure how to handle these
import Button from '@cy/components/Button.vue'

faker.seed(1)

const description = faker.hacker.phrase()
const header = faker.system.directoryPath()
const iconSelector = '[data-testid=file-added-icon]'
const listRowSelector = '[data-testid=list-row-header]'
const descriptionSelector = '[data-testid=list-row-description]'
const middleSlotSelector = '[data-testid=list-row-middle]'
const rightSlotSelector = '[data-testid=list-row-right]'

describe('<ListRowHeader />', () => {
  it('renders all supported slots', () => {
    cy.mount(() => (
      <div class="text-center p-4">
        <ListRowHeader
          // @ts-expect-error - vSlots is a Vue JSX prop the component props do not declare
          vSlots={{
            icon: () => <IconFileChangesAdded data-testid="file-added-icon" />,
            description: () => <p data-testid="list-row-description">{ description }</p>,
            header: () => <>{ header }</>,
            middle: () => <span data-testid="list-row-middle"><IconActionAdd />Add</span>,
            right: () => <Button data-testid="list-row-right">Act</Button>,
          }}
        />
      </div>
    )).get(iconSelector)
    .should('be.visible')
    .get(descriptionSelector)
    .should('contain.text', description)
    .get(middleSlotSelector)
    .should('contain.text', 'Add')
    .get(rightSlotSelector)
    .should('contain.text', 'Act')
  })

  it('renders a minimal example with an icon and description', () => {
    cy.mount(() => (
      <div class="text-center p-4" data-testid="list-row-header">
        <ListRowHeader
          icon={() => <IconFileChangesAdded data-testid="file-added-icon" />}
          description={description}
          // @ts-expect-error - vSlots is a Vue JSX prop the component props do not declare
          vSlots={{
            header: () => <>{ header }</>,
          }}
        />
      </div>
    ))
    .get(listRowSelector)
    .should('contain.text', description)
    .and('contain.text', header)
    .get(iconSelector)
    .should('be.visible')
  })
})
