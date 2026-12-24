import { Link } from 'react-router-dom'

import { LANDING_HERO_VENUE_AVATARS } from '../../lib/landingHeroAvatars'
import HeroInvitationPreview from './HeroInvitationPreview'

import './heroStart.css'

export default function Hero() {
  return () => clearTimeout(timer)
  }, [])

  const stagger = (delayMs: number): React.CSSProperties => ({
    opacity: visible ? 1 : 0,
    transform: visible ? 'translateY(0)' : 'translateY(20px)',
    transition: `opacity 800ms cubic-bezier(0.4,0,0.2,1) ${delayMs}ms, transform 800ms cubic-bezier(0.4,0,0.2,1) ${delayMs}ms`,
  })

  const visualStyle: React.CSSProperties = {
    opacity: visible ? 1 : 0,
    transform: visible ? 'translateX(0)' : 'translateX(40px)',
    transition: `opacity 1000ms cubic-bezier(0.4,0,0.2,1) 300ms, transform 1000ms cubic-bezier(0.4,0,0.2,1) 300ms`,
  }

  return (
    <section className="ew-hero ew-grain">
      <div className="ew-container ew-hero__grid">
        <div className="ew-hero__intro">
          <div className="ew-eyebrow ew-hero__eyebrow">
            Rođendani · Bez stresa
          </div>

          <h1 className="ew-h1 ew-hero__title">
            Rođendan kao{' '}
            <span className="ew-hero__title-accent">
              <em>mali ritual.</em>
            </span>
          </h1>

          <p className="ew-hero__sub">
            Napravi rođendansku pozivnicu, pošalji je gostima i prati tko dolazi.
          </p>

          <div className="ew-hero__ctas">
            <div className="ew-hero__create">
              <Link to="/kreiraj-pozivnicu" className="ew-btn-primary">
                Napravi pozivnicu
              </Link>
              <span className="ew-hero__formats">Osnovna pozivnica je besplatna · link i PDF za ispis</span>
            </div>
            <Link to="/igraonice" className="ew-hero__venue-pill">
              <span className="ew-hero__venue-avatars" aria-hidden="true">
                {LANDING_HERO_VENUE_AVATARS.map((avatar) => (
                  <img
                    key={avatar.src}
                    src={avatar.src}
                    alt={avatar.alt}
                    className="ew-hero__venue-avatar"
                    loading="eager"
                    decoding="async"
                  />
                ))}
              </span>
              <span className="ew-hero__venue-pill-text">
                Pronađi igraonicu
              </span>
              <svg className="ew-hero__venue-pill-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </Link>
          </div>

        </div>

        <div className="ew-hero__example">
          <HeroInvitationPreview />
        </div>
        <p className="ew-hero__social">Više od 500 roditelja · 80+ igraonica diljem Hrvatske</p>
      </div>
    </section>
  )
}
