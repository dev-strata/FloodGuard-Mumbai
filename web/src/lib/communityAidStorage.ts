export const COMMUNITY_WARDS = [
  'K/West (Andheri W)',
  'H/West (Bandra W)',
  'F/North (Matunga/Sion)',
  'L Ward (Kurla)',
  'M/East (Govandi/Mankhurd)',
  'G/South (Worli/Prabhadevi)',
] as const;

export const ASSISTANCE_NEEDS = [
  'Evacuation / Water Rescue',
  'Medical / First Aid',
  'Safe Shelter Access',
  'Food / Drinking Water',
  'Senior / Mobility Assistance',
] as const;

export const VOLUNTEER_SKILLS = [
  'Water Rescue / Swimmer',
  'First Aid / Medical',
  'Shelter Management',
  'Food & Supply Logistics',
  'Boat / Vehicle Support',
  'Local Ward Navigation',
] as const;

export const VOLUNTEER_LANGUAGES = ['Marathi', 'Hindi', 'English', 'Gujarati'] as const;
export const VOLUNTEER_AVAILABILITY = [
  'On-Call Now',
  'Available Weekends',
  'Scheduled Shifts',
] as const;

export type AssistanceStatus = 'Logged' | 'Under Operator Review' | 'Volunteer / Relief Coordinated' | 'Safe / Resolved';
export type AidRequest = {
  id: string;
  uuid: string;
  ward: (typeof COMMUNITY_WARDS)[number];
  landmark: string;
  severity: string;
  needs: string[];
  people: number;
  medicalNotes: string;
  callbackNote: string;
  status: AssistanceStatus;
  createdAt: string;
  updatedAt: string;
  syncStatus: 'synced' | 'queued';
  assignedVolunteerId?: string;
  assignedVolunteerName?: string;
};

export type VolunteerVerification = 'Pending Verification' | 'Verified';
export type CommunityVolunteer = {
  id: string;
  uuid: string;
  name: string;
  phone: string;
  ward: (typeof COMMUNITY_WARDS)[number];
  adjacentWards: boolean;
  skills: string[];
  languages: string[];
  availability: (typeof VOLUNTEER_AVAILABILITY)[number];
  verification: VolunteerVerification;
  deployment: 'Available' | 'Deployed';
  registeredAt: string;
  syncStatus: 'synced' | 'queued';
};

export type CommunityActivity = {
  id: string;
  createdAt: string;
  action: string;
  entityId: string;
  notes: string;
};

export type CommunityAidState = {
  requests: AidRequest[];
  volunteers: CommunityVolunteer[];
  activity: CommunityActivity[];
};

const STORAGE_KEY = 'floodguard:community_aid_v1';
const CHANGE_EVENT = 'floodguard:community-aid-change';
const EMPTY_STATE: CommunityAidState = { requests: [], volunteers: [], activity: [] };

