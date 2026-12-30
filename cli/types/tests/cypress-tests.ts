// CypressLodashTests
{
  Cypress._ // $ExpectType LoDashStatic
  Cypress._.each([1], (item) => {
    item // $ExpectType number
  })
}

// CypressSinonTests
{
  Cypress.sinon // $ExpectType SinonStatic

  const stub = cy.stub()

  stub(2, 'foo')
  expect(stub).to.have.been.calledWith(Cypress.sinon.match.number, Cypress.sinon.match('foo'))

  const stub2 = Cypress.sinon.stub()

  stub2(2, 'foo')
  expect(stub2).to.have.been.calledWith(Cypress.sinon.match.number, Cypress.sinon.match('foo'))
}

// CypressJqueryTests
{
  Cypress.$ // $ExpectType JQueryStatic
  Cypress.$('selector') // $ExpectType JQuery<HTMLElement>
  Cypress.$('selector').click() // $ExpectType JQuery<HTMLElement>
}

// CypressAutomationTests
{
  Cypress.automation('hello') // $ExpectType Promise<any>
}

// CypressConfigTests
{
  // getters
  Cypress.config('baseUrl') // $ExpectType string | null
  Cypress.config().baseUrl // $ExpectType string | null

  // setters
  Cypress.config('baseUrl', '.') // $ExpectType void
  Cypress.config({ e2e: { baseUrl: '.' } }) // $ExpectError
  Cypress.config({ e2e: { baseUrl: null } }) // $ExpectError
  Cypress.config({ e2e: { baseUrl: '.' } }) // $ExpectError
  Cypress.config({ component: { baseUrl: '.', devServer: () => ({} as any) } }) // $ExpectError
  Cypress.config({ e2e: { indexHtmlFile: 'index.html' } }) // $ExpectError
  Cypress.config({ testIsolation: false }) // $ExpectError

  Cypress.config('taskTimeout') // $ExpectType number
  Cypress.config('testTimeout') // $ExpectType number
  Cypress.config('includeShadowDom') // $ExpectType boolean
  Cypress.config('keystrokeDelay') // $ExpectType number | null
}

// CypressEnvTests
{
  cy.env(['KEY_1', 'KEY_2']) // $ExpectType Chainable<Record<string, any>>
  cy.env(['KEY_1', 'KEY_2'], { log: false }) // $ExpectType Chainable<Record<string, any>>
  cy.env(['KEY_1', 'KEY_2'], { timeout: 1000 }) // $ExpectType Chainable<Record<string, any>>
  cy.env<{ KEY_1: string }>(['KEY_1'], { log: false, timeout: 1000 }) // $ExpectType Chainable<{ KEY_1: string; }>
  cy.env<{ KEY_1: string }>(['KEY_2']) // $ExpectError
  const widenedKeys = ['KEY_1']

  cy.env<{ KEY_1: string }>(widenedKeys) // $ExpectError
  const constKeys = ['KEY_1'] as const

  cy.env<{ KEY_1: string }>(constKeys) // $ExpectType Chainable<{ KEY_1: string; }>
}

// CypressExposeTests
{
  // Just making sure these are valid - no real type safety
  Cypress.expose('foo')
  Cypress.expose('foo', 'bar')
  Cypress.expose() // $ExpectType ObjectLike
  Cypress.expose<{ foo: string }>().foo // $ExpectType string
  Cypress.expose({
    foo: 'bar',
  })
}

// CypressStopTests
{
  Cypress.stop() // $ExpectType void
  Cypress.stop('foo') // $ExpectError
}

// CypressIsCyTests
{
  Cypress.isCy(cy) // $ExpectType boolean
  Cypress.isCy(undefined) // $ExpectType boolean

  const chainer = cy.wrap('foo').then(function () {
    if (Cypress.isCy(chainer)) {
      chainer // $ExpectType Chainable<string>
    }
  })
}

declare namespace Cypress {
  interface Chainable {
    newCommand: (arg: string) => Chainable<number>
    newQuery: (selector: string, options?: Partial<Timeoutable>) => Chainable<number>
  }
}

