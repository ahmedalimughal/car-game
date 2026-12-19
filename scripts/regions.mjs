// Map regions that can be fetched and compiled. The first playable slice is DHA + Clifton + Sea View.
// All regions share ONE projection origin so districts line up when streamed together.
export const REGIONS = {
  'dha-clifton': {
    name: 'DHA · Clifton · Sea View',
    bbox: { south: 24.772, west: 67.015, north: 24.845, east: 67.1 },
  },
  // Future expansion (fetch + build the same way; the game picks up any region listed in public/map/regions.json):
  saddar: {
    name: 'Saddar · Mazar-e-Quaid · I.I. Chundrigar',
    bbox: { south: 24.84, west: 66.99, north: 24.88, east: 67.05 },
  },
  'shahrah-e-faisal': {
    name: 'Shahrah-e-Faisal · Karsaz · Tariq Road',
    bbox: { south: 24.85, west: 67.04, north: 24.9, east: 67.16 },
  },
};

// Shared local projection origin (equirectangular, metres). x = east, z = south (Three.js convention).
export const ORIGIN = { lat: 24.81, lon: 67.05 };
