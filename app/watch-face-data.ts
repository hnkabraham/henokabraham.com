import type { FaceId } from '@/lib/watch-faces';

// The free Bezel Auth faces, which the board's entry (flight-data.ts) counts
// and links from here. The developer page lists the newer Bezel faces beside
// them (39 in all on 21 December 2026), so links to it name no number.
export const bezelFaces = {
  count: 20,
  inWords: 'twenty',
  page: 'https://apps.garmin.com/developer/9547a1e5-162b-494c-8a14-024066f4f32f/apps',
};

// Three faces, drawn live by a port of their own Monkey C views: Nightwatch
// from Bezel Auth, with its optional 2FA row off as it ships, and Arcfield
// and Meridian from the newer collection, which has none. Each line is the
// first sentence of the face's store listing, and its link that listing.
export const watchFaces: {
  id: FaceId;
  name: string;
  line: string;
  url: string;
}[] = [
  {
    id: 'nightwatch',
    name: 'Nightwatch',
    line: 'A periwinkle digital dial with decorative stars and a compact weather panel.',
    url: 'https://apps.garmin.com/apps/86557f6a-02a4-48b8-96c1-da5c9d0015ac',
  },
  {
    id: 'arcfield',
    name: 'Arcfield',
    line: 'Cream outlined hands, four progress arcs and layered minute tracks create a richly detailed field dial.',
    url: 'https://apps.garmin.com/apps/6e925c91-50ff-4570-98f1-0f218be70063',
  },
  {
    id: 'meridian',
    name: 'Meridian',
    line: 'An olive-toned analog dial with digital time and clean, instrument-inspired details.',
    url: 'https://apps.garmin.com/apps/bf1a9c11-203e-4427-a34e-39e33794a870',
  },
];