// CypressCommandsTests
{
  Cypress.Commands.add('newCommand', (arg) => {
    // $ExpectType string
    arg

    return
  })

  Cypress.Commands.add('newCommand', (arg) => {
    // $ExpectType string
    arg
  })

  Cypress.Commands.add('newCommand', function (arg) {
    this // $ExpectType Context
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: true }, (subject, arg) => {
    subject // $ExpectType any
    arg // $ExpectType string

    return
  })

  Cypress.Commands.add('newCommand', { prevSubject: false }, (arg: string) => {
    arg // $ExpectType string

    return
  })

  Cypress.Commands.add('newCommand', { prevSubject: 'optional' }, (subject, arg) => {
    subject // $ExpectType unknown
    arg // $ExpectType string

    return
  })

  Cypress.Commands.add('newCommand', { prevSubject: 'optional' }, (subject, arg) => {
    subject // $ExpectType unknown
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: ['optional'] }, (subject, arg) => {
    subject // $ExpectType unknown
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: 'document' }, (subject, arg) => {
    subject // $ExpectType Document
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: 'window' }, (subject, arg) => {
    subject // $ExpectType Window
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: 'element' }, (subject, arg) => {
    subject // $ExpectType JQueryWithSelector<HTMLElement>
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: ['element'] }, (subject, arg) => {
    subject // $ExpectType JQueryWithSelector<HTMLElement>
    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: ['element', 'document', 'window'] }, (subject, arg) => {
    if (subject instanceof Window) {
      subject // $ExpectType Window
    } else if (subject instanceof Document) {
      subject // $ExpectType Document
    } else {
      subject // $ExpectType JQueryWithSelector<HTMLElement>
    }

    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', { prevSubject: ['window', 'document', 'optional', 'element'] }, (subject, arg) => {
    if (subject instanceof Window) {
      subject // $ExpectType Window
    } else if (subject instanceof Document) {
      subject // $ExpectType Document
    } else if (subject) {
      subject // $ExpectType JQueryWithSelector<HTMLElement>
    } else {
      subject // $ExpectType void
    }

    arg // $ExpectType string
  })

  Cypress.Commands.add('newCommand', (arg) => {
    // $ExpectType string
    arg

    return cy.wrap(new Promise<number>((resolve) => {
      resolve(5)
    }))
  })

  Cypress.Commands.addAll({
    newCommand (arg) {
      // $ExpectType any
      arg
      this // $ExpectType Context

      return
    },
    newCommand2 (arg, arg2) {
      // $ExpectType any
      arg
      // $ExpectType any
      arg2
    },
    newCommand3: (arg) => {
      // $ExpectType any
      arg

      return
    },
    newCommand4: (arg) => {
      // $ExpectType any
      arg
    },
  })

  Cypress.Commands.addAll({ prevSubject: true }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType any
      arg // $ExpectType any

      return
    },
  })

  Cypress.Commands.addAll({ prevSubject: false }, {
    newCommand: (arg) => {
      arg // $ExpectType any

      return
    },
  })

  Cypress.Commands.addAll({ prevSubject: 'optional' }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType unknown
      arg // $ExpectType any

      return
    },
    newCommand2: (subject, arg) => {
      subject // $ExpectType unknown
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: ['optional'] }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType unknown
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: 'document' }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType Document
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: 'window' }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType Window
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: 'element' }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType JQueryWithSelector<HTMLElement>
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: ['element'] }, {
    newCommand: (subject, arg) => {
      subject // $ExpectType JQueryWithSelector<HTMLElement>
      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: ['element', 'document', 'window'] }, {
    newCommand: (subject, arg) => {
      if (subject instanceof Window) {
        subject // $ExpectType Window
      } else if (subject instanceof Document) {
        subject // $ExpectType Document
      } else {
        subject // $ExpectType JQueryWithSelector<HTMLElement>
      }

      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({ prevSubject: ['window', 'document', 'optional', 'element'] }, {
    newCommand: (subject, arg) => {
      if (subject instanceof Window) {
        subject // $ExpectType Window
      } else if (subject instanceof Document) {
        subject // $ExpectType Document
      } else if (subject) {
        subject // $ExpectType JQueryWithSelector<HTMLElement>
      } else {
        subject // $ExpectType void
      }

      arg // $ExpectType any
    },
  })

  Cypress.Commands.addAll({
    newCommand: (arg) => {
      // $ExpectType any
      arg

      return cy.wrap(new Promise<number>((resolve) => {
        resolve(5)
      }))
    },
  })

  Cypress.Commands.overwrite('newCommand', (originalFn, arg) => {
    arg // $ExpectType string
    originalFn // $ExpectedType Chainable['newCommand']
    originalFn(arg) // $ExpectType Chainable<number>
  })

  Cypress.Commands.overwrite('newCommand', function (originalFn, arg) {
    this // $ExpectType Context
    arg // $ExpectType string
    originalFn // $ExpectedType Chainable['newCommand']
    originalFn.apply(this, [arg]) // $ExpectType Chainable<number>
  })

  Cypress.Commands.overwrite<'type', 'element'>('type', (originalFn, element, text, options?: Partial<Cypress.TypeOptions & { sensitive: boolean }>) => {
    element // $ExpectType JQueryWithSelector<HTMLElement>
    text // $ExpectType string

    if (options && options.sensitive) {
      // turn off original log
      options.log = false
      // create our own log with masked message
      Cypress.log({
        $el: element,
        name: 'type',
        message: '*'.repeat(text.length),
      })
    }

    return originalFn(element, text, options)
  })

  Cypress.Commands.overwrite<'screenshot', 'element'>('screenshot', (originalFn, subject, fileName, options) => {
    subject // $ExpectType JQueryWithSelector<HTMLElement>
    fileName // $ExpectType string
    options // $ExpectType Partial<Loggable & Timeoutable & ScreenshotOptions> | undefined
  })

  Cypress.Commands.addQuery('newQuery', function (selector, options) {
    this // $ExpectType Command
    selector // $ExpectType string
    options // $ExpectType Partial<Timeoutable> | undefined
    this.set('timeout', options?.timeout)
    this.set('timeout', '1000') // $ExpectError

    return () => 3
  })
}

// CypressNowTest
{
  cy.now('get') // $ExpectType Promise<any> | ((subject: any) => any)
}

// CypressEnsuresTest
{
  Cypress.ensure.isType('', ['optional', 'element'], 'newQuery', cy) // $ExpectType void
  Cypress.ensure.isElement('', 'newQuery', cy) // $ExpectType void
  Cypress.ensure.isWindow('', 'newQuery', cy) // $ExpectType void
  Cypress.ensure.isDocument('', 'newQuery', cy) // $ExpectType void

  Cypress.ensure.isAttached('', 'newQuery', cy) // $ExpectType void
  Cypress.ensure.isNotDisabled('', 'newQuery') // $ExpectType void
  Cypress.ensure.isVisible('', 'newQuery') // $ExpectType void
}

// CypressLogsTest
{
  const log = Cypress.log({
    $el: Cypress.$('body'),
    name: 'MyCommand',
    displayName: 'My Command',
    message: ['foo', 'bar'],
    consoleProps: () => {
      return {
        foo: 'bar',
      }
    },
  })
    .set('$el', Cypress.$('body'))
    .set({ name: 'MyCommand' })
    .snapshot()
    .snapshot('before')
    .snapshot('before', { next: 'after' })

  log.get() // $ExpectType LogConfig
  log.get('name') // $ExpectType string
  log.get('$el') // $ExpectType JQuery<HTMLElement>
}

// CypressLocalStorageTest
{
  Cypress.LocalStorage.clear = function (keys) {
    keys // $ExpectType string[] | undefined
  }
}

// CypressItsTests
{
  cy.wrap({ foo: [1, 2, 3] })
    .its('foo')
    .each((s: number) => {
      s
    })

  cy.wrap({ foo: 'bar' }).its('foo') // $ExpectType Chainable<string>
  cy.wrap([1, 2]).its(1) // $ExpectType Chainable<number>
  cy.wrap(['foo', 'bar']).its(1) // $ExpectType Chainable<string>
    .then((s: string) => {
      s
    })

  cy.wrap({ baz: { quux: '2' } }).its('baz.quux') // $ExpectType Chainable<any>
  cy.wrap({ foo: 'bar' }).its('foo', { log: true }) // $ExpectType Chainable<string>
  cy.wrap({ foo: 'bar' }).its('foo', { timeout: 100 }) // $ExpectType Chainable<string>
  cy.wrap({ foo: 'bar' }).its('foo', { log: true, timeout: 100 }) // $ExpectType Chainable<string>
}

// CypressInvokeTests
{
  const returnsString = () => 'foo'
  const returnsNumber = () => 42

  cy.wrap({ a: returnsString }).invoke('a') // $ExpectType Chainable<string>
  cy.wrap({ b: returnsNumber }).invoke('b') // $ExpectType Chainable<number>
  cy.wrap({ b: returnsNumber }).invoke({ log: true }, 'b') // $ExpectType Chainable<number>
  cy.wrap({ b: returnsNumber }).invoke({ timeout: 100 }, 'b') // $ExpectType Chainable<number>
  cy.wrap({ b: returnsNumber }).invoke({ log: true, timeout: 100 }, 'b') // $ExpectType Chainable<number>

  // challenging to define a more precise return type than string | number here
  cy.wrap([returnsString, returnsNumber]).invoke(1) // $ExpectType Chainable<string | number>

  // invoke through property path results in any
  cy.wrap({ a: { fn: (x: number) => x * x } }).invoke('a.fn', 4) // $ExpectType Chainable<any>

  // examples below are from previous attempt at typing `invoke`
  // (see https://github.com/cypress-io/cypress/issues/4022)

  // call methods on arbitrary objects with reasonable return types
  cy.wrap({ fn: () => ({ a: 1 }) }).invoke('fn') // $ExpectType Chainable<{ a: number; }>

  // call methods on dom elements with reasonable return types
  cy.get('.trigger-input-range').invoke('val', 25) // $ExpectType Chainable<string | number | string[] | undefined>
}

cy.wrap({ foo: ['bar', 'baz'] })
  .its('foo')
  .then(([first, second]) => {
    first // $ExpectType string
  })
  .spread((first: string, second: string) => {
    first // $ExpectType string
    // return first as string
  })
  .each((s: string) => {
    s // $ExpectType string
  })
  .then((s) => {
    s // $ExpectType string[]
  })

cy.get('.someSelector')
  .each(($el, index, list) => {
    $el // $ExpectType JQuery<HTMLElement>
    index // $ExpectType number
    list // $ExpectType JQuery<HTMLElement>
    list.first() // $ExpectType JQuery<HTMLElement>
    list.index($el) // $ExpectType number
  })

cy.get('.someSelector')
  .each({ timeout: 4000 }, ($el, index, list) => {
    list // $ExpectType JQuery<HTMLElement>
    list.filter(':visible') // $ExpectType JQuery<HTMLElement>
  })

cy.wrap([1, 2, 3]).each((num: number, index: number, list: number[]) => {
  list // $ExpectType number[]
})

cy.wrap(['bar', 'baz'])
  .spread((first, second) => {
    first // $ExpectType string
  })

// CypressSpreadTests
{
  cy.getCookies().spread((first, second) => {
    first // $ExpectType Cookie
    second // $ExpectType Cookie
  })

  cy.getCookies().spread({ timeout: 4000 }, (first, second) => {
    first // $ExpectType Cookie
    second // $ExpectType Cookie
  })

  cy.get('.list-item').spread((first, second) => {
    first // $ExpectType HTMLElement
    first.addClass('active') // $ExpectError
  })

  cy.get('.list-item').spread({ timeout: 4000 }, (first) => {
    first // $ExpectType HTMLElement
    first.addClass('active') // $ExpectError
  })

  cy.get('li').spread((first) => {
    first // $ExpectType HTMLLIElement
  })

  cy.wait(['@getUser', '@getOrders']).spread((user, orders) => {
    user // $ExpectType Interception<any, any>
    orders // $ExpectType Interception<any, any>
  })

  cy.wait(['@getUser', '@getOrders'], { timeout: 4000 }).spread({ timeout: 4000 }, (user) => {
    user // $ExpectType Interception<any, any>
  })

  cy.wrap([1, 'x'] as const).spread((num, str) => {
    num // $ExpectType 1
    str // $ExpectType "x"
  })

  cy.wrap([1, 'x'] as const).spread({ timeout: 4000 }, (num, str) => {
    num // $ExpectType 1
    str // $ExpectType "x"
  })

  const anySubject: any = ['Jane Doe', 42]

  cy.wrap(anySubject).spread((name: string, age: number) => {
    name // $ExpectType string
    age // $ExpectType number
  })

  cy.wrap(anySubject).spread({ timeout: 4000 }, (name: string, age: number) => {
    name // $ExpectType string
    age // $ExpectType number
  })

  cy.wrap([2, 3]).spread((width, height) => width * height) // $ExpectType Chainable<number>
  cy.wrap([2, 3]).spread({ timeout: 4000 }, (width, height) => width * height) // $ExpectType Chainable<number>

  cy.getCookies().spread((first) => {}) // $ExpectType Chainable<Cookie[]>
  cy.getCookies().spread({ timeout: 4000 }, (first) => {}) // $ExpectType Chainable<Cookie[]>

  cy.getCookies().spread((first: string) => {}) // $ExpectError

  cy.get('input').spread((first) => {
    first // $ExpectType HTMLInputElement
  })

  cy.document().then((doc) => doc.querySelectorAll('li')).spread((first) => {
    first // $ExpectType HTMLLIElement
  })

  cy.wrap(['Jane Doe', 1, 2] as [string, ...number[]]).spread((name, first, second) => {
    name // $ExpectType string
    first // $ExpectType number
    second // $ExpectType number
  })

  cy.wrap(['Jane Doe', 42]).spread((first) => {
    first // $ExpectType string | number
  })

  cy.fixture('users.json').spread((first) => {
    first // $ExpectType any
  })

  cy.task('getUsers').spread((first, second) => {
    first // $ExpectType any
  })

  cy.task('getUsers').spread((first: { email: string }) => first.email) // $ExpectType Chainable<string>

  cy.task<string[]>('getUserNames').spread((first) => {
    first // $ExpectType string
  })

  cy.get('select[multiple]').invoke('val').spread((first, second) => {
    first // $ExpectType string
  })

  cy.get('select[multiple]').invoke('val').spread({ timeout: 4000 }, (first, second) => {
    first // $ExpectType string
  })

  cy.wrap(['Jane Doe'] as string[] | number[]).spread((first) => {
    first // $ExpectType string | number
  })

  cy.title().spread((first) => {
    first // $ExpectType never
  })

  cy.url().spread({ timeout: 4000 }, (first) => {
    first // $ExpectType never
  })

  cy.window().spread((first) => {
    first // $ExpectType Window
  })

  cy.getCookie('session_id').spread((first) => {
    first // $ExpectType never
  })

  cy.wrap({ name: 'Jane Doe' }).spread(() => {}) // $ExpectType Chainable<{ name: string; }>

  function spreadFirst<T> (chainable: Cypress.Chainable<T[]>) {
    chainable.spread((first) => {
      first // $ExpectType T
    })
  }
}

describe('then', () => {
  // https://github.com/cypress-io/cypress/issues/5575
  it('should respect the return type of callback', () => {
    // Expected type is verbose here because the function below matches 2 declarations.
    // * then<S extends object | any[] | string | number | boolean>(fn: (this: ObjectLike, currentSubject: Subject) => S): Chainable<S>
    // * then<S>(fn: (this: ObjectLike, currentSubject: Subject) => S): ThenReturn<Subject, S>
    // For our purpose, it doesn't matter.
    const result = cy.get('foo').then((el) => el.attr('foo'))

    result // $ExpectType Chainable<JQuery<HTMLElement>> | Chainable<string | JQuery<HTMLElement>>

    const result2 = cy.get('foo').then((el) => `${el}`)

    result2 // $ExpectType Chainable<string>

    const result3 = cy.get('foo').then({ timeout: 1234 }, (el) => el.attr('foo'))

    result3 // $ExpectType Chainable<JQuery<HTMLElement>> | Chainable<string | JQuery<HTMLElement>>

    const result4 = cy.get('foo').then({ timeout: 1234 }, (el) => `${el}`)

    result4 // $ExpectType Chainable<string>
  })

  it('should have the correct type signature', () => {
    cy.wrap({ foo: 'bar' })
      .then((s) => {
        s // $ExpectType { foo: string; }

        return s
      })
      .then((s) => {
        s // $ExpectType { foo: string; }
      })
      .then((s) => s.foo)
      .then((s) => {
        s // $ExpectType string
      })
  })

  it('should have the correct type signature with options', () => {
    cy.wrap({ foo: 'bar' })
      .then({ timeout: 5000 }, (s) => {
        s // $ExpectType { foo: string; }

        return s
      })
      .then({ timeout: 5000 }, (s) => {
        s // $ExpectType { foo: string; }
      })
      .then({ timeout: 5000 }, (s) => s.foo)
      .then({ timeout: 5000 }, (s) => {
        s // $ExpectType string
      })
  })

  it('HTMLElement', () => {
    cy.get('div')
      .then(($div) => {
        $div // $ExpectType JQuery<HTMLDivElement>

        return $div[0]
      })
      .then(($div) => {
        $div // $ExpectType JQuery<HTMLDivElement>
      })

    cy.get('div')
      .then(($div) => {
        $div // $ExpectType JQuery<HTMLDivElement>

        return [$div[0]]
      })
      .then(($div) => {
        $div // $ExpectType JQuery<HTMLDivElement>
      })

    cy.get('p')
      .then(($p) => {
        $p // $ExpectType JQuery<HTMLParagraphElement>

        return $p[0]
      })
      .then({ timeout: 3000 }, ($p) => {
        $p // $ExpectType JQuery<HTMLParagraphElement>
      })
  })

  // https://github.com/cypress-io/cypress/issues/16669
  it('any as default', () => {
    cy.get('body')
      .then(() => ({} as any))
      .then((v) => {
        v // $ExpectType any
      })
  })
})

cy.wait(['@foo', '@bar'])
  .then(([first, second]) => {
    first // $ExpectType Interception<any, any>
  })

// eslint-disable-next-line cypress/no-unnecessary-waiting -- checks the type of the numeric overload
cy.wait(1234) // $ExpectType Chainable<undefined>

// eslint-disable-next-line cypress/no-unnecessary-waiting -- checks the type of the numeric overload
cy.wrap('foo').wait(1234) // $ExpectType Chainable<string>

cy.wrap([{ foo: 'bar' }, { foo: 'baz' }])
  .then((subject) => {
    subject // $ExpectType { foo: string; }[]
  })
  .then(([first, second]) => {
    first // $ExpectType { foo: string; }
  })
  .then((subject) => {
    subject // $ExpectType { foo: string; }[]
  })
  .then(([first, second]) => {
    return first.foo + second.foo
  })
  .then((subject) => {
    subject // $ExpectType string
  })

cy.wrap([1, 2, 3]).each((num: number, i, array) => {
  return new Cypress.Promise((resolve) => {
    setTimeout(() => {
      resolve()
    }, num * 100)
  })
})

cy.get('something').should('have.length', 1)

cy.stub().withArgs('').log(false).as('foo')

cy.spy().withArgs('').log(false).as('foo')

cy.get('something').as('foo', { type: 'static' })

// Alias typing: cy.get('@alias') returns Chainable<any> by default
cy.get('@foo') // $ExpectType Chainable<any>

// Alias typing: explicit type parameter narrows the return type
interface TodoItem { id: number, text: string }
cy.wrap([{ id: 1, text: 'Buy milk' }] as TodoItem[]).as('todos')
cy.get<TodoItem[]>('@todos').then((todos) => {
  todos // $ExpectType TodoItem[]
})

// Alias typing: cy.get with non-alias string still returns JQuery-wrapped type
cy.get('.list>li') // $ExpectType Chainable<JQuery<HTMLElement>>

cy.wrap('foo').then((subject) => {
  subject // $ExpectType string

  return cy.wrap(subject)
}).then((subject) => {
  subject // $ExpectType string
})

cy.wrap('foo').then((subject) => {
  subject // $ExpectType string

  return Cypress.Promise.resolve(subject)
}).then((subject) => {
  subject // $ExpectType string
})

cy.get('body').within((body) => {
  body // $ExpectType JQuery<HTMLBodyElement>
})

cy.get('body').within({ log: false }, (body) => {
  body // $ExpectType JQuery<HTMLBodyElement>
})

cy.get('body').within(() => {
  cy.get('body', { withinSubject: null }).then((body) => {
    body // $ExpectType JQuery<HTMLBodyElement>
  })
})

cy
  .get('body')
  .then(() => {
    return cy.wrap(undefined)
  })
  .then((subject) => {
    subject // $ExpectType undefined
  })

// CypressAUTWindowTests
{
  cy.go(2).then((win) => {
    win // $ExpectType AUTWindow
  })

  cy.reload().then((win) => {
    win // $ExpectType AUTWindow
  })

  cy.visit('https://google.com').then((win) => {
    win // $ExpectType AUTWindow
  })

  cy.window().then((win) => {
    win // $ExpectType AUTWindow
  })
}

// CypressOnTests
{
  Cypress.on('uncaught:exception', (error, runnable, promise) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
    promise // $ExpectType Promise<any> | undefined
  })

  cy.on('uncaught:exception', (error, runnable, promise) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
    promise // $ExpectType Promise<any> | undefined
  })

  // you can chain multiple callbacks
  Cypress
    .on('test:before:run', () => { })
    .on('test:after:run', () => { })
    .on('test:before:run:async', () => { })

  cy
    .on('window:before:load', () => { })
    .on('command:start', () => { })
}

