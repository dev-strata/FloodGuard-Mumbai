// Shared constants for FloodGuard Mumbai (Web & Mobile)
// Mirrors backend hydrology & vehicle thresholds

export type VehicleType =
  | 'pedestrian'
  | 'two_wheeler'
  | 'sedan'
  | 'suv'
  | 'ambulance'
  | 'fire_truck';

export type SeverityLevel = 'safe' | 'caution' | 'deep' | 'critical';

export interface VehicleProfile {
  id: VehicleType;
  label: string;
  shortLabel: string;
  maxSafeDepthCm: number;
  cautionDepthCm: number;
  averageSpeedKmh: number;
  icon: string;
  description: string;
  isEmergency?: boolean;
}

export const VEHICLE_PROFILES: Record<VehicleType, VehicleProfile> = {
  pedestrian: {
    id: 'pedestrian',
    label: 'On Foot / Pedestrian',
    shortLabel: 'Walk',
    maxSafeDepthCm: 15,
    cautionDepthCm: 8,
    averageSpeedKmh: 4.5,
    icon: 'footprints',
    description: 'Conservative screening assumption (Exposure ceiling 38/100; ~15 cm street clearance proxy)',
  },
  two_wheeler: {
    id: 'two_wheeler',
    label: '2-Wheeler / Scooter',
    shortLabel: '2W',
    maxSafeDepthCm: 15,
    cautionDepthCm: 10,
    averageSpeedKmh: 24,
    icon: 'bike',
    description: 'Conservative screening assumption (Exposure ceiling 42/100; ~15 cm intake proxy)',
  },
  sedan: {
    id: 'sedan',
    label: 'Hatchback / Sedan',
    shortLabel: 'Car',
    maxSafeDepthCm: 20,
    cautionDepthCm: 12,
    averageSpeedKmh: 28,
    icon: 'car',
    description: 'Conservative screening assumption (Exposure ceiling 48/100; ~20 cm sill proxy)',
  },
  suv: {
    id: 'suv',
    label: 'SUV / High-Clearance',
    shortLabel: 'SUV',
    maxSafeDepthCm: 38,
    cautionDepthCm: 22,
    averageSpeedKmh: 30,
    icon: 'truck',
    description: 'Conservative screening assumption (Exposure ceiling 68/100; ~38 cm clearance proxy)',
  },
  ambulance: {
    id: 'ambulance',
    label: 'Emergency Ambulance',
    shortLabel: 'ALS',
    maxSafeDepthCm: 35,
    cautionDepthCm: 20,
    averageSpeedKmh: 38,
    icon: 'ambulance',
    description: 'Conservative ALS transit screening assumption (Exposure ceiling 64/100)',
    isEmergency: true,
  },
  fire_truck: {
    id: 'fire_truck',
    label: 'Heavy Rescue / BEST',
    shortLabel: 'Heavy',
    maxSafeDepthCm: 65,
    cautionDepthCm: 40,
    averageSpeedKmh: 26,
    icon: 'shield-alert',
    description: 'Conservative high-axle screening assumption (Exposure ceiling 84/100)',
    isEmergency: true,
  },
};

export const URBAN_PALETTE = {
  navy: '#102A43',
  teal: '#176B70',
  tealSecondary: '#2B8586',
  amber: '#D69A35',
  coral: '#C65B50',
  mist: '#F3F6F8',
  surface: '#FFFFFF',
  textMain: '#172B3A',
  textSecondary: '#627586',
  border: '#DCE4E9',
  unknown: '#7C8995',
  simulated: '#6D28D9',
  simulatedBg: '#F3E8FF',
} as const;

export const SEVERITY_COLORS: Record<
  SeverityLevel,
  {
    hex: string;
    bg: string;
    text: string;
    lightText: string;
    lightBg: string;
    border: string;
    label: string;
    range: string;
  }
> = {
  safe: {
    hex: '#176B70',
    bg: 'rgba(23, 107, 112, 0.12)',
    text: '#176B70',
    lightText: '#115256',
    lightBg: '#E6F4F4',
    border: 'rgba(23, 107, 112, 0.30)',
    label: 'Low Modelled Risk',
    range: '0–24 / 100',
  },
  caution: {
    hex: '#D69A35',
    bg: 'rgba(214, 154, 53, 0.14)',
    text: '#9A670F',
    lightText: '#85580A',
    lightBg: '#FDF5E6',
    border: 'rgba(214, 154, 53, 0.36)',
    label: 'Moderate Modelled Risk',
    range: '25–49 / 100',
  },
  deep: {
    hex: '#D97706',
    bg: 'rgba(217, 119, 6, 0.14)',
    text: '#B45309',
    lightText: '#92400E',
    lightBg: '#FEF3C7',
    border: 'rgba(217, 119, 6, 0.38)',
    label: 'Elevated Modelled Risk',
    range: '50–74 / 100',
  },
  critical: {
    hex: '#C65B50',
    bg: 'rgba(198, 91, 80, 0.15)',
    text: '#9E382E',
    lightText: '#8A2E25',
    lightBg: '#FCEBE9',
    border: 'rgba(198, 91, 80, 0.40)',
    label: 'High Modelled Risk',
    range: '75–100 / 100',
  },
};

