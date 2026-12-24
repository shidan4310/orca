import { PhoneCall } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import {
  resolveRealtimeVoiceEnabled,
  type BotRealtimeVoice
} from '../../../../../shared/realtime-voice/voice-settings'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  SettingsInsetGroup,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import type { BotSettingsPage } from '@/components/bots/settings-view/bot-settings-place'

const DURATION_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const
const COST_CHOICES = [1, 2, 3, 5, 8, 10, 15, 20, 50] as const
const DEFAULT_VALUE = 'default'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

function choicesWith(choices: readonly number[], current: number | undefined): number[] {
  const values = current === undefined ? [...choices] : [...choices, current]
  return [...new Set(values)].sort((left, right) => left - right)
}

export function BotVoiceSettingsSection({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const globalVoice = useAppStoreKey('settings', (settings) => settings?.realtimeVoice)
  const voice: BotRealtimeVoice = bot.realtimeVoice ?? {}
  const enabled = resolveRealtimeVoiceEnabled({ global: globalVoice, bot })
  const updateVoice = (patch: Partial<BotRealtimeVoice>): void => {
    void update({ realtimeVoice: { ...voice, ...patch } })
  }
  const clearOverride = (key: 'maxDurationMinutes' | 'maxCostCny'): void => {
    if (key === 'maxDurationMinutes') {
      const { maxDurationMinutes: _removed, ...rest } = voice
      void update({ realtimeVoice: rest })
    } else {
      const { maxCostCny: _removed, ...rest } = voice
      void update({ realtimeVoice: rest })
    }
  }
  const enabledLabel = t('settings.bots.voice.enabled', 'Voice calls')
  const durationLabel = t('settings.bots.voice.duration', 'Call length limit')
  const costLabel = t('settings.bots.voice.cost', 'Cost limit')
  return (
    <SettingsInsetGroup title={t('settings.bots.voice.title', 'Voice')}>
      <SettingsInsetRow
        icon={<PhoneCall />}
        title={enabledLabel}
        detail={t(
          'settings.bots.voice.enabledDetail',
          'Allow realtime voice calls with this bot. Follows Settings → Voice when no override is set.'
        )}
        end={
          <Switch
            checked={enabled}
            aria-label={enabledLabel}
            onCheckedChange={(checked) => updateVoice({ enabled: checked })}
          />
        }
      />
      <SettingsInsetRow
        title={durationLabel}
        detail={t('settings.bots.voice.useDefault', 'Use the global default or cap this bot.')}
        wrapEnd="select"
        end={
          <Select
            value={
              voice.maxDurationMinutes === undefined
                ? DEFAULT_VALUE
                : String(voice.maxDurationMinutes)
            }
            onValueChange={(value) => {
              if (value === DEFAULT_VALUE) {
                clearOverride('maxDurationMinutes')
              } else {
                updateVoice({ maxDurationMinutes: Number(value) })
              }
            }}
          >
            <SelectTrigger size="xs" aria-label={durationLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_VALUE}>
                {t('settings.bots.voice.default', 'Global default')}
              </SelectItem>
              {choicesWith(DURATION_CHOICES, voice.maxDurationMinutes).map((minutes) => (
                <SelectItem key={minutes} value={String(minutes)}>
                  {t('settings.bots.voice.minutes', '{{minutes}} min', { minutes })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <SettingsInsetRow
        title={costLabel}
        detail={t('settings.bots.voice.useDefault', 'Use the global default or cap this bot.')}
        wrapEnd="select"
        end={
          <Select
            value={voice.maxCostCny === undefined ? DEFAULT_VALUE : String(voice.maxCostCny)}
            onValueChange={(value) => {
              if (value === DEFAULT_VALUE) {
                clearOverride('maxCostCny')
              } else {
                updateVoice({ maxCostCny: Number(value) })
              }
            }}
          >
            <SelectTrigger size="xs" aria-label={costLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_VALUE}>
                {t('settings.bots.voice.default', 'Global default')}
              </SelectItem>
              {choicesWith(COST_CHOICES, voice.maxCostCny).map((amount) => (
                <SelectItem key={amount} value={String(amount)}>
                  {t('settings.bots.voice.cny', 'CNY {{amount}}', { amount })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </SettingsInsetGroup>
  )
}

export function BotVoiceSettingsGroup({
  bot,
  update,
  open
}: {
  bot: Bot
  update: Update
  open: (page: BotSettingsPage) => void
}): React.JSX.Element {
  const t = useTranslate()
  const globalVoice = useAppStoreKey('settings', (settings) => settings?.realtimeVoice)
  const checked = resolveRealtimeVoiceEnabled({ global: globalVoice, bot })
  const title = t('settings.bots.voice.enabled', 'Voice calls')
  return (
    <SettingsInsetGroup title={t('settings.bots.voice.title', 'Voice')}>
      <SettingsInsetRow
        icon={<PhoneCall />}
        title={title}
        value={checked ? t('settings.bots.voice.on', 'On') : t('settings.bots.voice.off', 'Off')}
        page="voice"
        onOpen={() => open('voice')}
        end={
          <Switch
            checked={checked}
            aria-label={title}
            onCheckedChange={(next) =>
              void update({ realtimeVoice: { ...bot.realtimeVoice, enabled: next } })
            }
          />
        }
      />
    </SettingsInsetGroup>
  )
}