// CypressOnceTests
{
  Cypress.once('uncaught:exception', (error, runnable) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
  })

  cy.once('uncaught:exception', (error, runnable) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
  })
}

// CypressOffTests
{
  Cypress.off('uncaught:exception', (error, runnable) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
  })

  cy.off('uncaught:exception', (error, runnable) => {
    error // $ExpectType Error
    runnable // $ExpectType Runnable
  })
}

// CypressFilterTests
{
  cy.get<HTMLDivElement>('#id')
    .filter((index: number, element: HTMLDivElement) => {
      index // $ExpectType number
      element // $ExpectType HTMLDivElement

      return true
    })
}

// CypressScreenshotTests
{
  cy.screenshot().then((result) => {
    result // $ExpectType undefined
  })

  cy.screenshot('example-name')
  cy.screenshot('example', { log: false })
  cy.screenshot({ log: false })
  cy.screenshot({
    log: true,
    blackout: [],
  })

  cy.screenshot('example', {
    log: true,
    blackout: [],
  })

  cy.get<HTMLDivElement>('#id').screenshot('example-name', { log: false })
  cy.get<HTMLDivElement>('#id').screenshot().then((result) => {
    result // $ExpectType JQuery<HTMLDivElement>
  })
}

// CypressShadowDomTests
{
  cy.get('my-component').shadow()
}

