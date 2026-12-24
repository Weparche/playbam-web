import { useId, useRef, useState, type CSSProperties } from 'react'

import {
  getRsvpSymbol,
  getTitleColorValue,
  normalizeRsvpMood,
  normalizeTitleColor,
  normalizeTitleFont,
  normalizeTitleOutline,
  normalizeTitleSize,
  RSVP_GUEST_HEADLINE,
  type RsvpMood,
} from '../create/createTypes'
import { twemojiAssetUrl } from '../../lib/twemojiCodepoint'
import { useInvitationTitleAutoFit } from './useInvitationTitleAutoFit'

export type PrintPartyDetailLine = {
  label: string
  value: string
}

type Props = {
  celebrantTitle: string
  titleFont?: string | null
  titleColor?: string | null
  titleOutline?: string | null
  titleSize?: string | null
  dateText: string
  timeText: string
  venueText: string
  messageText: string
  backgroundImage: string
  isBirthInvitation?: boolean
  layoutMode?: 'default' | 'print'
  rsvpMood?: RsvpMood | string | null
  showRsvp?: boolean
  rsvp?: 'going' | 'not_going' | 'maybe' | null
  guestRsvpHint?: string | null
  guestReadingLayout?: boolean
  onRsvpClick?: (choice: 'going' | 'not_going' | 'maybe') => void
  accessTitle: string
  accessText: string
  showAccessCard?: boolean
  /** WhatsApp OG screenshot: Twemoji umjesto sistemskih emoji (headless Linux). */
  captureMode?: boolean
  printPartyDetails?: readonly PrintPartyDetailLine[] | null
  printQrDataUrl?: string | null
  printContactName?: string | null
  printContactMobile?: string | null
}

function IconCalendar() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="3" y="5" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="2.35" />
      <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="2.35" strokeLinecap="round" />
    </svg>
  )
}

function IconClock() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.35" />
      <path d="M12 7v6l4 2" stroke="currentColor" strokeWidth="2.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconPin() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 21s7-4.35 7-10a7 7 0 1 0-14 0c0 5.65 7 10 7 10Z"
        stroke="currentColor"
        strokeWidth="2.45"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="11" r="2.7" fill="currentColor" />
    </svg>
  )
}

function isTwemojiSymbol(symbol: string) {
  return /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{200D}\u{FE0F}]/u.test(symbol)
}

function RsvpEmoji({ symbol, captureMode }: { symbol: string; captureMode: boolean }) {
  if (captureMode && isTwemojiSymbol(symbol)) {
    return (
      <img
        className="pb-rsvpBtn__emoji pb-rsvpBtn__emoji--capture"
        src={twemojiAssetUrl(symbol, 72)}
        alt=""
        width={36}
        height={36}
        decoding="sync"
        draggable={false}
      />
    )
  }

  return (
    <span className="pb-rsvpBtn__emoji" aria-hidden>
      {symbol}
    </span>
  )
}