export const MUMBAI_CENTER = {
  lat: 19.0596,
  lng: 72.8656,
  zoom: 11.8,
};

export const MUMBAI_BOUNDS: [[number, number], [number, number]] = [
  [72.75, 18.88],
  [73.02, 19.29],
];

export interface MumbaiLandmark {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
  ward: string;
}

export const MUMBAI_QUICK_ORIGINS: MumbaiLandmark[] = [
  { id: 'csmt', name: 'CSMT Railway Terminus', area: 'Fort / South Mumbai', lat: 18.9398, lng: 72.8355, ward: 'A' },
  { id: 'dadar', name: 'Dadar TT / Hindmata', area: 'Dadar East', lat: 19.0178, lng: 72.8478, ward: 'F/S' },
  { id: 'sion', name: 'Sion Circle / King’s Circle', area: 'Sion / Matunga', lat: 19.0434, lng: 72.8617, ward: 'F/N' },
  { id: 'worli', name: 'Worli Sea Face / Lower Parel', area: 'Worli', lat: 19.0070, lng: 72.8155, ward: 'G/S' },
  { id: 'bandra', name: 'Bandra West / Linking Rd', area: 'Bandra West', lat: 19.0544, lng: 72.8350, ward: 'H/W' },
  { id: 'santacruz', name: 'Milan Subway / Santacruz W', area: 'Santacruz West', lat: 19.0837, lng: 72.8407, ward: 'H/W' },
  { id: 'bkc', name: 'Bandra Kurla Complex', area: 'BKC / Mithi Basin', lat: 19.0653, lng: 72.8682, ward: 'H/E' },
  { id: 'kurla', name: 'Kurla LBS / Bail Bazar', area: 'Kurla West', lat: 19.0726, lng: 72.8794, ward: 'L' },
  { id: 'andheri', name: 'Andheri Subway / Station W', area: 'Andheri West', lat: 19.1197, lng: 72.8464, ward: 'K/W' },
  { id: 'powai', name: 'IIT Bombay / Powai', area: 'Powai', lat: 19.1334, lng: 72.9133, ward: 'S' },
  { id: 'malad', name: 'Malad Subway / SV Road', area: 'Malad West', lat: 19.1860, lng: 72.8484, ward: 'P/N' },
  { id: 'borivali', name: 'Borivali Station / IC Colony', area: 'Borivali', lat: 19.2291, lng: 72.8573, ward: 'R/C' },
];

export const MUMBAI_NEIGHBOURHOODS = MUMBAI_QUICK_ORIGINS;

export const MUMBAI_HOSPITALS_META = [
  { id: 'kem', name: 'KEM Hospital', ward: 'F/S', lat: 19.0016, lng: 72.8415, beds: 2250, traumaLevel: 'Level-1' },
  { id: 'sion', name: 'Sion Hospital (LTMGH)', ward: 'F/N', lat: 19.0365, lng: 72.8602, beds: 1412, traumaLevel: 'Level-1' },
  { id: 'nair', name: 'BYL Nair Hospital', ward: 'E', lat: 18.9742, lng: 72.8226, beds: 1800, traumaLevel: 'Level-1' },
  { id: 'jj', name: 'JJ Hospital', ward: 'B', lat: 18.9632, lng: 72.8336, beds: 1352, traumaLevel: 'Level-1' },
  { id: 'lilavati', name: 'Lilavati Hospital', ward: 'H/W', lat: 19.0510, lng: 72.8291, beds: 323, traumaLevel: 'Tertiary' },
  { id: 'hinduja', name: 'P.D. Hinduja Hospital', ward: 'G/N', lat: 19.0335, lng: 72.8384, beds: 400, traumaLevel: 'Tertiary' },
  { id: 'cooper', name: 'RN Cooper Hospital', ward: 'K/W', lat: 19.1076, lng: 72.8371, beds: 700, traumaLevel: 'Level-2' },
  { id: 'kokilaben', name: 'Kokilaben Ambani Hospital', ward: 'K/W', lat: 19.1313, lng: 72.8250, beds: 750, traumaLevel: 'Level-1' },
  { id: 'nanavati', name: 'Nanavati Max Hospital', ward: 'K/W', lat: 19.0956, lng: 72.8404, beds: 350, traumaLevel: 'Tertiary' },
  { id: 'rajawadi', name: 'Rajawadi Hospital', ward: 'N', lat: 19.0771, lng: 72.9056, beds: 596, traumaLevel: 'Level-2' },
  { id: 'shatabdi', name: 'Shatabdi Hospital', ward: 'R/S', lat: 19.2059, lng: 72.8414, beds: 320, traumaLevel: 'Level-2' },
  { id: 'fortis_mulund', name: 'Fortis Hospital Mulund', ward: 'T', lat: 19.1604, lng: 72.9412, beds: 315, traumaLevel: 'Tertiary' },
] as const;

export const FLOOD_GATE_THRESHOLD_TIDE_M = 4.2; // BMC tidal lock warning threshold (~4.2m+ Arabian Sea tide)
