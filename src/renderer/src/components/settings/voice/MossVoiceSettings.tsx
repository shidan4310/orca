import { useCallback, useEffect, useId, useState } from 'react'
import { CheckCircle2, Cloud, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Switch } from '../../ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { UnsealedCredentialNotice } from '../../provider-accounts/UnsealedCredentialNotice'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { MossApiKeyDialog } from './MossApiKeyDialog'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { MossCredentialsStatus } from '../../../../../shared/realtime-voice/moss-credentials-status'
import {
  normalizeRealtimeVoiceSettings,
  type RealtimeVoiceSettings
} from '../../../../../shared/realtime-voice/voice-settings'

const LOCAL_TARGET = { kind: 'local' } as const
const DURATION_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const
const COST_CHOICES = [1, 2, 3, 5, 8, 10, 15, 20, 50] as const

function numberChoices(choices: readonly number[], current: number): number[] {
  return choices.includes(current)
    ? [...choices]
    : [...choices, current].sort((left, right) => left - right)
}

type KeyRequestResult = { ok: true; status: MossCredentialsStatus } | { ok: false; message: string }

async function setMossKey(apiKey: string): Promise<KeyRequestResult> {
  try {
    const status = await callRuntimeRpc<MossCredentialsStatus>(LOCAL_TARGET, 'voice.mossKey.set', {
      apiKey
    })
    return { ok: true, status }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '' }
  }
}

async function clearMossKey(): Promise<KeyRequestResult> {
  try {
    const status = await callRuntimeRpc<MossCredentialsStatus>(
      LOCAL_TARGET,
      'voice.mossKey.clear',
      null
    )
    return { ok: true, status }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '' }
  }
}