export function createCommunityId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `fg-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function loadCommunityAidState(): CommunityAidState {
  if (typeof window === 'undefined') return EMPTY_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const value = JSON.parse(raw) as Partial<CommunityAidState>;
    return {
      requests: Array.isArray(value.requests) ? value.requests : [],
      volunteers: Array.isArray(value.volunteers) ? value.volunteers : [],
      activity: Array.isArray(value.activity) ? value.activity : [],
    };
  } catch (error) {
    console.error('Unable to read the Community Aid workspace from local storage.', error);
    return EMPTY_STATE;
  }
}

export function saveCommunityAidState(state: CommunityAidState): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeToCommunityAid(
  listener: (state: CommunityAidState) => void
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const update = () => listener(loadCommunityAidState());
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) update();
  };
  window.addEventListener(CHANGE_EVENT, update);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, update);
    window.removeEventListener('storage', handleStorage);
  };
}

function logActivity(
  state: CommunityAidState,
  action: string,
  entityId: string,
  notes: string,
  createdAt: string
): CommunityActivity[] {
  return [
    { id: createCommunityId(), createdAt, action, entityId, notes },
    ...state.activity,
  ].slice(0, 100);
}

export function addAidRequest(
  input: Omit<AidRequest, 'id' | 'uuid' | 'status' | 'createdAt' | 'updatedAt' | 'syncStatus'>,
  queued: boolean
): AidRequest {
  const state = loadCommunityAidState();
  const createdAt = new Date().toISOString();
  const uuid = createCommunityId();
  const ticket: AidRequest = {
    ...input,
    id: `FG-MUM-${uuid.replace(/-/g, '').slice(-4).toUpperCase()}`,
    uuid,
    status: 'Logged',
    createdAt,
    updatedAt: createdAt,
    syncStatus: queued ? 'queued' : 'synced',
  };
  const requests = [ticket, ...state.requests];
  const activity = logActivity(
    state,
    queued ? 'Assistance request queued offline' : 'Assistance request logged',
    ticket.id,
    `${ticket.ward} • ${ticket.landmark}`,
    createdAt
  );
  saveCommunityAidState({ ...state, requests, activity });
  return ticket;
}

export function addCommunityVolunteer(
  input: Omit<CommunityVolunteer, 'id' | 'uuid' | 'registeredAt' | 'verification' | 'deployment' | 'syncStatus'>,
  queued: boolean
): CommunityVolunteer {
  const state = loadCommunityAidState();
  const registeredAt = new Date().toISOString();
  const uuid = createCommunityId();
  const volunteer: CommunityVolunteer = {
    ...input,
    id: `VOL-${uuid.replace(/-/g, '').slice(-6).toUpperCase()}`,
    uuid,
    registeredAt,
    verification: 'Pending Verification',
    deployment: 'Available',
    syncStatus: queued ? 'queued' : 'synced',
  };
  saveCommunityAidState({
    ...state,
    volunteers: [volunteer, ...state.volunteers],
    activity: logActivity(
      state,
      queued ? 'Volunteer registration queued offline' : 'Volunteer registered',
      volunteer.id,
      `${volunteer.ward} • Pending Verification`,
      registeredAt
    ),
  });
  return volunteer;
}

export function updateAidRequest(
  requestId: string,
  update: Partial<AidRequest>,
  action: string,
  notes: string
): void {
  const state = loadCommunityAidState();
  const now = new Date().toISOString();
  const requests = state.requests.map((request) =>
    request.id === requestId ? { ...request, ...update, updatedAt: now } : request
  );
  saveCommunityAidState({
    ...state,
    requests,
    activity: logActivity(state, action, requestId, notes, now),
  });
}

export function updateCommunityVolunteer(
  volunteerId: string,
  update: Partial<CommunityVolunteer>,
  action: string,
  notes: string
): void {
  const state = loadCommunityAidState();
  const volunteers = state.volunteers.map((volunteer) =>
    volunteer.id === volunteerId ? { ...volunteer, ...update } : volunteer
  );
  const now = new Date().toISOString();
  saveCommunityAidState({
    ...state,
    volunteers,
    activity: logActivity(state, action, volunteerId, notes, now),
  });
}

export function markCommunityAidQueueSynced(): void {
  const state = loadCommunityAidState();
  const queuedRequests = state.requests.filter((item) => item.syncStatus === 'queued');
  const queuedVolunteers = state.volunteers.filter((item) => item.syncStatus === 'queued');
  if (queuedRequests.length === 0 && queuedVolunteers.length === 0) return;

  const now = new Date().toISOString();
  const requests = state.requests.map((item) =>
    item.syncStatus === 'queued' ? { ...item, syncStatus: 'synced' as const, updatedAt: now } : item
  );
  const volunteers = state.volunteers.map((item) =>
    item.syncStatus === 'queued' ? { ...item, syncStatus: 'synced' as const } : item
  );
  const activity = logActivity(
    state,
    'Offline queue restored',
    queuedRequests[0]?.id ?? queuedVolunteers[0].id,
    `${queuedRequests.length + queuedVolunteers.length} queued submission(s) available to the shared workspace`,
    now
  );
  saveCommunityAidState({ requests, volunteers, activity });
}