function IconLock() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="5" y="10" width="14" height="10" rx="5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 10V8a4 4 0 0 1 8 0v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export default function PublicInvitationHero({
  celebrantTitle,
  titleFont = null,
  titleColor = null,
  titleOutline = null,
  titleSize = null,
  dateText,
  timeText,
  venueText,
  messageText,
  backgroundImage,
  isBirthInvitation = false,
  layoutMode = 'default',
  rsvpMood = null,
  showRsvp = false,
  rsvp = null,
  guestRsvpHint = null,
  guestReadingLayout = false,
  onRsvpClick,
  accessTitle,
  accessText,
  showAccessCard = true,
  captureMode = false,
  printPartyDetails = null,
  printQrDataUrl = null,
  printContactName = null,
  printContactMobile = null,
}: Props) {
  const fallbackImage = '/cura.webp'
  const resolvedImage = backgroundImage || fallbackImage
  const [failedImage, setFailedImage] = useState<string | null>(null)
  const heroImage = failedImage === resolvedImage ? fallbackImage : resolvedImage
  const normalizedTitleFont = normalizeTitleFont(titleFont)
  const normalizedTitleColor = normalizeTitleColor(titleColor)
  const normalizedTitleOutline = normalizeTitleOutline(titleOutline)
  const normalizedTitleSize = normalizeTitleSize(titleSize)
  const resolvedMood = normalizeRsvpMood(typeof rsvpMood === 'string' ? rsvpMood : null)
  const infoContrastClass = normalizedTitleColor === 'white' ? ' pb-inviteHero__infoBlock--soft-outline' : ''
  const birthInfoClass = isBirthInvitation ? ' pb-inviteHero__infoBlock--birth' : ''
  const birthdayInfoClass = !isBirthInvitation ? ' pb-inviteHero__infoBlock--birthday' : ''
  const birthMessageClass = isBirthInvitation ? ' pb-inviteHero__message--birth' : ''
  const birthdayMessageClass = !isBirthInvitation ? ' pb-inviteHero__message--birthday' : ''
  const frameRef = useRef<HTMLDivElement>(null)
  const titleWrapRef = useRef<HTMLElement>(null)
  const guestHintId = useId()
  const wrapStyle: CSSProperties | undefined = guestReadingLayout
    ? { minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere', whiteSpace: 'normal' }
    : undefined
  const storySurface: CSSProperties | undefined = guestReadingLayout
    ? { ...wrapStyle, color: '#202229', backgroundColor: '#fffaf3', borderRadius: '0.85rem', padding: '0.65rem 0.8rem', textShadow: 'none' }
    : undefined
  const heroTitleRef = useRef<HTMLHeadingElement>(null)
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venueText)}`
  const titleStyle = {
    ['--pb-invite-title-color' as string]: getTitleColorValue(normalizedTitleColor),
  } as CSSProperties

  useInvitationTitleAutoFit(heroTitleRef, frameRef, titleWrapRef, 'hero', normalizedTitleSize, [
    celebrantTitle,
    normalizedTitleFont,
    normalizedTitleOutline,
    normalizedTitleSize,
  ])

  return (
    <section
      className="pb-inviteHero pb-inviteHero--storybook"
      data-layout-mode={layoutMode}
      data-theme-tab={isBirthInvitation ? 'birth' : 'birthday'}
      aria-label="Hero dio javne rođendanske pozivnice"
    >
      <div ref={frameRef} className="pb-inviteHero__frame pb-inviteHero__frame--storybook">
        <img
          className="pb-inviteHero__image pb-inviteHero__image--storybook"
          src={heroImage}
          alt=""
          aria-hidden="true"
          onError={() => {
            if (heroImage !== fallbackImage) {
              setFailedImage(resolvedImage)
            }
          }}
        />

        {printQrDataUrl ? (
          <div className="pb-inviteHero__printQr" aria-label="QR kod pozivnice">
            <img className="pb-inviteHero__printQrImage" src={printQrDataUrl} alt="QR kod pozivnice" />
            <div
              className={`pb-inviteHero__printQrHint pb-inviteHero__title--${normalizedTitleFont} pb-inviteHero__title--outline-${normalizedTitleOutline}`}
              style={titleStyle}
            >
              Prijavite se online za dolazak ili na broj ispod
            </div>
            {printContactName ? (
              <div className={`pb-inviteHero__printQrContactName pb-inviteHero__title--${normalizedTitleFont}`} style={titleStyle}>
                {printContactName}
              </div>
            ) : null}
            {printContactMobile ? (
              <div className={`pb-inviteHero__printQrContact pb-inviteHero__title--${normalizedTitleFont}`} style={titleStyle}>
                {printContactMobile}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="pb-inviteHero__content pb-inviteHero__content--storybook" style={titleStyle}>
          <img className="pb-inviteHero__logo" src="/logo.png" alt="VidimoSe.hr" />

          <header
            ref={titleWrapRef}
            className={`pb-inviteHero__titleWrap pb-inviteHero__titleWrap--storybook pb-inviteHero__titleWrap--size-${normalizedTitleSize}`}
          >
            <h1
              ref={heroTitleRef}
              className={`pb-inviteHero__title pb-inviteHero__title--storybook pb-inviteHero__title--${normalizedTitleFont} pb-inviteHero__title--outline-${normalizedTitleOutline} pb-inviteHero__title--size-${normalizedTitleSize}`}
              style={guestReadingLayout ? { ...titleStyle, ...wrapStyle, color: '#202229', WebkitTextStroke: '0 transparent', textShadow: 'none', backgroundColor: '#fffaf3', borderRadius: '0.85rem', paddingInline: '0.45rem' } : titleStyle}
            >
              {celebrantTitle}
            </h1>
          </header>

          <div className={`pb-inviteHero__infoBlock${infoContrastClass}${birthInfoClass}${birthdayInfoClass}`} style={storySurface}>
            <div className="pb-inviteHero__infoRow pb-inviteHero__infoRow--date">
              <span className="pb-inviteHero__infoIcon" aria-hidden>
                <IconCalendar />
              </span>
              <span className="pb-inviteHero__infoValue">{dateText}</span>
            </div>

            <div className="pb-inviteHero__infoRow pb-inviteHero__infoRow--time">
              <span className="pb-inviteHero__infoIcon" aria-hidden>
                <IconClock />
              </span>
              <span className="pb-inviteHero__infoValue">{timeText}</span>
            </div>

            <a className="pb-inviteHero__infoRow pb-inviteHero__infoRow--venue" href={mapsUrl} target="_blank" rel="noreferrer">
              <span className="pb-inviteHero__infoIcon pb-inviteHero__infoIcon--venue" aria-hidden>
                <IconPin />
              </span>
              <span className="pb-inviteHero__infoVenueWrap" style={wrapStyle}>
                <span className="pb-inviteHero__infoValue">{venueText}</span>
                <span className="pb-inviteHero__venueHint">Otvori u Google Maps</span>
              </span>
            </a>

            {messageText.trim() ? (
              <p className={`pb-inviteHero__message pb-inviteHero__message--storybook${birthMessageClass}${birthdayMessageClass}`} style={guestReadingLayout ? { ...wrapStyle, whiteSpace: 'pre-wrap', color: '#202229', textShadow: 'none' } : undefined}>
                {messageText}
              </p>
            ) : null}

            {printPartyDetails && printPartyDetails.length > 0 ? (
              <div className="pb-inviteHero__printPartyDetails" aria-label="Detalji tuluma">
                {printPartyDetails.map((row) => (
                  <div key={row.label} className="pb-inviteHero__printPartyRow">
                    <span className="pb-inviteHero__printPartyLabel">{row.label}</span>
                    <span className="pb-inviteHero__printPartyValue">{row.value}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {showRsvp ? (
            <div className="pb-inviteHero__rsvpBlock pb-inviteHero__rsvpBlock--storybook">
              <h2
                className={`pb-inviteHero__rsvpTitle pb-inviteHero__rsvpTitle--storybook pb-inviteHero__title--${normalizedTitleFont} pb-inviteHero__title--outline-${normalizedTitleOutline}`}
                style={titleStyle}
              >
                {RSVP_GUEST_HEADLINE}
              </h2>
              {guestReadingLayout && guestRsvpHint ? <p id={guestHintId} className="pb-inviteHero__rsvpHint pb-inviteHero__rsvpHint--storybook" style={storySurface}>{guestRsvpHint}</p> : null}
              <div className="pb-inviteHero__rsvpButtons pb-inviteHero__rsvpButtons--storybook">
                <button
                  type="button"
                  className={`pb-rsvpBtn pb-rsvpBtn--storybook pb-rsvpBtn--storybookGoing ${rsvp === 'going' ? 'is-active' : ''}`}
                  aria-describedby={guestReadingLayout && guestRsvpHint ? guestHintId : undefined}
                  onClick={() => onRsvpClick?.('going')}
                >
                  <RsvpEmoji symbol={getRsvpSymbol(resolvedMood, 'going')} captureMode={captureMode} />
                  <span>Dolazimo</span>
                </button>
                <button
                  type="button"
                  className={`pb-rsvpBtn pb-rsvpBtn--storybook pb-rsvpBtn--storybookNotGoing ${rsvp === 'not_going' ? 'is-active' : ''}`}
                  aria-describedby={guestReadingLayout && guestRsvpHint ? guestHintId : undefined}
                  onClick={() => onRsvpClick?.('not_going')}
                >
                  <RsvpEmoji symbol={getRsvpSymbol(resolvedMood, 'not_going')} captureMode={captureMode} />
                  <span>Ne dolazimo</span>
                </button>
                <button
                  type="button"
                  className={`pb-rsvpBtn pb-rsvpBtn--storybook pb-rsvpBtn--storybookMaybe ${rsvp === 'maybe' ? 'is-active' : ''}`}
                  aria-describedby={guestReadingLayout && guestRsvpHint ? guestHintId : undefined}
                  onClick={() => onRsvpClick?.('maybe')}
                >
                  <RsvpEmoji symbol={getRsvpSymbol(resolvedMood, 'maybe')} captureMode={captureMode} />
                  <span>Možda</span>
                </button>
              </div>
              {!guestReadingLayout && guestRsvpHint ? <p className="pb-inviteHero__rsvpHint pb-inviteHero__rsvpHint--storybook">{guestRsvpHint}</p> : null}
            </div>
          ) : null}

          {showAccessCard ? (
            <div className="pb-inviteHero__accessCard">
              <div className="pb-inviteHero__accessRow">
                <div className="pb-inviteHero__accessIcon" aria-hidden>
                  <IconLock />
                </div>
                <div className="pb-inviteHero__accessTitle">{accessTitle}</div>
              </div>
              <div className="pb-inviteHero__accessText">{accessText}</div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
