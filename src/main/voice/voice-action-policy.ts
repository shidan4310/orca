import { classifyVoiceAction, type VoiceActionCategory } from './voice-action-policy-rules'
import type {
  VoicePendingActionDecisionSource,
  VoicePendingActionRisk
} from '../../shared/realtime-voice/voice-call-types'

export type VoiceActionPolicy = {
  category: VoiceActionCategory
  risk: VoicePendingActionRisk
  requiredSource: VoicePendingActionDecisionSource | null
  summary: string
}

export { classifyVoiceAction }
