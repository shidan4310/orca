import { useSubmitAttempt, useFieldError } from '@/components/ui/field-error'
import { Loader2, Lock } from 'lucide-react'
import { Button } from '../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { useTranslate } from '@/i18n/use-translate'

type MossApiKeyDialogProps = {
  open: boolean
  configured: boolean
  apiKeyDraft: string
  pending: boolean
  onOpenChange: (open: boolean) => void
  onApiKeyDraftChange: (value: string) => void
  onSave: () => void
  onClear: () => void
}

export function MossApiKeyDialog({
  open,
  configured,
  apiKeyDraft,
  pending,
  onOpenChange,
  onApiKeyDraftChange,
  onSave,
  onClear
}: MossApiKeyDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [attempted, setAttempted] = useSubmitAttempt(open)
  const keyError = useFieldError(attempted && !apiKeyDraft.trim())
  const save = (): void => {
    setAttempted(true)
    if (!pending && apiKeyDraft.trim()) {
      onSave()
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('components.settings.voice.mossKey.dialogTitle', 'MOSS voice calls API key')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'components.settings.voice.mossKey.dialogDescription',
              'Orca keeps this key in the backend to mint short-lived grants for realtime voice calls. It is never shown again or sent to bot chats.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="moss-voice-api-key">
            {t('components.settings.voice.mossKey.fieldLabel', 'API key')}
          </Label>
          <Input
            id="moss-voice-api-key"
            type="password"
            autoComplete="off"
            {...keyError.props}
            value={apiKeyDraft}
            placeholder={
              configured
                ? t('components.settings.voice.mossKey.configuredPlaceholder', 'API key configured')
                : t('components.settings.voice.mossKey.placeholder', 'MOSS API key')
            }
            disabled={pending}
            onChange={(event) => onApiKeyDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                save()
              }
            }}
          />
          {keyError.hint}
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
          <Lock className="size-3 shrink-0" />
          {t(
            'components.settings.voice.mossKey.storageNote',
            'Saved in ~/.orca with Electron encrypted storage when available. The MOSS_API_KEY environment variable still works as a fallback.'
          )}
        </p>
        <DialogFooter>
          {configured && (
            <Button variant="outline" disabled={pending} onClick={onClear}>
              {t('components.settings.voice.mossKey.clear', 'Clear key')}
            </Button>
          )}
          <Button disabled={pending} onClick={save}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('components.settings.voice.mossKey.save', 'Save key')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
