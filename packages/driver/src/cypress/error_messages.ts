import _ from 'lodash'
import $ from 'jquery'
import { stripIndent } from 'common-tags'
import capitalize from 'underscore.string/capitalize'
import $stackUtils from './stack_utils'
import $utils from './utils'
import { textLikeInputTypes } from '../dom/elements/elementHelpers'

const divider = (num, char) => {
  return Array(num).join(char)
}

const format = (data) => {
  if (_.isString(data)) {
    return _.truncate(data, { length: 2000 })
  }

  if (_.isObject(data)) {
    return JSON.stringify(data, null, 2)
  }

  return data
}

function removeLeadingSlash (str: string) {
  const li = Math.max(str.indexOf('/'), str.indexOf('\\'))

  return str.substring(li + 1)
}

// Only an empty string fails a non-empty string check, so quote strings to keep it visible
const formatNonEmptyStringArg = (value) => {
  return _.isString(value) ? `'${value}'` : $utils.stringifyActual(value)
}

const formatConfigFile = (projectRoot: Cypress.Config['projectRoot'], configFile: Cypress.Config['configFile']) => {
  configFile = removeLeadingSlash(configFile.replace(projectRoot, ''))

  return `\`${format(configFile)}\``
}

const formatRedirects = (redirects = [], listIndentSize) => {
  return _.map(redirects, (redirect) => {
    return `${' '.repeat(listIndentSize)}  - ${redirect}`
  })
}

const formatProp = (memo, field): string[] => {
  const { key, value } = field

  if (value != null) {
    memo.push(`${capitalize(key)}: ${format(value)}`)
  }

  return memo
}

const cmd = (command, args = '') => {
  const prefix = command.startsWith('Cypress') ? '' : 'cy.'

  return `\`${prefix}${command}(${args})\``
}

const previousCommandSection = (previous?: string) => {
  if (!previous) {
    return ''
  }

  return `\n\nThe previous command that ran was:\n\n  > ${cmd(previous)}`
}

const queryFnToString = (queryFn) => `.${queryFn.commandName}(${queryFn.args.map($utils.stringifyActual).join(', ')})`

export const subjectChainToString = (subjectChain) => {
  const [initial, ...queryFns] = subjectChain

  const prefix = initial == null ? 'cy' : `${$utils.stringifyActual(initial)}${queryFns.length ? ' -> ' : ''}`

  return prefix + queryFns.map(queryFnToString).join('')
}

const aLocator = (kind: string) => `${kind === 'element' ? 'an' : 'a'} ${kind} locator`

// how the experimental driver expects each kind of locator to be used
const locatorUsage = (kind: string) => {
  if (kind === 'window') {
    return 'Pass it to `cy.stub()` or `cy.spy()`, or chain `.its()` off it to target one of its properties.'
  }

  return 'Pass it to `cy.wrap()` and chain commands off it, such as `.invoke()`, `.its()` or `.should()`.'
}

// what to use instead of a name read or called on a locator, by the group locators.ts files it under
const locatorMisuseAdvice = (kind: string, name: string, group: string) => {
  switch (group) {
    case 'traversal':
      return stripIndent`
        Chain the query off the command instead, so it runs in the AUT:

          cy.get('ul').find('li').should('have.length', 3)`
    case 'measurement':
      return stripIndent`
        Read the element's own measurements in the AUT with \`.its()\` or \`.invoke()\`, or assert on a style with \`.should()\`:

          cy.wrap($el).its('offsetHeight').should('be.gt', 100)
          cy.wrap($el).invoke('getBoundingClientRect').its('top').should('be.gt', 0)
          cy.wrap($el).should('have.css', 'background-color', 'rgb(220, 38, 38)')`
    case 'action':
      return stripIndent`
        Act on it with Cypress commands instead:

          cy.wrap($el).click()
          cy.wrap($el).trigger('mouseover')`
    case 'index':
      return stripIndent`
        It holds no elements to index or count. Assert on how many it finds, or pick one with \`.eq()\` and act on it, read its properties with \`.its()\` or call its methods with \`.invoke()\`:

          cy.wrap($el).should('have.length', 3)
          cy.wrap($el).eq(0).click()
          cy.wrap($el).eq(0).its('scrollWidth').should('be.gt', 100)
          cy.wrap($el).eq(0).invoke('toDataURL')

        To stub or spy on an element's method, do it on the prototype the element inherits it from:

          cy.window().its('HTMLElement.prototype').then((proto) => cy.stub(proto, 'focus'))`
    case 'read':
      return stripIndent`
        Read the element's property in the AUT with \`.its()\`, or assert on it with \`.should()\`:

          cy.wrap($el).its('textContent').should('include', 'Saved')
          cy.wrap($el).should('have.attr', 'href', '/checkout')`
    case 'document_query':
      return stripIndent`
        Query the AUT with ${cmd('get')}, or search the document with \`.find()\`:

          cy.get('form')
          cy.document().find('form')`
    case 'document_property':
      return stripIndent`
        Read or call it in the AUT with \`.its()\` or \`.invoke()\`:

          cy.document().its('${name}')`
    case 'window_location':
      return `Read the AUT's location with ${cmd('location')}, ${cmd('url')} or ${cmd('hash')}.`
    case 'window_document':
      return `Use ${cmd('document')}, which yields a document locator.`
    case 'window_scroll':
      return stripIndent`
        Scroll the AUT's window with ${cmd('scrollTo')}, and read its position with ${cmd('document')}:

          cy.window().scrollTo(0, 500)
          cy.document().its('documentElement.scrollTop').should('eq', 500)`
    case 'window_property':
      return `The AUT window's values can't be read from the test. ${locatorUsage('window')}`
    default:
      if (kind !== 'element') {
        return locatorUsage(kind)
      }

      return stripIndent`
        jQuery's methods aren't available in the AUT. Call the element's own DOM method there with \`.invoke()\`:

          cy.wrap($el).invoke('setAttribute', 'aria-expanded', 'true')`
  }
}

const getScreenshotDocsPath = (cmd) => {
  if (cmd === 'Cypress.Screenshot.defaults') {
    return 'screenshot-api'
  }

  return 'screenshot'
}

const statusCodeFlagsInvalid = (command, { failOnStatusCode, retryOnStatusCodeFailure }) => {
  return {
    message: stripIndent`\
      ${cmd(command)} was called with options that cannot be used together:

        { failOnStatusCode: ${$utils.stringifyActual(failOnStatusCode)}, retryOnStatusCodeFailure: ${$utils.stringifyActual(retryOnStatusCodeFailure)} }

      \`retryOnStatusCodeFailure\` retries when the response has a status code other than \`2xx\` or \`3xx\`, and fails if the last retry gets one too. It requires \`failOnStatusCode: true\`.

      Pass one of these combinations instead:

        1. To retry on these status codes, pass \`{ failOnStatusCode: true, retryOnStatusCodeFailure: true }\`.
        2. To fail on these status codes without retrying, which is the default, pass \`{ failOnStatusCode: true, retryOnStatusCodeFailure: false }\`.
        3. To not fail on these status codes, pass \`{ failOnStatusCode: false, retryOnStatusCodeFailure: false }\`.`,
    docsUrl: `https://on.cypress.io/${command}`,
  }
}

const getRedirects = (obj, phrase, listIndentSize) => {
  const redirects = obj.redirects ?? []

  if (!redirects.length) {
    return ''
  }

  const word = redirects.length > 1 ? 'times' : 'time'

  const list = formatRedirects(redirects, listIndentSize)

  return [
    `${phrase} '${redirects.length}' ${word} to:`,
    '',
    `${list.join('\n')}`,
  ].join('\n')
}

const getHttpProps = (fields: { value: string, key: string }[] = []) => {
  return _
  .chain(fields)
  .reduce<string[]>(formatProp, [])
  .join('\n')
  .value()
}

// When a function that returns a multi-line string like getHttpProps()
// is used inside a template string(``) & stripIndent tag,
// the returned string doesn't respect the parent indent.
// It prevents `stripIndent` from stripping indent correctly.
// To avoid this problem, we need to manually set the indent size to be stripped.
//
// cyStripIndent strips the indent in a line if it begins with that indent size or bigger.
// If not, it ignores the line.
const cyStripIndent = (str, indentSize) => {
  const indent = ' '.repeat(indentSize)

  return str.split('\n').map((s) => {
    return s.startsWith(indent)
      ? s.substring(indentSize)
      : s
  }).join('\n')
}

