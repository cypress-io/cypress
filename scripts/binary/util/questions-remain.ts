import assert from 'assert'
import { isObject } from '../../predicates'

type Question = (currentValue: unknown) => Promise<unknown>

// Asks the question for each property the CLI options left unset, one at a
// time so interactive prompts don't overlap, and resolves with the options.
function askMissingOptions (propertiesToQuestions: Record<string, Question | undefined>) {
  assert(isObject(propertiesToQuestions), 'expected object property:question')

  return async (options: Record<string, unknown> = {}) => {
    for (const [property, question] of Object.entries(propertiesToQuestions)) {
      if (options[property] !== undefined || typeof question !== 'function') {
        continue
      }

      options[property] = await question(options[property])
    }

    return options
  }
}

export default askMissingOptions
