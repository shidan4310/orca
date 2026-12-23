import type { VoiceDelegationDriver } from './voice-delegation-driver-types'

/** Loads bot-turn delivery seams only when a voice delegation actually arrives. */
export function createLazyVoiceDelegationDriver(): VoiceDelegationDriver {
  return {
    async start(input) {
      const { createVoiceDelegationDriver } = await import('./voice-delegation-driver')
      return createVoiceDelegationDriver().start(input)
    }
  }
}
