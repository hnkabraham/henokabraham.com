'use client';
import type { RefObject } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  Maximize2,
  PlaneTakeoff,
  X,
} from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { Flight } from './flight-data';

// Every dialog on the page. They load together, on their own: see
// use-dialogs.tsx.
type Note = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What to focus when it closes: the button that opened it. */
  returnFocus: RefObject<HTMLElement | null>;
};

// The briefing rail draws its capture about 175 px wide; each capture comes
// in three widths and two formats (scripts/prepare-rail-images.py).
const RAIL_SIZES = '175px';
const railSources = (src: string, format: 'avif' | 'jpg') => {
  const base = src.replace(/\.jpg$/, '');
  return `${base}-360.${format} 360w, ${base}-525.${format} 525w, ${base}.${format} 690w`;
};

/** A project's briefing, from its ticket, its board row or the tour. */
export function ProjectBriefing({
  flight,
  open,
  onOpenChange,
  returnFocus,
  onFlyBack,
}: Note & {
  flight: Flight;
  /** Close, and fly back up to the tour. */
  onFlyBack: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="project-dialog"
        showCloseButton={false}
        finalFocus={() => {
          if (returnFocus.current?.isConnected)
            returnFocus.current.focus({ preventScroll: true });
          return false;
        }}
      >
        <div className="project-dialog-top mono">
          <span>
            <PlaneTakeoff size={17} /> PROJECT BRIEFING
          </span>
          <DialogClose
            className="close-briefing"
            aria-label="Close project briefing"
          >
            <X size={20} />
          </DialogClose>
        </div>
        <div className={`briefing-body ${flight.image ? 'with-image' : ''}`}>
          <div>
            <p className="eyebrow briefing-code">
              {flight.code} / {flight.destination} / GATE {flight.gate}
            </p>
            <DialogTitle className="briefing-title">{flight.name}</DialogTitle>
            <DialogDescription className="briefing-description">
              {flight.story}
            </DialogDescription>
            <ul className="briefing-features">
              {flight.features.map((feature) => (
                <li key={feature}>
                  <Check size={16} />
                  {feature}
                </li>
              ))}
            </ul>
            <div className="briefing-stack">
              {flight.stack.map((tech) => (
                <span className="mono" key={tech}>
                  {tech}
                </span>
              ))}
            </div>
            {flight.url && (
              <div className="briefing-actions">
                <a
                  className="briefing-link"
                  href={flight.url}
                  target={
                    flight.url.startsWith('https://') ? '_blank' : undefined
                  }
                  rel={
                    flight.url.startsWith('https://')
                      ? 'noopener noreferrer'
                      : undefined
                  }
                  onClick={
                    flight.url.startsWith('https://')
                      ? undefined
                      : (event) => {
                          // The tour is on this page: fly back to it rather than
                          // reload it. The link stays for a new tab, or a page
                          // without scripts.
                          if (event.metaKey || event.ctrlKey) return;
                          event.preventDefault();
                          onFlyBack();
                        }
                  }
                >
                  {flight.linkLabel}
                  {flight.url.startsWith('https://') ? (
                    <ArrowUpRight size={18} />
                  ) : (
                    <ArrowUp size={18} />
                  )}
                </a>
                {flight.source && (
                  <a
                    className="briefing-source"
                    href={flight.source}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View the source
                    <ArrowUpRight size={18} />
                  </a>
                )}
              </div>
            )}
            {flight.note && (
              <p className="hangar-note">
                <span className="signal-dot" /> {flight.note}
              </p>
            )}
          </div>
          {flight.image && (
            <figure
              className={`briefing-image${flight.image.unframed ? ' unframed' : ''}`}
            >
              <picture>
                <source
                  type="image/avif"
                  srcSet={railSources(flight.image.src, 'avif')}
                  sizes={RAIL_SIZES}
                />
                {/* oxlint-disable-next-line next/no-img-element */}
                <img
                  src={flight.image.src}
                  srcSet={railSources(flight.image.src, 'jpg')}
                  sizes={RAIL_SIZES}
                  loading="lazy"
                  decoding="async"
                  alt={flight.image.alt}
                  width={flight.image.width}
                  height={flight.image.height}
                />
              </picture>
              <figcaption className="mono">{flight.image.caption}</figcaption>
            </figure>
          )}
        </div>
        <div className="briefing-footer mono">
          <span>HENOK ABRAHAM / PERSONAL AIRSPACE</span>
          <span>{flight.code}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PrivacyNote({ open, onOpenChange, returnFocus }: Note) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="credits-dialog" finalFocus={returnFocus}>
        <DialogTitle>Privacy &amp; performance</DialogTitle>
        <DialogDescription>
          Cloudflare Web Analytics measures page performance. A few anonymous
          measurements help improve the 3D aircraft tour: loading time, frame
          rate, asset failures, and project selections. Custom measurements
          contain no visitor identifier, IP address, or message text. These
          measurements respect Do Not Track and Global Privacy Control. Contact
          details are sent only to Henok’s inbox; Turnstile checks submissions
          for spam. Your Simple view preference stays in this browser.
        </DialogDescription>
        <a
          href="https://www.cloudflare.com/privacypolicy/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Cloudflare’s privacy policy <ArrowUpRight size={14} />
        </a>
      </DialogContent>
    </Dialog>
  );
}

export function CreditsNote({ open, onOpenChange, returnFocus }: Note) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="credits-dialog" finalFocus={returnFocus}>
        <DialogTitle>Aircraft &amp; sky credits</DialogTitle>
        <DialogDescription>
          Boeing 787-9 and GEnx exterior adapted from the FlightGear 787-family
          project, GPL-2.0, with a personal livery. Editable aircraft sources,
          conversion script, and license are included. Daylight reflections:
          Greg Zaal and Jarod Guest, Poly Haven, CC0. Sky and cloud artwork
          generated for this portfolio.
        </DialogDescription>
        <a href="/credits/dreamliner" target="_blank" rel="noopener noreferrer">
          Full sources, licenses, and scene notes <ArrowUpRight size={14} />
        </a>
      </DialogContent>
    </Dialog>
  );
}

export function ImmersiveNote({ open, onOpenChange, returnFocus }: Note) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="immersive-dialog"
        finalFocus={returnFocus}
        showCloseButton={false}
      >
        <div className="immersive-dialog-top mono">
          <span>
            <Maximize2 size={15} /> IMMERSIVE VIEW
          </span>
          <DialogClose className="close-briefing" aria-label="Close">
            <X size={18} />
          </DialogClose>
        </div>
        <DialogTitle className="immersive-title">
          Fill the screen from your Home Screen.
        </DialogTitle>
        <DialogDescription className="immersive-description">
          Safari on iPhone keeps its own bars around every page, and no page can
          hide them; they only shrink as you scroll. For the full view, open the
          Share menu, choose <strong>Add to Home Screen</strong>, and open the
          site from there. It launches edge to edge with no browser controls.
        </DialogDescription>
        <p className="immersive-note">
          Added it before? Remove that icon and add it again to pick up the
          full-screen launch.
        </p>
      </DialogContent>
    </Dialog>
  );
}
