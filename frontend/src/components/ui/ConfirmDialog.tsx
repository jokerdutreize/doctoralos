import { useState, type ReactNode } from 'react'
import Modal from './Modal'
import { Button } from './Form'
import { theme } from '../../styles/theme'

interface Props {
  open:          boolean
  title:         string
  message:       ReactNode
  confirmLabel?: string
  danger?:       boolean
  /** When set, the user must type this text to enable the confirm button. */
  typeToConfirm?: string
  onConfirm:     () => Promise<unknown> | void
  onClose:       () => void
}

/** Confirmation step for destructive or sensitive actions. */
export default function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', danger, typeToConfirm, onConfirm, onClose,
}: Props) {
  const [busy, setBusy]   = useState(false)
  const [typed, setTyped] = useState('')
  const blocked = !!typeToConfirm && typed.trim() !== typeToConfirm

  async function go() {
    setBusy(true)
    try { await onConfirm(); setTyped(''); onClose() }
    catch { /* caller reports the error; keep the dialog open */ }
    finally { setBusy(false) }
  }

  return (
    <Modal open={open} title={title} onClose={() => { if (!busy) { setTyped(''); onClose() } }} width={440}
      footer={<>
        <Button variant="ghost" onClick={() => { setTyped(''); onClose() }} disabled={busy}>Cancel</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={go} disabled={busy || blocked}>
          {busy ? 'Working…' : confirmLabel}
        </Button>
      </>}
    >
      <div style={{ fontSize: 13.5, color: theme.color.text2, lineHeight: 1.6 }}>{message}</div>
      {typeToConfirm && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, color: theme.color.muted, marginBottom: 6 }}>
            Type <strong style={{ color: theme.color.text, fontFamily: 'monospace' }}>{typeToConfirm}</strong> to confirm
          </div>
          <input value={typed} onChange={e => setTyped(e.target.value)} autoFocus
            style={{ width: '100%', padding: '8px 10px', border: `1px solid ${theme.color.border}`,
                     borderRadius: theme.r.sm, fontSize: 13, outline: 'none' }} />
        </div>
      )}
    </Modal>
  )
}