export default {
  alias: {
    invalid: 'Invalid alias: `{{name}}`.\nYou forgot the `@`. It should be written as: `@{{displayName}}`.',
    not_registered_with_available: `${cmd('{{cmd}}')} could not find a registered alias for: \`@{{displayName}}\`.\nAvailable aliases are: \`{{availableAliases}}\`.`,
    not_registered_without_available: `${cmd('{{cmd}}')} could not find a registered alias for: \`@{{displayName}}\`.\nYou have not aliased anything yet.`,
  },

  as: {
    docsUrl: 'https://on.cypress.io/as',
    empty_string: {
      message: `${cmd('as')} cannot be passed an empty string.`,
    },
    invalid_type: {
      message: `${cmd('as')} can only accept a string.`,
    },
    invalid_first_token: {
      message: '`{{alias}}` cannot be named starting with the `@` symbol. Try renaming the alias to `{{suggestedName}}`, or something else that does not start with the `@` symbol.',
    },
    reserved_word: {
      message: `${cmd('as')} cannot be aliased as: \`{{alias}}\`. This word is reserved.`,
    },
    invalid_options: `${cmd('as')} only accepts an options object for its second argument. You passed: \`{{arg}}\``,
    invalid_options_type: `${cmd('as')} only accepts a \`type\` of \`'query'\` or \`'static'\`. You passed: \`{{type}}\``,
  },

  blur: {
    docsUrl: 'https://on.cypress.io/blur',
    multiple_elements: {
      message: `${cmd('blur')} can only be called on a single element. Your subject contained {{num}} elements.`,
    },
    no_focused_element: {
      message: `${cmd('blur')} can only be called when there is a currently focused element.`,
    },
    wrong_focused_element: {
      message: `${cmd('blur')} can only be called on the focused element. Currently the focused element is a: \`{{node}}\``,
    },
  },

  browser: {
    invalid_arg: '{{prefix}} must be passed a string, object, or an array. You passed: `{{obj}}`',
  },

  chai: {
    length_invalid_argument: 'You must provide a valid number to a `length` assertion. You passed: `{{length}}`',
    match_invalid_argument: '`match` requires its argument be a `RegExp`. You passed: `{{regExp}}`',
    invalid_jquery_accessor_arg: stripIndent`\
      The \`{{assertion}}\` assertion requires the {{description}} name to be a string. You passed: \`{{arg}}\`

      Assert on one {{description}} at a time by passing its name and, optionally, its expected value.`,
    invalid_jquery_obj (obj) {
      return stripIndent`\
        You attempted to make a chai-jQuery assertion on an object that is neither a DOM object or a jQuery object.

        The chai-jQuery assertion you used was:

          > ${obj.assertion}

        The invalid subject you asserted on was:

          > ${obj.subject}

        To use chai-jQuery assertions your subject must be valid.

        This can sometimes happen if a previous assertion changed the subject.`
    },
  },

  check_uncheck: {
    invalid_element: {
      message: `${cmd('{{cmd}}')} can only be called on \`:checkbox\`{{phrase}}. Your subject {{word}} a: \`{{node}}\``,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    element_missing_value_attribute: {
      message: `{{node}} cannot be checked/unchecked because it has no \`value\` attribute and ${cmd('{{cmd}}')} was supplied a value argument`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
  },

  clear: {
    invalid_element: {
      message: stripIndent`\
        ${cmd('clear')} failed because it requires a valid clearable element.

        The element cleared was:

          > \`{{node}}\`

        A clearable element is one of the following:
          - a \`<textarea>\`
          - an \`<input>\` with no \`type\`, or with a \`type\` of ${textLikeInputTypes.map((type) => `\`${type}\``).join(', ')}
          - an element made editable by \`contenteditable\`, or any element in a document with \`designMode\` set to \`on\``,
      docsUrl: 'https://on.cypress.io/clear',
    },
  },

  clearCookie: {
    invalid_argument: {
      message: `${cmd('clearCookie')} must be passed a string argument for name.`,
      docsUrl: 'https://on.cypress.io/clearcookie',
    },
  },

  clearLocalStorage: {
    invalid_argument: {
      message: `${cmd('clearLocalStorage')} must be called with either a string or regular expression.`,
      docsUrl: 'https://on.cypress.io/clearlocalstorage',
    },
  },

  click: {
    multiple_elements: {
      message: `${cmd('{{cmd}}')} can only be called on a single element. Your subject contained {{num}} elements. Pass \`{ multiple: true }\` if you want to serially click each element.`,
      docsUrl: 'https://on.cypress.io/click',
    },
    on_select_element: {
      message: `${cmd('{{cmd}}')} cannot be called on a \`<select>\` element. Use ${cmd('select')} command instead to change the value.`,
      docsUrl: 'https://on.cypress.io/select',
    },
  },

  clock: {
    invalid_1st_arg: {
      message: `${cmd('clock')} only accepts a number or an \`options\` object for its first argument. You passed: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/clock',
    },
    invalid_2nd_arg: {
      message: `${cmd('clock')} only accepts an array of function names or an \`options\` object for its second argument. You passed: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/clock',
    },
  },

  config: {
    cypress_config_api: {
      read_only: {
        message: `\`Cypress.config()\` can never override \`{{invalidConfigKey}}\` because it is a read-only configuration option.`,
        docsUrl: 'https://on.cypress.io/config',
      },
      suite_or_test_only: {
        message: `\`Cypress.config()\` cannot override \`{{invalidConfigKey}}\` during test execution because it would affect the next test rather than the current one. Set \`{{invalidConfigKey}}\` in the test configuration of a \`describe\`/\`context\` or \`it\` block instead.{{additionalInfo}}`,
        docsUrl: 'https://on.cypress.io/config',
      },
    },
    invalid_mocha_config_override: {
      read_only: {
        message: `The \`{{invalidConfigKey}}\` configuration can never be overridden because it is a read-only configuration option.`,
        docsUrl: 'https://on.cypress.io/config',
      },
      suite_only: {
        message: `The \`{{invalidConfigKey}}\` configuration can only be overridden from a suite-level override.`,
        docsUrl: 'https://on.cypress.io/config',
      },
      global_only: {
        message: `The \`{{invalidConfigKey}}\` configuration can only be set globally.`,
        docsUrl: 'https://on.cypress.io/config',
      },
    },
    invalid_test_override: {
      message: `The config passed to your {{overrideLevel}}-level overrides has the following validation error:\n\n{{errMsg}}`,
      docsUrl: 'https://on.cypress.io/config',
    },
    env_removed: stripIndent`\
      Overriding the \`env\` configuration was removed in Cypress version 16.0.0.

      Please update to use \`expose: { KEY: value }\` to make a value readable in the browser for a suite or test.

      https://on.cypress.io/cypress-env-migration
    `,
  },

  contains: {
    empty_string: {
      message: `${cmd('contains')} cannot be passed an empty string.`,
      docsUrl: 'https://on.cypress.io/contains',
    },
    invalid_argument: {
      message: `${cmd('contains')} can only accept a string, number or regular expression.`,
      docsUrl: 'https://on.cypress.io/contains',
    },
    length_option: {
      message: `${cmd('contains')} only ever returns one element, so you cannot assert on a \`length\` greater than one.`,
      docsUrl: 'https://on.cypress.io/contains',
    },
    regex_conflict: {
      message: `You passed a regular expression with the case-insensitive (_i_) flag and \`{ matchCase: true }\` to ${cmd('contains')}. Those options conflict with each other, so please choose one or the other.`,
      docsUrl: 'https://on.cypress.io/contains',
    },
    invalid_option_timeout: {
      message: `${cmd('contains')} only accepts a \`number\` for its \`timeout\` option. You passed: \`{{timeout}}\``,
      docsUrl: 'https://on.cypress.io/contains',
    },
  },

  cookies: {
    backend_error (obj) {
      return {
        message: [
          `${cmd('{{cmd}}')} had an unexpected error {{action}} {{browserDisplayName}}.`,
          ``,
          `> {{error}}`,
          ``,
        ].join('\n'),
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    removed (obj) {
      return {
        message: `${cmd(obj.cmd)} was removed in Cypress version 12.0.0. Please update to use ${cmd('session')} instead.`,
        docsUrl: 'https://on.cypress.io/session',
      }
    },
    invalid_domain (obj) {
      return {
        message: `${cmd('{{cmd}}')} must be passed a valid domain name. You passed: \`{{domain}}\``,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    timed_out (obj) {
      return {
        message: `${cmd('{{cmd}}')} timed out waiting \`{{timeout}}ms\` to complete.`,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
  },

  dom: {
    actionability_failed: stripIndent`
      ${cmd('{{cmd}}')} could not be issued because we could not determine the actionability of this element:

      \`{{node}}\`

      You can prevent this by passing \`{force: true}\` to disable all error checking.
    `,
    animating: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} could not be issued because this element is currently animating:

        \`{{node}}\`

        You can fix this problem by:
          - Passing \`{force: true}\` which disables all error checking
          - Passing \`{waitForAnimations: false}\` which disables waiting on animations
          - Passing \`{animationDistanceThreshold: 20}\` which decreases the sensitivity`,
      docsUrl: 'https://on.cypress.io/element-is-animating',
    },
    animation_check_failed: 'Not enough coord points provided to calculate distance.',
    center_hidden: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because the center of this element is hidden from view:

        \`{{node}}\`

        Fix this problem, or use \`{force: true}\` to disable error checking.`,
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
    covered: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because this element:

        \`{{element1}}\`

        is being covered by another element:

        \`{{element2}}\`

        Fix this problem, or use {force: true} to disable error checking.`,
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
    pointer_events_none (obj) {
      return {
        message: stripIndent`\
          ${cmd(obj.cmd)} failed because this element:

          \`${obj.element}\`

          has CSS \`pointer-events: none\`${obj.elementInherited ? `, inherited from this element:\n\n\`${obj.elementInherited}\`\n` : ''}

          \`pointer-events: none\` prevents user mouse interaction.

          Fix this problem, or use {force: true} to disable error checking.`,
        docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
      }
    },
    disabled: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because this element is \`disabled\`:

        \`{{node}}\`

        Fix this problem, or use \`{force: true}\` to disable error checking.`,
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
    invalid_position_argument: {
      message: 'Invalid position argument: `{{position}}`. Position may only be {{validPositions}}.',
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
    not_scrollable: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because this element is not scrollable:

        \`{{node}}\`

        Make sure you're targeting the correct element or use \`{ensureScrollable: false}\` to disable the scrollable check.`,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    not_visible: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because this element is not visible:

        \`{{node}}\`

        {{reason}}

        Fix this problem, or use \`{force: true}\` to disable error checking.`,
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
    readonly: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because this element is readonly:

        \`{{node}}\`

        Fix this problem, or use \`{force: true}\` to disable error checking.`,
      docsUrl: 'https://on.cypress.io/element-cannot-be-interacted-with',
    },
  },

  each: {
    invalid_argument: {
      message: `${cmd('each')} must be passed a callback function.`,
      docsUrl: 'https://on.cypress.io/each',
    },
    non_array: {
      message: `${cmd('each')} can only operate on an array like subject. Your subject was: \`{{subject}}\``,
      docsUrl: 'https://on.cypress.io/each',
    },
  },

  evaluate: {
    invalid_argument: `${cmd('evaluate')} must be passed a callback function, optionally after an options object.`,
    invalid_subject: `${cmd('evaluate')} can only be chained off elements, a document or a window from the AUT, such as what ${cmd('get')}, ${cmd('document')} or ${cmd('window')} yields. Start a new chain with ${cmd('evaluate')} and pass values in through the \`args\` option.`,
    returned_elements: `The ${cmd('evaluate')} callback returned an element, which can't be sent to the test. Return a value read from it instead, such as its text or a property, or find it with ${cmd('get')}.`,
    callback_threw: ({ name, message }) => `The ${cmd('evaluate')} callback threw an error in the AUT:\n\n> ${name ? `${name}: ` : ''}${message}`,
    result_too_large: `The ${cmd('evaluate')} callback returned a value larger than {{limit}} characters of JSON, which is too large to send to the test. Return only the part of it you need, such as one entry of a store rather than the whole store.`,
    missing_property: `The subject of ${cmd('evaluate')} doesn't exist: \`{{path}}\` is \`{{value}}\` in the AUT.`,
    unreadable_property: `The subject of ${cmd('evaluate')} can't be read: reading \`{{path}}\` in the AUT threw:\n\n> {{message}}`,
    awaiting_callback: `${cmd('evaluate')} is waiting for its callback to finish in the AUT. If the callback returns a promise, the promise hasn't settled.`,
    invalid_option_timeout: `${cmd('evaluate')} only accepts a \`number\` for its \`timeout\` option. You passed: \`{{timeout}}\``,
  },

  end: {
    removed: {
      message: `${cmd('end')} was removed in Cypress version 16.0.0. A Cypress chain is already terminated when the next \`cy.<command>()\` starts a new chain, so \`.end()\` calls can be removed.`,
      docsUrl: 'https://on.cypress.io/migration-guide',
    },
  },

  env: {
    docsUrl: 'https://on.cypress.io/api/env',
    invalid_argument: {
      message: `${cmd('env')} must be passed a non-empty list of strings. You passed: '{{envVar}}'.`,
      docsUrl: 'https://on.cypress.io/env',
    },
    timed_out: {
      message: `${cmd('env', '\'{{envVars}}\'')} timed out after waiting \`{{timeout}}ms\`.`,
    },
    server_timed_out: {
      message: stripIndent`
        ${cmd('env', '\'{{envVars}}\'')} timed out after waiting \`{{timeout}}ms\`.

        {{error}}`,
    },
    failed: {
      message: stripIndent`
        ${cmd('env', '\'{{envVars}}\'')} failed with the following error:

        > "{{error}}"`,
    },
    removed ({ keys }: { keys: string[] }) {
      const message = ['`Cypress.env()` was removed in Cypress version 16.0.0. Please update to use `Cypress.expose()` for non-sensitive values, or `cy.env()` for sensitive values.']

      if (keys.length === 1) {
        message.push(`The key being accessed was: \`${keys[0]}\``)
      } else if (keys.length > 1) {
        message.push(`The keys being accessed were: ${keys.map((key) => `\`${key}\``).join(', ')}`)
      }

      message.push('This call may come from a plugin. Update the plugin to a version that supports Cypress 16.')

      return {
        message: message.join('\n\n'),
        docsUrl: 'https://on.cypress.io/cypress-env-migration',
      }
    },
  },

  exec: {
    removed: {
      message: `${cmd('exec')} was removed in Cypress version 16.0.0. Please update to use ${cmd('task')} instead, which runs in Node and does not depend on the operating system, shell, or terminal of the machine running Cypress.`,
      docsUrl: 'https://on.cypress.io/task',
    },
  },

  files: {
    unexpected_error (obj) {
      return {
        message: stripIndent`
          ${cmd('{{cmd}}', '"{{file}}"')} failed while trying to {{action}} the file at the following path:

            \`{{filePath}}\`

          The following error occurred:

            > "{{error}}"`,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    existent (obj) {
      return {
        message: stripIndent`
          ${cmd('{{cmd}}', '"{{file}}"')} failed because the file exists when expected not to exist at the following path:

          \`{{filePath}}\``,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    invalid_argument (obj) {
      return {
        message: `${cmd('{{cmd}}')} must be passed a non-empty string as its 1st argument. You passed: \`${formatNonEmptyStringArg(obj.file)}\`.`,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    invalid_contents: {
      message: `${cmd('writeFile')} must be passed a non-empty string, an object, or an array as its 2nd argument. You passed: \`{{contents}}\`.`,
      docsUrl: 'https://on.cypress.io/writefile',
    },
    nonexistent (obj) {
      return {
        message: stripIndent`
          ${cmd('{{cmd}}', '"{{file}}"')} failed because the file does not exist at the following path:

          \`{{filePath}}\``,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
    read_timed_out (obj) {
      return {
        message: `${cmd('readFile', '"{{file}}"')} timed out.`,
        docsUrl: `https://on.cypress.io/readfile`,
      }
    },
    timed_out (obj) {
      return {
        message: `${cmd('{{cmd}}', '"{{file}}"')} timed out after waiting \`{{timeout}}ms\`.`,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
  },

  fixture: {
    set_to_false: {
      message: `${cmd('fixture')} is not valid because you have configured \`fixturesFolder\` to \`false\`.`,
      docsUrl: 'https://on.cypress.io/fixture',
    },
    timed_out: {
      message: `${cmd('fixture')} timed out waiting \`{{timeout}}ms\` to receive a fixture. No fixture was ever sent by the server.`,
      docsUrl: 'https://on.cypress.io/fixture',
    },
  },

  focus: {
    invalid_element: {
      message: `${cmd('focus')} can only be called on a valid focusable element. Your subject is a: \`{{node}}\``,
      docsUrl: 'https://on.cypress.io/focus',
    },
    multiple_elements: {
      message: `${cmd('focus')} can only be called on a single element. Your subject contained {{num}} elements.`,
      docsUrl: 'https://on.cypress.io/focus',
    },
  },

  get: {
    alias_zero: {
      message: '`0` is not a valid alias property. Are you trying to ask for the first response? If so write `@{{alias}}.1`',
      docsUrl: 'https://on.cypress.io/get',
    },
    invalid_options: {
      message: `${cmd('get')} only accepts an options object for its second argument. You passed {{options}}`,
      docsUrl: 'https://on.cypress.io/get',
    },
    invalid_option_timeout: {
      message: `${cmd('get')} only accepts a \`number\` for its \`timeout\` option. You passed: \`{{timeout}}\``,
      docsUrl: 'https://on.cypress.io/get',
    },
  },

  getAllStorage: {
    timed_out (obj) {
      return {
        message: `${cmd('{{cmd}}')} timed out waiting \`{{timeout}}ms\` to complete.`,
        docsUrl: `https://on.cypress.io/${_.toLower(obj.cmd)}`,
      }
    },
  },

  // Shared by every `cy.getBy*()` query. Each query passes its own `cmd` and `docsUrl`.
  get_by: {
    docsUrl: '{{docsUrl}}',
    invalid_options: `${cmd('{{cmd}}')} only accepts an options object as its second argument. You passed: \`{{options}}\``,
    invalid_option: `${cmd('{{cmd}}')} does not accept the \`{{option}}\` option.{{hint}} It accepts: {{accepted}}.`,
    invalid_option_boolean: `${cmd('{{cmd}}')} only accepts a \`boolean\` for its \`{{option}}\` option. You passed: \`{{value}}\``,
    invalid_option_matcher: `${cmd('{{cmd}}')} only accepts a string, number, regular expression, or function for its \`{{option}}\` option. You passed: \`{{value}}\``,
    invalid_option_timeout: `${cmd('{{cmd}}')} only accepts a \`number\` for its \`timeout\` option. You passed: \`{{timeout}}\``,
    not_found: 'Expected to find {{description}}{{scope}}, but never did.{{hints}}',
    found: 'Expected not to find {{description}}{{scope}}, but continuously found it.',

    getByRole: {
      docsUrl: 'https://on.cypress.io/getbyrole',
      invalid_role: `${cmd('getByRole')} requires a role as its first argument, such as \`'button'\` or \`'heading'\`. You passed: \`{{matcher}}\``,
      option_hint: ' To narrow the results by `{{option}}`, chain {{alternative}} instead.',
      roles_hint: 'Here are the {{accessible}}roles that were found, with the accessible name of each element:\n\n{{roles}}',
      no_roles: 'No elements with a role were found.',
      no_accessible_roles: 'No accessible elements with a role were found, but some elements may be hidden from the accessibility tree. To include them, pass `{ hidden: true }`.',
      role_with_whitespace: `${cmd('getByRole')} was passed the role \`{{role}}\`, but a role is a single word with no spaces, such as \`'button'\`. Query one role at a time.`,
      no_native_element: `${cmd('getByRole')} was passed \`native: true\`, but HTML has no native element with the role \`{{role}}\`, so only a \`role\` attribute can give an element that role. Remove \`native: true\` to find it.`,
      native_hint: 'Some elements have the role "{{role}}" only through a `role` attribute, so they were skipped. The native elements for this role are: {{tags}}. To include elements with a `role` attribute, pass `{ native: false }`.',
    },

    getByText: {
      docsUrl: 'https://on.cypress.io/getbytext',
      invalid_text: `${cmd('getByText')} requires the text to find as its first argument: a string, number, regular expression, or function. You passed: \`{{matcher}}\``,
      option_hint: ' Instead of `{{option}}`, use {{alternative}}.',
      split_text_hint: 'The text is on the page, but split across more than one element, such as a `<b>` inside a `<button>`. `cy.getByText()` matches the text of one element at a time, not counting the text of its children. To match text across elements, use `cy.contains()`.',
    },
    getByLabelText: {
      docsUrl: 'https://on.cypress.io/getbylabeltext',
      invalid_text: `${cmd('getByLabelText')} requires the label text to find as its first argument: a string, number, regular expression, or function. You passed: \`{{matcher}}\``,
      option_hint: ' Instead of `{{option}}`, use {{alternative}}.',
      non_labelable_hint: 'A label with this text was found, but its `for` attribute points at a `<{{tag}}>`, which a label can\'t label. Only `<button>`, `<input>`, `<meter>`, `<output>`, `<progress>`, `<select>`, and `<textarea>` elements can have a label. To label a `<{{tag}}>`, give it an `aria-label` or `aria-labelledby` attribute instead.',
      hidden_input_hint: 'A label with this text was found, but its `for` attribute points at an `<input type="hidden">`. A label works with every type of `<input>` except `hidden`. Point the label\'s `for` at the control the user interacts with instead. If that control isn\'t a form element, such as a `<div role="combobox">`, give it an `aria-labelledby` attribute with the label\'s `id`.',
      no_control_hint: 'A label with this text was found, but it isn\'t tied to a form control. Give the label a `for` attribute with the control\'s `id`, put the control inside the label, or point the control\'s `aria-labelledby` at the label\'s `id`.',
    },
  },

  getCookie: {
    invalid_argument: {
      message: `${cmd('getCookie')} must be passed a string argument for name.`,
      docsUrl: 'https://on.cypress.io/getcookie',
    },
  },

  go: {
    invalid_argument: {
      message: `${cmd('go')} accepts only a string or number argument`,
      docsUrl: 'https://on.cypress.io/go',
    },
    invalid_direction: {
      message: `${cmd('go')} accepts either \`forward\` or \`back\`. You passed: \`{{str}}\``,
      docsUrl: 'https://on.cypress.io/go',
    },
    invalid_number: {
      message: `${cmd('go')} cannot accept \`0\`. The number must be greater or less than \`0\`.`,
      docsUrl: 'https://on.cypress.io/go',
    },
  },
  group: {
    missing_fn: '`group` API must be called with a function.',
  },
  hover: {
    not_implemented: {
      message: [
        `${cmd('hover')} is not currently implemented.`,
        'However it is usually easy to workaround.',
        'Read the following document for a detailed explanation.',
      ].join('\n'),
      docsUrl: 'https://on.cypress.io/hover',
    },
  },
  invoke: {
    prop_not_a_function: {
      message: stripIndent`\
        ${cmd('invoke')} errored because the property: \`{{prop}}\` returned a \`{{type}}\` value instead of a function. ${cmd('invoke')} can only be used on properties that return callable functions.

        ${cmd('invoke')} waited for the specified property \`{{prop}}\` to return a function, but it never did.

        If you want to assert on the property's value, then switch to use ${cmd('its')} and add an assertion such as:

        \`cy.wrap({ foo: 'bar' }).its('foo').should('eq', 'bar')\``,
      docsUrl: 'https://on.cypress.io/invoke',
    },
    subject_null_or_undefined: {
      message: stripIndent`\
        ${cmd('invoke')} errored because your subject is: \`{{value}}\`. You cannot invoke any functions such as \`{{prop}}\` on a \`{{value}}\` value.

        If you expect your subject to be \`{{value}}\`, then add an assertion such as:

        \`cy.wrap({{value}}).should('be.{{value}}')\``,
      docsUrl: 'https://on.cypress.io/invoke',
    },
    null_or_undefined_prop_value: {
      message: stripIndent`\
        ${cmd('invoke')} errored because the property: \`{{prop}}\` is not a function, and instead returned a \`{{value}}\` value.

        ${cmd('invoke')} waited for the specified property \`{{prop}}\` to become a callable function, but it never did.

        If you expect the property \`{{prop}}\` to be \`{{value}}\`, then switch to use ${cmd('its')} and add an assertion such as:

        \`cy.wrap({ foo: {{value}} }).its('foo').should('be.{{value}}')\``,
      docsUrl: 'https://on.cypress.io/invoke',
    },
  },

  its: {
    subject_null_or_undefined: {
      message: stripIndent`\
        ${cmd('its')} errored because your subject is: \`{{value}}\`. You cannot access any properties such as \`{{prop}}\` on a \`{{value}}\` value.

        If you expect your subject to be \`{{value}}\`, then add an assertion such as:

        \`cy.wrap({{value}}).should('be.{{value}}')\``,
      docsUrl: 'https://on.cypress.io/its',
    },
    null_or_undefined_prop_value: {
      message: stripIndent`\
        ${cmd('its')} errored because the property: \`{{prop}}\` returned a \`{{value}}\` value.

        ${cmd('its')} waited for the specified property \`{{prop}}\` to become accessible, but it never did.

        If you expect the property \`{{prop}}\` to be \`{{value}}\`, then add an assertion such as:

        \`cy.wrap({ foo: {{value}} }).its('foo').should('be.{{value}}')\``,
      docsUrl: 'https://on.cypress.io/its',
    },
  },

  invoke_its: {
    nonexistent_prop: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} errored because the property: \`{{prop}}\` does not exist on your subject.

        ${cmd('{{cmd}}')} waited for the specified property \`{{prop}}\` to exist, but it never did.

        If you do not expect the property \`{{prop}}\` to exist, then add an assertion such as:

        \`cy.wrap({ foo: 'bar' }).its('quux').should('not.exist')\``,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    previous_prop_null_or_undefined: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} errored because the property: \`{{previousProp}}\` returned a \`{{value}}\` value. The property: \`{{prop}}\` does not exist on a \`{{value}}\` value.

        ${cmd('{{cmd}}')} waited for the specified property \`{{prop}}\` to become accessible, but it never did.

        If you do not expect the property \`{{prop}}\` to exist, then add an assertion such as:

        \`cy.wrap({ foo: {{value}} }).its('foo.baz').should('not.exist')\``,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    invalid_1st_arg: {
      message: `${cmd('{{cmd}}')} only accepts a string as the first argument.`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    invalid_num_of_args: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} does not accept additional arguments.

        If you want to invoke a function with arguments, use \`.invoke()\`.`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    invalid_options_arg: {
      message: `${cmd('{{cmd}}')} only accepts an object as the options argument.`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    invalid_prop_name_arg: {
      message: `${cmd('{{cmd}}')} only accepts a string or a number as the {{identifier}}Name argument.`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    null_or_undefined_property_name: {
      message: `${cmd('{{cmd}}')} expects the {{identifier}}Name argument to have a value.`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
    timed_out: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} timed out after waiting \`{{timeout}}ms\`.

        Your callback function returned a promise that never resolved.

        The callback function was:

        {{func}}`,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
  },

  keyboard: {
    invalid_arg: {
      message: `${cmd('Cypress.Keyboard.defaults')} must be called with an object. You passed: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/keyboard-api',
    },
    invalid_delay ({ cmd: command, option, delay, docsPath }) {
      return {
        message: `${cmd(command)} \`${option}\` option must be 0 (zero) or a positive number. You passed: \`${delay}\``,
        docsUrl: `https://on.cypress.io/${docsPath}`,
      }
    },
    invalid_per_test_delay: {
      message: `The test configuration \`keystrokeDelay\` option must be 0 (zero) or a positive number. You passed: \`{{delay}}\``,
      docsUrl: 'https://on.cypress.io/test-configuration',
    },
  },

  location: {
    invalid_key: {
      message: 'Location object does not have key: `{{key}}`',
      docsUrl: 'https://on.cypress.io/location',
    },
  },

  log: {
    invalid_argument: {
      message: '`Cypress.log()` can only be called with an options object. Your argument was: `{{arg}}`',
      docsUrl: 'https://on.cypress.io/cypress-log',
    },
  },

  miscellaneous: {
    non_spec_invocation: `${cmd('{{cmd}}')} must only be invoked from the spec file or support file.`,
    returned_value_and_commands_from_custom_command (obj) {
      return {
        message: stripIndent`\
          Cypress detected that you invoked one or more cy commands in a custom command but returned a different value.

          The custom command was:

            > ${cmd(obj.current)}

          The return value was:

            > {{returned}}

          Because cy commands are asynchronous and are queued to be run later, it doesn't make sense to return anything else.

          For convenience, you can also simply omit any return value or return \`undefined\` and Cypress will not error.

          In previous versions of Cypress we automatically detected this and forced the cy commands to be returned. To make things less magical and clearer, we are now throwing an error.`
        // since obj.returned can be multi-lined, it can mess up stripIndent, so we replace it after
        .replace('{{returned}}', obj.returned),
        docsUrl: 'https://on.cypress.io/returning-value-and-commands-in-custom-command',
      }
    },
    returned_value_and_commands (obj) {
      return {
        message: stripIndent`\
          Cypress detected that you invoked one or more cy commands but returned a different value.

          The return value was:

          > {{returned}}

          Because cy commands are asynchronous and are queued to be run later, it doesn't make sense to return anything else.

          For convenience, you can also simply omit any return value or return \`undefined\` and Cypress will not error.

          In previous versions of Cypress we automatically detected this and forced the cy commands to be returned. To make things less magical and clearer, we are now throwing an error.`
        // since obj.returned can be multi-lined, it can mess up stripIndent, so we replace it after
        .replace('{{returned}}', obj.returned),
        docsUrl: 'https://on.cypress.io/returning-value-and-commands-in-test',
      }
    },
    command_returned_promise_and_commands (obj) {
      return {
        message: stripIndent`\
          Cypress detected that you returned a promise from a command while also invoking one or more cy commands in that promise.

          The command that returned the promise was:

            > ${cmd(obj.current)}

          The cy command you invoked inside the promise was:

            > ${cmd(obj.called)}

          Because Cypress commands are already promise-like, you don't need to wrap them or return your own promise.

          Cypress will resolve your command with whatever the final Cypress command yields.

          The reason this is an error instead of a warning is because Cypress internally queues commands serially whereas Promises execute as soon as they are invoked. Attempting to reconcile this would prevent Cypress from ever resolving.`,
        docsUrl: 'https://on.cypress.io/returning-promise-and-commands-in-another-command',
      }
    },
    mixing_promises_and_commands (obj) {
      return {
        message: stripIndent`\
          Cypress detected that you returned a promise in a test, but also invoked one or more cy commands inside of that promise.

          The test title was:

            > ${obj.title}

          While this works in practice, it's often indicative of an anti-pattern. You almost never need to return both a promise and also invoke cy commands.

          Cy commands themselves are already promise like, and you can likely avoid the use of the separate Promise.`,
        docsUrl: 'https://on.cypress.io/returning-promise-and-commands-in-test',
      }
    },
    invalid_command: {
      message: 'Could not find a command for: `{{name}}`.\n\nAvailable commands are: {{cmds}}.\n',
      docsUrl: 'https://on.cypress.io/api',
    },
    invalid_new_command: {
      message: '`Cypress.Commands.add()` is used to create new commands, but `{{name}}` is an existing Cypress command.\n\nPlease use `Cypress.Commands.overwrite()` if you would like to overwrite an existing command.\n',
      docsUrl: 'https://on.cypress.io/custom-commands',
    },
    reserved_command: {
      message: '`Cypress.Commands.add()` cannot create a new command named `{{name}}` because that name is reserved internally by Cypress.',
      docsUrl: 'https://on.cypress.io/custom-commands',
    },
    invalid_new_query: {
      message: '`Cypress.Commands.addQuery()` is used to create new queries, but `{{name}}` is an existing Cypress command or query, or is reserved internally by Cypress.\n\n If you want to override an existing command or query, use `Cypress.Commands.overrideQuery()` instead.',
      docsUrl: 'https://on.cypress.io/api/custom-queries',
    },
    reserved_command_query: {
      message: '`Cypress.Commands.addQuery()` cannot create a new query named `{{name}}` because that name is reserved internally by Cypress.',
      docsUrl: 'https://on.cypress.io/api/custom-queries',
    },
    invalid_overwrite: {
      message: 'Cannot overwite command for: `{{name}}`. An existing {{type}} does not exist by that name.',
      docsUrl: 'https://on.cypress.io/api/custom-commands',
    },
    invalid_overwrite_command_with_query: {
      message: 'Cannot overwite the `{{name}}` command. Commands can only be overwritten with `Cypress.Commands.overwrite()`.',
      docsUrl: 'https://on.cypress.io/api/custom-commands',
    },
    invalid_overwrite_query_with_command: {
      message: 'Cannot overwite the `{{name}}` query. Queries can only be overwritten with `Cypress.Commands.overwriteQuery()`.',
      docsUrl: 'https://on.cypress.io/api/custom-queries',
    },
    invoking_child_without_parent (obj) {
      return {
        message: stripIndent`\
          ${cmd(obj.cmd, obj.args)} failed because it is not chained off a command that yields a subject.

          ${cmd(obj.cmd)} runs on the subject yielded by the command it is chained off, so calling it directly off \`cy\` gives it no subject. Chain it off a command that yields a subject, such as ${cmd('get')} or ${cmd('wrap')}.`,
        docsUrl: 'https://on.cypress.io/introduction-to-cypress',
      }
    },
    no_cy: '`Cypress.cy` is `undefined`. You may be trying to query outside of a running test. Cannot call `Cypress.$()`',
    no_runner: 'Cannot call `Cypress#run` without a runner instance.',
    outside_test: {
      message: stripIndent`\
        Cypress cannot execute commands outside a running test.

        This usually happens when you accidentally write commands outside an \`it(...)\` test.

        If that is the case, just move these commands inside an \`it(...)\` test.

        Check your test file for errors.`,
      docsUrl: 'https://on.cypress.io/cannot-execute-commands-outside-test',
    },
    outside_test_with_cmd: {
      message: stripIndent`\
        Cannot call ${cmd('{{cmd}}')} outside a running test.

        This usually happens when you accidentally write commands outside an \`it(...)\` test.

        If that is the case, just move these commands inside an \`it(...)\` test.

        Check your test file for errors.`,
      docsUrl: 'https://on.cypress.io/cannot-execute-commands-outside-test',
    },
    private_custom_command_interface: 'You cannot use the undocumented private command interface: `{{method}}`',
    retry_timed_out ({ ms }) {
      return `Timed out retrying after ${ms}ms: `
    },
    test_stopped: 'Cypress test was stopped while running this command.',
    cross_origin_command ({ commandOrigin, autOrigin, isInjectDocumentDomainEnabled, isSameSuperDomainOrigin }) {
      return {
        message: stripIndent`\
        The command was expected to run against origin \`${commandOrigin}\` but the application is at origin \`${autOrigin}\`.

        This commonly happens when you have either not navigated to the expected origin or have navigated away unexpectedly.
        ${isInjectDocumentDomainEnabled || !isSameSuperDomainOrigin ? '' : `
        Because \`injectDocumentDomain\` is disabled (the default), a subdomain of the same domain counts as a different origin.
        `}
        Use ${cmd('origin')} to wrap the commands run on \`${autOrigin}\`.

        \`cy.origin('${autOrigin}', () => {\`
        \`  <commands targeting ${autOrigin} go here>\`
        \`})\`
        `,
        docsUrl: 'https://on.cypress.io/cy-visit-succeeded-but-commands-fail',
      }
    },
  },

  mocha: {
    async_timed_out: 'Timed out after `{{ms}}ms`. The `done()` callback was never invoked!',
    invalid_interface: 'Invalid mocha interface `{{name}}`',
    overspecified: {
      message: stripIndent`\
        Cypress detected that you returned a promise in a test, but also invoked a done callback. Return a promise -or- invoke a done callback, not both.

        Original mocha error:

        {{error}}`,
      docsUrl: 'https://on.cypress.io/returning-promise-and-invoking-done-callback',
    },
    manually_set_retries_test: stripIndent`\
    Mocha \`this.retries()\` syntax is not supported.

    To configure retries use the following syntax:

    \`\`\`
    it('{{title}}', { retries: {{numRetries}} }, () => {
      ...
    })
    \`\`\`

    https://on.cypress.io/test-retries
    `,
    manually_set_retries_suite: stripIndent`\
    Mocha \`this.retries()\` syntax is not supported.

    To configure retries use the following syntax:

    \`\`\`
    describe('{{title}}', { retries: {{numRetries}} }, () => {
      ...
    })
    \`\`\`

    https://on.cypress.io/test-retries
    `,
    hook_registered_late: stripIndent`\
    Cypress detected you registered a(n) \`{{hookTitle}}\` hook while a test was running (possibly a hook nested inside another hook). All hooks must be registered before a test begins executing.

    Move the \`{{hookTitle}}\` into a suite callback or the global scope.
    `,

  },

  mount: {
    not_implemented: {
      message: [
        `${cmd('mount')} must be implemented by the user. There are`,
        'full instructions for doing so at the following location.',
      ].join('\n'),
      docsUrl: 'https://on.cypress.io/mount',
    },
  },

  navigation: {
    cross_origin ({ message, origin, configFile, projectRoot }) {
      return {
        message: stripIndent`\
          Cypress detected a cross origin error happened on page load:

            > ${message}

          Before the page load, you were bound to the origin:

            > ${origin}

          A cross origin error happens when your application navigates to a new URL which does not match the origin above.

          A new URL does not match the origin if the 'protocol', 'port' (if specified), and/or 'host' are different.

          Cypress does not allow you to navigate to a different origin URL within a single test.

          You may need to restructure some of your test code to avoid this problem.

          Alternatively you can also disable Chrome Web Security in Chromium-based browsers which will turn off this restriction by setting { chromeWebSecurity: false } in ${formatConfigFile(projectRoot, configFile)}.`,
        docsUrl: 'https://on.cypress.io/cross-origin-violation',
      }
    },
    timed_out ({ ms, configFile, projectRoot }) {
      return stripIndent`\
        Timed out after waiting \`${ms}ms\` for your remote page to load.

        Your page did not fire its \`load\` event within \`${ms}ms\`.

        You can try increasing the \`pageLoadTimeout\` value in ${formatConfigFile(projectRoot, configFile)} to wait longer.

        Browsers will not fire the \`load\` event until all stylesheets and scripts are done downloading.

        When this \`load\` event occurs, Cypress will continue running commands.`
    },
    reached_redirection_limit ({ href, limit }) {
      return stripIndent`\
        The application redirected to \`${href}\` more than ${limit} times. Please check if it's an intended behavior.

        If so, increase \`redirectionLimit\` value in configuration.`
    },
  },

  net_stubbing: {
    docsUrl: 'https://on.cypress.io/intercept',
    invalid_static_response: ({ cmd, message, staticResponse }) => {
      return cyStripIndent(`\
        An invalid StaticResponse was supplied to \`${cmd}()\`. ${message}

        You passed: ${format(staticResponse)}`, 8)
    },
    intercept: {
      extra_arguments: ({ argsLength, overload }) => {
        return cyStripIndent(`\
          The ${cmd('intercept', overload.join(', '))} signature accepts a maximum of ${overload.length} arguments, but ${argsLength} arguments were passed.

          Please refer to the docs for all accepted signatures for ${cmd('intercept')}.`, 10)
      },
      invalid_handler: ({ handler }) => {
        return cyStripIndent(`\
          ${cmd('intercept')}'s \`handler\` argument must be a String, StaticResponse, or HttpController function.

          You passed: ${format(handler)}`, 10)
      },
      invalid_middleware_handler: ({ handler }) => {
        return cyStripIndent(`\
          ${cmd('intercept')}'s \`handler\` argument must be an HttpController function when \`middleware\` is set to \`true\`.

          You passed: ${format(handler)}`, 10)
      },
      invalid_route_matcher: ({ message, matcher }) => {
        return cyStripIndent(`\
          An invalid RouteMatcher was supplied to ${cmd('intercept')}. ${message}

          You passed: ${format(matcher)}`, 10)
      },
      no_duplicate_url: `When invoking ${cmd('intercept')} with a \`RouteMatcher\` as the second parameter, \`url\` can only be specified as the first parameter.`,
      handler_required: `When invoking ${cmd('intercept')} with a \`RouteMatcher\` as the second parameter, a handler (function or \`StaticResponse\`) must be specified as the third parameter. If you intended to stub out a response body by passing an object as the 2nd parameter, pass an object with a \`body\` property containing the desired response body instead.`,
    },
    request_handling: {
      cb_timeout: ({ timeout, req, route }) => {
        return cyStripIndent(`\
          A request callback passed to ${cmd('intercept')} timed out after returning a Promise that took more than the \`defaultCommandTimeout\` of \`${timeout}ms\` to resolve.

          If the request callback is expected to take longer than \`${timeout}ms\`, increase the configured \`defaultCommandTimeout\` value.

          Route: ${format(route)}

          Intercepted request: ${format(req)}`, 10)
      },
      multiple_completion_calls: `\`req.reply()\` and/or \`req.continue()\` were called to signal request completion multiple times, but a request can only be completed once.`,
      completion_called_after_resolved: ({ cmd }) => {
        return cyStripIndent(`\
          \`req.${cmd}()\` was called after the request handler finished executing, but \`req.${cmd}()\` can not be called after the request has already completed.`, 10)
      },
      unknown_event: ({ validEvents, eventName }) => {
        return cyStripIndent(`\
          An invalid event name was passed as the first parameter to \`req.on()\`.

          Valid event names are: ${format(validEvents)}

          You passed: ${format(eventName)}`, 10)
      },
      req_continue_fn_only: '`req.continue` requires the parameter to be a function',
      event_needs_handler: `\`req.on()\` requires the second parameter to be a function.`,
      defineproperty_is_not_allowed: `\`defineProperty()\` is not allowed.`,
      setprototypeof_is_not_allowed: `\`setPrototypeOf()\` is not allowed.`,
    },
    request_error: {
      network_error: ({ innerErr, req, route }) => {
        return cyStripIndent(`\
          A callback was provided to intercept the upstream response, but a network error occurred while making the request:

          ${$stackUtils.normalizedStack(innerErr)}

          Route: ${format(route)}

          Intercepted request: ${format(req)}`, 10)
      },
      connection_closed: ({ innerErr, req, route }) => {
        return cyStripIndent(`\
          A callback was provided to intercept the upstream response, but the connection to the browser closed before a response was received.

          This connection commonly closes when the page navigates, the request is aborted, or the browser, tab, or window closes, including if the browser crashes.

          ${$stackUtils.normalizedStack(innerErr)}

          Route: ${format(route)}

          Intercepted request: ${format(req)}`, 10)
      },
      timeout: ({ innerErr, req, route }) => {
        return cyStripIndent(`\
          A callback was provided to intercept the upstream response, but the request timed out after the \`responseTimeout\` of \`${req.responseTimeout}ms\`.

          ${$stackUtils.normalizedStack(innerErr)}

          Route: ${format(route)}

          Intercepted request: ${format(req)}`, 10)
      },
    },
    response_handling: {
      cb_timeout: ({ timeout, req, res, route }) => {
        return cyStripIndent(`\
          A response handler timed out after returning a Promise that took more than the \`defaultCommandTimeout\` of \`${timeout}ms\` to resolve.

          If the response callback is expected to take longer than \`${timeout}ms\`, increase the configured \`defaultCommandTimeout\` value.

          Route: ${format(route)}

          Intercepted request: ${format(req)}

          Intercepted response: ${format(res)}`, 10)
      },
      multiple_send_calls: ({ res }) => {
        return cyStripIndent(`\
          \`res.send()\` was called multiple times in a response handler, but the response can only be sent once.

          Response: ${format(res)}`, 10)
      },
      send_called_after_resolved: ({ res }) => {
        return cyStripIndent(`\
          \`res.send()\` was called after the response handler finished executing, but \`res.send()\` can not be called after the response has been passed on.

          Intercepted response: ${format(res)}`, 10)
      },
    },
  },

  on_page: {
    experimental_driver_only ({ on }) {
      return `\`${on}.onPage\` is only available with the experimental driver. Use \`${on}.on('window:before:load', fn)\` or \`${on}.on('window:load', fn)\` instead, or start Cypress with \`CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER=1\`.`
    },
    invalid_arguments ({ event }) {
      return `\`onPage\` takes \`'window:before:load'\` or \`'window:load'\`, an optional \`{ args }\` object and a handler, as in \`cy.onPage('window:before:load', { args }, (win, args) => {})\`. It was called with the event \`${event}\`.`
    },
  },

  origin: {
    docsUrl: 'https://on.cypress.io/origin',
    invalid_url_argument: {
      message: `${cmd('origin')} requires the first argument to be either a url (\`https://www.example.com/path\`) or a domain name (\`example.com\`). Query parameters are not allowed. You passed: \`{{arg}}\``,
    },
    invalid_url_argument_same_origin ({ originUrl, topOrigin, policy }) {
      const useSuperdomainLanguage = policy === 'same-super-domain-origin'
      const hostnameCategory = useSuperdomainLanguage ? 'superdomain' : 'origin'

      return stripIndent`\
      ${useSuperdomainLanguage ? 'When `injectDocumentDomain` is configured to true, ' : ''}${cmd('origin')} requires the first argument to be a different ${hostnameCategory} than top. You passed \`${originUrl}\` to the origin command, while top is at \`${topOrigin}\`.

      Either the intended page was not visited prior to running the cy.origin block or the cy.origin block may not be needed at all.
      `
    },
    invalid_options_argument: {
      message: `${cmd('origin')} requires the 'options' argument to be an object. You passed: \`{{arg}}\``,
    },
    extraneous_options_argument ({ extraneousKeys, validOptionKeys }) {
      return stripIndent`\
        ${cmd('origin')} detected extraneous keys in your options configuration.

        The extraneous keys detected were:

          > \`${extraneousKeys}\`

        Valid keys include the following:

          > \`${validOptionKeys}\`
      `
    },
    invalid_fn_argument: {
      message: `${cmd('origin')} requires the last argument to be a function. You passed: \`{{arg}}\``,
    },
    run_origin_fn_errored: {
      message: stripIndent`
      {{error}}

      This is likely because the arguments specified are not serializable. Note that functions and DOM objects cannot be serialized.`,
    },
    ran_origin_fn_reference_error: {
      message: stripIndent`
        {{error}}

        Variables must either be defined within the ${cmd('origin')} command or passed in using the args option.

        Using \`require()\` or \`import()\` within the ${cmd('origin')} callback is not supported. Use ${cmd('Cypress.require')} to include dependencies instead, but note that it currently requires enabling the \`experimentalOriginDependencies\` flag.`,
    },
    callback_mixes_sync_and_async: {
      message: stripIndent`\
        ${cmd('origin')} failed because you are mixing up async and sync code.

        In your callback function you invoked one or more cy commands but then returned a synchronous value.

        Cypress commands are asynchronous and it doesn't make sense to queue cy commands and yet return a synchronous value.

        You likely forgot to properly chain the cy commands using another \`cy.then()\`.

        The value you synchronously returned was: \`{{value}}\``,
    },
    failed_to_get_callback: {
      message: stripIndent`\
      ${cmd('origin')} failed to run the callback function due to the following error:

      {{error}}`,
    },
    failed_to_serialize_object: {
      message: stripIndent`\
      ${cmd('origin')} could not serialize the subject due to one of its properties not being supported by the structured clone algorithm.

      To properly serialize this subject, remove or serialize any unsupported properties.`,
    },
    failed_to_serialize_function: {
      message: stripIndent`\
      ${cmd('origin')} could not serialize the subject due to functions not being supported by the structured clone algorithm.`,
    },
    failed_to_serialize_symbol: {
      message: stripIndent`\
      ${cmd('origin')} could not serialize the subject due to symbols not being supported by the structured clone algorithm.`,
    },
    failed_to_serialize_or_map_thrown_value: {
      message: stripIndent`\
      ${cmd('origin')} could not serialize the thrown value. Please make sure the value being thrown is supported by the structured clone algorithm.`,
    },
    failed_to_create_spec_bridge: {
      message: stripIndent`\
      ${cmd('origin')} failed to create a spec bridge to communicate with the specified origin. This can happen when you attempt to create a spec bridge to an insecure (http) frame from a secure (https) frame.

      Check your Developer Tools Console for the actual error - it should be printed there.
      `,
    },
    unsupported: {
      origin: {
        message: `${cmd('origin')} use is not currently supported in the ${cmd('origin')} callback, but is planned for a future release. Please 👍 the following issue and leave a comment with your use-case:`,
        docsUrl: 'https://on.cypress.io/github-issue/20718',
      },
      intercept: {
        message: `${cmd('intercept')} use is not supported in the ${cmd('origin')} callback. Consider using it outside of the callback instead. Otherwise, please 👍 the following issue and leave a comment with your use-case:`,
        docsUrl: 'https://on.cypress.io/github-issue/20720',
      },
      session: {
        message: `${cmd('session')} use is not supported in the ${cmd('origin')} callback. Consider using it outside of the callback instead. Otherwise, please 👍 the following issue and leave a comment with your use-case:`,
        docsUrl: 'https://on.cypress.io/github-issue/20721',
      },
      Cypress_session: {
        message: `\`Cypress.session.*\` methods are not supported in the ${cmd('origin')} callback. Consider using them outside of the callback instead.`,
        docsUrl: 'https://on.cypress.io/session-api',
      },
    },
    aut_error_prior_to_spec_bridge_attach ({ args }) {
      const { errorMessage, autLocation } = args

      return {
        message: stripIndent`\
          ${errorMessage}

          This error was thrown by a cross origin page. If you wish to suppress this error you will have to use the cy.origin command to handle the error prior to visiting the page.

          \`cy.origin('${autLocation.origin}', () => {\`
          \`  cy.on('uncaught:exception', (e) => {\`
          \`    if (e.message.includes('Things went bad')) {\`
          \`      // we expected this error, so let's ignore it\`
          \`      // and let the test continue\`
          \`      return false\`
          \`    }\`
          \`  })\`
          \`})\`
          \`cy.visit('${autLocation.href}')\`
          `,
      }
    },
  },

  press: {
    invalid_key: {
      message: stripIndent`\
        \`{{key}}\` is not supported by ${cmd('press')}.
      `,
      docsUrl: 'https://on.cypress.io/press',
    },
    unsupported_browser: {
      message: stripIndent`\
      ${cmd('press')} is not supported in {{family}} browsers.
      `,
      docsUrl: 'https://on.cypress.io/press',
    },
  },

  prompt: {
    promptDownloadError (obj) {
      return {
        message: stripIndent`\
        Failed to download \`cy.prompt\` Cloud code:

        - ${obj.error.code ? `${obj.error.code}: ` : ''}${obj.error.message}

        Check your network connection and file settings to ensure download is not interrupted.
      `,
        docsUrl: 'https://on.cypress.io/prompt-download-error',
      }
    },
    promptDownloadTimedOut (obj) {
      return {
        message: stripIndent`\
        Timed out downloading \`cy.prompt\` Cloud code.

        Check your network connection and system configuration to ensure download is not interrupted.
      `,
        docsUrl: 'https://on.cypress.io/prompt-download-error',
      }
    },
    promptBundleNeedsRefresh: stripIndent`\
      Your \`cy.prompt\` Cloud code needs to be refreshed.

      Please restart the app to get the latest version.
    `,
    promptProxyError: {
      message: stripIndent`\
      \`cy.prompt\` requires an internet connection. To continue, you may need to configure Cypress with your proxy settings.
      `,
      docsUrl: 'https://on.cypress.io/proxy-configuration',
    },
    promptExperimentalDriverUnsupported: stripIndent`\
      \`cy.prompt\` is currently not supported with the experimental driver, but will be supported in a future release.

      To use \`cy.prompt\`, use the legacy driver.
    `,
  },

  reload: {
    invalid_arguments: {
      message: `${cmd('reload')} can only accept a boolean or \`options\` as its arguments.`,
      docsUrl: 'https://on.cypress.io/reload',
    },
  },

  request: {
    body_circular ({ path }) {
      return {
        message: stripIndent`\
          The \`body\` parameter supplied to ${cmd('request')} contained a circular reference at the path "${path.join('.')}".

          \`body\` can only be a string or an object with no circular references.`,
        docsUrl: 'https://on.cypress.io/request',
      }
    },
    status_code_flags_invalid (obj) {
      return statusCodeFlagsInvalid('request', obj)
    },
    auth_invalid: {
      message: `${cmd('request')} must be passed an object literal for the \`auth\` option.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    encoding_invalid: {
      message: `${cmd('request')} was called with invalid encoding: \`{{encoding}}\`. Encoding can be: \`utf8\`, \`utf16le\`, \`latin1\`, \`base64\`, \`hex\`, \`ascii\`, \`binary\`, \`latin1\`, \`ucs2\`, \`utf16le\`, or any other encoding supported by Node's Buffer encoding.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    gzip_invalid: {
      message: `${cmd('request')} requires the \`gzip\` option to be a boolean.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    headers_invalid: {
      message: `${cmd('request')} requires the \`headers\` option to be an object literal.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    invalid_method: {
      message: `${cmd('request')} was called with an invalid method: \`{{method}}\`. Method can be: \`GET\`, \`POST\`, \`PUT\`, \`DELETE\`, \`PATCH\`, \`HEAD\`, \`OPTIONS\`, or any other method supported by Node's HTTP parser.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    form_invalid: {
      message: stripIndent`\
        ${cmd('request')} requires the \`form\` option to be a boolean.

        If you're trying to send a \`x-www-form-urlencoded\` request then pass either a string or object literal to the \`body\` property.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    loading_failed (obj) {
      return {
        message: cyStripIndent(`\
          ${cmd('request')} failed trying to load:

          ${obj.url}

          We attempted to make an http request to this URL but the request failed without a response.

          We received this error at the network level:

            > ${obj.error}

          ${divider(60, '-')}

          The request we sent was:

          ${getHttpProps([
          { key: 'method', value: obj.method },
          { key: 'URL', value: obj.url },
        ])}

          ${divider(60, '-')}

          Common situations why this would fail:
            - you don't have internet access
            - you forgot to run / boot your web server
            - your web server isn't accessible
            - you have weird network configuration settings on your computer`, 10),
        docsUrl: 'https://on.cypress.io/request',
      }
    },
    status_invalid (obj) {
      return {
        message: cyStripIndent(`\
          ${cmd('request')} failed on:

          ${obj.url}

          The response we received from your web server was:

            > ${obj.status}: ${obj.statusText}

          This was considered a failure because the status code was not \`2xx\` or \`3xx\`.

          If you do not want status codes to cause failures pass the option: \`failOnStatusCode: false\`

          ${divider(60, '-')}

          The request we sent was:

          ${getHttpProps([
          { key: 'method', value: obj.method },
          { key: 'URL', value: obj.url },
          { key: 'headers', value: obj.requestHeaders },
          { key: 'body', value: obj.requestBody },
          { key: 'redirects', value: obj.redirects },
        ])}

          ${divider(60, '-')}

          The response we got was:

          ${getHttpProps([
          { key: 'status', value: `${obj.status} - ${obj.statusText}` },
          { key: 'headers', value: obj.responseHeaders },
          { key: 'body', value: obj.responseBody },
        ])}
          `, 10),
        docsUrl: 'https://on.cypress.io/request',
      }
    },
    timed_out (obj) {
      return {
        message: cyStripIndent(`\
          ${cmd('request')} timed out waiting \`${obj.timeout}ms\` for a response from your server.

          The request we sent was:

          ${getHttpProps([
          { key: 'method', value: obj.method },
          { key: 'URL', value: obj.url },
        ])}

          No response was received within the timeout.`, 10),
        docsUrl: 'https://on.cypress.io/request',
      }
    },
    url_missing: {
      message: `${cmd('request')} requires a \`url\`. You did not provide a \`url\`.`,
      docsUrl: 'https://on.cypress.io/request',
    },
    url_invalid ({ configFile, projectRoot }) {
      return {
        message: `${cmd('request')} must be provided a fully qualified \`url\` - one that begins with \`http\`. By default ${cmd('request')} will use either the current window's origin or the \`baseUrl\` in ${formatConfigFile(projectRoot, configFile)}. Neither of those values were present.`,
        docsUrl: 'https://on.cypress.io/request',
      }
    },
    url_wrong_type: {
      message: `${cmd('request')} requires the \`url\` to be a string.`,
      docsUrl: 'https://on.cypress.io/request',
    },
  },

  require: {
    invalid_inside_origin: {
      message: `${cmd('Cypress.require')} is supposed to be replaced with a \`require()\` statement before the test code using it is run. If this error is being thrown, something unexpected has occurred. Please submit an issue.`,
      docsUrl: 'https://on.cypress.io/origin',
    },
    invalid_outside_origin: {
      message: `${cmd('Cypress.require')} can only be used inside the ${cmd('origin')} callback and requires enabling the \`experimentalOriginDependencies\` flag.`,
      docsUrl: 'https://on.cypress.io/origin',
    },
    invalid_without_flag: {
      message: `Using ${cmd('Cypress.require')} requires enabling the \`experimentalOriginDependencies\` flag.`,
      docsUrl: 'https://on.cypress.io/origin',
    },
  },

  route: {
    removed (obj) {
      return {
        message: `${cmd(obj.cmd)} was removed in Cypress version 12.0.0. Please update to use ${cmd('intercept')} instead.`,
        docsUrl: 'https://on.cypress.io/intercept',
      }
    },
  },

  scrollIntoView: {
    invalid_argument: {
      message: `${cmd('scrollIntoView')} can only be called with an \`options\` object. Your argument was: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/scrollintoview',
    },
    multiple_elements: {
      message: `${cmd('scrollIntoView')} can only be used to scroll to 1 element, you tried to scroll to {{num}} elements.\n\n`,
      docsUrl: 'https://on.cypress.io/scrollintoview',
    },
    invalid_easing: {
      message: `${cmd('scrollIntoView')} must be called with a valid \`easing\`. Your easing was: \`{{easing}}\``,
      docsUrl: 'https://on.cypress.io/scrollintoview',
    },
    invalid_duration: {
      message: `${cmd('scrollIntoView')} must be called with a valid \`duration\`. Duration may be either a number (ms) or a string representing a number (ms). Your duration was: \`{{duration}}\``,
      docsUrl: 'https://on.cypress.io/scrollintoview',
    },
  },

  scrollTo: {
    animation_failed: {
      message: `${cmd('scrollTo')} failed to scroll.`,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    invalid_easing: {
      message: `${cmd('scrollTo')} must be called with a valid \`easing\`. Your easing was: \`{{easing}}\``,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    invalid_duration: {
      message: `${cmd('scrollTo')} must be called with a valid \`duration\`. Duration may be either a number (ms) or a string representing a number (ms). Your duration was: \`{{duration}}\``,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    invalid_target: {
      message: `${cmd('scrollTo')} must be called with a valid \`position\`. It can be a string, number or object. Your position was: \`{{x}}, {{y}}\``,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    multiple_containers: {
      message: `${cmd('scrollTo')} can only be used to scroll 1 element, you tried to scroll {{num}} elements.\n\n`,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
    invalid_ensureScrollable: {
      message: `${cmd('scrollTo')} \`ensureScrollable\` option must be a boolean. You passed: \`{{ensureScrollable}}\``,
      docsUrl: 'https://on.cypress.io/scrollto',
    },
  },

  screenshot: {
    invalid_arg (obj) {
      return {
        message: `${cmd(obj.cmd)} must be called with an object. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_capture (obj) {
      return {
        message: `${cmd(obj.cmd)} \`capture\` option must be one of the following: \`fullPage\`, \`viewport\`, or \`runner\`. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_boolean (obj) {
      return {
        message: `${cmd(obj.cmd)} \`{{option}}\` option must be a boolean. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_blackout (obj) {
      return {
        message: `${cmd(obj.cmd)} \`blackout\` option must be an array of strings. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_callback (obj) {
      return {
        message: `${cmd(obj.cmd)} \`{{callback}}\` option must be a function. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_clip (obj) {
      return {
        message: `${cmd(obj.cmd)} \`clip\` option must be an object with the keys \`{ width, height, x, y }\` and number values. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    invalid_height (obj) {
      return {
        message: `${cmd('screenshot')} only works with a screenshot area with a height greater than zero.`,
        docsUrl: 'https://on.cypress.io/screenshot',
      }
    },
    invalid_padding (obj) {
      return {
        message: `${cmd(obj.cmd)} \`padding\` option must be either a number or an array of numbers with a maximum length of 4. You passed: \`{{arg}}\``,
        docsUrl: `https://on.cypress.io/${getScreenshotDocsPath(obj.cmd)}`,
      }
    },
    multiple_elements: {
      message: `${cmd('screenshot')} only works for a single element. You attempted to screenshot {{numElements}} elements.`,
      docsUrl: 'https://on.cypress.io/screenshot',
    },
    timed_out: {
      message: `${cmd('screenshot')} timed out waiting \`{{timeout}}ms\` to complete.`,
      docsUrl: 'https://on.cypress.io/screenshot',
    },
  },

  select: {
    invalid_argument: {
      message: `${cmd('select')} must be passed a string, number, or array as its 1st argument. You passed: \`{{value}}\`.`,
      docsUrl: 'https://on.cypress.io/select',
    },
    invalid_array_argument: {
      message: `${cmd('select')} must be passed an array containing only strings and/or numbers. You passed: \`{{value}}\`.`,
      docsUrl: 'https://on.cypress.io/select',
    },
    invalid_element: {
      message: `${cmd('select')} can only be called on a \`<select>\`. Your subject is a: \`{{node}}\``,
      docsUrl: 'https://on.cypress.io/select',
    },
    invalid_multiple: {
      message: `${cmd('select')} was called with an array of arguments but does not have a \`multiple\` attribute set.`,
      docsUrl: 'https://on.cypress.io/select',
    },
    invalid_number: {
      message: `${cmd('select')} was called with an invalid index: \`{{index}}\`. Index must be a non-negative integer.`,
      docsUrl: 'https://on.cypress.io/select',
    },
    multiple_elements: {
      message: `${cmd('select')} can only be called on a single \`<select>\`. Your subject contained {{num}} elements.`,
      docsUrl: 'https://on.cypress.io/select',
    },
    multiple_matches: {
      message: `${cmd('select')} matched more than one \`option\` by value or text: \`{{value}}\``,
      docsUrl: 'https://on.cypress.io/select',
    },
    no_matches: {
      message: `${cmd('select')} failed because it could not find a single \`<option>\` with value, index, or text matching: \`{{value}}\``,
      docsUrl: 'https://on.cypress.io/select',
    },
    option_disabled: {
      message: `${cmd('select')} failed because this \`<option>\` you are trying to select is currently disabled:\n\n\`{{node}}\``,
      docsUrl: 'https://on.cypress.io/select',
    },
    optgroup_disabled: {
      message: `${cmd('select')} failed because this \`<option>\` you are trying to select is within an \`<optgroup>\` that is currently disabled:\n\n\`{{node}}\``,
      docsUrl: 'https://on.cypress.io/select',
    },
  },

  selectFile: {
    docsUrl: 'https://on.cypress.io/selectfile',
    invalid_action: {
      message: `${cmd('selectFile')} \`action\` can only be \`select\` or \`drag-drop\`. You passed: \`{{action}}\`.`,
    },
    invalid_array_file_reference: {
      message: `${cmd('selectFile')} must be passed an array of Buffers or objects with non-null \`contents\`. At files[{{index}}] you passed: \`{{file}}\`.`,
    },
    invalid_single_file_reference: {
      message: `${cmd('selectFile')} must be passed a Buffer or an object with a non-null \`contents\` property as its 1st argument. You passed: \`{{file}}\`.`,
    },
    multiple_elements: {
      message: `${cmd('selectFile')} can only be called on a single element. Your subject contained {{num}} elements.`,
    },
    not_file_input: {
      message: `${cmd('selectFile')} can only be called on an \`<input type="file">\` or a \`<label for="fileInput">\` pointing to or containing a file input, but received the element:

      > \`{{node}}\`.`,
    },
    invalid_alias: {
      message: `${cmd('selectFile')} can only attach strings, Buffers or objects, while your alias \`{{alias}}\` resolved to: \`{{subject}}\`.`,
    },
  },

  experimental_driver: {
    origin_unavailable: `${cmd('origin')} is not available when the experimental driver is enabled. The experimental driver runs commands against a cross-origin AUT directly, so run them without ${cmd('origin')}.`,
    unsupported_option ({ cmd: command, option }) {
      return `${cmd(command)} does not support the \`${option}\` option when the experimental driver is enabled.`
    },
    confirm_answered: `A \`window:confirm\` handler returned \`false\`, but with the experimental driver the confirm \`{{message}}\` was already accepted. Stub it instead: \`cy.window().then((win) => cy.stub(win, 'confirm').returns(false))\`.`,
    stub_not_applied: `Cypress could not apply \`{{method}}\` in the AUT: {{message}}`,
    stub_missing_owner: `Cypress could not apply \`{{method}}\` in the AUT: \`window.{{path}}\` doesn't exist in the current page. To stub an object the page creates as it loads, create the stub before ${cmd('visit')}, which installs it once the page creates the object.`,
    stub_missing_method: `Cypress could not apply \`{{method}}\` in the AUT: \`window.{{path}}\` doesn't exist in the current page, so there's no method to stub.`,
    stub_unreachable_target ({ cmd: command, kind }) {
      const what = {
        element: 'an element locator',
        document: 'a document locator',
        value: 'a value read from the AUT, which is a copy of it',
      }[kind]

      return stripIndent`
        ${cmd(command)} can't replace a method on ${what} when the experimental driver is enabled, since the AUT is cross-origin to the test. It only reaches the AUT through a path from ${cmd('window')}.

        Stub the object through that path, or stub the prototype that provides the method:

          cy.window().its('document').then((doc) => cy.${command}(doc, 'execCommand'))
          cy.window().its('HTMLElement.prototype').then((proto) => cy.${command}(proto, 'focus'))`
    },
    window_assignment ({ prop }) {
      return stripIndent`
        Only a stub or spy from \`cy.stub()\` or \`cy.spy()\` can be assigned to a window locator, as in \`win.${prop} = cy.stub()\`, when the experimental driver is enabled. The AUT's window is cross-origin to the test, so other values can't be set on it from here.

        To give the page a value, pass it with ${cmd('visit')}'s \`args\` option and set it in \`onBeforeLoad\`:

          cy.visit('/', { args: { ${prop}: value }, onBeforeLoad (win, args) { win.${prop} = args.${prop} } })`
    },
    stub_fake_reference_error ({ method, name, error }) {
      return stripIndent`
        ${error}

        The \`callsFake\` function for \`${method}\` runs inside the AUT when the experimental driver is enabled, so it can't use \`${name}\` if that's a variable from the test. Instead:

          - Return static data with \`.returns()\`, \`.resolves()\` or \`.withArgs(x).returns(y)\`.
          - Read the calls from the stub or its alias, with \`callCount\` and \`args\`, rather than recording them in a variable.
          - Pass data with ${cmd('visit')}'s \`args\` option, set it on the window in \`onBeforeLoad\`, and read it from \`window\` in the fake.
          - Call the original method with \`.callThrough()\`.`
    },
    visit_before_load_did_not_run: `${cmd('visit')} could not run its \`onBeforeLoad\` callback in the page before it loaded.`,
    serialized_callback_reference_error ({ callback, error }) {
      return stripIndent`
        ${error}

        ${callback} ran inside the AUT when the experimental driver is enabled, so it can't use variables from the test. If the missing name is one of them, pass its value in with the \`args\` option and read it from the callback's second argument.

        To stub or spy on the AUT's window, create the stub before ${cmd('visit')} with \`cy.window().then((win) => cy.stub(win, 'fetch'))\`.`
    },
    cy_in_serialized_callback ({ callback }) {
      return `${callback} ran inside the AUT when the experimental driver is enabled, so it can't use \`cy\`. To stub or spy on the AUT's window, create the stub before ${cmd('visit')} with \`cy.window().then((win) => cy.stub(win, 'fetch'))\`.`
    },
    page_event_listener ({ event }) {
      return `\`${event}\` handlers can't be added with \`on\` when the experimental driver is enabled, because the test can't read the AUT's window. Use \`cy.onPage('${event}', { args }, (win, args) => {})\`, which runs the handler inside the AUT, or \`Cypress.onPage\` for one that lasts the spec.`
    },
    page_handler_args ({ event }) {
      return `The \`args\` of a \`${event}\` handler are sent to the AUT as JSON when the experimental driver is enabled, so they can only hold strings, numbers, booleans, \`null\`, arrays and plain objects, with no cycles.`
    },
    page_handlers_not_sent ({ error }) {
      return `Cypress couldn't add the test's \`window:before:load\` handlers to the AUT, so they wouldn't run on its next page load:\n\n${error}`
    },
    page_load_handler_timeout ({ timeout }) {
      return `A \`window:load\` handler didn't finish within the \`pageLoadTimeout\` of ${timeout}ms. A handler that returns a promise holds up the page load until it settles.`
    },
    unsupported_argument ({ cmd: command }) {
      return `${cmd(command)} only takes arguments that can be sent to the AUT as JSON, such as selectors, numbers and plain objects, when the experimental driver is enabled, since it runs there.`
    },
    function_argument ({ cmd: command }) {
      return stripIndent`
        ${cmd(command)} can't take a function argument when the experimental driver is enabled, since it runs in the AUT and a function can't be sent there.

        To narrow the elements, chain a query such as ${cmd('filter')} or ${cmd('find')}. To run your own code, use ${cmd('evaluate')}, which runs it in the AUT's page and yields what it returns:

          cy.get('li').evaluate((items) => items.filter((item) => item.textContent.includes('Ada')).length)`
    },
    document_cookie ({ cmd: command }) {
      return `${cmd(command)} can't read \`cookie\` from a document locator when the experimental driver is enabled. It reads the document in an isolated world, which doesn't see how Cypress gives a cross-origin AUT its cookies, so the value can differ from the \`document.cookie\` the page's own code sees. Read cookies with ${cmd('getCookie')} or ${cmd('getCookies')}, and change them with ${cmd('setCookie')} or ${cmd('clearCookie')}.`
    },
    isolated_property ({ cmd: command, path, missing }) {
      return stripIndent`
        ${cmd(command)} found no \`${missing}\` on the element while reading \`${path}\`. Check the property's name. If it's one the app sets, such as a framework's \`__vue_app__\` or a custom element's class property, ${cmd(command)} can't see it: with the experimental driver enabled, it reads elements in an isolated world, which shares the AUT's DOM but not its JavaScript, so it only sees built-in properties such as \`value\`, \`checked\` and \`dataset\`.

        To read a property the app sets, use ${cmd('evaluate')}, which runs in the AUT's page:

          cy.get('#app').evaluate(([el]) => el.__vue_app__.config.globalProperties.$store.state.user)`
    },
    jquery_method ({ method, args, index, target }) {
      const [first, second] = args
      const name = typeof first === 'string' ? first : undefined
      // a string becomes a single-quoted literal, escaped as JSON escapes it: `O'Brien` becomes `'O\'Brien'`
      const quote = (value: unknown) => typeof value === 'string' ? `'${JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, '\\\'')}'` : JSON.stringify(value)
      const path = (property: string) => quote(`${index === undefined ? '' : `${index}.`}${property}`)
      const member = (base: string, property: string) => /^[A-Z_$][\w$]*$/i.test(property) ? `${base}.${property}` : `${base}[${quote(property)}]`
      // jQuery maps attribute-style names to properties (`readonly` to `readOnly`), turns a dashed style name into the
      // camelCase one a style declaration takes (`-webkit-transform` to `WebkitTransform`), and adds `px` to a number
      // for a style that isn't unitless
      // `propFix` is public on jQuery but missing from its types
      const propName = (property: string): string => _.get($, ['propFix', property], property)
      const isCustomStyle = (style: string) => style.startsWith('--')
      const camelStyle = (style: string) => style.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase())
      const styleValue = (style: string, value: unknown) => typeof value === 'number' && !isCustomStyle(style) && !$.cssNumber[camelStyle(style)] ? `${value}px` : value
      const readStyle = (style: string) => isCustomStyle(style) ? `getComputedStyle(${target}).getPropertyValue(${quote(style)})` : member(`getComputedStyle(${target})`, camelStyle(style))
      const evaluateSetter = (statements: string[]) => `To set it, use ${cmd('evaluate')}, as in \`.evaluate((elements) => { ${statements.join('; ')} })\`.`
      const entries: [string, unknown][] = _.isPlainObject(first) ? Object.entries(first as object) : name === undefined ? [] : [[name, second]]
      const toSetters = (toStatement: (key: string, value: unknown) => string) => entries.length ? evaluateSetter(entries.map(([key, value]) => toStatement(key, value))) : undefined
      // jQuery's own signatures: `val`, `text` and `html` set with one argument, `prop`, `attr` and `css` with two or an object
      const isSetter = ['val', 'text', 'html'].includes(method) ? args.length > 0 : ['prop', 'attr', 'css'].includes(method) && (args.length > 1 || _.isPlainObject(first))
      const setters = {
        val: () => evaluateSetter([`${target}.value = ${quote(first)}`]),
        text: () => evaluateSetter([`${target}.textContent = ${quote(first)}`]),
        html: () => evaluateSetter([`${target}.innerHTML = ${quote(first)}`]),
        prop: () => toSetters((key, value) => `${member(target, propName(key))} = ${quote(value)}`),
        attr: () => name === undefined ? toSetters((key, value) => `${target}.setAttribute(${quote(key)}, ${quote(value)})`) : `To set an attribute, use \`.invoke(${path('setAttribute')}, ${quote(name)}, ${quote(second)})\`.`,
        css: () => toSetters((key, value) => isCustomStyle(key) ? `${target}.style.setProperty(${quote(key)}, ${quote(value)})` : `${member(`${target}.style`, camelStyle(key))} = ${quote(styleValue(key, value))}`),
      }
      const getters = {
        val: () => `To read its value, use \`.its(${path('value')})\`.`,
        text: () => `To read its text, use \`.its(${path('textContent')})\`.`,
        html: () => `To read its HTML, use \`.its(${path('innerHTML')})\`.`,
        prop: () => `To read a property, use \`.its(${path(propName(name ?? 'value'))})\`.`,
        attr: () => `To read an attribute, use \`.invoke(${path('getAttribute')}, ${quote(name ?? 'id')})\`.`,
        css: () => `To read a style, use ${cmd('evaluate')}, as in \`.evaluate((elements) => ${readStyle(name ?? 'color')})\`.`,
      }
      const replacement = (isSetter ? setters : getters)[method]?.() ?? `Read the element's properties with \`.its()\`, or call its own methods, as in \`.invoke(${path('getAttribute')}, 'id')\`.`

      return stripIndent`
        ${cmd('invoke')} calls \`${method}\` on the element itself when the experimental driver is enabled, not on a jQuery object, and found no \`${method}\` method on it. ${replacement}

        If the app defines \`${method}\` on the element, as a component or custom element might, ${cmd('invoke')} can't see it, since it reads elements in an isolated world that shares the AUT's DOM but not its JavaScript. Call it with ${cmd('evaluate')}, which runs in the AUT's page:

          .evaluate((elements) => ${target}.${method}())`
    },
    awaiting_aut ({ cmd: command }) {
      return `${cmd(command)} is waiting for the AUT to answer.`
    },
    multiple_requires_array ({ cmd: command }) {
      return `${cmd(command)} was passed \`{ multiple: true }\`, which should only be used when the subject is an array, but the subject is not an array.`
    },
    array_subject ({ cmd: command, prop }) {
      const action = command === 'invoke' ? `call \`${prop}\` on` : `read \`${prop}\` from`

      return `The subject is an array of elements, so ${cmd(command)} used the array itself. To ${action} each element, pass \`{ multiple: true }\`. To use a single element, narrow the subject with ${cmd('first')} or use a path such as \`.${command}('0.${prop}')\`.`
    },
    single_element_index ({ cmd: command, prop, rest }) {
      const fix = rest ? `Use \`.${command}('${rest}')\`.` : `Use the subject as it is, without \`.${command}(${prop})\`.`

      return `The subject is a single element, not an array, so ${cmd(command)} looked for \`${prop}\` on the element itself. ${fix}`
    },
    single_element_length ({ cmd: command }) {
      return `The subject is a single element, not an array, so ${cmd(command)} found no \`length\` on it. To check how many elements a query found, use \`.should('have.length', n)\`.`
    },
    unsupported_jquery: `\`cy.$$('{{selector}}')\` and \`Cypress.$('{{selector}}')\` can't query the AUT when the experimental driver is enabled, since it's cross-origin to the test. Use \`cy.get('{{selector}}')\` instead.`,
    not_remote_subject ({ cmd: command }) {
      return `${cmd(command)} can only act on elements that a query such as ${cmd('get')} found in the AUT when the experimental driver is enabled.`
    },
    unsupported_subject ({ cmd: command }) {
      return `${cmd(command)} does not support this subject when the experimental driver is enabled. A remote subject only chains queries such as \`.get()\`, \`.find()\`, \`.contains()\` and the traversals, \`.frame()\`, \`.shadow()\`, and actions and assertions.`
    },
    locator_misuse ({ what, name, group, kind }) {
      return `\`${what}\` can't be used on ${aLocator(kind)}. With the experimental driver enabled, commands yield a locator that describes how to find the ${kind} in the AUT, not the ${kind} itself, so nothing can be read from it or called on it in the test.\n\n${locatorMisuseAdvice(kind, name, group)}`
    },
    custom_query ({ cmd: command, overwritten, certain, cause }) {
      const query = overwritten ? `The \`Cypress.Commands.overwriteQuery()\` of ${cmd(command)}` : `The custom query ${cmd(command)}`
      const what = certain ? 'read the AUT directly' : 'threw a `TypeError` while its subject was a locator, so it may have read the AUT directly'

      return `${query} ${what}, which custom queries can't do yet when the experimental driver is enabled. ${cause}\n\n${stripIndent`
        A query's subject is a locator, which describes how to find elements in the AUT but holds none of them, and the AUT's window and document can't be read from the test. Build the query from built-in queries instead, which find their elements in the AUT. \`cy.now()\` returns a built-in query's function, and an overwrite can yield what \`originalFn\` returns:

          Cypress.Commands.addQuery('getButton', (label) => {
            const getButtons = cy.now('get', 'button')
            const containing = cy.now('contains', label)

            return (subject) => containing(getButtons(subject))
          })`}`
    },
    locator_assertion ({ kind }) {
      if (kind === 'window') {
        return `A window locator can't be asserted on, since the AUT window's values can't be read from the test when the experimental driver is enabled. ${locatorUsage(kind)}`
      }

      return stripIndent`
        ${_.capitalize(aLocator(kind))} can't be asserted on directly, since the ${kind} is in the AUT when the experimental driver is enabled. Chain the assertion off the command that yielded the locator, or off \`cy.wrap()\`:

          cy.wrap(locator).should('have.text', 'Save')`
    },
    locator_comparison: `Locators can't be compared when the experimental driver is enabled. A locator describes how to find elements in the AUT, so two locators that find the same element can differ, and two that are equal can find different elements.`,
    should_callback_locator ({ kind }) {
      if (kind === 'window') {
        return `${cmd('should')} and ${cmd('and')} can't take a callback when the subject is a window locator, since the AUT window's values can't be read from the test. ${locatorUsage(kind)}`
      }

      return stripIndent`
        ${cmd('should')} and ${cmd('and')} can't take a callback when the subject is ${aLocator(kind)}, since the ${kind} is in the AUT when the experimental driver is enabled. Use an assertion string, or read the value in the AUT first:

          cy.get('button').should('have.text', 'Save')
          cy.get('button').its('textContent').should((text) => { ... })`
    },
  },

  query_command: {
    docsUrl: 'https://on.cypress.io/custom-commands',

    returned_promise (obj) {
      return stripIndent`
        ${cmd(obj.name)} failed because you returned a promise from a query.

        Queries must be synchronous functions that return a function. You cannot invoke commands or return promises inside of them.`
    },
    invoked_action (obj) {
      return stripIndent`
        ${cmd(obj.name)} failed because you invoked a command inside a query.

        Queries must be synchronous functions that return a function. You cannot invoke commands or return promises inside of them.

        The command invoked was:

          > ${cmd(obj.action)}`
    },
    returned_non_function (obj) {
      return stripIndent`
        ${cmd(obj.name)} failed because you returned a value other than a function from a query.

        Queries must be synchronous functions that return a function.

        The returned value was:

          > \`${obj.returned}\``
    },
  },

  element_selector: {
    defaults_invalid_arg: {
      message: '`Cypress.ElementSelector.defaults()` must be called with an object. You passed: `{{arg}}`',
      docsUrl: 'https://on.cypress.io/element-selector-api',
    },
    defaults_invalid_priority_type: {
      message: '`Cypress.ElementSelector.defaults()` called with invalid `selectorPriority` property. It must be an array. You passed: `{{arg}}`',
      docsUrl: 'https://on.cypress.io/element-selector-api',
    },
    defaults_invalid_selector_priority: {
      message: '`Cypress.ElementSelector.defaults()` called with invalid `selectorPriority` property. It must be one of: `data-*`, `attribute:*`, `id`, `class`, `tag`, `name`,`attributes`, or `nth-child`. You passed: `{{arg}}`.',
      docsUrl: 'https://on.cypress.io/element-selector-api',
    },
  },

  selector_playground: {
    renamed: ({ method }: { method: string }) => {
      return {
        message: `\`Cypress.SelectorPlayground.${method}()\` has been renamed to \`Cypress.ElementSelector.${method}()\`. Please update your code to use \`Cypress.ElementSelector\` instead.`,
        docsUrl: 'https://on.cypress.io/element-selector-api',
      }
    },
    removed: ({ method }: { method: string }) => {
      return {
        message: `\`Cypress.SelectorPlayground.${method}()\` has been removed.`,
        docsUrl: 'https://on.cypress.io/element-selector-api',
      }
    },
  },

  server: {
    removed (obj) {
      return {
        message: `${cmd(obj.cmd)} was removed in Cypress version 12.0.0. Please update to use ${cmd('intercept')} instead.`,
        docsUrl: 'https://on.cypress.io/intercept',
      }
    },
  },

  sessions: {
    validate_callback_false: {
      message: 'Your `cy.session` **validate** {{reason}}.',
    },
    session: {
      duplicateId ({ id, hasUniqSetupDefinition, hasUniqValidateDefinition, hasUniqPersistence }) {
        const differences: string[] = []

        if (hasUniqSetupDefinition) {
          differences.push('setup function')
        }

        if (hasUniqValidateDefinition) {
          differences.push('validate function')
        }

        if (hasUniqPersistence) {
          differences.push('persistence')
        }

        return {
          message: stripIndent`
           This session already exists. You may not create a new session with a previously used identifier. If you want to create a new session with a different ${differences.join(' and ')}, please call ${cmd('session')} with a unique identifier other than **${id}**.`,
          docsUrl: 'https://on.cypress.io/session',
        }
      },
      wrongArgId: {
        message: stripIndent`
        ${cmd('session')} was passed an invalid argument. The first argument \`id\` must be an string or serializable object.
        `,
        docsUrl: 'https://on.cypress.io/session',
      },
      wrongArgSetup: {
        message: stripIndent`
        In order to use ${cmd('session')}, provide a \`setup\` as the second argument:

        \`cy.session(id, setup)\``,
        docsUrl: 'https://on.cypress.io/session',
      },
      wrongArgOptions: {
        message: stripIndent`
        ${cmd('session')} was passed an invalid argument. The optional third argument \`options\` must be an object.
        `,
        docsUrl: 'https://on.cypress.io/session',
      },
      wrongArgOptionUnexpected: ({ validOpts }: { validOpts: string[] }) => {
        return {
          message: stripIndent`
          ${cmd('session')} was passed an invalid option: **{{key}}**
          Available options are: ${[...validOpts].sort().map((opt) => `\`${opt}\``).join(', ')}
          `,
          docsUrl: 'https://on.cypress.io/session',
        }
      },
      wrongArgOptionInvalid: {
        message: stripIndent`
        ${cmd('session')} was passed an invalid option value. **{{key}}** must be of type **{{expected}}** but was **{{actual}}**.
        `,
        docsUrl: 'https://on.cypress.io/session',
      },
    },
  },

  setCookie: {
    invalid_arguments: {
      message: `${cmd('setCookie')} must be passed two string arguments for \`name\` and \`value\`.`,
      docsUrl: 'https://on.cypress.io/setcookie',
    },
    invalid_samesite: ({ validValues, value }) => {
      return {
        message: stripIndent`\
          If a \`sameSite\` value is supplied to ${cmd('setCookie')}, it must be a string from the following list:
            > ${validValues.join(', ')}
          You passed:
            > ${format(value)}`,
        docsUrl: 'https://on.cypress.io/setcookie',
      }
    },
    secure_not_set_with_samesite_none: ({ validValues, value }) => {
      return {
        message: stripIndent`\
          Only cookies with the \`secure\` flag set to \`true\` can use \`sameSite: '{{value}}'\`.

          Pass \`secure: true\` to ${cmd('setCookie')} to set a cookie with \`sameSite: '{{value}}'\`.`,
        docsUrl: 'https://on.cypress.io/setcookie',
      }
    },
    host_prefix: {
      message: 'Cookies starting with the `__Host-` prefix must be set with `{ secure: true }`, and the path must be `/`',
      docsUrl: 'https://on.cypress.io/setcookie',
    },
    secure_prefix: {
      message: 'Cookies starting with the `__Secure-` prefix must be set with `{ secure: true }`',
      docsUrl: 'https://on.cypress.io/setcookie',
    },
  },

  shadow: {
    no_shadow_root: {
      message: 'Expected the subject to host a shadow root, but never found it.',
      docsUrl: 'https://on.cypress.io/shadow',
    },
    shadow_root_found: {
      message: 'Expected the subject not to host a shadow root, but continuously found one. If the subject should host a shadow root, use `.should(\'exist\')` instead.',
      docsUrl: 'https://on.cypress.io/shadow',
    },
    invalid_option_timeout: {
      message: `${cmd('shadow')} only accepts a \`number\` for its \`timeout\` option. You passed: \`{{timeout}}\``,
      docsUrl: 'https://on.cypress.io/shadow',
    },
  },

  should: {
    chainer_not_found: 'The chainer `{{chainer}}` was not found. Could not build assertion.',
    language_chainer: {
      message: 'The chainer `{{originalChainers}}` is a language chainer provided to improve the readability of your assertions, not an actual assertion. Please provide a valid assertion.',
      docsUrl: 'https://on.cypress.io/assertions',
    },

    command_inside_should (obj) {
      return stripIndent`\
        ${cmd('should')} failed because you invoked a command inside the callback. ${cmd('should')} retries the inner function, which would result in commands being added to the queue multiple times. Use ${cmd('then')} instead of ${cmd('should')}, or move any commands outside the callback function.

        The command invoked was:

          > ${cmd(obj.action)}
      `
    },
  },

  spread: {
    invalid_type: {
      message: `${cmd('spread')} requires the existing subject be array-like.`,
      docsUrl: 'https://on.cypress.io/spread',
    },
  },

  subject: {
    detached_during_actionability (obj) {
      return {
        message: stripIndent`\
          ${cmd(obj.name)} failed because the page updated while this command was executing. Cypress tried to locate elements based on this query:

          > ${subjectChainToString(obj.subjectChain)}

          We initially found matching element(s), but while waiting for them to become actionable, they disappeared from the page. Common situations why this happens:
            - Your JS framework re-rendered asynchronously
            - Your app code reacted to an event firing and removed the element

          You can typically solve this by breaking up a chain. For example, rewrite:

          > \`cy.get('button').click().click()\`

          to

          > \`cy.get('button').as('btn').click()\`
          > \`cy.get('@btn').click()\`

            `,
        docsUrl: 'https://on.cypress.io/element-has-detached-from-dom',
      }
    },
    detached_after_command (obj) {
      return {
        message: stripIndent`\
          ${cmd(obj.name)} failed because the page updated as a result of this command, but you tried to continue the command chain. The subject is no longer attached to the DOM, and Cypress cannot requery the page after commands such as ${cmd(obj.name)}.

          Common situations why this happens:
            - Your JS framework re-rendered asynchronously
            - Your app code reacted to an event firing and removed the element

          You can typically solve this by breaking up a chain. For example, rewrite:

          > \`cy.get('button').click().should('have.class', 'active')\`

          to

          > \`cy.get('button').as('btn').click()\`
          > \`cy.get('@btn').should('have.class', 'active')\`

            `,
        docsUrl: 'https://on.cypress.io/element-has-detached-from-dom',
      }
    },
    not_window_or_document (obj) {
      return `${stripIndent`\
        ${cmd(obj.name)} failed because it requires the subject be a global \`${obj.type}\` object.

        The subject received was:

          > \`${obj.subject}\``}${previousCommandSection(obj.previous)}`
    },
    not_element (obj) {
      return `${stripIndent`\
        ${cmd(obj.name)} failed because it requires a DOM element.

        The subject received was:

          > \`${obj.subject}\``}${previousCommandSection(obj.previous)}`
    },
    not_element_empty_subject (obj) {
      return stripIndent`\
        ${cmd(obj.name)} failed because it requires a DOM element.

        No elements in the current DOM matched your query:

          > ${subjectChainToString(obj.subjectChain)}`
    },
    state_subject_deprecated: {
      message: `${cmd('state', '\'subject\'')} has been deprecated and will be removed in a future release. Consider migrating to ${cmd('subject')} instead.`,
    },
    state_withinsubject_deprecated: {
      message: `${cmd('state', '\'withinSubject\'')} has been deprecated and will be removed in a future release. You should read ${cmd('state', '\'withinSubjectChain\'')} once at the top of your command / query, and resolve it into a value with ${cmd('getSubjectFromChain', 'withinSubjectChain')} as needed.`,
    },
  },

  submit: {
    multiple_forms: {
      message: `${cmd('submit')} can only be called on a single \`form\`. Your subject contained {{num}} \`form\` elements.`,
      docsUrl: 'https://on.cypress.io/submit',
    },
    not_on_form: {
      message: `${cmd('submit')} can only be called on a \`<form>\`. Your subject {{word}} a: \`{{node}}\``,
      docsUrl: 'https://on.cypress.io/submit',
    },
  },

  task: {
    docsUrl: 'https://on.cypress.io/api/task',
    known_error: stripIndent`
      ${cmd('task', '\'{{task}}\'')} failed with the following error:

      {{error}}`,
    failed: stripIndent`
      ${cmd('task', '\'{{task}}\'')} failed with the following error:

      > {{error}}`,
    invalid_argument: {
      message: `${cmd('task')} must be passed a non-empty string as its 1st argument. You passed: \`{{task}}\`.`,
    },
    timed_out: {
      message: `${cmd('task', '\'{{task}}\'')} timed out after waiting \`{{timeout}}ms\`.`,
    },
    server_timed_out: {
      message: stripIndent`
        ${cmd('task', '\'{{task}}\'')} timed out after waiting \`{{timeout}}ms\`.

        {{error}}`,
    },
  },

  test_timeout: {
    runnable: {
      message: 'The {{runnable}} was stopped because it ran longer than `testTimeout` (`{{ms}}ms`).',
      docsUrl: 'https://on.cypress.io/configuration#Timeouts',
    },
    before_each_and_test: {
      message: 'The test was stopped because it and its `beforeEach` hooks ran longer than `testTimeout` (`{{ms}}ms`) together. Time ran out in the {{runnable}}.',
      docsUrl: 'https://on.cypress.io/configuration#Timeouts',
    },
    after_each: {
      message: 'The test\'s `afterEach` hooks were stopped because they ran longer than `testTimeout` (`{{ms}}ms`) together. Time ran out in the {{runnable}}.',
      docsUrl: 'https://on.cypress.io/configuration#Timeouts',
    },
  },

  tick: {
    invalid_argument: {
      message: `\`clock.tick()\`/${cmd('tick')} only accepts a number as their argument. You passed: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/tick',
    },
    no_clock: {
      message: `${cmd('tick')} cannot be called without first calling ${cmd('clock')}`,
      docsUrl: 'https://on.cypress.io/tick',
    },
  },

  then: {
    callback_mixes_sync_and_async: {
      message: stripIndent`\
        ${cmd('{{cmd}}')} failed because you are mixing up async and sync code.

        In your callback function you invoked 1 or more cy commands but then returned a synchronous value.

        Cypress commands are asynchronous and it doesn't make sense to queue cy commands and yet return a synchronous value.

        You likely forgot to properly chain the cy commands using another \`cy.then()\`.

        The value you synchronously returned was: \`{{value}}\``,
      docsUrl: 'https://on.cypress.io/{{cmd}}',
    },
  },

  trigger: {
    invalid_argument ({ eventName }) {
      return {
        message: `${cmd('trigger')} must be passed a non-empty string as its 1st argument. You passed: \`${formatNonEmptyStringArg(eventName)}\`.`,
        docsUrl: 'https://on.cypress.io/trigger',
      }
    },
    multiple_elements: {
      message: `${cmd('trigger')} can only be called on a single element. Your subject contained {{num}} elements.`,
      docsUrl: 'https://on.cypress.io/trigger',
    },
    invalid_event_type: {
      message: `${cmd('trigger')} \`eventConstructor\` option must be a valid event (e.g. 'MouseEvent', 'KeyboardEvent'). You passed: \`{{eventConstructor}}\``,
      docsUrl: 'https://on.cypress.io/trigger',
    },
  },

  type: {
    empty_string: {
      message: `${cmd('type')} cannot accept an empty string. You need to actually type something.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid: {
      message: stripIndent`\
        Special character sequence: \`{{chars}}\` is not recognized. Available sequences are: \`{{allChars}}\`

        If you want to skip parsing special character sequences and type the text exactly as written, pass the option: \`{ parseSpecialCharSequences: false }\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid_date: {
      message: `Typing into a \`date\` input with ${cmd('type')} requires a valid date with the format \`YYYY-MM-DD\`. You passed: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid_datetime: {
      message: `Typing into a datetime input with ${cmd('type')} requires a valid datetime with the format \`YYYY-MM-DDThh:mm\` or \`YYYY-MM-DDThh:mm:ss\`, for example \`2017-06-01T08:30\`. You passed: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid_month: {
      message: `Typing into a \`month\` input with ${cmd('type')} requires a valid month with the format \`YYYY-MM\`. You passed: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid_time: {
      message: `Typing into a \`time\` input with ${cmd('type')} requires a valid time with the format \`HH:mm\`, \`HH:mm:ss\` or \`HH:mm:ss.SSS\`, where \`HH\` is 00-23, \`mm\` is 00-59, \`ss\` is 00-59, and \`SSS\` is 000-999. You passed: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    invalid_week: {
      message: `Typing into a \`week\` input with ${cmd('type')} requires a valid week with the format \`YYYY-Www\`, where \`W\` is the literal character \`W\` and \`ww\` is the week number (01-53). You passed: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    multiple_elements: {
      message: `${cmd('type')} can only be called on a single element. Your subject contained {{num}} elements.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    not_a_modifier: {
      message: `\`{{key}}\` is not a modifier.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    did_not_receive_focus: {
      message: stripIndent`\
        ${cmd('type')} failed because the element did not receive focus after Cypress clicked it.

        The element typed into was:

          > \`{{node}}\`

        This can happen when your application calls \`preventDefault()\` on the \`mousedown\` event, or otherwise blocks or moves focus.

        To type into the element anyway, do one of the following:

          1. Call \`.focus()\` on the element before ${cmd('type')}.
          2. Pass \`{ force: true }\` to ${cmd('type')}. This also skips the other actionability checks, such as visibility and the \`disabled\` check.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    in_disabled_fieldset: {
      message: stripIndent`\
        ${cmd('type')} failed because the element is inside a \`<fieldset>\` that has the \`disabled\` attribute, so it cannot receive focus.

        The element typed into was:

          > \`{{node}}\`

        The disabled \`<fieldset>\` is:

          > \`{{fieldset}}\`

        Remove the \`disabled\` attribute from the \`<fieldset>\` before typing, or pass \`{ force: true }\` to ${cmd('type')} to skip the actionability checks and type into the element anyway.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    not_actionable_textlike: {
      message: stripIndent`\
        ${cmd('type')} failed because it targeted a disabled element.

        The element typed into was:

          > {{node}}

        Ensure the element does not have an attribute named \`disabled\` before typing into it.`,
      docsUrl: 'https://on.cypress.io/type',
    },
    not_on_typeable_element: {
      message: stripIndent`\
        ${cmd('type')} failed because it requires a valid typeable element.

        The element typed into was:

          > \`{{node}}\`

          A typeable element matches one of the following selectors:
          \`a[href]\`
          \`area[href]\`
          \`input\`
          \`select\`
          \`textarea\`
          \`button\`
          \`iframe\`
          \`[tabindex]\`
          \`[contenteditable]\``,
      docsUrl: 'https://on.cypress.io/type',
    },
    tab: {
      message: '`{tab}` isn\'t a supported character sequence.',
      docsUrl: 'https://on.cypress.io/type',
    },
    wrong_type: {
      message: `${cmd('type')} can only accept a string or number. You passed in: \`{{chars}}\``,
      docsUrl: 'https://on.cypress.io/type',
    },
  },

  uncaught: {
    cross_origin_script: {
      message: stripIndent`\
        Script error.

        Cypress detected that an uncaught error was thrown from a cross origin script.

        We cannot provide you the stack trace, line number, or file where this error occurred.

        Check your Developer Tools Console for the actual error - it should be printed there.

        It's possible to enable debugging these scripts by adding the \`crossorigin\` attribute and setting a CORS header.`,
      docsUrl: 'https://on.cypress.io/cross-origin-script-error',
    },
    error_in_hook (obj) {
      let msg = `Because this error occurred during a \`${obj.hookName}\` hook we are skipping `

      const t = obj.parentTitle

      if (t) {
        msg += `the remaining tests in the current suite: \`${_.truncate(t, {
          length: 30,
        })}\``
      } else {
        msg += 'all of the remaining tests.'
      }

      if ((obj.hookName === 'after all' || obj.hookName === 'before all') && obj.retries > 0) {
        msg += `\n\nAlthough you have test retries enabled, we do not retry tests when \`before all\` or \`after all\` hooks fail`
      }

      return msg
    },
    fromApp: {
      message: stripIndent`\
        The following error originated from your application code, not from Cypress.{{promiseAddendum}}

          > {{errMsg}}

        When Cypress detects uncaught errors originating from your application it will automatically fail the current test.

        This behavior is configurable, and you can choose to turn this off by listening to the \`uncaught:exception\` event.`,
      docsUrl: 'https://on.cypress.io/uncaught-exception-from-application',
    },
    fromSpec: {
      message: stripIndent`\
        The following error originated from your test code, not from Cypress.{{promiseAddendum}}

          > {{errMsg}}

        When Cypress detects uncaught errors originating from your test code it will automatically fail the current test.`,
    },
  },

  viewport: {
    bad_args: {
      message: `${cmd('viewport')} can only accept a string preset or a \`width\` and \`height\` as numbers.`,
      docsUrl: 'https://on.cypress.io/viewport',
    },
    dimensions_out_of_range: {
      message: `${cmd('viewport')} \`width\` and \`height\` must be at least 0px.`,
      docsUrl: 'https://on.cypress.io/viewport',
    },
    empty_string: {
      message: `${cmd('viewport')} cannot be passed an empty string.`,
      docsUrl: 'https://on.cypress.io/viewport',
    },
    invalid_orientation: {
      message: `${cmd('viewport')} can only accept \`{{all}}\` as valid orientations. Your orientation was: \`{{orientation}}\``,
      docsUrl: 'https://on.cypress.io/viewport',
    },
    missing_preset: {
      message: `${cmd('viewport')} could not find a preset for: \`{{preset}}\`. Available presets are: {{presets}}`,
      docsUrl: 'https://on.cypress.io/viewport',
    },
  },

  visit: {
    body_circular ({ path }) {
      return {
        message: stripIndent`\
          The \`body\` parameter supplied to ${cmd('visit')} contained a circular reference at the path "${path.join('.')}".

          \`body\` can only be a string or an object with no circular references.`,
        docsUrl: 'https://on.cypress.io/visit',
      }
    },
    status_code_flags_invalid (obj) {
      return statusCodeFlagsInvalid('visit', obj)
    },
    invalid_1st_arg: {
      message: `${cmd('visit')} must be called with a \`url\` or an \`options\` object containing a \`url\` as its 1st argument`,
      docsUrl: 'https://on.cypress.io/visit',
    },
    invalid_method: {
      message: `${cmd('visit')} was called with an invalid method: \`{{method}}\`. Method can only be \`GET\` or \`POST\`.`,
      docsUrl: 'https://on.cypress.io/visit',
    },
    invalid_headers: {
      message: `${cmd('visit')} requires the \`headers\` option to be an object.`,
      docsUrl: 'https://on.cypress.io/visit',
    },
    invalid_qs: {
      message: `${cmd('visit')} requires the \`qs\` option to be an object, but received: \`{{qs}}\``,
      docsUrl: 'https://on.cypress.io/visit',
    },
    invalid_cross_origin_on_load (args) {
      return {
        message: stripIndent`${cmd('visit')} was called to visit a cross origin site with an \`onLoad\` callback. \`onLoad\` callbacks can only be used with same origin sites.
          If you wish to specify an \`onLoad\` callback please use the \`cy.origin\` command to setup a \`window:load\` event prior to visiting the cross origin site.

          \`cy.origin('${args.autLocation.origin}', () => {\`
          \`  cy.on('window:load', () => {\`
          \`    <onLoad callback goes here>\`
          \`  })\`
          \`})\`
          \`cy.visit('${args.url}')\`
        `,
        docsUrl: 'https://on.cypress.io/visit',
      }
    },
    invalid_cross_origin_on_before_load (args) {
      return {
        message: stripIndent`${cmd('visit')} was called to visit a cross origin site with an \`onBeforeLoad\` callback. \`onBeforeLoad\` callbacks can only be used with same origin sites.
        If you wish to specify an \`onBeforeLoad\` callback please use the \`cy.origin\` command to setup a \`window:before:load\` event prior to visiting the cross origin site.

        \`cy.origin('${args.autLocation.origin}', () => {\`
        \`  cy.on('window:before:load', () => {\`
        \`    <onBeforeLoad callback goes here>\`
        \`  })\`
        \`})\`
        \`cy.visit('${args.url}')\`
      `,
        docsUrl: 'https://on.cypress.io/visit',
      }
    },
    no_duplicate_url: {
      message: stripIndent`\
        ${cmd('visit')} must be called with only one \`url\`. You specified two urls:
        \`url\` from the \`options\` object: {{optionsUrl}}
        \`url\` from the \`url\` parameter: {{url}}`,
      docsUrl: 'https://on.cypress.io/visit',
    },
    loading_network_failed: stripIndent`\
      ${cmd('visit')} failed trying to load:

      {{url}}

      We attempted to make an http request to this URL but the request failed without a response.

      We received this error at the network level:

        > {{error}}

      Common situations why this would fail:
        - you don't have internet access
        - you forgot to run / boot your web server
        - your web server isn't accessible
        - you have weird network configuration settings on your computer`,
    loading_file_failed (obj) {
      return stripIndent`
        ${cmd('visit')} failed trying to load:

        ${obj.url}

        We failed looking for this file at the path:

        ${obj.path}

        The internal Cypress web server responded with:

          > ${obj.status}: ${obj.statusText}

        ${getRedirects(obj, 'We were redirected', 8)}`
    },
    loading_http_failed (obj) {
      return stripIndent`\
        ${cmd('visit')} failed trying to load:

        ${obj.url}

        The response we received from your web server was:

          > ${obj.status}: ${obj.statusText}

        This was considered a failure because the status code was not \`2xx\`.

        ${getRedirects(obj, 'This http request was redirected', 8)}

        If you do not want status codes to cause failures pass the option: \`failOnStatusCode: false\``
    },
    loading_invalid_content_type (obj) {
      const phrase = obj.path ? 'this local file' : 'your web server'

      return stripIndent`\
        ${cmd('visit')} failed trying to load:

        ${obj.url}

        The \`content-type\` of the response we received from ${phrase} was:

          > \`${obj.contentType}\`

        This was considered a failure because responses must have \`content-type: 'text/html'\`

        However, you can likely use ${cmd('request')} instead of ${cmd('visit')}.

        ${cmd('request')} will automatically get and set cookies and enable you to parse responses.`
    },

    specify_file_by_relative_path: {
      message: stripIndent`\
        ${cmd('visit')} failed because the 'file://...' protocol is not supported by Cypress.

        To visit a local file, you can pass in the relative path to the file from the \`projectRoot\` (Note: if the configuration value \`baseUrl\` is set, the supplied path will be resolved from the \`baseUrl\` instead of \`projectRoot\`)`,
      docsUrl: 'https://on.cypress.io/visit',
    },
  },

  wait: {
    invalid_1st_arg: {
      message: `${cmd('wait')} only accepts a number, an alias of a route, or an array of aliases of routes. You passed: \`{{arg}}\``,
      docsUrl: 'https://on.cypress.io/wait',
    },
    invalid_alias: {
      message: `${cmd('wait')} only accepts aliases for routes.\nThe alias: \`{{alias}}\` did not match a route.`,
      docsUrl: 'https://on.cypress.io/wait',
    },
    invalid_arguments: {
      message: `${cmd('wait')} was passed invalid arguments. You cannot pass multiple strings. If you're trying to wait for multiple routes, use an array.`,
      docsUrl: 'https://on.cypress.io/wait',
    },
    invalid_arguments_function: {
      message: `${cmd('wait')} was passed invalid arguments. You cannot pass a function. If you would like to wait on the result of a ${cmd('wait')}, use ${cmd('then')}.`,
      docsUrl: 'https://on.cypress.io/wait',
    },
    timed_out: {
      message: `${cmd('wait')} timed out waiting \`{{timeout}}ms\` for the {{num}} {{type}} to the route: \`{{alias}}\`. No {{type}} ever occurred.`,
      docsUrl: 'https://on.cypress.io/wait',
    },
  },

  webkit: {
    docsUrl: 'https://on.cypress.io/webkit-experiment',
    origin: '`cy.origin()` is not currently supported in experimental WebKit.',
  },

  window: {
    iframe_doc_undefined: 'The remote iframe\'s document is `undefined`',
    iframe_undefined: 'The remote iframe is `undefined`',
  },

  within: {
    invalid_argument: {
      message: `${cmd('within')} must be called with a function.`,
      docsUrl: 'https://on.cypress.io/within',
    },
    multiple_elements (args) {
      return {
        message: stripIndent`
        ${cmd('within')} can only be called on a single element. Your subject contained {{num}} elements. Narrow down your subject to a single element (using \`.first()\`, for example) before calling \`.within()\`.

        To run \`.within()\` over multiple subjects, use \`.each()\`.

          \`cy.get('div').each($div => {\`
          \`  cy.wrap($div).within(() => { ... })\`
          \`})\`
        `,
        docsUrl: 'https://on.cypress.io/within',
      }
    },
  },

  wrap: {
    timed_out: {
      message: stripIndent`
      ${cmd('wrap')} timed out waiting \`{{timeout}}ms\` to complete.

      You called \`cy.wrap()\` with a promise that never resolved.

      To increase the timeout, use \`{ timeout: number }\`
      `,
      docsUrl: 'https://on.cypress.io/wrap',
    },
  },
}
