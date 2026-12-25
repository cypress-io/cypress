import type { Rule } from 'eslint'
import { builtinRules } from 'eslint/use-at-your-own-risk'

const arrowBodyStyle = builtinRules.get('arrow-body-style') as Rule.RuleModule

// `fixable` is dropped along with the fixes themselves — see the note on `create`.
const { fixable: _fixable, ...arrowBodyStyleMeta } = arrowBodyStyle.meta ?? {}

// A multiline object literal or curried arrow already opens with its own brace,
// so wrapping it in `{ return … }` only adds a level of nesting.
const exemptBodyTypes = new Set(['ObjectExpression', 'ArrowFunctionExpression'])

type BodyNode = { type: string, expression?: unknown }

const isBodyNode = (value: unknown): value is BodyNode => {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
}

// `({ … } satisfies Config)` and `({ … }) as Config` count as object literals.
const isExemptBody = ({ type, expression }: BodyNode): boolean => {
  if ((type === 'TSSatisfiesExpression' || type === 'TSAsExpression') && isBodyNode(expression)) {
    return isExemptBody(expression)
  }

  return exemptBodyTypes.has(type)
}

/**
 * `arrow-body-style` has no multiline-only mode, so wrap it and drop reports on
 * arrows that already fit on a single line, or whose body is an object literal
 * (`() => ({ … })`) or another arrow (`(a) => (b) => { … }`).
 *
 * The upstream rule is reached through `builtinRules` because `Linter#getRules()`,
 * which the original implementation used, throws under flat config.
 */
export const arrowBodyMultilineBraces: Rule.RuleModule = {
  meta: {
    ...arrowBodyStyleMeta,
    docs: {
      description: 'Enforce braces in arrow function bodies only when the arrow spans multiple lines',
    },
  },
  create (context) {
    const filteringContext = Object.create(context, {
      report: {
        // The upstream fixer inserts `{ return … }` without reindenting, so an
        // autofix lands the body at column 0. `@stylistic/indent` only tidies
        // that up where it is on, and system-tests fixtures turn it off. Severity
        // is no protection either: `--fix` rewrites warnings too, and lint-staged
        // runs it on every staged file. So the fix is dropped and the author adds
        // the braces by hand.
        value ({ fix, ...descriptor }: Rule.ReportDescriptor) {
          const node = (descriptor as { node?: Rule.Node }).node

          if (node?.loc && node.loc.start.line === node.loc.end.line) {
            return
          }

          if (node?.type === 'ArrowFunctionExpression' && isExemptBody(node.body)) {
            return
          }

          context.report(descriptor as Rule.ReportDescriptor)
        },
      },
    })

    return arrowBodyStyle.create(filteringContext)
  },
}
