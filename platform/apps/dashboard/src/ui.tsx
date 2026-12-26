import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, Loader2, Inbox } from 'lucide-react'

export type Toast = { id: number; tone: 'success' | 'error' | 'info'; title: string; detail?: string }
export const ToastContext = createContext<{ push: (t: Omit<Toast, 'id'>) => void }>({ push: () => {} })
export function useToast() { return useContext(ToastContext) }

export function ToastHost({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toast-host" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`} role="status">
          {t.tone === 'success' ? <CheckCircle2 size={18} /> : t.tone === 'error' ? <AlertTriangle size={18} /> : <Info size={18} />}
          <div className="toast-body">
            <strong>{t.title}</strong>
            {t.detail ? <span>{t.detail}</span> : null}
          </div>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => onDismiss(t.id)}><X size={16} /></button>
        </div>
      ))}
    </div>
  )
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random()
    setToasts((cur) => [...cur, { ...t, id }])
    setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== id)), t.tone === 'error' ? 8000 : 4500)
  }, [])
  const dismiss = useCallback((id: number) => setToasts((cur) => cur.filter((x) => x.id !== id)), [])
  return { toasts, push, dismiss }
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="loading-inline"><Loader2 size={18} className="spin" /><span>{label}</span></div>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle ? <p className="page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  )
}

export function EmptyState({ icon, title, text, action }: { icon?: React.ReactNode; title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon || <Inbox size={26} />}</div>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action ? <div>{action}</div> : null}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <AlertTriangle size={20} />
      <span>{message}</span>
      {onRetry ? <button className="btn btn-sm" onClick={onRetry}>Retry</button> : null}
    </div>
  )
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.activeElement as HTMLElement | null
    setTimeout(() => {
      const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button')
      first?.focus()
    }, 30)
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.() }
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  )
}

export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', danger, onConfirm, onCancel, busy }: { title: string; message: React.ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void; busy?: boolean }) {
  return (
    <Modal title={title} onClose={onCancel} footer={<>
      <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
      <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
    </>}>
      <div className="confirm-text">{message}</div>
    </Modal>
  )
}

export function StatusPill({ tone, children }: { tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; children: React.ReactNode }) {
  return <span className={`pill pill-${tone}`}>{children}</span>
}

export function Field({ label, hint, error, children, required }: { label: string; hint?: string; error?: string; children: React.ReactNode; required?: boolean }) {
  return (
    <label className="field">
      <span className="field-label">{label}{required ? <em aria-hidden="true"> *</em> : null}</span>
      {children}
      {hint && !error ? <span className="field-hint">{hint}</span> : null}
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  )
}

export function Tabs({ tabs, active, onChange }: { tabs: { key: string; label: React.ReactNode }[]; active: string; onChange: (key: string) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={active === t.key} className={`tab ${active === t.key ? 'active' : ''}`} onClick={() => onChange(t.key)}>{t.label}</button>
      ))}
    </div>
  )
}

/** Small data-loading hook with reload support. */
export function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList): { data: T | null; error: string; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    let alive = true
    setLoading(true); setError('')
    fnRef.current().then((d) => { if (alive) { setData(d); setLoading(false) } }).catch((e) => { if (alive) { setError(e?.message || 'Could not load data.'); setLoading(false) } })
    return () => { alive = false }
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload }
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
