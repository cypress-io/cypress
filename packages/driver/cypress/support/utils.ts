import { byDriver } from './driver'

const { $, _, Promise } = Cypress

// the reporter renders inside a same-origin iframe in the runner UI, so
// reporter queries must target that document
const getReporterDocument = () => {
  return top!.document.querySelector<HTMLIFrameElement>('#reporter-frame')!.contentDocument!
}

export const getCommandLogWithText = (command, type?) => {
  if (!type) {
    type = 'method'
  }

  // Open current test if not already open, so we can find the command log
  cy.$$('.runnable-active .collapsible:not(.is-open) .collapsible-header', getReporterDocument()).click()

  return cy
  .$$(`.test.runnable-active .command-${type}:contains(${command})`, getReporterDocument())
  .closest('.command')
}

// This work around is super hacky to get the appState from the Test Mobx Observable Model
// this is needed to pause the runner to assert on the test
export const findAppStateFromTest = function (dom) {
  const key = _.keys(dom).find((key) => key.startsWith('__reactFiber')) as string
  const internalInstance = dom[key]

  if (internalInstance == null) return null

  return internalInstance._debugOwner
    ? internalInstance._debugOwner.memoizedProps.model.store.appState
    : internalInstance.return.memoizedProps.model.store.appState
}

export const clickCommandLog = (sel, type?) => {
  // trigger the LONG_RUNNING_THRESHOLD to display the command line
  // this adds time to test but makes a more accurate test as React 18+ does not rerender when setting internals
  // eslint-disable-next-line cypress/no-unnecessary-waiting -- LONG_RUNNING_THRESHOLD has to pass before the command shows in the log
  return cy.wait(2000)
  .then(() => {
    const commandLogEl = getCommandLogWithText(sel, type)

    const activeTestEl = commandLogEl[0].closest('li.test.runnable.runnable-active')

    // We are manually manipulating the state of the appState to stop the runner.
    // This does NOT happen in the wild and is only for testing purposes.
    const appStateInstance = findAppStateFromTest(activeTestEl)

    if (!appStateInstance) {
      assert(false, 'failed to get command log React instance')
    }

    // forces the runner off (NOTE: this will break auto scrolling in open mode for tests that use this helper specifically)
    appStateInstance.isRunning = false
    const inner = $(commandLogEl).find('.command-wrapper-text')

    inner.get(0).click()

    // retry until the reporter repaints
    cy.wrap(null, { log: false }).should(() => {
      // make sure command was pinned, otherwise throw a better error message
      expect(cy.$$('.runnable-active .command-pin', getReporterDocument()).length, 'command should be pinned').ok
    })
  })
}

const wrapped = (obj) => cy.wrap(obj, { log: false })

export const shouldBeCalled = (stub) => wrapped(stub).should('be.called')

export const shouldBeCalledOnce = (stub) => wrapped(stub).should('be.calledOnce')

export const shouldBeCalledWithCount = (num) => (stub) => wrapped(stub).should('have.callCount', num)

export const shouldNotBeCalled = (stub) => wrapped(stub).should('not.be.called')

// The driver runs in the runner's window, so its timers are top's, not the spec's.
// cy.spy can't wrap that setTimeout: each call it records updates the spy's command
// log entry through a debounced setTimeout, which recurses.
export const spyOnDriverSetTimeout = () => {
  const spy = Cypress.sinon.spy(top!, 'setTimeout')

  Cypress.once('test:after:run', () => spy.restore())

  return spy
}

export const assertLogLength = (logs, expectedLength) => {
  const receivedLogs = logs.map((x, index) => `\n\n${index} - ${x.get('name')}: ${x.get('message')}`).join('\n')

  expect(logs.length).to.eq(expectedLength, `received ${logs.length} logs when we expected ${expectedLength}: [${receivedLogs}]`)
}

export const findCrossOriginLogs = (consolePropCommand, logMap, matchingOrigin) => {
  const matchedLogs = Array.from(logMap.values()).filter((log: any) => {
    const props = log.get()

    return props.name === consolePropCommand && props.id.includes(matchingOrigin)
  })

  // While we'd expect the incoming log order to be deterministic, in practice we've found it fairly
  // flakey. Sorting here eliminates this, resulting in far more reliable tests.
  const logAttrs = matchedLogs.map((log: any) => log.get()).sort()

  return logAttrs.length === 1 ? logAttrs[0] : logAttrs
}

