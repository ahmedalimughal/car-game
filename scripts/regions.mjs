// Map regions that can be fetched and compiled. All regions share ONE projection origin so they line up.
//
// `karachi` is one seamless map made of districts. Each district is downloaded on its own
// (node scripts/fetch-osm.mjs karachi [district]) and the map is built from every district that has finished,
// so the city grows one district at a time. The game plays `karachi` when it exists, else `dha-clifton`.
export const REGIONS = {
  karachi: {
    name: 'Karachi',
    bbox: { south: 24.772, west: 66.965, north: 24.95, east: 67.185 },
    // in download order; rectangles tile the map without overlapping
    districts: [
      { id: 'dha-clifton', name: 'DHA · Clifton · Sea View', bbox: { south: 24.772, west: 67.015, north: 24.845, east: 67.1 } },
      { id: 'shahrah-e-faisal', name: 'Shahrah-e-Faisal · PECHS · Tariq Road · Karsaz', bbox: { south: 24.845, west: 67.05, north: 24.895, east: 67.185 } },
      { id: 'saddar', name: 'Saddar · I.I. Chundrigar · Mazar-e-Quaid', bbox: { south: 24.845, west: 66.965, north: 24.895, east: 67.05 } },
      { id: 'gulshan', name: 'Gulshan-e-Iqbal · University Road · Airport', bbox: { south: 24.895, west: 67.075, north: 24.95, east: 67.185 } },
      { id: 'north-nazimabad', name: 'North Nazimabad · Gulberg · Liaquatabad', bbox: { south: 24.895, west: 66.965, north: 24.95, east: 67.075 } },
      { id: 'korangi', name: 'Korangi Road · DHA Phase 7-8 east', bbox: { south: 24.772, west: 67.1, north: 24.845, east: 67.185 } },
      { id: 'keamari', name: 'Keamari · Port · Manora approach', bbox: { south: 24.772, west: 66.965, north: 24.845, east: 67.015 } },
    ],
  },
  'dha-clifton': {
    name: 'DHA · Clifton · Sea View',
    bbox: { south: 24.772, west: 67.015, north: 24.845, east: 67.1 },
  },
};

// Shared local projection origin (equirectangular, metres). x = east, z = south (Three.js convention).
export const ORIGIN = { lat: 24.81, lon: 67.05 };