// CypressTriggerTests
{
  cy.get('something')
    .trigger('click') // .trigger(eventName)
    .trigger('click', 'center') // .trigger(eventName, position)
    .trigger('click', { // .trigger(eventName, options)
      arbitraryProperty: 0,
    })
    .trigger('click', 0, 0) // .trigger(eventName, x, y)
    .trigger('click', 'center', { // .trigger(eventName, position, options)
      arbitraryProperty: 0,
    })
    .trigger('click', 0, 0, { // .trigger(eventName, x, y, options)
      arbitraryProperty: 0,
    })
}

// CypressTriggerEventConstructorTests
{
  cy.get('canvas').trigger('mousedown') // $ExpectType Chainable<JQuery<HTMLCanvasElement>>
  cy.get('canvas').trigger('mousedown', { eventConstructor: 'MouseEvent', button: 0, clientX: 40 })
  cy.get('canvas').trigger('mousedown', 'center', { eventConstructor: 'MouseEvent', button: 0 })
  cy.get('canvas').trigger('mousedown', 10, 20, { eventConstructor: 'PointerEvent', pointerId: 1 })
  cy.get('input').trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Enter' })
  cy.get('div').trigger('my-custom-event', { eventConstructor: 'CustomEvent', detail: { id: 42 } })

  cy.get('[popover]').trigger('toggle', { eventConstructor: 'ToggleEvent', oldState: 'closed', newState: 'open' })

  // Names outside the suggestions, and values typed `string`, still compile
  cy.window().trigger('pageshow', { eventConstructor: 'PageTransitionEvent', persisted: true })
  const triggerWith = (constructorName: string) => {
    cy.get('div').trigger('mousedown', { eventConstructor: constructorName })
    cy.get('div').trigger('my-custom-event', { eventConstructor: constructorName })
    const options: Partial<Cypress.TriggerOptions> = { eventConstructor: constructorName }

    cy.get('div').trigger('mousedown', options)

    const stringName: Cypress.TriggerEventConstructor = constructorName // $ExpectError
  }

  cy.get('div').trigger('mousedown', { eventConstructor: 1 }) // $ExpectError
  cy.get('div').trigger('my-custom-event', { eventConstructor: 1 }) // $ExpectError

  const knownName: Cypress.TriggerEventConstructor = 'WheelEvent'
  const typoName: Cypress.TriggerEventConstructor = 'MouseEvnt' // $ExpectError

  cy.get('div').trigger('wheel', { eventConstructor: knownName, deltaY: 120 })

  // Lists the union exactly: a missing name or an extra one fails to compile
  const allNames: Record<Cypress.TriggerEventConstructor, true> = {
    Event: true,
    UIEvent: true,
    MouseEvent: true,
    PointerEvent: true,
    WheelEvent: true,
    DragEvent: true,
    KeyboardEvent: true,
    FocusEvent: true,
    InputEvent: true,
    CompositionEvent: true,
    TouchEvent: true,
    CustomEvent: true,
    ClipboardEvent: true,
    AnimationEvent: true,
    TransitionEvent: true,
    SubmitEvent: true,
    ToggleEvent: true,
    ProgressEvent: true,
    MessageEvent: true,
    StorageEvent: true,
    HashChangeEvent: true,
    PopStateEvent: true,
    ErrorEvent: true,
  }
}

// CypressClockTests
{
  // timestamp
  cy.clock(new Date(2019, 3, 2).getTime(), ['Date'])
  // timestamp shortcut
  cy.clock(+new Date(), ['Date'])
  // Date object
  cy.clock(new Date(2019, 3, 2))
  // null starts the clock at 0
  cy.clock(null, ['setTimeout', 'clearTimeout'])
  cy.clock(null, ['setTimeout'], { log: false })
  // every function the clock can override
  cy.clock(null, [
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'Date',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'requestIdleCallback',
    'cancelIdleCallback',
    'performance',
    'Intl',
    'queueMicrotask',
  ])

  const clockFunctions: Cypress.ClockFunction[] = ['requestAnimationFrame', 'performance']

  cy.clock(0, clockFunctions)
  cy.clock(null, ['setImmediate']) // $ExpectError
  cy.clock(null, ['notATimer']) // $ExpectError
  cy.clock('2019-04-02') // $ExpectError
  // tick returns the new now
  cy.clock().then((clock) => {
    clock.tick(1000) // $ExpectType number
  })

  // restoring the clock
  cy.clock().then((clock) => {
    clock.restore()
  })

  // restoring the clock shortcut
  cy.clock().invoke('restore')
  // setting system time with no argument
  cy.clock().then((clock) => {
    clock.setSystemTime()
  })

  // setting system time with timestamp
  cy.clock().then((clock) => {
    clock.setSystemTime(1000)
  })

  // setting system time with date object
  cy.clock().then((clock) => {
    clock.setSystemTime(new Date(2019, 3, 2))
  })

  // setting system time with no argument and shortcut
  cy.clock().invoke('setSystemTime')
  // setting system time with timestamp and shortcut
  cy.clock().invoke('setSystemTime', 1000)
  // setting system time with date object and shortcut
  cy.clock().invoke('setSystemTime', new Date(2019, 3, 2))
}

