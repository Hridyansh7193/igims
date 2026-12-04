import React, { useState, lazy, Suspense } from 'react';
import { Music, Mic2, Disc3, Calendar, Crown, ScrollText, ArrowRight, Sparkles, MapPin } from 'lucide-react';
import Reveal from '../components/common/Reveal';
import Sticker from '../components/common/Sticker';
import { NIGHTS, DAY_LINEUP } from '../constants/pronitesData';
import { useIsNarrow } from '../hooks/useIsNarrow';
import { useAdaptiveVideo } from '../hooks/useAdaptiveVideo';

const GuidelinesModal = lazy(() => import('../components/common/GuidelinesModal'));

import bandsImg from '../assets/events/bands.webp';
import concertImg from '../assets/events/concert.webp';
import danceImg from '../assets/events/dance.webp';

const IMG_MAP = { bands: bandsImg, pronite: concertImg, dance: danceImg };
const NIGHT_ICONS = { opening: Music, star: Mic2, pro: Disc3 };

function NightCard({ n, i }) {
  const Icon = NIGHT_ICONS[n.key] || Music;
  return (
    <Reveal delay={i * 0.08}>
      <div
        style={{
          background: 'linear-gradient(160deg, #200A0A 0%, #0A0505 100%)',
          border: '1px solid rgba(255,255,255,0.08)',
          borderRadius: '18px 18px 14px 14px',
          padding: '26px 22px',
          height: '100%',
          position: 'relative',
        }}
      >
        <div
          style={{
            width: 46,
            height: 46,
            borderRadius: 12,
            background: 'rgba(220,38,38,0.12)',
            border: '1px solid rgba(220,38,38,0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 18,
          }}
        >
          <Icon size={20} color="#DC2626" />
        </div>
        <p
          style={{
            fontSize: 10.5,
            letterSpacing: 1.5,
            textTransform: 'uppercase',
            color: 'var(--gold)',
            fontWeight: 700,
            margin: '0 0 6px',
          }}
        >
          {n.tag}
        </p>
        <h3 className="crx-display" style={{ fontSize: 24, color: 'var(--cream)', margin: '0 0 10px' }}>
          {n.title}
        </h3>
        <p style={{ fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.7, margin: '0 0 16px' }}>{n.text}</p>
        {n.lineup && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '0 0 16px' }}>
            {n.lineup.map((item) => (
              <span
                key={item}
                style={{
                  fontSize: 10.5,
                  fontWeight: 700,
                  letterSpacing: 0.8,
                  textTransform: 'uppercase',
                  color: 'var(--paper)',
                  background: 'rgba(220,38,38,0.10)',
                  border: '1px solid rgba(220,38,38,0.35)',
                  borderRadius: 999,
                  padding: '5px 11px',
                }}
              >
                {item}
              </span>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--paper)' }}>
          <Calendar size={13} color="#DC2626" /> {n.date}
        </div>
      </div>
    </Reveal>
  );
}

function SpotlightMedia({ a, canLoadMedia }) {
  const posterSrc = a.poster || IMG_MAP[a.img];
  const {
    containerRef,
    videoRef,
    shouldLoadVideo,
    videoReady,
    handlePlaying,
    handleError,
  } = useAdaptiveVideo({ enabled: Boolean(a.video) && canLoadMedia, threshold: 0.05 });

  return (
    <div
      ref={containerRef}
      style={{
        minHeight: 260,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <img
        src={posterSrc}
        alt={a.name}
        width={1100}
        height={614}
        loading="lazy"
        decoding="async"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'center',
          display: 'block',
        }}
      />
      {a.video && shouldLoadVideo && (
        <video
          ref={videoRef}
          src={a.video}
          poster={posterSrc}
          preload="none"
          autoPlay
          muted
          loop
          playsInline
          onPlaying={handlePlaying}
          onError={handleError}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center',
            opacity: videoReady ? 1 : 0,
            transition: 'opacity 0.5s ease',
            display: 'block',
          }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(180deg, rgba(10,5,5,0.15) 0%, rgba(10,5,5,0.55) 100%)',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}

function ArtistSpotlight({ a, narrow, canLoadMedia }) {
  return (
    <Reveal delay={0.05}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: narrow ? '1fr' : '1.1fr 1fr',
          gap: 0,
          alignItems: 'stretch',
          border: '1px solid rgba(255,255,255,0.08)',
          borderRadius: 18,
          overflow: 'hidden',
          marginBottom: 20,
          background: '#0A0505',
        }}
      >
        <div style={{ order: narrow ? 0 : 1, display: 'grid' }}>
          <SpotlightMedia a={a} canLoadMedia={canLoadMedia} />
        </div>
        <div
          style={{
            order: narrow ? 1 : 2,
            padding: '32px 28px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            position: 'relative',
          }}
        >
          <span
            aria-hidden="true"
            className="crx-display"
            style={{
              position: 'absolute',
              top: 10,
              right: 20,
              fontSize: 64,
              color: 'rgba(255,255,255,0.04)',
              lineHeight: 1,
            }}
          >
            {a.no}
          </span>
          <p
            style={{
              fontSize: 10.5,
              letterSpacing: 1.5,
              textTransform: 'uppercase',
              color: 'var(--gold)',
              fontWeight: 700,
              margin: '0 0 8px',
            }}
          >
            {a.tag}
          </p>
          <h3 className="crx-display" style={{ fontSize: 'clamp(24px,3vw,34px)', color: 'var(--cream)', margin: '0 0 4px' }}>
            {a.name}
          </h3>
          <p
            style={{
              fontSize: 10.5,
              letterSpacing: 1,
              textTransform: 'uppercase',
              color: 'var(--muted)',
              margin: '0 0 14px',
            }}
          >
            {a.role}
          </p>
          <p style={{ fontSize: 13.5, color: 'var(--paper)', lineHeight: 1.75, margin: 0, maxWidth: a.subparts ? 'none' : 420 }}>
            {a.text}
          </p>

          {Array.isArray(a.subparts) && a.subparts.length > 0 && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: narrow ? '1fr' : '1fr 1fr',
                gap: 12,
                marginTop: 18,
              }}
            >
              {a.subparts.map((sub, idx) => (
                <div
                  key={sub.part}
                  style={{
                    background: idx === 0
                      ? 'linear-gradient(155deg, rgba(220,38,38,0.12) 0%, rgba(15,6,8,0.9) 100%)'
                      : 'linear-gradient(155deg, rgba(212,175,55,0.12) 0%, rgba(15,10,6,0.9) 100%)',
                    border: idx === 0
                      ? '1px solid rgba(220,38,38,0.35)'
                      : '1px solid rgba(212,175,55,0.35)',
                    borderRadius: 12,
                    padding: '14px 15px',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: 9.5,
                      fontWeight: 800,
                      letterSpacing: 1.2,
                      textTransform: 'uppercase',
                      color: idx === 0 ? '#fca5a5' : 'var(--gold)',
                      marginBottom: 6,
                    }}
                  >
                    {sub.part}
                  </span>
                  <h4
                    className="crx-display"
                    style={{
                      fontSize: 20,
                      color: 'var(--cream)',
                      margin: '0 0 2px',
                      lineHeight: 1.15,
                    }}
                  >
                    {sub.title}
                  </h4>
                  <p
                    style={{
                      fontSize: 10,
                      letterSpacing: 0.8,
                      textTransform: 'uppercase',
                      color: 'var(--muted)',
                      margin: '0 0 8px',
                    }}
                  >
                    {sub.subtitle}
                  </p>
                  <p style={{ fontSize: 12, color: 'var(--paper)', lineHeight: 1.55, margin: 0 }}>
                    {sub.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Reveal>
  );
}

export default function PronitesPage({ setPage, canLoadMedia = false }) {
  const narrow = useIsNarrow(760);
  const [showPromGuidelines, setShowPromGuidelines] = useState(false);

  return (
    <section style={{ padding: '150px 24px 100px', position: 'relative' }}>
      {showPromGuidelines && (
        <Suspense fallback={null}>
          <GuidelinesModal
            eventName="👑 The Desi Soiree!! (Prom Night 26)"
            eventCat="Cultural · Prom Night '26"
            onClose={() => setShowPromGuidelines(false)}
          />
        </Suspense>
      )}
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <Reveal>
          <Sticker tone="cyan" rotate={-2} style={{ marginBottom: 16 }}>
            The Headline Evenings
          </Sticker>
          <h1 className="crx-display" style={{ fontSize: 'clamp(36px,7vw,72px)', color: 'var(--cream)', margin: '0 0 12px' }}>
            PRONITES
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: 14, marginBottom: 46, maxWidth: 560, lineHeight: 1.7 }}>
            Three nights, one growing crescendo. Included with Basic Registration (BR) — artist names to be
            announced.
          </p>
        </Reveal>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: narrow ? '1fr' : 'repeat(3,1fr)',
            gap: 20,
            marginBottom: 70,
          }}
        >
          {NIGHTS.map((n, i) => (
            <NightCard key={n.key} n={n} i={i} />
          ))}
        </div>

        <Reveal>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 50, marginBottom: 36 }}>
            <Sticker tone="gold" rotate={2} style={{ marginBottom: 16 }}>
              Day by Day
            </Sticker>
            <h2 className="crx-display" style={{ fontSize: 'clamp(28px,5vw,48px)', color: 'var(--cream)', margin: '0 0 10px' }}>
              DAY-WISE LINEUP
            </h2>
            <p style={{ color: 'var(--muted)', fontSize: 13.5, marginBottom: 40, maxWidth: 620, lineHeight: 1.7 }}>
              Three days of live music, fashion and DJ sets. Artist names will be announced closer to the date.
            </p>
          </div>
        </Reveal>

        {DAY_LINEUP.map((a) => (
          <ArtistSpotlight key={a.no} a={a} narrow={narrow} canLoadMedia={canLoadMedia} />
        ))}

        {/* Special Evening: Prom Night '26 — The Desi Soiree!! */}
        <Reveal delay={0.08}>
          <div
            style={{
              marginTop: 56,
              background: 'linear-gradient(155deg, rgba(64, 12, 24, 0.92) 0%, rgba(16, 6, 9, 0.96) 55%, rgba(36, 22, 8, 0.92) 100%)',
              border: '1px solid rgba(212, 175, 55, 0.4)',
              borderRadius: 20,
              padding: narrow ? '26px 20px' : '34px 36px',
              boxShadow: '0 20px 50px rgba(0,0,0,0.65), 0 0 40px rgba(212, 175, 55, 0.08)',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 20,
              }}
            >
              <div style={{ flex: '1 1 420px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                  <Sticker tone="gold" rotate={-1}>
                    Prom Night &apos;26 &middot; Shaadi Edition
                  </Sticker>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      letterSpacing: 1,
                      textTransform: 'uppercase',
                      color: '#86efac',
                      background: 'rgba(34, 197, 94, 0.12)',
                      border: '1px solid rgba(34, 197, 94, 0.35)',
                      borderRadius: 999,
                      padding: '4px 10px',
                    }}
                  >
                    Free Entry for All Students
                  </span>
                </div>

                <h2 className="crx-display" style={{ fontSize: 'clamp(28px,4.5vw,42px)', color: 'var(--cream)', margin: '0 0 8px' }}>
                  THE DESI SOIREE!! (PROM NIGHT 26)
                </h2>
                <p style={{ fontSize: 13.5, color: 'var(--paper)', lineHeight: 1.7, margin: '0 0 16px', maxWidth: 660 }}>
                  Shaadi Season Meets Prom Night! Step into the spotlight Dulha-Dulhan style with glamorous ramp walks,
                  dance-floor madness, Mehndi &amp; Jhumka stalls, Food &amp; Drinks, and Fun Games to win the{' '}
                  <strong style={{ color: 'var(--gold)' }}>Prom King &amp; Prom Queen</strong> crowns.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--cream)', marginBottom: 18 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, padding: '6px 11px' }}>
                    <Calendar size={13} color="var(--gold)" /> 17 December 2026
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, padding: '6px 11px' }}>
                    <MapPin size={13} color="#DC2626" /> IGIMS Campus
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, padding: '6px 11px' }}>
                    <Crown size={13} color="var(--gold)" /> Fun Games: Singles ₹50 &middot; Couples ₹100
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, padding: '6px 11px' }}>
                    <Sparkles size={13} color="#fca5a5" /> Dress Code: Finest Traditional Attire
                  </span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setShowPromGuidelines(true)}
                    className="crx-btn"
                    style={{
                      background: 'rgba(255,255,255,0.06)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      color: 'var(--cream)',
                      fontSize: 12,
                      gap: 7,
                    }}
                  >
                    <ScrollText size={14} /> View Full Guidelines
                  </button>
                  {setPage && (
                    <button
                      type="button"
                      onClick={() => setPage('events')}
                      className="crx-btn gold"
                      style={{ fontSize: 12, gap: 7 }}
                    >
                      Register for Fun Games <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
