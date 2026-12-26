/** Where a drive begins: a named route in the map, and metres along it. */
export interface Start {
  route: string;
  metres: number;
  vehicle: 'car' | 'bike';
}

export interface Place {
  id: string;
  name: string;
  /** What the player sees from there */
  about: string;
  route: string;
  metres: number;
}

/** Every place stands on a checked test route of the map. */
export const PLACES: readonly Place[] = [
  { id: 'cable-bridge', name: 'Cable Bridge', about: 'The western end, facing the lake', route: 'loop', metres: 240 },
  { id: 'inorbit', name: 'Inorbit Mall', about: 'Inorbit Mall Road, towards the cable bridge', route: 'loop', metres: 8550 },
  { id: 'cyber-towers', name: 'HITEC City and Cyber Towers', about: 'HITEC City Road, beside Cyber Towers', route: 'corridor', metres: 30 },
  { id: 'raidurg', name: 'Raidurg Metro', about: 'HITEC City Road, coming up to the station', route: 'corridor', metres: 960 },
  { id: 'gachibowli', name: 'Gachibowli', about: 'The flyover, before the junction', route: 'financial', metres: 450 },
  { id: 'financial', name: 'Financial District', about: 'ISB Road, past the Microsoft campus', route: 'financial', metres: 4200 },
  { id: 'jubilee-45', name: 'Jubilee Hills Road 45', about: 'Road Number 45, east of the lake', route: 'loop', metres: 2800 },
  { id: 'check-post', name: 'Jubilee Hills Check Post', about: 'The start of Road No 2, towards Banjara Hills', route: 'drive-jubilee-hills-banjara-hills', metres: 30 },
  { id: 'banjara', name: 'Banjara Hills', about: 'Road No. 10', route: 'drive-jubilee-hills-banjara-hills', metres: 1380 },
];

export const placeAt = (start: Pick<Start, 'route' | 'metres'>): Place | null =>
  PLACES.find((p) => p.route === start.route && p.metres === start.metres) ?? null;