export function MossVoiceSettings({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const durationLabelId = useId()
  const costLabelId = useId()
  const realtime = normalizeRealtimeVoiceSettings(settings.realtimeVoice)
  const [status, setStatus] = useState<MossCredentialsStatus | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)

  const refreshStatus = useCallback(async (): Promise<void> => {
    try {
      const next = await callRuntimeRpc<MossCredentialsStatus>(
        LOCAL_TARGET,
        'voice.mossKey.status',
        null
      )
      setStatus(next)
      setStatusError(false)
    } catch {
      setStatusError(true)
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const updateRealtime = (patch: Partial<RealtimeVoiceSettings>): void => {
    updateSettings({ realtimeVoice: { ...realtime, ...patch } })
  }

  const saveKey = async (): Promise<void> => {
    setPending(true)
    const result = await setMossKey(draft)
    setPending(false)
    if (!result.ok) {
      toast.error(
        result.message ||
          t('components.settings.voice.mossKey.saveFailed', 'Could not save the MOSS API key')
      )
      return
    }
    setStatus(result.status)
    setDialogOpen(false)
    setDraft('')
    toast.success(t('components.settings.voice.mossKey.saved', 'MOSS API key saved'))
  }

  const clearKey = async (): Promise<void> => {
    setPending(true)
    const result = await clearMossKey()
    setPending(false)
    if (!result.ok) {
      toast.error(
        result.message ||
          t('components.settings.voice.mossKey.clearFailed', 'Could not clear the MOSS API key')
      )
      return
    }
    setStatus(result.status)
    setDialogOpen(false)
    setDraft('')
    toast.success(t('components.settings.voice.mossKey.cleared', 'MOSS API key cleared'))
  }

  const saved = status?.apiKeyConfigured === true
  const envKey = status?.envKeyConfigured === true
  const description = statusError
    ? t(
        'components.settings.voice.mossKey.statusError',
        'Could not read the MOSS API key status. Try saving or clearing the key again.'
      )
    : status === null
      ? t('components.settings.voice.mossKey.checking', 'Checking MOSS API key status…')
      : saved
        ? t(
            'components.settings.voice.mossKey.savedDescription',
            'Saved in Orca. The backend uses it to mint short-lived realtime voice grants.'
          )
        : envKey
          ? t(
              'components.settings.voice.mossKey.envDescription',
              'Using MOSS_API_KEY from the environment. Save a key here to override it.'
            )
          : t(
              'components.settings.voice.mossKey.missingDescription',
              'Add a MOSS API key before starting a voice call.'
            )

  return (
    <>
      <SettingsGroup
        title={t('components.settings.voice.realtimeVoice.title', 'Realtime voice calls')}
        description={t(
          'components.settings.voice.realtimeVoice.description',
          'Full-duplex voice chat in bot chats on this Mac, powered by MOSS-Live.'
        )}
      >
        <SettingsRow
          label={t('components.settings.voice.mossKey.label', 'MOSS API key')}
          labelAccessory={
            saved ? (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <CheckCircle2 className="size-3.5" />
                {t('components.settings.voice.mossKey.configured', 'Configured')}
              </span>
            ) : null
          }
          description={
            <>
              {description}
              {status?.apiKeyUnreadable === 'sealed-elsewhere'
                ? ` ${t(
                    'components.settings.voice.mossKey.sealedElsewhere',
                    'The saved key was sealed by another Orca app here and cannot be read by this one.'
                  )}`
                : ''}
            </>
          }
          control={
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setDraft('')
                  setDialogOpen(true)
                }}
              >
                <Cloud className="size-3.5" />
                {saved
                  ? t('components.settings.voice.mossKey.replace', 'Replace key')
                  : t('components.settings.voice.mossKey.add', 'Add API key')}
              </Button>
              {saved ? (
                <button
                  type="button"
                  aria-label={t(
                    'components.settings.voice.mossKey.clearLabel',
                    'Disconnect MOSS API key'
                  )}
                  disabled={pending}
                  onClick={() => void clearKey()}
                  className="rounded-md p-1 text-muted-foreground/50 transition-colors hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Unlink className="size-3.5" />
                </button>
              ) : null}
            </div>
          }
        />
        {status?.apiKeyProtection === 'plaintext' ? (
          <div data-settings-row="" className="py-2">
            <UnsealedCredentialNotice
              protection={status.apiKeyProtection}
              credentialName={t(
                'components.settings.voice.mossKey.credentialName',
                'Your MOSS API key'
              )}
            />
          </div>
        ) : null}
        <SettingsRow
          label={t('components.settings.voice.realtimeVoice.enabled', 'Allow voice calls')}
          description={t(
            'components.settings.voice.realtimeVoice.enabledDescription',
            'Default for local bot chats. A bot’s own Voice switch overrides it.'
          )}
          control={
            <Switch
              checked={realtime.enabled}
              aria-label={t('components.settings.voice.realtimeVoice.enabled', 'Allow voice calls')}
              onCheckedChange={(checked) => updateRealtime({ enabled: checked })}
            />
          }
        />
        <SettingsRow
          labelId={durationLabelId}
          label={t('components.settings.voice.realtimeVoice.duration', 'Call length limit')}
          description={t(
            'components.settings.voice.realtimeVoice.durationDescription',
            'Default per-call cap. Bots can override it in their settings.'
          )}
          control={
            <Select
              value={String(realtime.defaultMaxDurationMinutes)}
              onValueChange={(value) =>
                updateRealtime({ defaultMaxDurationMinutes: Number(value) })
              }
            >
              <SelectTrigger size="sm" className="min-w-28" aria-labelledby={durationLabelId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {numberChoices(DURATION_CHOICES, realtime.defaultMaxDurationMinutes).map(
                  (minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {t('components.settings.voice.realtimeVoice.minutes', '{{minutes}} min', {
                        minutes
                      })}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          }
        />
        <SettingsRow
          labelId={costLabelId}
          label={t('components.settings.voice.realtimeVoice.cost', 'Cost limit')}
          description={t(
            'components.settings.voice.realtimeVoice.costDescription',
            'Estimated per-call cap in CNY, based on an estimated ¥0.25/min voice-only rate and reconciled against MOSS usage receipts when available.'
          )}
          control={
            <Select
              value={String(realtime.defaultMaxCostCny)}
              onValueChange={(value) => updateRealtime({ defaultMaxCostCny: Number(value) })}
            >
              <SelectTrigger size="sm" className="min-w-24" aria-labelledby={costLabelId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {numberChoices(COST_CHOICES, realtime.defaultMaxCostCny).map((amount) => (
                  <SelectItem key={amount} value={String(amount)}>
                    {t('components.settings.voice.realtimeVoice.cny', 'CNY {{amount}}', { amount })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SettingsGroup>
      <MossApiKeyDialog
        open={dialogOpen}
        configured={saved}
        apiKeyDraft={draft}
        pending={pending}
        onOpenChange={setDialogOpen}
        onApiKeyDraftChange={setDraft}
        onSave={() => void saveKey()}
        onClear={() => void clearKey()}
      />
    </>
  )
}