// CypressContainsTests
{
  cy.contains('#app')
  cy.contains('my text to find')
  cy.contains('#app', 'my text to find')
  cy.contains('#app', 'my text to find', { log: false, timeout: 100, matchCase: false, includeShadowDom: true })
  cy.contains('my text to find', { log: false, timeout: 100, matchCase: false, includeShadowDom: true })
}

// CypressGetByRoleTests
{
  cy.getByRole('button') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.getByRole<HTMLInputElement>('textbox') // $ExpectType Chainable<JQuery<HTMLInputElement>>
  cy.getByRole('doc-chapter')
  cy.getByRole('button', { name: 'Submit' })
  cy.getByRole('button', { name: /submit/i })
  cy.getByRole('button', { name: 42 })
  cy.getByRole('button', {
    name: (name, element) => {
      name // $ExpectType string
      element // $ExpectType Element | null

      return name.startsWith('Sub')
    },
  })

  cy.getByRole('button', { hidden: true, log: false, timeout: 100, includeShadowDom: true })
  cy.getByRole('button', { name: 'Save', native: true })
  cy.getByRole('dialog', { native: false })
  cy.getByRole('button', { native: 'yes' }) // $ExpectError
  cy.get('form').getByRole('button').click()
  cy.getByRole() // $ExpectError
  cy.getByRole(/button/) // $ExpectError
  cy.getByRole('button', { name: {} }) // $ExpectError
  cy.getByRole('button', { hidden: 'yes' }) // $ExpectError
  cy.getByRole('heading', { level: 2 }) // $ExpectError

  const options: Partial<Cypress.GetByRoleOptions> = { name: 'Submit', hidden: true }

  cy.getByRole('button', options)
}

// CypressGetByTextTests
{
  cy.getByText('Order placed') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.getByText<HTMLButtonElement>('Save') // $ExpectType Chainable<JQuery<HTMLButtonElement>>
  cy.getByText(/order placed/i)
  cy.getByText(42)
  cy.getByText((text, element) => {
    text // $ExpectType string
    element // $ExpectType Element | null

    return text.startsWith('Order')
  })

  cy.getByText('order', { exact: false, log: false, timeout: 100, includeShadowDom: true })
  cy.get('form').getByText('Save').click()
  cy.getByText() // $ExpectError
  cy.getByText({}) // $ExpectError
  cy.getByText('Save', { exact: 'no' }) // $ExpectError
  cy.getByText('Save', { selector: 'button' }) // $ExpectError

  const options: Partial<Cypress.GetByTextOptions> = { exact: false }

  cy.getByText('save', options)
}

// CypressGetByLabelTextTests
{
  cy.getByLabelText('Email') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.getByLabelText<HTMLInputElement>('Email') // $ExpectType Chainable<JQuery<HTMLInputElement>>
  cy.getByLabelText(/email/i)
  cy.getByLabelText(42)
  cy.getByLabelText((text, element) => {
    text // $ExpectType string
    element // $ExpectType Element | null

    return text.startsWith('Email')
  })

  cy.getByLabelText('email', { exact: false, log: false, timeout: 100, includeShadowDom: true })
  cy.get('form').getByLabelText('Email').type('ada@example.com')
  cy.getByLabelText() // $ExpectError
  cy.getByLabelText({}) // $ExpectError
  cy.getByLabelText('Email', { exact: 'no' }) // $ExpectError
  cy.getByLabelText('Email', { selector: 'input' }) // $ExpectError
  cy.getByLabelText('Email', { normalizer: (text: string) => text }) // $ExpectError

  const options: Partial<Cypress.GetByLabelTextOptions> = { exact: false }

  cy.getByLabelText('bio', options)
}

// https://github.com/cypress-io/cypress/pull/5574
// CypressLocationTests
{
  cy.location('path') // $ExpectError
  cy.location('pathname') // $ExpectType Chainable<string>
  cy.location('searchParams') // $ExpectType Chainable<URLSearchParams>
  cy.location() // $ExpectType Chainable<AUTLocation>
  cy.location().then((loc) => {
    loc // $ExpectType AUTLocation
    loc.searchParams.get('q') // $ExpectType string | null
  })

  cy.location('toString') // $ExpectError
  cy.location('assign') // $ExpectError
}

// https://github.com/cypress-io/cypress/issues/17399
// CypressUrlTests
{
  cy.url({ decode: true }).should('contain', '사랑')
}

// CypressBrowserTests
{
  Cypress.isBrowser('chrome')// $ExpectType boolean
  Cypress.isBrowser('firefox')// $ExpectType boolean
  Cypress.isBrowser('edge')// $ExpectType boolean
  Cypress.isBrowser('brave')// $ExpectType boolean

  // does not error to allow for user supplied browsers
  Cypress.isBrowser('safari')// $ExpectType boolean

  Cypress.isBrowser({ channel: 'stable' })// $ExpectType boolean
  Cypress.isBrowser({ family: 'chromium' })// $ExpectType boolean
  Cypress.isBrowser({ name: 'chrome' })// $ExpectType boolean

  Cypress.isBrowser({ family: 'foo' }) // $ExpectError
  Cypress.isBrowser() // $ExpectError
}

