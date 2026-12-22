import type { Metadata } from 'next';
import {
  SKY_COLORS,
  SKY_SCRIPT,
  cloudSprite,
  skyHour,
  skyPhoto,
} from '@/lib/sky-hour';
import { VIEW_SCRIPT } from '@/lib/view-preference';
import './globals.css';
import './bay-departure.css';
import './sky-hours.css';
import './airport-services.css';

// The aircraft and its lighting are fetched by the scene itself once it has
// decided to run, so visitors on reduced motion or a metered connection
// download neither. A document preload would fetch them for everyone.
const title = 'Henok Abraham — Personal Airspace';
// Sampled from the opening sky under the header, so Android's toolbar
// continues the sky rather than framing it. Safari ignores this value
// entirely since iOS 26 and reads the page's own CSS instead; the strip it
// reads is in `bay-departure.css`. The sky is San Francisco's at the moment
// the page is asked for: every request renders it afresh.
// Edge to edge on phones: the page extends under the notch and the home
// indicator (the stylesheets keep controls inside the safe areas), and from
// the Home Screen it opens without browser chrome behind a translucent
// status bar.
export const generateViewport = () => ({
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: SKY_COLORS[skyHour()],
});
const summary =
  'iOS apps, flight tracking, connected hardware, and things worth building.';
const card = {
  url: '/images/og-card.jpg',
  width: 1200,
  height: 630,
  alt: 'The headline “A different perspective.” under the wing of a Boeing 787-9 above the clouds, its engine beside the Golden Gate Bridge towers, with Henok Abraham · henokabraham.com along the bottom',
};
export const metadata: Metadata = {
  metadataBase: new URL('https://henokabraham.com'),
  alternates: { canonical: '/' },
  // Messages and Safari take the 180 px touch icon for their small previews.
  icons: { icon: '/favicon.svg', apple: '/apple-touch-icon.png' },
  manifest: '/site.webmanifest',
  // Search Console's ownership check for the https://henokabraham.com/
  // property; it re-reads the tag, so removing it un-verifies the site.
  verification: { google: 'iRxN8E7CrA9yBPNyb6w7msVmlwGeJQ9jQ4gt-M-6eb0' },
  appleWebApp: {
    capable: true,
    // The same short name the web manifest gives Android's home screen.
    title: 'Henok',
    statusBarStyle: 'black-translucent',
  },
  title,
  description:
    'Welcome to the personal airspace of Henok Abraham. An aviation-inspired journey through iOS apps, flight tracking, connected hardware, and curious experiments.',
  openGraph: {
    title,
    description: summary,
    siteName: 'Henok Abraham',
    locale: 'en_US',
    type: 'website',
    url: '/',
    images: [card],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description: summary,
    images: [card],
  },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const hour = skyHour();
  return (
    // The pre-paint scripts mark <html> before React hydrates it.
    <html lang="en" data-hour={hour} suppressHydrationWarning>
      {/* The framework writes the standard name; iOS still reads this one. */}
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <link
        rel="preload"
        href="/fonts/google-sans-regular-latin-108693d12b2b.woff2"
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      {/* The opening's photograph and the near cloud over it, its largest
          paint, rather than found late in the stylesheet. The type lets a
          browser without AVIF skip them. lib/early-hints.ts keeps them out
          of the hints Cloudflare replays to later visitors. */}
      {[skyPhoto(hour), cloudSprite(hour)].map((file) => (
        <link
          key={file}
          rel="preload"
          href={file}
          as="image"
          type="image/avif"
          fetchPriority="high"
        />
      ))}
      <body>
        {/* Simple view or the full journey, before anything paints. */}
        <script
          dangerouslySetInnerHTML={{ __html: `${VIEW_SCRIPT};${SKY_SCRIPT}` }}
        />
        {children}
      </body>
    </html>
  );
}
