import { describe, it, expect, vi } from 'vitest'

const questionsRemain = require('../../../binary/util/questions-remain').default

describe('questions-remain', () => {
  const dontAsk = () => {
    throw new Error('Should not ask!')
  }

  it('is a function', () => {
    expect(questionsRemain).toBeTypeOf('function')
  })

  it('returns object if all questions have been answered', async () => {
    const propertiesToQuestions = {
      foo: dontAsk,
      bar: dontAsk,
    }
    const options = {
      foo: 'foo is specified',
      bar: 'so is bar',
    }

    // console.log(questionsRemain(propertiesToQuestions)(options))
    expect(await questionsRemain(propertiesToQuestions)(options)).toMatchSnapshot()
  })

  it('asks questions for missing options', async () => {
    const barStub = vi.fn(() => Promise.resolve('bar user answer'))
    const propertiesToQuestions = {
      foo: dontAsk,
      bar: barStub,
    }
    const options = {
      foo: 'foo is specified',
      // notice bar is missing!
    }

    expect(await questionsRemain(propertiesToQuestions)(options)).toMatchSnapshot()
    expect(barStub).toHaveBeenCalled()
  })
})