// CypressDomTests
{
  const obj: any = {}
  const el = {} as any as HTMLElement
  const jel = {} as any as JQuery
  const doc = {} as any as Document

  Cypress.dom.wrap((x: number) => 'a') // $ExpectType JQuery<HTMLElement>
  Cypress.dom.query('foo', el) // $ExpectType JQuery<HTMLElement>
  Cypress.dom.unwrap(obj) // $ExpectType any
  Cypress.dom.isDom(obj) // $ExpectType boolean
  Cypress.dom.isVisible(el) // $ExpectType boolean
  Cypress.dom.isHidden(el) // $ExpectType boolean
  Cypress.dom.isFocusable(el) // $ExpectType boolean
  Cypress.dom.isFocusable(jel) // $ExpectType boolean
  Cypress.dom.isTextLike(el) // $ExpectType boolean
  Cypress.dom.isTextLike(jel) // $ExpectType boolean
  Cypress.dom.isScrollable(el) // $ExpectType boolean
  Cypress.dom.isScrollable(jel) // $ExpectType boolean
  Cypress.dom.isScrollable(window) // $ExpectType boolean
  Cypress.dom.isFocused(el) // $ExpectType boolean
  Cypress.dom.isFocused(jel) // $ExpectType boolean
  Cypress.dom.isDetached(el) // $ExpectType boolean
  Cypress.dom.isAttached(el) // $ExpectType boolean
  Cypress.dom.isSelector(el, 'foo') // $ExpectType boolean
  Cypress.dom.isSelector(jel, 'foo') // $ExpectType boolean
  Cypress.dom.isDescendent(el, el) // $ExpectType boolean
  Cypress.dom.isDescendent(jel, jel) // $ExpectType boolean
  Cypress.dom.isDescendent(el, jel) // $ExpectType boolean
  Cypress.dom.isDescendent(jel, el) // $ExpectType boolean
  Cypress.dom.isElement(obj) // $ExpectType boolean
  Cypress.dom.isDocument(obj) // $ExpectType boolean
  Cypress.dom.isWindow(obj) // $ExpectType boolean
  Cypress.dom.isJquery(obj) // $ExpectType boolean
  Cypress.dom.isInputType(el, 'number') // $ExpectType boolean
  Cypress.dom.stringify(el) // $ExpectType string
  Cypress.dom.stringify(el, 'long') // $ExpectType string
  Cypress.dom.stringify(jel, 'short') // $ExpectType string
  Cypress.dom.stringify(window) // $ExpectType string
  Cypress.dom.stringify(doc) // $ExpectType string
  Cypress.dom.getElements(jel) // $ExpectType HTMLElement | HTMLElement[] | undefined
  Cypress.dom.getContainsSelector('foo', 'bar') // $ExpectType string
  Cypress.dom.getContainsSelector('foo', 'bar', { matchCase: true }) // $ExpectType string
  Cypress.dom.getFirstDeepestElement(jel) // $ExpectType JQuery<HTMLElement>
  Cypress.dom.getFirstDeepestElement(jel, 1) // $ExpectType JQuery<HTMLElement>
  Cypress.dom.getWindowByElement(el) // $ExpectType Window
  Cypress.dom.getWindowByElement(jel) // $ExpectType Window
  Cypress.dom.getWindowByElement(doc) // $ExpectType Window
  Cypress.dom.getWindowByElement(window) // $ExpectType Window
  Cypress.dom.getReasonIsHidden(el) // $ExpectType string
  Cypress.dom.getReasonIsHidden(jel) // $ExpectType string
  Cypress.dom.getFirstScrollableParent(el) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getFirstScrollableParent(jel) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getFirstFixedOrStickyPositionParent(el) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getFirstFixedOrStickyPositionParent(jel) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getFirstStickyPositionParent(el) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getFirstStickyPositionParent(jel) // $ExpectType JQuery<HTMLElement> | null
  Cypress.dom.getCoordsByPosition(1, 2) // $ExpectType { x: number; y: number; }
  Cypress.dom.getCoordsByPosition(1, 2, 'right', 'bottom') // $ExpectType { x: number; y: number; }
  Cypress.dom.getElementPositioning(el) // $ExpectType ElementPositioning
  Cypress.dom.getElementAtPointFromViewport(doc, 1, 2) // $ExpectType Element | null
  Cypress.dom.getElementCoordinatesByPosition(el, 'top') // $ExpectType ElementCoordinates
  Cypress.dom.getElementCoordinatesByPositionRelativeToXY(el, 1, 2) // $ExpectType ElementPositioning

  Cypress.dom.wrap() // $ExpectError
  Cypress.dom.query(el, 'foo') // $ExpectError
  Cypress.dom.unwrap() // $ExpectError
  Cypress.dom.isDom() // $ExpectError
  Cypress.dom.isType(el, 'foo') // $ExpectError
  Cypress.dom.isVisible('') // $ExpectError
  Cypress.dom.isHidden('') // $ExpectError
  Cypress.dom.isFocusable('') // $ExpectError
  Cypress.dom.isTextLike('') // $ExpectError
  Cypress.dom.isScrollable('') // $ExpectError
  Cypress.dom.isFocused('') // $ExpectError
  Cypress.dom.isDetached('') // $ExpectError
  Cypress.dom.isAttached('') // $ExpectError
  Cypress.dom.isSelector('', 'foo') // $ExpectError
  Cypress.dom.isDescendent('', '') // $ExpectError
  Cypress.dom.isElement() // $ExpectError
  Cypress.dom.isDocument() // $ExpectError
  Cypress.dom.isWindow() // $ExpectError
  Cypress.dom.isJquery() // $ExpectError
  Cypress.dom.isInputType('', 'number') // $ExpectError
  Cypress.dom.stringify('', 'foo') // $ExpectError
  Cypress.dom.stringify(el, 'foo') // $ExpectError
  Cypress.dom.getElements(el) // $ExpectError
  Cypress.dom.getContainsSelector(el, 'bar') // $ExpectError
  Cypress.dom.getContainsSelector('foo', 'bar', { invalid: false }) // $ExpectError
  Cypress.dom.getFirstDeepestElement(el, 1) // $ExpectError
  Cypress.dom.getFirstDeepestElement([el], 1) // $ExpectError
  Cypress.dom.getWindowByElement('') // $ExpectError
  Cypress.dom.getReasonIsHidden('') // $ExpectError
  Cypress.dom.getFirstScrollableParent('') // $ExpectError
  Cypress.dom.getFirstFixedOrStickyPositionParent('') // $ExpectError
  Cypress.dom.getFirstStickyPositionParent('') // $ExpectError
  Cypress.dom.getCoordsByPosition(1) // $ExpectError
  Cypress.dom.getCoordsByPosition(1, 2, 'middle') // $ExpectError
  Cypress.dom.getElementPositioning('') // $ExpectError
  Cypress.dom.getElementAtPointFromViewport(el, 1, 2) // $ExpectError
  Cypress.dom.getElementCoordinatesByPosition(doc, 'top') // $ExpectError
  Cypress.dom.getElementCoordinatesByPositionRelativeToXY(doc, 1, 2) // $ExpectError
}

// CypressTestConfigOverridesTests
{
  describe('rejects an unknown config option on a suite', {
    browser: { family: 'firefox' },
    foo: 'bar', // $ExpectError
  }, () => { })

  // set config on a per-test basis
  it('accepts every per-test config option', {
    animationDistanceThreshold: 10,
    defaultCommandTimeout: 6000,
    expose: {},
    includeShadowDom: true,
    requestTimeout: 6000,
    responseTimeout: 6000,
    scrollBehavior: 'center',
    taskTimeout: 6000,
    testTimeout: 30000,
    viewportHeight: 200,
    viewportWidth: 200,
    waitForAnimations: false,
  }, () => { })

  it('accepts a browser object', {
    browser: { name: 'firefox' },
  }, () => { })

  it('accepts an array of browsers', {
    browser: [{ name: 'firefox' }, { name: 'chrome' }],
  }, () => { })

  it('accepts a browser name with keystrokeDelay', {
    browser: 'firefox',
    keystrokeDelay: 0,
  }, () => { })

  it('rejects an unknown browser property', {
    browser: { foo: 'bar' }, // $ExpectError
  }, () => { })

  it('accepts null retries', {
    retries: null,
    keystrokeDelay: 0,
  }, () => { })

  it('rejects a boolean keystrokeDelay', {
    retries: 3,
    keystrokeDelay: false, // $ExpectError
  }, () => { })

  it('accepts retries with null openMode', {
    retries: {
      runMode: 3,
      openMode: null,
    },
  }, () => { })

  it('accepts retries with only runMode', {
    retries: {
      runMode: 3,
    },
  }, () => { })

  it('rejects an unknown retries property', {
    retries: { run: 3 }, // $ExpectError
  }, () => { })

  it('rejects testIsolation on a test', {
    testIsolation: false, // $ExpectError
  }, () => { })

  it.skip('it.skip', {}, () => { })
  it.only('it.only', {}, () => { })
  xit('xit', {}, () => { })

  specify('specify', {}, () => { })
  specify.only('specify.only', {}, () => { })
  specify.skip('specify.skip', {}, () => { })
  xspecify('xspecify', {}, () => { })

  // set config on a per-suite basis
  describe('accepts a browser family with keystrokeDelay on a suite', {
    browser: { family: 'firefox' },
    keystrokeDelay: 0,
  }, () => { })

  describe('accepts testIsolation on a suite', {
    testIsolation: false,
  }, () => { })

  context('context', {}, () => { })

  describe('rejects a boolean keystrokeDelay on a suite', {
    browser: { family: 'firefox' },
    keystrokeDelay: false, // $ExpectError
  }, () => { })

  describe.only('describe.only', {}, () => { })
  describe.skip('describe.skip', {}, () => { })
  xdescribe('xdescribe', {}, () => { })
}

// CypressShadowTests
{
  cy
    .get('.foo')
    .shadow()
    .find('.bar')
    .click()

  cy.get('.foo', { includeShadowDom: true }).click()

  cy
    .get('.foo')
    .find('.bar', { includeShadowDom: true })
}

// CypressTaskTests
{
  cy.task<number>('foo') // $ExpectType Chainable<number>
  cy.task<number>('foo').then((val) => {
    val // $ExpectType number
  })

  cy.task('foo') // $ExpectType Chainable<unknown>
  cy.task('foo').then((val) => {
    val // $ExpectType unknown
  })
}

