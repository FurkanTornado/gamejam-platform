export type EventStatus = 'draft' | 'published' | 'archived';

export type EventStage = {
  name: string;
  startDate: string;
  endDate: string;
};

export type EventCategory = {
  name: string;
  capacity: number;
};

export type EventCalendarItem = {
  label: string;
  date: string;
  details: string;
};

export type EventPerson = {
  name: string;
  role: string;
  bio: string;
};

export type EventSponsor = {
  name: string;
  logoPath: string;
  website: string;
};

export type EventFaq = {
  question: string;
  answer: string;
};

export type EventVisibility = {
  public: boolean;
  showSponsors: boolean;
  showInstructors: boolean;
  showOrganizers: boolean;
  showCountdown: boolean;
};

export type EventSettings = {
  stages: EventStage[];
  categories: EventCategory[];
  calendar: EventCalendarItem[];
  sponsors: EventSponsor[];
  instructors: EventPerson[];
  organizers: EventPerson[];
  faqs: EventFaq[];
  visibility: EventVisibility;
};

export type EventTheme = {
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  fontFamily: 'system' | 'serif' | 'mono' | 'display';
  homeLayout: 'hero' | 'compact' | 'editorial';
  logoPath: string;
  coverPath: string;
  backgroundPath: string;
};

export type GameJamEvent = {
  id: string;
  slug: string;
  name: string;
  year: number;
  description: string;
  eventDate: string;
  status: EventStatus;
  location: string;
  contactEmail: string;
  rules: string;
  registrationOpenDate: string | null;
  registrationCloseDate: string | null;
  settings: EventSettings;
  theme: EventTheme;
  themeVersion: number;
  revision: string;
};

export type EventDraftInput = {
  slug?: string;
  name: string;
  year: number;
  description: string;
  eventDate: string;
  location: string;
  contactEmail: string;
  rules: string;
  registrationOpenDate: string | null;
  registrationCloseDate: string | null;
  settings: EventSettings;
  theme: EventTheme;
};

export const DEFAULT_EVENT_SETTINGS: EventSettings = {
  stages: [],
  categories: [],
  calendar: [],
  sponsors: [],
  instructors: [],
  organizers: [],
  faqs: [],
  visibility: {
    public: true,
    showSponsors: true,
    showInstructors: true,
    showOrganizers: true,
    showCountdown: true,
  },
};

export const DEFAULT_EVENT_THEME: EventTheme = {
  accentColor: '#3157e8',
  backgroundColor: '#f7f8fa',
  surfaceColor: '#ffffff',
  textColor: '#17202c',
  fontFamily: 'system',
  homeLayout: 'hero',
  logoPath: '',
  coverPath: '',
  backgroundPath: '',
};
