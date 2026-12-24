import { PhoneCall } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  isRealtimeVoiceSupportedPlatform,
  resolveRealtimeVoiceEnabled
} from '../../../../shared/realtime-voice/voice-settings'
import type { Bot } from '../../../../shared/bot-types'
import { getVoiceCallClient, useVoiceCallState } from './voice-call-client-instance'

export function VoiceCallButton({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const globalVoice = useAppStoreKey('settings', (settings) => settings?.realtimeVoice)
  const state = useVoiceCallState()
  const platform = window.api.platform?.get?.().platform ?? null
  if (
    bot.hostId !== 'local' ||
    bot.paused ||
    !isRealtimeVoiceSupportedPlatform(platform ?? '') ||
    !resolveRealtimeVoiceEnabled({ global: globalVoice, bot })
  ) {
    return null
  }
  const busy =
    state.status === 'starting' ||
    state.status === 'connecting' ||
    state.status === 'active' ||
    state.status === 'reconnecting' ||
    state.status === 'ending'
  const label = t('components.voice.startButton', 'Voice call')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button
            type="button"
            variant="pane-title"
            size="icon-xs"
            aria-label={label}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation()
              void getVoiceCallClient().startCall({ id: bot.id, name: bot.name })
            }}
          >
            <PhoneCall className="size-3" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