// CypressSessionsTests
{
  cy.session('user', () => { })
  cy.session({ name: 'bob' }, () => { })
  cy.session('user', () => { }, {})
  cy.session('user', () => { }, {
    validate: () => { },
  })

  cy.session('user', () => { }) // $ExpectType Chainable<"created" | "restored" | "recreated">

  cy.session() // $ExpectError
  cy.session('user') // $ExpectError
  cy.session(null) // $ExpectError
  cy.session('user', () => { }, {
    validate: { foo: true }, // $ExpectError
  })
}

// CypressCurrentTest
{
  Cypress.currentTest.title // $ExpectType string
  Cypress.currentTest.titlePath // $ExpectType string[]
  Cypress.currentTest() // $ExpectError
}

// CypressKeyboardTests
{
  Cypress.Keyboard.defaults({
    keystrokeDelay: 0,
  })

  Cypress.Keyboard.defaults({
    keystrokeDelay: 500,
  })

  Cypress.Keyboard.defaults({
    keystrokeDelay: false, // $ExpectError
  })

  Cypress.Keyboard.defaults({
    delay: 500, // $ExpectError
  })
}

// CypressOriginTests
{
  cy.origin('example.com', () => { })
  cy.origin('example.com', { args: {} }, (value: object) => { })
  cy.origin('example.com', { args: { one: 1, key: 'value', bool: true } }, (value: { one: number, key: string, bool: boolean }) => { })
  cy.origin('example.com', { args: [1, 'value', true] }, (value: Array<(number | string | boolean)>) => { })
  cy.origin('example.com', { args: 'value' }, (value: string) => { })
  cy.origin('example.com', { args: 1 }, (value: number) => { })
  cy.origin('example.com', { args: true }, (value: boolean) => { })

  cy.origin() // $ExpectError
  cy.origin('example.com') // $ExpectError
  cy.origin(true) // $ExpectError
  cy.origin('example.com', {}) // $ExpectError
  cy.origin('example.com', {}, {}) // $ExpectError
  cy.origin('example.com', { args: ['value'] }, (value: boolean[]) => { }) // $ExpectError
  cy.origin('example.com', {}, (value: undefined) => { }) // $ExpectError
}

// CypressGetCookiesTests
{
  cy.getCookies().then((cookies) => {
    cookies // $ExpectType Cookie[]
  })

  cy.getCookies({ log: true })
  cy.getCookies({ timeout: 10 })
  cy.getCookies({ domain: 'localhost' })
  cy.getCookies({ log: true, timeout: 10, domain: 'localhost' })

  cy.getCookies({ log: 'true' }) // $ExpectError
  cy.getCookies({ timeout: '10' }) // $ExpectError
  cy.getCookies({ domain: false }) // $ExpectError
}

// CypressGetAllCookiesTests
{
  cy.getAllCookies().then((cookies) => {
    cookies // $ExpectType Cookie[]
  })

  cy.getAllCookies({ log: true })
  cy.getAllCookies({ timeout: 10 })
  cy.getAllCookies({ log: true, timeout: 10 })

  cy.getAllCookies({ log: 'true' }) // $ExpectError
  cy.getAllCookies({ timeout: '10' }) // $ExpectError
  cy.getAllCookies({ other: true }) // $ExpectError
}

// CypressGetCookieTests
{
  cy.getCookie('name').then((cookie) => {
    cookie // $ExpectType Cookie | null
  })

  cy.getCookie('name', { log: true })
  cy.getCookie('name', { timeout: 10 })
  cy.getCookie('name', { domain: 'localhost' })
  cy.getCookie('name', { log: true, timeout: 10, domain: 'localhost' })

  cy.getCookie('name', { log: 'true' }) // $ExpectError
  cy.getCookie('name', { timeout: '10' }) // $ExpectError
  cy.getCookie('name', { domain: false }) // $ExpectError
}

// CypressSetCookieTests
{
  cy.setCookie('name', 'value').then((cookie) => {
    cookie // $ExpectType Cookie
  })

  cy.setCookie('name', 'value', { log: true })
  cy.setCookie('name', 'value', { timeout: 10 })
  cy.setCookie('name', 'value', {
    domain: 'localhost',
    path: '/',
    secure: true,
    httpOnly: false,
    expiry: 12345,
    sameSite: 'lax',
  })

  cy.setCookie('name', 'value', {
    domain: 'www.foobar.com',
    path: '/',
    secure: false,
    httpOnly: false,
    hostOnly: true,
    sameSite: 'lax',
  })

  cy.setCookie('name', 'value', { log: true, timeout: 10, domain: 'localhost' })

  cy.setCookie('name') // $ExpectError
  cy.setCookie('name', 'value', { log: 'true' }) // $ExpectError
  cy.setCookie('name', 'value', { timeout: '10' }) // $ExpectError
  cy.setCookie('name', 'value', { domain: false }) // $ExpectError
  cy.setCookie('name', 'value', { foo: 'bar' }) // $ExpectError
}

// CypressClearCookieTests
{
  cy.clearCookie('name').then((result) => {
    result // $ExpectType null
  })

  cy.clearCookie('name', { log: true })
  cy.clearCookie('name', { timeout: 10 })
  cy.clearCookie('name', { domain: 'localhost' })
  cy.clearCookie('name', { log: true, timeout: 10, domain: 'localhost' })

  cy.clearCookie('name', { log: 'true' }) // $ExpectError
  cy.clearCookie('name', { timeout: '10' }) // $ExpectError
  cy.clearCookie('name', { domain: false }) // $ExpectError
}

// CypressClearCookiesTests
{
  cy.clearCookies().then((result) => {
    result // $ExpectType null
  })

  cy.clearCookies({ log: true })
  cy.clearCookies({ timeout: 10 })
  cy.clearCookies({ domain: 'localhost' })
  cy.clearCookies({ log: true, timeout: 10, domain: 'localhost' })

  cy.clearCookies({ log: 'true' }) // $ExpectError
  cy.clearCookies({ timeout: '10' }) // $ExpectError
  cy.clearCookies({ domain: false }) // $ExpectError
}

// CypressClearAllCookiesTests
{
  cy.clearAllCookies().then((cookies) => {
    cookies // $ExpectType null
  })

  cy.clearAllCookies({ log: true })
  cy.clearAllCookies({ timeout: 10 })
  cy.clearAllCookies({ log: true, timeout: 10 })

  cy.clearAllCookies({ log: 'true' }) // $ExpectError
  cy.clearAllCookies({ timeout: '10' }) // $ExpectError
  cy.clearAllCookies({ other: true }) // $ExpectError
}

// CypressLocalStorageTests
{
  cy.getAllLocalStorage().then((result) => {
    result // $ExpectType StorageByOrigin
  })

  cy.getAllLocalStorage({ log: false })
  cy.getAllLocalStorage({ timeout: 10 })
  cy.getAllLocalStorage({ log: false, timeout: 10 })
  cy.getAllLocalStorage({ log: 'true' }) // $ExpectError
  cy.getAllLocalStorage({ timeout: '10' }) // $ExpectError

  cy.clearAllLocalStorage().then((result) => {
    result // $ExpectType null
  })

  cy.clearAllLocalStorage({ log: false })
  cy.clearAllLocalStorage({ log: 'true' }) // $ExpectError

  cy.getAllSessionStorage().then((result) => {
    result // $ExpectType StorageByOrigin
  })

  cy.getAllSessionStorage({ log: false })
  cy.getAllSessionStorage({ timeout: 10 })
  cy.getAllSessionStorage({ log: false, timeout: 10 })
  cy.getAllSessionStorage({ log: 'true' }) // $ExpectError
  cy.getAllSessionStorage({ timeout: '10' }) // $ExpectError

  cy.clearAllSessionStorage().then((result) => {
    result // $ExpectType null
  })

  cy.clearAllSessionStorage({ log: false })
  cy.clearAllSessionStorage({ log: 'true' }) // $ExpectError
}