// Defines `window[name]` in the AUT as a stub aliased `alias`, for code added with `.evaluate()`
// to call, since that code runs in the AUT and can't close over the stub
export const defineWindowStub = (name: string, alias: string) => {
  const stub = cy.stub().as(alias)

  cy.window({ log: false }).then((win) => {
    Reflect.set(win, name, stub)
  })

  return stub
}

// For checking that an action didn't wait for an element's animation, e.g. with `waitForAnimations: false`
// or a large `animationDistanceThreshold`, under the experimental driver. Its agent's retries reach the
// spec as command:retry events only as fast as it reports them, so counting them depends on load.
// Instead, the element records its width when `event` fires, partway through a long animation.
export const expectActedWhileAnimating = (selector: string, event: string, act: () => void) => {
  cy.get(selector).evaluate({ args: { event } }, ([el]: HTMLElement[], { event }: { event: string }) => {
    el.addEventListener(event, () => {
      el.dataset.widthWhenActed = String(el.getBoundingClientRect().width)
    }, { once: true })

    el.animate([{ width: getComputedStyle(el).width }, { width: '30em' }], { duration: 3000, fill: 'forwards' })
  })

  act()

  cy.get(selector).evaluate(([el]: HTMLElement[]) => {
    const animatedWidth = parseFloat(getComputedStyle(document.documentElement).fontSize) * 30

    return Number(el.dataset.widthWhenActed) < animatedWidth
  }).should('be.true')
}

// The AUT calls the stub for `button:click` as `window.__cyListener_button_click`, since the
// experimental driver defines a stub assigned to the window locator as a global of that name
const remoteListenerName = (elName: string, evtName: string) => `__cyListener_${elName}_${evtName}`

const attachRemoteListeners = (listenerArr: string[], selector: string, elName: string) => {
  listenerArr.forEach((evtName) => {
    defineWindowStub(remoteListenerName(elName, evtName), `${elName}:${evtName}`)
  })

  cy.get(selector, { log: false }).evaluate({ args: { names: listenerArr.map((evtName): [string, string] => [evtName, remoteListenerName(elName, evtName)]) }, log: false }, (targets: HTMLElement[], { names }: { names: [string, string][] }) => {
    targets.forEach((target) => {
      names.forEach(([evtName, globalName]) => {
        target.addEventListener(evtName, (event) => {
          // an Event doesn't survive JSON, so the stub gets its primitive fields, such as `type`, `key` and `clientX`
          const fields: Record<string, unknown> = {}

          for (const key in event) {
            const value = event[key]

            if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
              fields[key] = value
            }
          }

          window[globalName](fields)
        })
      })
    })
  })
}

// Attaches a stub aliased `<name>:<event>` for each event to each element. An element is given as
// a jQuery object, which only the legacy driver can reach, or as a selector, which works with both.
export const attachListeners = (listenerArr: string[]) => {
  return (els: Record<string, JQuery | string>) => {
    _.each(els, (el, elName) => {
      if (typeof el !== 'string') {
        return listenerArr.forEach((evtName) => {
          el.on(evtName, cy.stub().as(`${elName}:${evtName}`))
        })
      }

      byDriver({
        legacy: () => {
          listenerArr.forEach((evtName) => {
            cy.$$(el).on(evtName, cy.stub().as(`${elName}:${evtName}`))
          })
        },
        experimental: () => attachRemoteListeners(listenerArr, el, elName),
      })
    })
  }
}

const getAllFn = (...aliases) => {
  let getFns

  if (aliases.length > 1) {
    const aliasArray = _.isArray(aliases[1]) ? aliases[1] : aliases[1].split(' ')

    getFns = aliasArray.map((alias) => cy.now('get', `@${aliases[0]}:${alias}`))
  } else {
    getFns = aliases[0].split(' ').map((alias) => cy.now('get', `@${aliases[0]}:${alias}`))
  }

  return () => getFns.map((fn) => fn())
}

const shouldWithTimeout = (cb, timeout = 250) => {
  cy.wrap({}, { timeout }).should(cb)
}

