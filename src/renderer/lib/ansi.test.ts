import { describe, expect, it } from 'vitest'
import { lastMeaningfulLine } from './ansi'

describe('lastMeaningfulLine', () => {
  it('uses the last non-empty line', () => {
    expect(lastMeaningfulLine('first\r\n\r\nsecond\r\n')).toBe('second')
  })

  it('removes common terminal color sequences', () => {
    expect(lastMeaningfulLine('\u001b[32mready\u001b[0m')).toBe('ready')
  })
})
