import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import OtpLoginModal from '../components/auth/OtpLoginModal'
import InvitationLivePreview from '../components/create/InvitationLivePreview'
import InvitationMainEditor from '../components/create/InvitationMainEditor'
import InvitationPreviewCard from '../components/create/InvitationPreviewCard'
import FloatingEditPanel from '../components/create/FloatingEditPanel'
import QuickDateTimeEditor from '../components/create/QuickDateTimeEditor'
import QuickLocationEditor from '../components/create/QuickLocationEditor'
import QuickMessageEditor from '../components/create/QuickMessageEditor'
import QuickRSVPEditor from '../components/create/QuickRSVPEditor'
import QuickThemeEditor from '../components/create/QuickThemeEditor'
import QuickWishlistEditor, { type QuickWishlistEditorRef } from '../components/create/QuickWishlistEditor'
import {
  buildEmptyCreateDraft,
  buildCreateProgress,
  buildPreviewLocation,
  formatPreviewDate,
  formatPreviewTime,
  buildTimeRangeValue,
  normalizeCreateTheme,
  normalizeRsvpMood,
  normalizeTitleColor,
  normalizeTitleFont,
  normalizeTitleOutline,
  normalizeTitleSize,
  RSVP_GUEST_HEADLINE,
  type InvitationCreateDraft,
  type ShortcutId,
  type WishlistDraftItem,
} from '../components/create/createTypes'
import Footer from '../components/layout/Footer'
import Navbar from '../components/landing/Navbar'
import Button from '../components/ui/Button'
import { createInvitation, createInvitationWishlistItem, readGoogleAuthCallbackState, type InvitationWishlistPayload } from '../lib/invitationApi'
import { readStoredHostToken, writeStoredHostToken } from '../lib/hostWebSession'
import { writeStoredTemporaryIdentity } from '../lib/tempWebIdentity'
import { useAuth } from '../context/AuthContext'
import './invitationFlow.css'

const EDITOR_STEPS = ['Detalji', 'Izgled', 'Podijeli'] as const

const LOCAL_STORAGE_KEY = 'playbam.quick-create.draft'
const CREATE_AFTER_LOGIN_KEY = 'playbam.create.after-login'
function readStoredDraft() {
  const emptyDraft = buildEmptyCreateDraft()

  if (typeof window === 'undefined') {
    return emptyDraft
  }

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY)
    if (!raw) return emptyDraft

    const parsed = JSON.parse(raw) as Partial<InvitationCreateDraft>
    return {
      ...emptyDraft,
      ...parsed,
      theme: normalizeCreateTheme(typeof parsed.theme === 'string' ? parsed.theme : emptyDraft.theme),
      titleFont: normalizeTitleFont(typeof parsed.titleFont === 'string' ? parsed.titleFont : emptyDraft.titleFont),
      titleColor: normalizeTitleColor(typeof parsed.titleColor === 'string' ? parsed.titleColor : emptyDraft.titleColor),
      titleOutline: normalizeTitleOutline(typeof parsed.titleOutline === 'string' ? parsed.titleOutline : emptyDraft.titleOutline),
      titleSize: normalizeTitleSize(typeof parsed.titleSize === 'string' ? parsed.titleSize : emptyDraft.titleSize),
      rsvpMood: normalizeRsvpMood(typeof parsed.rsvpMood === 'string' ? parsed.rsvpMood : emptyDraft.rsvpMood),
      rsvpEnabled: true,
      rsvpPrompt: RSVP_GUEST_HEADLINE,
      wishlistItems: Array.isArray(parsed.wishlistItems) ? parsed.wishlistItems : emptyDraft.wishlistItems,
    }
  } catch {
    return emptyDraft
  }
}

function buildCelebrantFallback(title: string, fallbackName: string) {
  return title.trim() || fallbackName.trim() || 'Slavljenik'
}

function buildWishlistPayloadFromQuickDraft(item: WishlistDraftItem, priorityOrder: number): InvitationWishlistPayload | null {
  const title = item.title.trim()
  if (!title) {
    return null
  }
  const link = item.link.trim()
  return {
    title,
    description: item.note.trim() || null,
    url: link || null,
    priceLabel: null,
    imageUrl: item.linkMeta?.image?.trim() || null,
    priorityOrder,
    isActive: true,
  }
}

