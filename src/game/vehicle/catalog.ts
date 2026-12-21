// Cars commonly seen on Pakistani roads, under their real names.
// Ids stay as they were (saves refer to them). `blurb` is a one-line description shown in the garage.
// Where public/models/cars/models.json lists a 3D model for an id, the car is drawn from it (see carModels.ts).

export type BodyType = 'kei' | 'hatch' | 'sedan' | 'suv' | 'pickup' | 'sports';
export type Drive = 'FWD' | 'RWD' | 'AWD';

export interface VehicleSpec {
  id: string;
  name: string;
  blurb: string;
  body: BodyType;
  price: number; // PKR
  mass: number; // kg
  powerKw: number;
  torque: number; // Nm peak
  redline: number;
  idle: number;
  gears: number[];
  final: number;
  drive: Drive;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  wheelRadius: number;
  cgHeight: number;
  maxSteer: number; // rad
  grip: number; // tyre friction coefficient
  brake: number; // max brake force (N)
  cda: number; // drag area (m^2)
  tank: number; // litres
  economy: number; // litres / 100 km at cruise
  cylinders: number;
  diesel?: boolean;
  color: string;
}

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'pak800', name: 'Suzuki Mehran VXR', blurb: '800 cc kei saloon', body: 'kei', price: 900_000,
    mass: 700, powerKw: 29, torque: 59, redline: 6000, idle: 850, gears: [3.58, 2.06, 1.4, 1.0], final: 4.35, drive: 'RWD',
    length: 3.3, width: 1.4, height: 1.41, wheelbase: 2.18, wheelRadius: 0.27, cgHeight: 0.5, maxSteer: 0.62,
    grip: 0.88, brake: 6500, cda: 0.62, tank: 30, economy: 6.2, cylinders: 3, color: '#e8e4da',
  },
  {
    id: 'zippy', name: 'Suzuki Alto VXL', blurb: '660 cc city hatchback', body: 'kei', price: 2_600_000,
    mass: 680, powerKw: 29, torque: 56, redline: 6500, idle: 900, gears: [3.42, 1.94, 1.28, 0.91, 0.76], final: 4.1, drive: 'FWD',
    length: 3.4, width: 1.48, height: 1.48, wheelbase: 2.46, wheelRadius: 0.28, cgHeight: 0.52, maxSteer: 0.62,
    grip: 0.9, brake: 7000, cda: 0.64, tank: 27, economy: 5.2, cylinders: 3, color: '#c4243a',
  },
  {
    id: 'kultus', name: 'Suzuki Cultus VXL', blurb: '1.0 L hatchback', body: 'hatch', price: 3_700_000,
    mass: 830, powerKw: 50, torque: 90, redline: 6500, idle: 850, gears: [3.42, 1.89, 1.28, 0.97, 0.76], final: 4.11, drive: 'FWD',
    length: 3.6, width: 1.6, height: 1.5, wheelbase: 2.43, wheelRadius: 0.29, cgHeight: 0.52, maxSteer: 0.6,
    grip: 0.92, brake: 8000, cda: 0.66, tank: 35, economy: 5.6, cylinders: 3, color: '#2f6fb3',
  },
  {
    id: 'swyft', name: 'Suzuki Swift GLX', blurb: '1.2 L sporty hatchback', body: 'hatch', price: 4_600_000,
    mass: 900, powerKw: 61, torque: 113, redline: 6600, idle: 800, gears: [3.55, 1.9, 1.31, 0.97, 0.76], final: 4.1, drive: 'FWD',
    length: 3.85, width: 1.73, height: 1.5, wheelbase: 2.45, wheelRadius: 0.3, cgHeight: 0.52, maxSteer: 0.6,
    grip: 0.95, brake: 9000, cda: 0.66, tank: 37, economy: 5.8, cylinders: 4, color: '#f0b020',
  },
  {
    id: 'yarra', name: 'Toyota Yaris ATIV 1.5', blurb: 'Compact saloon', body: 'sedan', price: 5_100_000,
    mass: 1080, powerKw: 79, torque: 140, redline: 6400, idle: 750, gears: [3.0, 1.75, 1.25, 0.95, 0.76], final: 4.2, drive: 'FWD',
    length: 4.4, width: 1.73, height: 1.48, wheelbase: 2.55, wheelRadius: 0.31, cgHeight: 0.53, maxSteer: 0.58,
    grip: 0.95, brake: 10500, cda: 0.62, tank: 42, economy: 6.4, cylinders: 4, color: '#9aa3ad',
  },
  {
    id: 'metro', name: 'Honda City 1.5', blurb: 'Compact saloon', body: 'sedan', price: 5_600_000,
    mass: 1110, powerKw: 88, torque: 145, redline: 6800, idle: 750, gears: [3.0, 1.76, 1.24, 0.94, 0.75], final: 4.3, drive: 'FWD',
    length: 4.55, width: 1.75, height: 1.48, wheelbase: 2.6, wheelRadius: 0.31, cgHeight: 0.53, maxSteer: 0.58,
    grip: 0.96, brake: 10500, cda: 0.62, tank: 40, economy: 6.6, cylinders: 4, color: '#f4f4f2',
  },
  {
    id: 'altis', name: 'Toyota Corolla Altis 1.8', blurb: 'Family saloon', body: 'sedan', price: 6_900_000,
    mass: 1260, powerKw: 103, torque: 173, redline: 6400, idle: 750, gears: [3.3, 1.9, 1.31, 1.0, 0.8], final: 4.06, drive: 'FWD',
    length: 4.62, width: 1.78, height: 1.47, wheelbase: 2.7, wheelRadius: 0.32, cgHeight: 0.54, maxSteer: 0.57,
    grip: 0.97, brake: 12000, cda: 0.63, tank: 50, economy: 7.2, cylinders: 4, color: '#1d1f24',
  },
  {
    id: 'civique', name: 'Honda Civic RS 1.5T', blurb: 'Turbo sports saloon', body: 'sedan', price: 9_200_000,
    mass: 1330, powerKw: 130, torque: 240, redline: 6700, idle: 750, gears: [3.64, 2.08, 1.36, 1.02, 0.83, 0.69], final: 4.1, drive: 'FWD',
    length: 4.68, width: 1.8, height: 1.42, wheelbase: 2.73, wheelRadius: 0.33, cgHeight: 0.52, maxSteer: 0.56,
    grip: 1.0, brake: 13500, cda: 0.6, tank: 47, economy: 7.6, cylinders: 4, color: '#b01e2a',
  },
  {
    id: 'sportsman', name: 'Kia Sportage AWD', blurb: 'Compact SUV', body: 'suv', price: 9_600_000,
    mass: 1560, powerKw: 115, torque: 200, redline: 6300, idle: 750, gears: [4.4, 2.73, 1.83, 1.39, 1.0, 0.77], final: 3.65, drive: 'AWD',
    length: 4.48, width: 1.86, height: 1.65, wheelbase: 2.67, wheelRadius: 0.36, cgHeight: 0.66, maxSteer: 0.56,
    grip: 0.95, brake: 14500, cda: 0.85, tank: 62, economy: 8.9, cylinders: 4, color: '#3a4a3c',
  },
  {
    id: 'tuscan', name: 'Hyundai Tucson AWD', blurb: 'Compact SUV', body: 'suv', price: 10_200_000,
    mass: 1590, powerKw: 115, torque: 203, redline: 6300, idle: 750, gears: [4.4, 2.73, 1.83, 1.39, 1.0, 0.77], final: 3.65, drive: 'AWD',
    length: 4.5, width: 1.85, height: 1.66, wheelbase: 2.67, wheelRadius: 0.36, cgHeight: 0.66, maxSteer: 0.56,
    grip: 0.95, brake: 14500, cda: 0.86, tank: 62, economy: 9.1, cylinders: 4, color: '#c9c3b6',
  },
  {
    id: 'revo', name: 'Toyota Hilux Revo 2.8', blurb: 'Diesel pickup', body: 'pickup', price: 14_000_000,
    mass: 2050, powerKw: 130, torque: 420, redline: 4400, idle: 700, gears: [3.6, 2.09, 1.49, 1.0, 0.8, 0.69], final: 3.9, drive: 'RWD',
    length: 5.33, width: 1.86, height: 1.81, wheelbase: 3.09, wheelRadius: 0.38, cgHeight: 0.75, maxSteer: 0.55,
    grip: 0.9, brake: 17000, cda: 1.0, tank: 80, economy: 10.5, cylinders: 4, diesel: true, color: '#efefea',
  },
  {
    id: 'fortress', name: 'Toyota Fortuner 2.8', blurb: 'Diesel 4x4 SUV', body: 'suv', price: 17_500_000,
    mass: 2110, powerKw: 130, torque: 450, redline: 4400, idle: 700, gears: [3.6, 2.09, 1.49, 1.0, 0.8, 0.69], final: 3.9, drive: 'AWD',
    length: 4.8, width: 1.86, height: 1.84, wheelbase: 2.75, wheelRadius: 0.38, cgHeight: 0.76, maxSteer: 0.55,
    grip: 0.92, brake: 17500, cda: 1.02, tank: 80, economy: 10.8, cylinders: 4, diesel: true, color: '#2b2e33',
  },
  {
    id: 'cheetah', name: 'Cheetah GT', blurb: 'Front-engine luxury GT (fictional)', body: 'sports', price: 65_000_000,
    mass: 1560, powerKw: 420, torque: 650, redline: 7800, idle: 900, gears: [3.4, 2.4, 1.8, 1.4, 1.12, 0.92, 0.76], final: 3.4, drive: 'RWD',
    length: 4.6, width: 1.95, height: 1.25, wheelbase: 2.72, wheelRadius: 0.35, cgHeight: 0.44, maxSteer: 0.52,
    grip: 1.12, brake: 22000, cda: 0.58, tank: 68, economy: 14, cylinders: 8, color: '#0f7a4a',
  },
  {
    id: 'indus', name: 'Indus Hyper', blurb: 'Mid-engine hypercar (fictional)', body: 'sports', price: 140_000_000,
    mass: 1420, powerKw: 560, torque: 760, redline: 8500, idle: 1000, gears: [3.1, 2.2, 1.7, 1.36, 1.1, 0.9, 0.75], final: 3.5, drive: 'AWD',
    length: 4.5, width: 2.0, height: 1.15, wheelbase: 2.7, wheelRadius: 0.35, cgHeight: 0.4, maxSteer: 0.5,
    grip: 1.2, brake: 26000, cda: 0.55, tank: 80, economy: 17, cylinders: 10, color: '#d8a12b',
  },
];

