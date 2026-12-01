// bench-tags: dom, typing, intercept, navigation
import type { Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import content from '../../../cypress/fixtures/auth-content.json'
import { latestEmail } from '../../../shared/node-helpers'

const { contact, incompleteContact, newsletter } = content

const isPost = (path: string) => (res: Response) => res.request().method() === 'POST' && new URL(res.url()).pathname === path

test.describe('Content pages', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Contact tickets and newsletter sign-ups persist, and ticket numbers start at FH-10001 after a reset.
    await resetDb()
  })

  test('FAQ accordion opens only the clicked item and toggles items independently', async ({ page }) => {
    await page.goto('/faq')
    await expect(page).toHaveTitle('FAQ · Fernhill Outfitters')

    const items = page.getByTestId('faq-item')

    await expect(items).toHaveCount(10)

    for (let i = 0; i < 10; i++) {
      const item = items.nth(i)

      await expect(item).toHaveAttribute('data-open', 'false')
      await expect(item.getByTestId('faq-question')).toHaveAttribute('aria-expanded', 'false')
      await expect(item.getByTestId('faq-answer')).toBeHidden()
    }

    const first = page.locator('[data-test="faq-item"][data-id="1"]')
    const third = page.locator('[data-test="faq-item"][data-id="3"]')
    const open = page.locator('[data-test="faq-item"][data-open="true"]')

    await expect(first.getByTestId('faq-question')).toContainText('How long does shipping take?')
    await first.getByTestId('faq-question').click()
    await expect(first.getByTestId('faq-question')).toHaveAttribute('aria-expanded', 'true')
    await expect(first.getByTestId('faq-answer')).toBeVisible()
    await expect(first.getByTestId('faq-answer')).toContainText('Standard shipping takes 5–7 business days')
    await expect(open).toHaveCount(1)
    await expect(open).toHaveAttribute('data-id', '1')

    await third.getByTestId('faq-question').click()
    await expect(third.getByTestId('faq-answer')).toBeVisible()
    await expect(third.getByTestId('faq-answer')).toContainText('Unused gear can be returned within 60 days')
    await expect(open).toHaveCount(2)

    await first.getByTestId('faq-question').click()
    await expect(first.getByTestId('faq-answer')).toBeHidden()
    await expect(open).toHaveCount(1)
    await expect(open).toHaveAttribute('data-id', '3')
  })

  test('validates the contact form before sending it', async ({ page }) => {
    const contactRequests: string[] = []

    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/contact') contactRequests.push(req.url())
    })

    await page.goto('/contact')
    await page.getByTestId('contact-submit').click()

    await expect(page.getByTestId('contact-error-name')).toHaveText('Enter your name')
    await expect(page.getByTestId('contact-error-email')).toHaveText('Enter a valid email address')
    await expect(page.getByTestId('contact-error-topic')).toHaveText('Choose a topic')
    await expect(page.getByTestId('contact-error-message')).toHaveText('Tell us a little more (at least 20 characters)')
    await expect(page.getByTestId('contact-form').locator('[aria-invalid="true"]')).toHaveCount(4)

    await page.getByTestId('contact-name').fill(incompleteContact.name)
    await page.getByTestId('contact-email').fill(incompleteContact.email)
    await page.getByTestId('contact-topic').selectOption(incompleteContact.topic)
    await page.getByTestId('contact-message').fill(incompleteContact.message)
    await page.getByTestId('contact-submit').click()

    await expect(page.getByTestId('contact-error-name')).toHaveCount(0)
    await expect(page.getByTestId('contact-error-topic')).toHaveCount(0)
    await expect(page.getByTestId('contact-error-email')).toHaveText('Enter a valid email address')
    await expect(page.getByTestId('contact-error-message')).toHaveText('Tell us a little more (at least 20 characters)')
    await expect(page.getByTestId('contact-form').locator('[aria-invalid="true"]')).toHaveCount(2)
    expect(contactRequests).toHaveLength(0)
  })

  test('sends the contact form and shows the ticket reference', async ({ page, baseURL }) => {
    await page.goto('/contact')

    await page.getByTestId('contact-name').fill(contact.name)
    await page.getByTestId('contact-email').fill(contact.email)
    await page.getByTestId('contact-topic').selectOption({ label: contact.topicLabel })
    await expect(page.getByTestId('contact-topic')).toHaveValue(contact.topic)
    await page.getByTestId('contact-message').fill(contact.message)

    const sent = page.waitForResponse(isPost('/api/contact'))

    await page.getByTestId('contact-submit').click()

    const response = await sent

    expect(await response.request().headerValue('content-type')).toContain('application/json')
    expect(response.request().postDataJSON()).toEqual({ name: contact.name, email: contact.email, topic: contact.topic, message: contact.message })
    expect(response.status()).toBe(201)
    expect(await response.json()).toEqual({ ticketId: 'FH-10001' })
    await expect(page.getByTestId('contact-success')).toHaveText('Thanks, Liam! We\'ll reply within 1 business day. Your reference is FH-10001.')
    await expect(page.getByTestId('contact-ticket')).toHaveText('FH-10001')
    expect((await latestEmail(baseURL!, contact.email))?.subject).toBe('We received your message [FH-10001]')

    await page.getByTestId('contact-another').click()
    await expect(page.getByTestId('contact-form')).toBeVisible()
    await expect(page.getByTestId('contact-name')).toHaveValue('')
    await expect(page.getByTestId('contact-message')).toHaveValue('')
  })

  test('signs up for the newsletter from the footer', async ({ page, baseURL }) => {
    const signups: string[] = []

    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/newsletter') signups.push(req.url())
    })

    await page.goto('/about')

    const footer = page.getByTestId('footer')

    await footer.scrollIntoViewIfNeeded()

    const email = footer.getByTestId('newsletter-email')
    const submit = footer.getByTestId('newsletter-submit')

    await email.fill(newsletter.invalidEmail)
    await submit.click()
    await expect(footer.getByTestId('newsletter-error')).toHaveText('Enter a valid email address')
    await expect(email).toHaveAttribute('aria-invalid', 'true')

    await email.fill(newsletter.newSubscriber)

    let signup = page.waitForResponse(isPost('/api/newsletter'))

    await submit.click()

    const created = await signup

    expect(created.request().postDataJSON()).toEqual({ email: newsletter.newSubscriber })
    expect(created.status()).toBe(201)
    await expect(footer.getByTestId('newsletter-success')).toHaveText('Thanks! Check your inbox for a welcome email.')
    await expect(email).toHaveValue('')
    await expect(footer.getByTestId('newsletter-error')).toHaveCount(0)

    await email.fill(newsletter.existingSubscriber)
    signup = page.waitForResponse(isPost('/api/newsletter'))
    await submit.click()
    expect((await signup).status()).toBe(409)
    await expect(footer.getByTestId('newsletter-error')).toHaveText('You\'re already subscribed.')
    await expect(footer.getByTestId('newsletter-success')).toHaveCount(0)

    expect(signups).toHaveLength(2)
    expect((await latestEmail(baseURL!, newsletter.newSubscriber))?.subject).toBe('Welcome to the Fernhill Field Notes')
  })

  test('shows the 404 page for an unknown route with a link home', async ({ page, baseURL }) => {
    await page.goto('/trail-maps/mount-hood-loop')
    await expect(page.getByTestId('not-found')).toBeVisible()
    await expect(page.getByTestId('not-found').locator('h1')).toHaveText('Page not found')
    await expect(page).toHaveTitle('Page not found · Fernhill Outfitters')

    await expect(page.getByTestId('not-found-home')).toHaveAttribute('href', '/')
    await page.getByTestId('not-found-home').click()
    await expect(page).toHaveURL(`${baseURL}/`)
    await expect(page.getByTestId('home-hero')).toBeVisible()
    await expect(page).toHaveTitle('Fernhill Outfitters · Gear for every trail')

    await page.goBack()
    await expect(page).toHaveURL(`${baseURL}/trail-maps/mount-hood-loop`)
    await expect(page.getByTestId('not-found')).toBeVisible()
  })

  test('shows the about page title and links', async ({ page, baseURL }) => {
    await page.goto('/')
    await page.getByTestId('nav-about').click()

    await expect(page).toHaveURL(`${baseURL}/about`)
    await expect(page).toHaveTitle('About us · Fernhill Outfitters')
    await expect(page.getByTestId('nav-about')).toHaveClass(/\bactive\b/)
    await expect(page.getByTestId('about').locator('h1')).toHaveText('About Fernhill Outfitters')

    const values = page.getByTestId('about-values').locator('li')

    await expect(values).toHaveCount(3)
    await expect(values.first()).toContainText('Gear should last.')
    await expect(page.getByTestId('about').getByRole('link', { name: 'read the Journal' })).toHaveAttribute('href', '/journal')
    await expect(page.getByTestId('footer-about')).toHaveAttribute('href', '/about')

    await page.getByTestId('about-contact').click()
    await expect(page).toHaveURL(`${baseURL}/contact`)
    await expect(page).toHaveTitle('Contact us · Fernhill Outfitters')

    await page.goBack()
    await expect(page).toHaveURL(`${baseURL}/about`)
    await expect(page).toHaveTitle('About us · Fernhill Outfitters')
  })
})