function hasIncompleteQuickWishlistItem(items: WishlistDraftItem[]) {
  return items.some((item) => !item.title.trim())
}

async function syncQuickCreateWishlist(invitationId: string, quickDraft: InvitationCreateDraft) {
  if (!quickDraft.wishlistEnabled) {
    return
  }
  for (let index = 0; index < quickDraft.wishlistItems.length; index++) {
    const payload = buildWishlistPayloadFromQuickDraft(quickDraft.wishlistItems[index], index)
    if (!payload) {
      continue
    }
    try {
      await createInvitationWishlistItem(invitationId, payload, null)
    } catch {
      // Ostale stavke i dalje pokušaj; pozivnica je već kreirana.
    }
  }
}

export default function CreateInvitationPage() {
  const { session } = useAuth()
  const routeLocation = useLocation()
  const today = useMemo(() => new Date().toISOString().slice(0, 10), [])
  const [draft, setDraft] = useState<InvitationCreateDraft>(() => readStoredDraft())
  const [activeShortcut, setActiveShortcut] = useState<ShortcutId | null>(null)
  const [step, setStep] = useState(0)
  const stepHeadingRef = useRef<HTMLHeadingElement>(null)
  const titleFieldRef = useRef<HTMLInputElement>(null)
  const dateTimeSnapshotRef = useRef<{ date: string; time: string; timeEnd: string } | null>(null)
  const locationSnapshotRef = useRef<{ locationName: string; locationAddress: string; locationType: string } | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('saved')
  const [savingInvitation, setSavingInvitation] = useState(false)
  const [formError, setFormError] = useState('')
  const [loginOpen, setLoginOpen] = useState(false)
  const continueCreateAfterLoginRef = useRef(false)
  const quickWishlistEditorRef = useRef<QuickWishlistEditorRef>(null)

  const { titleReady, dateReady, locationReady } = buildCreateProgress(draft)
  const timeRangeValid = dateReady && draft.timeEnd > draft.time
  const detailsReady = titleReady && timeRangeValid && locationReady

  const goToStep = (next: number) => {
    setFormError('')
    setStep(next)
    window.requestAnimationFrame(() => stepHeadingRef.current?.focus())
  }

  useEffect(() => {
    setSaveState('saving')
    const timeoutId = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({ ...draft, rsvpEnabled: true, rsvpPrompt: RSVP_GUEST_HEADLINE }),
        )
        setSaveState('saved')
      } catch {
        setSaveState('idle')
      }
    }, 420)

    return () => window.clearTimeout(timeoutId)
  }, [draft])

  useEffect(() => {
    const callbackState = readGoogleAuthCallbackState()
    if (callbackState.status === 'callback' && callbackState.modal === 'otp') {
      setLoginOpen(true)
    }
  }, [])

  const autosaveLabel = saveState === 'saving' ? 'Spremam skicu…' : saveState === 'saved' ? 'Skica je spremljena na ovom uređaju.' : 'Skicu nije moguće spremiti na ovom uređaju.'

  const updateField = <K extends keyof InvitationCreateDraft>(field: K, value: InvitationCreateDraft[K]) => {
    const nextValue = (field === 'rsvpEnabled' ? true : value) as InvitationCreateDraft[K]
    setDraft((current) => ({
      ...current,
      [field]: nextValue,
    }))
  }

  const updateWishlistItems = (items: WishlistDraftItem[]) => {
    setDraft((current) => ({ ...current, wishlistItems: items }))
  }

  useEffect(() => {
    const params = new URLSearchParams(routeLocation.search)
    const venueName = params.get('igraonica')?.trim()
    const venueAddress = params.get('adresa')?.trim()
    if (!venueName && !venueAddress) {
      return
    }
    const date = params.get('datum') ?? ''
    const start = params.get('od') ?? ''
    const end = params.get('do') ?? ''
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date
    const confirmedSchedule = venueName && validDate && clock.test(start) && clock.test(end) && end > start
    setDraft((current) => ({
      ...current,
      ...(confirmedSchedule ? { date, time: start, timeEnd: end } : {}),
      locationName: venueName || current.locationName,
      locationAddress: venueAddress || current.locationAddress,
      locationType: venueName ? 'Igraonica / lokal' : current.locationType,
    }))
  }, [routeLocation.search])

  const handleShortcutClick = (shortcut: ShortcutId) => {
    setActiveShortcut((current) => {
      if (current !== shortcut) {
        if (shortcut === 'dateTime') {
          dateTimeSnapshotRef.current = { date: draft.date, time: draft.time, timeEnd: draft.timeEnd }
        } else if (shortcut === 'location') {
          locationSnapshotRef.current = { locationName: draft.locationName, locationAddress: draft.locationAddress, locationType: draft.locationType }
        }
      }
      return current === shortcut ? null : shortcut
    })
  }

  const handleDateTimePanelClose = () => setActiveShortcut(null)

  const handleDateTimeCancel = () => {
    const snap = dateTimeSnapshotRef.current
    if (snap) {
      updateField('date', snap.date)
      updateField('time', snap.time)
      updateField('timeEnd', snap.timeEnd)
    }
    handleDateTimePanelClose()
  }

  const handleLocationClose = () => setActiveShortcut(null)

  const handleLocationCancel = () => {
    const snap = locationSnapshotRef.current
    if (snap) {
      updateField('locationName', snap.locationName)
      updateField('locationAddress', snap.locationAddress)
      updateField('locationType', snap.locationType as InvitationCreateDraft['locationType'])
    }
    handleLocationClose()
  }

  const handleResetDraft = () => {
    if (typeof window !== 'undefined') {
      const confirmed = window.confirm('Obrisati ovu skicu i krenuti ispočetka?')
      if (!confirmed) {
        return
      }
      try { window.localStorage.removeItem(LOCAL_STORAGE_KEY) } catch { /* The active draft can still be cleared. */ }
    }

    setActiveShortcut(null)
    setFormError('')
    setDraft(buildEmptyCreateDraft())
    goToStep(0)
  }

  const submitInvitation = async () => {
    setSavingInvitation(true)
    setFormError('')

    try {
      const created = await createInvitation({
        title: draft.title.trim(),
        celebrantName: buildCelebrantFallback(draft.title, draft.celebrantName),
        titleFont: draft.titleFont,
        titleColor: draft.titleColor,
        titleOutline: draft.titleOutline,
        titleSize: draft.titleSize,
        date: draft.date,
        time: buildTimeRangeValue(draft.time, draft.timeEnd),
        location: [draft.locationName.trim(), draft.locationAddress.trim()].filter(Boolean).join(', '),
        message: draft.message.trim() || undefined,
        rsvpMood: draft.rsvpMood,
        coverImage: draft.theme,
        theme: draft.theme,
      }, null)

      const nextHostToken = created.hostAuthToken?.trim() || readStoredHostToken()
      if (nextHostToken) {
        writeStoredHostToken(nextHostToken)
      }
      writeStoredTemporaryIdentity(null)

      await syncQuickCreateWishlist(created.id, draft)

      window.location.assign(`/pozivnica/${created.publicSlug || created.shareToken}`)
    } catch {
      setFormError('Spremanje pozivnice trenutno nije uspjelo.')
    } finally {
      setSavingInvitation(false)
    }
  }

  const showMissingDetail = () => {
    if (!titleReady) {
      setFormError('Upiši naslov pozivnice.')
      titleFieldRef.current?.focus()
    } else if (!timeRangeValid) {
      setFormError(dateReady ? 'Vrijeme završetka mora biti nakon vremena početka.' : 'Dodaj datum i vrijeme proslave.')
      handleShortcutClick('dateTime')
    } else if (!locationReady) {
      setFormError('Dodaj naziv lokacije.')
      handleShortcutClick('location')
    }
  }

  const handleCreateInvitation = async () => {
    if (!draft.title.trim() || !draft.date.trim() || !draft.time.trim() || !draft.timeEnd.trim() || !draft.locationName.trim()) {
      setFormError('Upiši naslov, datum, vrijeme od-do i naziv lokacije.')
      return
    }

    if (draft.wishlistEnabled && hasIncompleteQuickWishlistItem(draft.wishlistItems)) {
      setFormError('U Poklonima upiši obavezni naziv poklona ili makni praznu stavku.')
      return
    }

    if (draft.timeEnd <= draft.time) {
      setFormError('Vrijeme završetka mora biti nakon vremena početka.')
      return
    }

    if (!session) {
      continueCreateAfterLoginRef.current = true
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(CREATE_AFTER_LOGIN_KEY, '1')
      }
      setLoginOpen(true)
      return
    }

    await submitInvitation()
  }

  const renderPanel = () => {
    switch (activeShortcut) {
      case 'dateTime':
        return (
          <FloatingEditPanel
            open
            title="Datum i vrijeme"
            description="Brzi picker za osnovne informacije koje gost vidi prve."
            onClose={handleDateTimePanelClose}
            footer={
              <div className="pb-floatingPanel__footerActions">
                <button type="button" className="pb-btn pb-btn-ghost pb-floatingPanel__footerBtn" onClick={handleDateTimeCancel}>Poništi</button>
                <button type="button" className="pb-btn pb-btn-primary pb-floatingPanel__footerBtn" onClick={handleDateTimePanelClose}>Potvrdi</button>
              </div>
            }
          >
            <QuickDateTimeEditor draft={draft} today={today} onFieldChange={updateField} />
          </FloatingEditPanel>
        )
      case 'location':
        return (
          <FloatingEditPanel
            open
            title="Lokacija"
            description="Naziv igraonice, adresa i kontekst lokacije."
            onClose={handleLocationClose}
            footer={
              <div className="pb-floatingPanel__footerActions">
                <button type="button" className="pb-btn pb-btn-ghost pb-floatingPanel__footerBtn" onClick={handleLocationCancel}>Poništi</button>
                <button type="button" className="pb-btn pb-btn-primary pb-floatingPanel__footerBtn" onClick={handleLocationClose}>Potvrdi</button>
              </div>
            }
          >
            <QuickLocationEditor draft={draft} onFieldChange={updateField} />
          </FloatingEditPanel>
        )
      case 'message':
        return (
          <FloatingEditPanel
            open
            title="Poruka"
            description="Topla kratka poruka koja pozivnici daje osobni ton."
            onClose={() => setActiveShortcut(null)}
          >
            <QuickMessageEditor draft={draft} onFieldChange={updateField} />
          </FloatingEditPanel>
        )
      case 'wishlist':
        return (
          <FloatingEditPanel
            open
            title="Pokloni"
            description="Uključi poklone i dodaj prijedloge."
            onClose={() => setActiveShortcut(null)}
            footer={(
              <div className="pb-floatingPanel__footerWishlist">
                <div className="pb-floatingPanel__footerWishlistStart">
                  {draft.wishlistEnabled ? (
                    <button
                      type="button"
                      className="pb-quickEditor__add"
                      onClick={() => quickWishlistEditorRef.current?.addPoklon()}
                    >
                      + Dodaj poklon
                      {draft.wishlistItems.length > 0 ? (
                        <span className="pb-quickEditor__addBadge">{draft.wishlistItems.length}</span>
                      ) : null}
                    </button>
                  ) : null}
                </div>
                <div className="pb-floatingPanel__footerActions">
                  <button type="button" className="pb-btn pb-btn-ghost pb-floatingPanel__footerBtn" onClick={() => setActiveShortcut(null)}>Poništi</button>
                  <button type="button" className="pb-btn pb-btn-primary pb-floatingPanel__footerBtn" onClick={() => setActiveShortcut(null)}>Potvrdi</button>
                </div>
              </div>
            )}
          >
            <QuickWishlistEditor
              ref={quickWishlistEditorRef}
              draft={draft}
              onFieldChange={updateField}
              onWishlistChange={updateWishlistItems}
            />
          </FloatingEditPanel>
        )
      case 'theme':
        return (
          <FloatingEditPanel
            open
            title="Tema"
            onClose={() => setActiveShortcut(null)}
          >
            <QuickThemeEditor
              draft={draft}
              onThemeChange={(value) => {
                updateField('theme', value)
                setActiveShortcut(null)
              }}
            />
          </FloatingEditPanel>
        )
      case 'rsvp':
        return (
          <FloatingEditPanel
            open
            title="RSVP ikone"
            description="Odaberi jedan od setova ikonica za tri odgovora gosta."
            onClose={() => setActiveShortcut(null)}
          >
            <QuickRSVPEditor
              draft={draft}
              onFieldChange={(field, value) => {
                updateField(field, value)
                if (field === 'rsvpMood') {
                  setActiveShortcut(null)
                }
              }}
            />
          </FloatingEditPanel>
        )
      case 'settings':
        return (
          <FloatingEditPanel
            open
            title="Postavke"
            description="Dodatne opcije povezane uz pozivnicu."
            onClose={() => setActiveShortcut(null)}
          >
            <div className="pb-quickEditor">
              <label className="pb-quickEditor__toggle">
                <input type="checkbox" checked={draft.wishlistEnabled} onChange={(event) => updateField('wishlistEnabled', event.target.checked)} />
                <span>Pokloni uključeni</span>
              </label>
              <p className="pb-quickEditor__hint">
                Potvrde dolaska su uključene. Gosti se prijavljuju da bi potvrdili dolazak.
              </p>
            </div>
          </FloatingEditPanel>
        )
      case 'preview':
        return (
          <FloatingEditPanel
            open
            title="Pregled"
            description="Pregled kako pozivnica izgleda gostu."
            panelClassName="pb-floatingPanel--preview"
            onClose={() => setActiveShortcut(null)}
          >
            <div className="pb-createStudio__previewPopup">
              <InvitationLivePreview draft={draft} compact inviteUrl={null} />
            </div>
          </FloatingEditPanel>
        )
      default:
        return null
    }
  }

  return (
    <>
      <a className="ew-skip-link" href="#main">Preskoči na sadržaj</a>
      <OtpLoginModal
        open={loginOpen}
        onSuccess={() => {
          setLoginOpen(false)
          const shouldContinue =
            continueCreateAfterLoginRef.current ||
            (typeof window !== 'undefined' && window.sessionStorage.getItem(CREATE_AFTER_LOGIN_KEY) === '1')
          continueCreateAfterLoginRef.current = false
          if (typeof window !== 'undefined') {
            window.sessionStorage.removeItem(CREATE_AFTER_LOGIN_KEY)
          }
          if (shouldContinue) {
            void submitInvitation()
          }
        }}
        onClose={() => {
          continueCreateAfterLoginRef.current = false
          if (typeof window !== 'undefined') {
            window.sessionStorage.removeItem(CREATE_AFTER_LOGIN_KEY)
          }
          setLoginOpen(false)
        }}
      />
      <Navbar opaque onLoginClick={() => setLoginOpen(true)} />
      <main id="main" className="pb-main pb-main--createV2">
        <div className="pb-inviteFlow">
          <header className="pb-inviteFlow__header">
            <h1>Napravi pozivnicu</h1>
            <ol className="pb-inviteFlow__steps" aria-label="Koraci izrade">
              {EDITOR_STEPS.map((label, index) => (
                <li key={label} aria-current={index === step ? 'step' : undefined}>
                  <span>{index + 1}</span> {label}
                </li>
              ))}
            </ol>
          </header>
          <div className="pb-inviteFlow__layout">
            <section className="pb-inviteFlow__main" aria-labelledby="invite-step-heading">
              <h2 id="invite-step-heading" ref={stepHeadingRef} tabIndex={-1}>{EDITOR_STEPS[step]}</h2>
              {step === 0 ? (
                <div className="pb-inviteFlow__fields">
                  <label htmlFor="invite-title">Naslov pozivnice</label>
                  <input id="invite-title" ref={titleFieldRef} className="pb-inviteFlow__titleInput" value={draft.title}
                    onChange={(event) => updateField('title', event.target.value)}
                    placeholder="Upiši naslov pozivnice" required />
                  <button type="button" className="pb-inviteFlow__detail" onClick={() => handleShortcutClick('dateTime')}>
                    <span>Datum i vrijeme</span>
                    <strong>{timeRangeValid ? `${formatPreviewDate(draft.date)} · ${formatPreviewTime(draft.time, draft.timeEnd)}` : 'Dodaj datum i vrijeme'}</strong>
                    <span aria-hidden="true">›</span>
                  </button>
                  <button type="button" className="pb-inviteFlow__detail" onClick={() => handleShortcutClick('location')}>
                    <span>Lokacija</span>
                    <strong>{locationReady ? buildPreviewLocation(draft.locationName, draft.locationAddress, draft.locationType) : 'Dodaj lokaciju'}</strong>
                    <span aria-hidden="true">›</span>
                  </button>
                  <button type="button" className="pb-inviteFlow__secondary" onClick={() => handleShortcutClick('message')}>
                    {draft.message.trim() ? 'Uredi poruku za goste' : 'Dodaj poruku za goste (neobavezno)'}
                  </button>
                </div>
              ) : null}
              {step === 1 ? (
                <>
                  <p>Odaberi naslovnicu. Font, boje i potvrde dolaska možeš prilagoditi po želji.</p>
                  <button type="button" className="pb-inviteFlow__detail" onClick={() => handleShortcutClick('theme')}>
                    <span>Naslovnica</span><strong>Odaberi temu pozivnice</strong><span aria-hidden="true">›</span>
                  </button>
                  <InvitationMainEditor draft={draft} onFieldChange={updateField}
                    onOpenShortcut={handleShortcutClick} activeShortcut={activeShortcut} appearanceOnly />
                  <div className="pb-inviteFlow__options">
                    <button type="button" className="pb-inviteFlow__secondary" onClick={() => handleShortcutClick('preview')}>
                      Pregledaj pozivnicu
                    </button>
                    <button type="button" className="pb-inviteFlow__secondary" onClick={() => handleShortcutClick('wishlist')}>
                      Pokloni (neobavezno)
                    </button>
                    <details className="pb-inviteFlow__advanced">
                      <summary>Dodatne postavke</summary>
                      <button type="button" className="pb-inviteFlow__secondary" onClick={() => handleShortcutClick('settings')}>Postavke pozivnice</button>
                      <button type="button" className="pb-inviteFlow__secondary" onClick={handleResetDraft}>Kreni ispočetka</button>
                    </details>
                  </div>
                </>
              ) : null}
              {step === 2 ? (
                <>
                  <p>Provjeri kako će pozivnica izgledati gostima. Nakon izrade dobivaš link za dijeljenje i PDF za ispis.</p>
                  {!session ? <p className="pb-inviteFlow__loginNote">Za izradu pozivnice potrebna je prijava.</p> : null}
                  <div className="pb-inviteFlow__mobilePreview">
                    <InvitationPreviewCard draft={draft} compact />
                  </div>
                </>
              ) : null}
              {formError ? <p className="pb-inlineNote pb-inlineNote--error" role="alert">{formError}</p> : null}
              <div className="pb-inviteFlow__actions">
                {step > 0 ? <button type="button" className="pb-inviteFlow__secondary" onClick={() => goToStep(step - 1)}>Natrag</button> : null}
                <Button variant="amber" className="pb-inviteFlow__primary" type="button" disabled={savingInvitation}
                  onClick={() => {
                    if (step === 0 && !detailsReady) showMissingDetail()
                    else if (step < 2) goToStep(step + 1)
                    else void handleCreateInvitation()
                  }}>
                  {step === 0 ? 'Nastavi na izgled' : step === 1 ? 'Nastavi na dijeljenje' : savingInvitation ? 'Spremamo…' : 'Izradi pozivnicu'}
                </Button>
              </div>
              <p className="pb-inviteFlow__save" aria-live="polite">{autosaveLabel}</p>
            </section>
            <aside className="pb-inviteFlow__desktopPreview">
              <h2>Pregled pozivnice</h2>
              <InvitationPreviewCard draft={draft} compact />
            </aside>
          </div>
        </div>
        {renderPanel()}
      </main>
      <Footer />
    </>
  )
}
