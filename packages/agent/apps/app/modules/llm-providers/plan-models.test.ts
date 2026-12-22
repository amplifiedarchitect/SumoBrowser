import { describe, expect, it } from 'bun:test'
import { startingPlanModel } from './plan-models'

const listed = [
  { id: 'gpt-6', name: 'GPT-6' },
  { id: 'gpt-5.5', name: 'GPT-5.5' },
]

describe('startingPlanModel', () => {
  it('keeps the usual model when the plan has it, or when nothing is known', () => {
    expect(startingPlanModel('gpt-5.5', listed)).toBe('gpt-5.5')
    expect(startingPlanModel('gpt-5.5', [])).toBe('gpt-5.5')
  })

  it('takes the first model listed when the plan lacks the usual one', () => {
    expect(startingPlanModel('gpt-5.5', listed.slice(0, 1))).toBe('gpt-6')
  })
})