export const vehicleById = (id: string) => VEHICLES.find((v) => v.id === id) ?? VEHICLES[0];

export interface Customization {
  paint: string;
  wheelStyle: number; // 0..3
  wheelColor: string;
  tint: number; // 0..0.85
  suspension: number; // -1 lowered .. +1 raised
  plate: string;
  headlight: 'halogen' | 'white' | 'ice';
  interior: string;
  engine: number; // upgrade level 0..3
  brakes: number; // upgrade level 0..3
}

export const UPGRADE_COST = { engine: [0, 180_000, 420_000, 900_000], brakes: [0, 90_000, 220_000, 480_000] };

export function defaultCustomization(spec: VehicleSpec, seed = Math.random()): Customization {
  return {
    paint: spec.color,
    wheelStyle: spec.body === 'sports' ? 2 : 0,
    wheelColor: '#c8ccd2',
    tint: 0.25,
    suspension: 0,
    plate: randomPlate(seed),
    headlight: 'halogen',
    interior: '#2a2724',
    engine: 0,
    brakes: 0,
  };
}

/** Sindh-style registration, e.g. "BKR-482". */
export function randomPlate(seed = Math.random()): string {
  const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  let s = Math.floor(seed * 1e9);
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s);
  const n = 2 + (next() % 2);
  let letters = '';
  for (let i = 0; i < n; i++) letters += L[next() % L.length];
  return `${letters}-${100 + (next() % 900)}`;
}