// CypressRetriesSpec
{
  Cypress.config('retries', {
    openMode: 0,
    runMode: 1,
  })

  Cypress.config('retries', {
    openMode: false,
    runMode: false,
    experimentalStrategy: 'detect-flake-and-pass-on-threshold',
    experimentalOptions: {
      maxRetries: 2,
      passesRequired: 2,
    },
  })

  Cypress.config('retries', {
    openMode: false,
    runMode: false,
    experimentalStrategy: 'detect-flake-but-always-fail',
    experimentalOptions: {
      maxRetries: 2,
      stopIfAnyPassed: true,
    },
  })

  Cypress.config('retries', { openMode: false, runMode: true, experimentalStrategy: 'detect-flake-and-pass-on-threshold', experimentalOptions: { maxRetries: 2 } }) // $ExpectError
  Cypress.config('retries', { openMode: false, runMode: true, experimentalStrategy: 'detect-flake-but-always-fail', experimentalOptions: { maxRetries: 2 } }) // $ExpectError

  Cypress.config('retries', { openMode: false, runMode: true, experimentalStrategy: 'detect-flake-and-pass-on-threshold', experimentalOptions: { passesRequired: 2 } }) // $ExpectError
  Cypress.config('retries', { openMode: false, runMode: true, experimentalStrategy: 'detect-flake-but-always-fail', experimentalOptions: { stopIfAnyPassed: true } }) // $ExpectError
}

// CypressTraversalTests
{
  cy.wrap({}).prevUntil('a') // $ExpectType Chainable<JQuery<HTMLAnchorElement>>
  cy.wrap({}).prevUntil('#myItem') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).prevUntil('span', 'a') // $ExpectType Chainable<JQuery<HTMLSpanElement>>
  cy.wrap({}).prevUntil('#myItem', 'a') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).prevUntil('div', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).prevUntil('#myItem', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).prevUntil('#myItem', 'a', { log: 'true' }) // $ExpectError
  cy.wrap({}).prevUntil('div', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).prevUntil('#myItem', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).prevUntil('#myItem', { log: 'true' }) // $ExpectError

  cy.wrap({}).nextUntil('a') // $ExpectType Chainable<JQuery<HTMLAnchorElement>>
  cy.wrap({}).nextUntil('#myItem') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).nextUntil('span', 'a') // $ExpectType Chainable<JQuery<HTMLSpanElement>>
  cy.wrap({}).nextUntil('#myItem', 'a') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).nextUntil('div', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).nextUntil('#myItem', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).nextUntil('#myItem', 'a', { log: 'true' }) // $ExpectError
  cy.wrap({}).nextUntil('div', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).nextUntil('#myItem', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).nextUntil('#myItem', { log: 'true' }) // $ExpectError

  cy.wrap({}).parentsUntil('a') // $ExpectType Chainable<JQuery<HTMLAnchorElement>>
  cy.wrap({}).parentsUntil('#myItem') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).parentsUntil('span', 'a') // $ExpectType Chainable<JQuery<HTMLSpanElement>>
  cy.wrap({}).parentsUntil('#myItem', 'a') // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).parentsUntil('div', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).parentsUntil('#myItem', 'a', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).parentsUntil('#myItem', 'a', { log: 'true' }) // $ExpectError
  cy.wrap({}).parentsUntil('div', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLDivElement>>
  cy.wrap({}).parentsUntil('#myItem', { log: false, timeout: 100 }) // $ExpectType Chainable<JQuery<HTMLElement>>
  cy.wrap({}).parentsUntil('#myItem', { log: 'true' }) // $ExpectError
}

// ChaiJQueryTests
{
  const $el = Cypress.$('div')

  expect($el).to.have.attr('num', 777) // $ExpectType Assertion
  expect($el).to.have.attr('role', 'menu') // $ExpectType Assertion
  expect($el).to.have.attr({ width: '200px' }) // $ExpectError

  expect($el).to.match('div') // $ExpectType Assertion
  expect($el).to.match($el[0]) // $ExpectType Assertion
  expect($el).to.match($el) // $ExpectType Assertion
  expect($el).to.match(Cypress.$<Element>('div')) // $ExpectType Assertion
  expect($el).to.match(Cypress.$<SVGElement>('svg')) // $ExpectType Assertion
  expect($el).to.match(Cypress.$(document)) // $ExpectType Assertion
  expect($el).to.match([$el[0], $el[1]]) // $ExpectType Assertion
  expect($el).to.match((index, element) => element.id === 'result') // $ExpectType Assertion
  expect($el).to.match((index: string) => true) // $ExpectError
  expect($el).to.match(document.querySelectorAll('div')) // $ExpectType Assertion
  const readonlyElements: ReadonlyArray<HTMLElement> = [$el[0]]

  expect($el).to.match(readonlyElements) // $ExpectType Assertion
  expect($el).to.match({ foo: 'bar' }) // $ExpectError

  expect($el).to.have.id(456) // $ExpectType Assertion
  expect($el).to.have.id({ id: 456 }) // $ExpectError
  expect($el).to.have.text(123) // $ExpectType Assertion
  expect($el).to.contain.text(123) // $ExpectType Assertion
  expect($el).to.have.value(0.72) // $ExpectType Assertion
  expect($el).to.include.value(12) // $ExpectType Assertion
  expect($el).to.have.data('number', 222) // $ExpectType Assertion
  expect($el).to.have.data('enabled', true) // $ExpectType Assertion
  expect($el).to.have.data('missing', null) // $ExpectType Assertion
  expect($el).to.have.data('flags', { a: true }) // $ExpectError
}

// CypressOptionsBeforeCallbackTests
{
  cy.getCookies().each({ timeout: 4000 }, (cookie) => {})
  cy.getCookies().spread({ timeout: 4000 }, (cookie1, cookie2) => {})
  cy.getCookies().each({ timeout: 'soon' }, (cookie) => {}) // $ExpectError
  cy.getCookies().spread({ timeout: 'soon' }, (cookie1) => {}) // $ExpectError
}

// CypressScrollIntoViewOffsetTests
{
  cy.get('form').scrollIntoView({ offset: { top: 20 } })
  cy.get('form').scrollIntoView({ offset: { left: 20 } })
  cy.get('form').scrollIntoView({ offset: { top: 20, left: 20 } })
  cy.get('form').scrollIntoView({ offset: { top: '20' } }) // $ExpectError
}

// CypressScrollIntoViewEnsureScrollableTests
{
  cy.get('form').scrollIntoView({ duration: 100, easing: 'linear', log: false, timeout: 1000 })
  cy.get('form').scrollIntoView({ ensureScrollable: false }) // $ExpectError
  cy.get('form').scrollTo('bottom', { ensureScrollable: false })
  cy.scrollTo(0, 500, { ensureScrollable: false })
}

// CypressRequireTests
{
  Cypress.require('lodash')

  const anydep = Cypress.require('anydep')

  anydep // $ExpectType any

  const sinon = Cypress.require<sinon.SinonStatic>('sinon') as typeof import('sinon')

  sinon // $ExpectType SinonStatic

  const lodash = Cypress.require<_.LoDashStatic>('lodash')

  lodash // $ExpectType LoDashStatic

  Cypress.require() // $ExpectError
  Cypress.require({}) // $ExpectError
  Cypress.require(123) // $ExpectError
}

// Regression guard: these globals are declared with `var` so they land on
// `typeof globalThis`. The `window.` and `globalThis.` references below are the
// only thing in this suite that fails if one is changed to `let` or `const`.
// CypressGlobalsTests
{
  Cypress // $ExpectType Cypress & CyEventEmitter
  cy // $ExpectType cy & CyEventEmitter
  expect // $ExpectType ExpectStatic
  assert // $ExpectType AssertStatic

  window.Cypress // $ExpectType Cypress & CyEventEmitter
  window.cy // $ExpectType cy & CyEventEmitter
  window.expect // $ExpectType ExpectStatic
  window.assert // $ExpectType AssertStatic

  globalThis.Cypress // $ExpectType Cypress & CyEventEmitter
  globalThis.cy // $ExpectType cy & CyEventEmitter
  globalThis.expect // $ExpectType ExpectStatic
  globalThis.assert // $ExpectType AssertStatic
}