export const keyEvents = [
  'keydown',
  'keyup',
  'keypress',
  'input',
  'textInput',
]

export const mouseClickEvents = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']

export const mouseHoverEvents = [
  'pointerout',
  'pointerleave',
  'pointerover',
  'pointerenter',
  'mouseout',
  'mouseleave',
  'mouseover',
  'mouseenter',
  'pointermove',
  'mousemove',
]

export const focusEvents = ['focus', 'focusin']

export const attachKeyListeners = attachListeners(keyEvents)

export const attachFocusListeners = attachListeners(focusEvents)

export const attachMouseClickListeners = attachListeners(mouseClickEvents)

export const attachMouseHoverListeners = attachListeners(mouseHoverEvents)

// Browser detection utilities
export const isFirefox = Cypress.isBrowser('firefox')

export const isWebKit = Cypress.isBrowser('webkit')

// trim new lines at the end of innerText
// due to changing browser versions implementing
// this differently
export const trimInnerText = ($el) => {
  return _.trimEnd($el.get(0).innerText, '\n')
}

export const makeRequestForCookieBehaviorTests = (
  win: Cypress.AUTWindow,
  url: string,
  client: 'fetch' | 'xmlHttpRequest' = 'xmlHttpRequest',
  credentials: 'same-origin' | 'include' | 'omit' | boolean = false,
) => {
  if (client === 'fetch') {
    // if a boolean is specified, make sure the default is applied
    credentials = Cypress._.isBoolean(credentials) ? 'same-origin' : credentials

    return win.fetch(url, { credentials })
  }

  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()

    xhr.open('GET', url)
    xhr.withCredentials = Cypress._.isBoolean(credentials) ? credentials : false
    xhr.onload = function () {
      resolve(xhr.response)
    }

    xhr.onerror = function () {
      reject(xhr.response)
    }

    xhr.send()
  })
}

function runCommands () {
  cy.readFile('cypress/fixtures/app.json')
  cy.writeFile('cypress/_test-output/written.json', 'contents')
  cy.task('return:arg', 'arg')
  cy.get('#basic').selectFile('cypress/fixtures/valid.json')
  if (!Cypress.isBrowser({ family: 'webkit' })) {
    cy.origin('http://foobar.com:3500', () => {})
  }
}

export const runImportedPrivilegedCommands = runCommands

declare global {
  interface Window {
    runGlobalPrivilegedCommands: () => void
  }
}

window.runGlobalPrivilegedCommands = runCommands

Cypress.Commands.add('runSupportFileCustomPrivilegedCommands', runCommands)

Cypress.Commands.addQuery('getAll', getAllFn)

Cypress.Commands.add('shouldWithTimeout', shouldWithTimeout)

const chaiSubset = require('chai-subset')

chai.use(chaiSubset)

// Stubs Cypress.automation to fail loudly on any call a test hasn't stubbed. The experimental driver
// drives the AUT through Cypress.automation, with `remote:` messages such as the page's
// `window:before:load` handlers and `:aut:` ones such as `get:aut:url` on a visit, so under it
// those still reach the server.
export const stubAutomationStrictly = (): sinon.SinonStub => {
  return byDriver({
    legacy: () => cy.stub(Cypress, 'automation').rejects(new Error('Cypress.automation was not stubbed')),
    experimental: () => {
      const automation = cy.stub(Cypress, 'automation').rejects(new Error('Cypress.automation was not stubbed'))

      automation.withArgs(Cypress.sinon.match(/^remote:|:aut:/)).callThrough()

      return automation
    },
  })
}

// For setup that reaches the AUT in a suite that lowers defaultCommandTimeout for the command it
// tests: a round trip to the AUT can take longer than that lowered timeout
export const SETUP_TIMEOUT = 4000

// Spies on the Bluebird `.timeout()` that commands use to apply their timeout. Under the experimental
// driver a logged spy call takes a snapshot, which it waits on with `.timeout()`, so logging the
// spy would never end.
export const spyOnPromiseTimeout = (): sinon.SinonSpy => {
  return byDriver({
    legacy: () => cy.spy(Promise.prototype, 'timeout'),
    experimental: () => cy.spy(Promise.prototype, 'timeout').log(false),
  })
}
