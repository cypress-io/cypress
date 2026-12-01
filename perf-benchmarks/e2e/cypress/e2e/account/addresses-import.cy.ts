// bench-tags: files, intercept, request, dom
const IMPORT_CSV = 'cypress/fixtures/account-addresses.csv'
const ERRORS_CSV = 'cypress/fixtures/account-addresses-errors.csv'
const SEED_LABELS = ['Home', 'Work']
const EXPECTED_ERRORS = [
  { line: 3, message: 'Unknown state "ZZ"' },
  { line: 5, message: 'Missing name' },
  { line: 7, message: 'Unsupported country "FR"' },
  { line: 8, message: 'Invalid ZIP code "9740"' },
]

type CsvRow = Record<string, string>

interface ImportResult {
  imported: number
  errors: Array<{ line: number, message: string }>
}

// The card's text: name, street (with line 2), then "City, ST ZIP · Country".
const addressText = (row: CsvRow) => `${row.name}${row.line1}${row.line2 ? `, ${row.line2}` : ''}${row.city}, ${row.state} ${row.zip} · ${row.country}`
const card = (id: number) => cy.get(`[data-test="address-card"][data-id="${id}"]`)

describe('Account address import', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.intercept('POST', '/api/me/addresses/import').as('import')
    cy.visit('/account/addresses')
    cy.getByTest('address-card').should('have.length', SEED_LABELS.length)
  })

  it('imports a CSV file of addresses', () => {
    cy.title().should('eq', 'Addresses · Fernhill Outfitters')
    cy.getByTest('addresses-import-input').selectFile(IMPORT_CSV)

    cy.fixture('account-addresses.csv').then((csv: string) => {
      cy.wait('@import').then(({ request, response }) => {
        expect(request.headers['content-type']).to.equal('text/csv')
        expect(request.body).to.equal(csv)
        expect(response?.statusCode).to.equal(200)
        expect(response?.body.imported).to.equal(4)
        expect(response?.body.errors).to.deep.equal([])
      })
    })
    cy.getByTest('addresses-import-result')
      .should('have.attr', 'data-imported', '4')
      .and('have.attr', 'data-errors', '0')
    cy.getByTest('addresses-import-summary').should('have.text', 'Imported 4 addresses')
    cy.getByTest('addresses-import-errors').should('not.exist')
    cy.getByTest('addresses-import-loading').should('not.exist')
  })

  it('shows the imported rows in the address list', () => {
    cy.task<CsvRow[]>('csv:parse', { path: IMPORT_CSV }).then((rows) => {
      cy.getByTest('addresses-import-input').selectFile(IMPORT_CSV)
      cy.getByTest('addresses-import-summary').should('have.text', `Imported ${rows.length} addresses`)

      cy.getByTest('address-card')
        .should('have.length', SEED_LABELS.length + rows.length)
        .each(($card, index) => {
          if (index < SEED_LABELS.length) {
            cy.wrap($card).getByTest('address-label').should('have.text', SEED_LABELS[index])

            return
          }

          const row = rows[index - SEED_LABELS.length]

          cy.wrap($card).should('have.attr', 'data-default', 'false').within(() => {
            cy.getByTest('address-label').should('have.text', row.label)
            cy.getByTest('address-text').should('have.text', addressText(row))
            cy.getByTest('address-set-default').should('be.visible')
          })
        })
    })

    cy.get('[data-test="address-card"][data-default="true"]')
      .should('have.length', 1)
      .getByTest('address-label')
      .should('have.text', 'Home')
  })

  it('reports invalid rows with their line numbers', () => {
    cy.getByTest('addresses-import-input').selectFile(ERRORS_CSV)

    cy.wait('@import').its('response.body').should((body: ImportResult) => {
      expect(body.imported).to.equal(2)
      expect(body.errors).to.deep.equal(EXPECTED_ERRORS)
    })
    cy.getByTest('addresses-import-result')
      .should('have.attr', 'data-imported', '2')
      .and('have.attr', 'data-errors', String(EXPECTED_ERRORS.length))
    cy.getByTest('addresses-import-summary').should('have.text', 'Imported 2 addresses, 4 rows skipped')
    cy.getByTest('addresses-import-errors').within(() => {
      cy.getByTest('addresses-import-error')
        .should('have.length', EXPECTED_ERRORS.length)
        .each(($item, index) => {
          const { line, message } = EXPECTED_ERRORS[index]

          expect($item).to.have.attr('data-id', String(line))
          expect($item).to.have.text(`Line ${line}: ${message}`)
        })
    })
    cy.getByTest('address-card').should('have.length', SEED_LABELS.length + 2)
  })

  it('imports exactly the valid rows of the file it read', () => {
    cy.readFile(ERRORS_CSV).then((text: string) => {
      const lines = text.split('\r\n')

      cy.getByTest('addresses-import-input').selectFile(ERRORS_CSV)

      cy.wait('@import').its('response.body').then(({ imported, errors }: ImportResult) => {
        const failed = new Set(errors.map((error) => error.line))
        // Line 1 is the header; blank lines are skipped but still counted.
        const valid = lines
          .map((content, index) => ({ line: index + 1, content }))
          .filter(({ line, content }) => line > 1 && content.trim() !== '' && !failed.has(line))
        const validLabels = valid.map(({ content }) => content.split(',')[0])

        expect(imported, 'imported rows').to.equal(valid.length)
        errors.forEach(({ line }) => expect(lines[line - 1].trim(), `line ${line}`).not.to.equal(''))

        cy.getByTest('addresses-import-result').should('have.attr', 'data-imported', String(valid.length))
        cy.getByTest('address-label')
          .should('have.length', SEED_LABELS.length + valid.length)
          .then(($labels) => Cypress._.map($labels, (label) => label.textContent))
          .should('deep.equal', [...SEED_LABELS, ...validLabels])
        cy.request('/api/me/addresses').its('body.items').should('have.length', SEED_LABELS.length + valid.length)
      })
    })
  })

  it('deletes an address after confirming', () => {
    cy.intercept('DELETE', '/api/me/addresses/*').as('deleteAddress')

    card(1).should('have.attr', 'data-default', 'true').within(() => {
      cy.getByTest('address-label').should('have.text', 'Home')
      cy.getByTest('address-delete').click()
      cy.getByTest('address-delete-cancel').click()
      cy.getByTest('address-delete-confirm').should('not.exist')
      cy.getByTest('address-delete').click()
      cy.getByTest('address-delete-confirm').click()
    })

    cy.wait('@deleteAddress').then(({ request, response }) => {
      expect(new URL(request.url).pathname).to.equal('/api/me/addresses/1')
      expect(response?.statusCode).to.equal(204)
    })
    cy.getByTest('toast-message').should('have.text', 'Deleted “Home”')
    cy.getByTest('address-card').should('have.length', 1)
    // Deleting the default makes the next address the default.
    card(2).should('have.attr', 'data-default', 'true').within(() => {
      cy.getByTest('address-default-badge').should('have.text', 'Default')
      cy.getByTest('address-set-default').should('not.exist')
    })
    cy.get('@deleteAddress.all').should('have.length', 1)
  })

  it('sets another address as the default', () => {
    cy.intercept('POST', '/api/me/addresses/*/default').as('setDefault')

    card(2).within(() => {
      cy.getByTest('address-label').should('have.text', 'Work')
      cy.getByTest('address-default-badge').should('not.exist')
      cy.getByTest('address-set-default').click()
    })

    cy.wait('@setDefault').then(({ request, response }) => {
      expect(new URL(request.url).pathname).to.equal('/api/me/addresses/2/default')
      expect(response?.statusCode).to.equal(200)
      expect(response?.body.items.filter((a: { isDefault: boolean }) => a.isDefault).map((a: { id: number }) => a.id)).to.deep.equal([2])
    })
    cy.getByTest('toast-message').should('have.text', '“Work” is now your default address')
    card(2).should('have.attr', 'data-default', 'true').getByTest('address-default-badge').should('be.visible')
    card(1).should('have.attr', 'data-default', 'false').getByTest('address-set-default').should('be.visible')

    cy.reload()
    card(2).should('have.attr', 'data-default', 'true')
    cy.get('[data-test="address-card"][data-default="true"]').should('have.length', 1)
  })
})
