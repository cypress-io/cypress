import { createApp } from 'vue'
import { getOrCreateHelperDom, getSelectorHighlightStyles } from '../dom'
import type { PossibleAssertions, AddAssertion } from './types'
import type { App, StyleValue } from 'vue'

// Types
interface StudioAssertionsMenuArgs {
  $el: JQuery<HTMLElement>
  $body: JQuery<HTMLElement>
  props: {
    possibleAssertions: PossibleAssertions
    addAssertion: AddAssertion
    closeMenu: () => void
  }
}

interface EventTarget extends HTMLElement {
  className: string
}

// Constants
const EVENT_THROTTLE_MS = 100

// The menu's components pull in the whole @cypress-design icon registry, so
// they load the first time the menu opens instead of with the runner page.
let components: ReturnType<typeof importComponents> | undefined

function importComponents () {
  return Promise.all([
    import('./AssertionsMenu.ce.vue'),
    import('./AssertionType.ce.vue'),
    import('./AssertionOptions.ce.vue'),
  ]).then(([menu, type, options]) => ({ AssertionsMenu: menu.default, AssertionType: type.default, AssertionOptions: options.default }))
}

// State
let openRequest = 0
let app: App<Element> | null = null
let lastTarget: EventTarget | null = null
let lastTimeStamp = -1

// Helper functions
const MENU_CLASS = '__cypress-studio-assertions-menu'

function getStudioAssertionsMenuDom (body: HTMLElement, { AssertionsMenu, AssertionType, AssertionOptions }: Awaited<ReturnType<typeof importComponents>>) {
  return getOrCreateHelperDom({
    body,
    className: MENU_CLASS,
    css: `${AssertionsMenu.styles}\n${AssertionType.styles}\n${AssertionOptions.styles}`,
    studioActive: true,
  })
}

function classIncludes (el: EventTarget, className: string): boolean {
  return typeof el.className === 'string' && el.className.includes(className)
}

function shouldThrottleEvent (e: MouseEvent): boolean {
  return lastTarget === e.target && lastTimeStamp - e.timeStamp < EVENT_THROTTLE_MS
}

function dispatchEventToTarget (e: MouseEvent, targetClass: string): void {
  const paths = e.composedPath()

  for (const el of paths) {
    if (classIncludes(el as EventTarget, targetClass)) {
      el.dispatchEvent(new MouseEvent(e.type, e))
      break
    }
  }
}

function handleContainerClickOutside (e: MouseEvent, closeMenu: () => void): void {
  const target = e.target as HTMLElement

  const isMenuElement = target.closest('.assertions-menu') ||
      target.closest('.assertion-type') ||
      target.closest('.assertion-options') ||
      target.closest('.assertion-option')

  // Don't close menu if the click is on any menu-related elements
  if (isMenuElement) {
    return
  }

  closeMenu()
}

// Event handlers
function setupVueContainerListeners (vueContainer: HTMLElement, closeMenu: () => void): void {
  vueContainer.addEventListener('click', (e) => {
    const paths = e.composedPath()

    for (const el of paths) {
      if (classIncludes(el as EventTarget, 'single-assertion') ||
          classIncludes(el as EventTarget, 'assertion-option') ||
          (el instanceof HTMLElement && el.tagName === 'A' && classIncludes(el, 'close'))) {
        el.dispatchEvent(new MouseEvent('click', e))
        break
      }
    }

    // Add click handler to the Vue container to detect clicks outside the menu
    handleContainerClickOutside(e, closeMenu)
  })

  vueContainer.addEventListener('mouseover', (e) => {
    dispatchEventToTarget(e, 'assertion-type')
  })

  vueContainer.addEventListener('mouseout', (e) => {
    if (shouldThrottleEvent(e)) return

    lastTarget = e.target as EventTarget
    lastTimeStamp = e.timeStamp

    dispatchEventToTarget(e, 'assertion-type')
  })
}

// Component mounting
function mountAssertionsMenu (
  AssertionsMenu: Awaited<ReturnType<typeof importComponents>>['AssertionsMenu'],
  container: Element,
  jqueryElement: JQuery<HTMLElement>,
  possibleAssertions: PossibleAssertions,
  addAssertion: AddAssertion,
  closeMenu: () => void,
  highlightStyle: StyleValue,
): void {
  app = createApp(AssertionsMenu, {
    jqueryElement,
    possibleAssertions,
    addAssertion,
    closeMenu,
    highlightStyle,
  })

  app.mount(container)
}

function unmountAssertionsMenu (): void {
  if (app) {
    app.unmount()
    app = null
  }
}

// Public API
export async function openStudioAssertionsMenu ({ $el, $body, props }: StudioAssertionsMenuArgs): Promise<void> {
  const request = ++openRequest
  const loaded = await (components ??= importComponents())

  // Closed, or opened again, while the components were loading
  if (request !== openRequest) {
    return
  }

  const { vueContainer } = getStudioAssertionsMenuDom($body.get(0), loaded)

  setupVueContainerListeners(vueContainer, props.closeMenu)

  const selectorHighlightStyles = getSelectorHighlightStyles([$el.get(0)])[0]

  mountAssertionsMenu(
    loaded.AssertionsMenu,
    vueContainer,
    $el,
    props.possibleAssertions,
    props.addAssertion,
    props.closeMenu,
    selectorHighlightStyles,
  )
}

export function closeStudioAssertionsMenu ($body: JQuery<HTMLElement>): void {
  openRequest++
  unmountAssertionsMenu()
  $body.get(0).querySelector(`.${MENU_CLASS}`)?.remove()
}
