import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isContentRevision } from '@/lib/concurrency/content-revision';
import {
  DEFAULT_EVENT_SETTINGS,
  DEFAULT_EVENT_THEME,
  type EventCalendarItem,
  type EventCategory,
  type EventDraftInput,
  type EventFaq,
  type EventPerson,
  type EventSettings,
  type EventSponsor,
  type EventStage,
  type EventStatus,
  type EventTheme,
  type EventVisibility,
  type GameJamEvent,
} from '@/lib/events/event';
import {
  copyManagedEvent,
  createManagedEvent,
  findManagedEventBySlug,
  listManagedEvents,
  updateManagedEvent,
} from '@/lib/events/event-management-repository';

type JsonObject = Record<string, unknown>;
const EVENT_ROLES = new Set(['organizer']);
const FONTS = new Set<EventTheme['fontFamily']>(['system', 'serif', 'mono', 'display']);
const LAYOUTS = new Set<EventTheme['homeLayout']>(['hero', 'compact', 'editorial']);

function asObject(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} alanı nesne olmalıdır.`);
  }
  return value as JsonObject;
}

function text(value: unknown, label: string, maximum: number, allowEmpty = true): string {
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${label} metin olmalıdır.`);
  }
  const normalized = value.trim();
  if ((!allowEmpty && !normalized) || normalized.length > maximum) {
    throw new AppError('VALIDATION_ERROR', `${label} boş olamaz ve ${maximum} karakteri aşamaz.`);
  }
  return normalized;
}

function validDate(value: unknown, label: string, optional = false): string | null {
  if ((value === null || value === '') && optional) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} YYYY-AA-GG biçiminde olmalıdır.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir takvim tarihi olmalıdır.`);
  }
  return value;
}

function optionalEmail(value: unknown): string {
  const email = text(value ?? '', 'İletişim e-postası', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('VALIDATION_ERROR', 'İletişim e-postası geçerli olmalıdır.');
  }
  return email;
}

function assetPath(value: unknown, label: string): string {
  const path = text(value ?? '', label, 300);
  if (path && (!path.startsWith('/') || path.startsWith('//') || path.includes('..') || !/^\/[A-Za-z0-9/_\-.]+$/.test(path))) {
    throw new AppError('VALIDATION_ERROR', `${label} yalnızca yerel public yolu olabilir.`);
  }
  return path;
}

function slugify(value: string): string {
  const transliterated = value
    .replace(/[ıİ]/g, 'i')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[şŞ]/g, 's')
    .replace(/[öÖ]/g, 'o')
    .replace(/[çÇ]/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return transliterated.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function parseSlug(value: unknown, name: string, year: number): string {
  const slug = typeof value === 'string' && value.trim()
    ? value.trim()
    : `${slugify(name) || 'etkinlik'}-${year}`;
  if (slug.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik bağlantı adı yalnızca küçük harf, sayı ve kısa çizgi içerebilir.');
  }
  return slug;
}

function boundedArray<T>(
  value: unknown,
  label: string,
  maximum: number,
  parse: (item: unknown, index: number) => T,
): T[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new AppError('VALIDATION_ERROR', `${label} en fazla ${maximum} kayıt içeren bir liste olmalıdır.`);
  }
  return value.map(parse);
}

function parseSettings(value: unknown): EventSettings {
  const input = asObject(value ?? DEFAULT_EVENT_SETTINGS, 'Etkinlik ayarları');
  const visibilityInput = asObject(input.visibility ?? DEFAULT_EVENT_SETTINGS.visibility, 'Görünürlük');
  const bool = (key: keyof EventVisibility) => {
    const current = visibilityInput[key] ?? DEFAULT_EVENT_SETTINGS.visibility[key];
    if (typeof current !== 'boolean') throw new AppError('VALIDATION_ERROR', 'Görünürlük seçenekleri doğru/yanlış olmalıdır.');
    return current;
  };
  const visibility: EventVisibility = {
    public: bool('public'),
    showSponsors: bool('showSponsors'),
    showInstructors: bool('showInstructors'),
    showOrganizers: bool('showOrganizers'),
    showCountdown: bool('showCountdown'),
  };
  const stages = boundedArray<EventStage>(input.stages ?? [], 'Aşamalar', 30, (entry, index) => {
    const item = asObject(entry, `Aşama ${index + 1}`);
    const startDate = validDate(item.startDate, 'Aşama başlangıç tarihi')!;
    const endDate = validDate(item.endDate, 'Aşama bitiş tarihi')!;
    if (startDate > endDate) throw new AppError('VALIDATION_ERROR', 'Aşama bitiş tarihi başlangıçtan önce olamaz.');
    return { name: text(item.name, 'Aşama adı', 120, false), startDate, endDate };
  });
  const categories = boundedArray<EventCategory>(input.categories ?? [], 'Kategoriler', 30, (entry, index) => {
    const item = asObject(entry, `Kategori ${index + 1}`);
    const capacity = Number(item.capacity);
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 100000) {
      throw new AppError('VALIDATION_ERROR', 'Kategori kontenjanı 0 ile 100000 arasında tam sayı olmalıdır.');
    }
    return { name: text(item.name, 'Kategori adı', 120, false), capacity };
  });
  const calendar = boundedArray<EventCalendarItem>(input.calendar ?? [], 'Takvim', 60, (entry, index) => {
    const item = asObject(entry, `Takvim kaydı ${index + 1}`);
    return {
      label: text(item.label, 'Takvim başlığı', 120, false),
      date: validDate(item.date, 'Takvim tarihi')!,
      details: text(item.details ?? '', 'Takvim açıklaması', 1200),
    };
  });
  const parsePerson = (label: string) => (entry: unknown, index: number): EventPerson => {
    const item = asObject(entry, `${label} ${index + 1}`);
    return {
      name: text(item.name, `${label} adı`, 120, false),
      role: text(item.role ?? '', `${label} görevi`, 120),
      bio: text(item.bio ?? '', `${label} açıklaması`, 1200),
    };
  };
  const sponsors = boundedArray<EventSponsor>(input.sponsors ?? [], 'Sponsorlar', 40, (entry, index) => {
    const item = asObject(entry, `Sponsor ${index + 1}`);
    const website = text(item.website ?? '', 'Sponsor bağlantısı', 500);
    if (website && !/^https:\/\//i.test(website)) {
      throw new AppError('VALIDATION_ERROR', 'Sponsor bağlantısı HTTPS olmalıdır.');
    }
    return {
      name: text(item.name, 'Sponsor adı', 120, false),
      logoPath: assetPath(item.logoPath, 'Sponsor logosu'),
      website,
    };
  });
  const faqs = boundedArray<EventFaq>(input.faqs ?? [], 'SSS', 60, (entry, index) => {
    const item = asObject(entry, `SSS ${index + 1}`);
    return {
      question: text(item.question, 'Soru', 300, false),
      answer: text(item.answer, 'Yanıt', 3000, false),
    };
  });

  return {
    stages,
    categories,
    calendar,
    sponsors,
    instructors: boundedArray(input.instructors ?? [], 'Eğitmenler', 60, parsePerson('Eğitmen')),
    organizers: boundedArray(input.organizers ?? [], 'Organizatörler', 60, parsePerson('Organizatör')),
    faqs,
    visibility,
  };
}

function parseTheme(value: unknown): EventTheme {
  const input = asObject(value ?? DEFAULT_EVENT_THEME, 'Tema');
  const color = (key: keyof Pick<EventTheme, 'accentColor' | 'backgroundColor' | 'surfaceColor' | 'textColor'>) => {
    const current = text(input[key] ?? DEFAULT_EVENT_THEME[key], `Tema rengi (${key})`, 7, false);
    if (!/^#[0-9a-fA-F]{6}$/.test(current)) throw new AppError('VALIDATION_ERROR', 'Tema renkleri #RRGGBB biçiminde olmalıdır.');
    return current;
  };
  const fontFamily = input.fontFamily ?? DEFAULT_EVENT_THEME.fontFamily;
  const homeLayout = input.homeLayout ?? DEFAULT_EVENT_THEME.homeLayout;
  if (typeof fontFamily !== 'string' || !FONTS.has(fontFamily as EventTheme['fontFamily'])) {
    throw new AppError('VALIDATION_ERROR', 'Yazı tipi desteklenen seçeneklerden biri olmalıdır.');
  }
  if (typeof homeLayout !== 'string' || !LAYOUTS.has(homeLayout as EventTheme['homeLayout'])) {
    throw new AppError('VALIDATION_ERROR', 'Ana sayfa düzeni desteklenen seçeneklerden biri olmalıdır.');
  }
  return {
    accentColor: color('accentColor'),
    backgroundColor: color('backgroundColor'),
    surfaceColor: color('surfaceColor'),
    textColor: color('textColor'),
    fontFamily: fontFamily as EventTheme['fontFamily'],
    homeLayout: homeLayout as EventTheme['homeLayout'],
    logoPath: assetPath(input.logoPath, 'Logo yolu'),
    coverPath: assetPath(input.coverPath, 'Kapak yolu'),
    backgroundPath: assetPath(input.backgroundPath, 'Arka plan yolu'),
  };
}

function parseDraft(value: unknown): EventDraftInput {
  const input = asObject(value, 'Etkinlik');
  const name = text(input.name, 'Etkinlik adı', 180, false);
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik yılı 1900 ile 9999 arasında olmalıdır.');
  }
  const eventDate = validDate(input.eventDate, 'Etkinlik tarihi')!;
  if (Number(eventDate.slice(0, 4)) !== year) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik yılı, etkinlik tarihinin yılıyla eşleşmelidir.');
  }
  const registrationOpenDate = validDate(input.registrationOpenDate ?? null, 'Başvuru başlangıç tarihi', true);
  const registrationCloseDate = validDate(input.registrationCloseDate ?? null, 'Başvuru bitiş tarihi', true);
  if (registrationOpenDate && registrationCloseDate && registrationOpenDate > registrationCloseDate) {
    throw new AppError('VALIDATION_ERROR', 'Başvuru bitiş tarihi başlangıçtan önce olamaz.');
  }
  return {
    slug: parseSlug(input.slug, name, year),
    name,
    year,
    description: text(input.description, 'Açıklama', 5000, false),
    eventDate,
    location: text(input.location ?? '', 'Konum', 240),
    contactEmail: optionalEmail(input.contactEmail),
    rules: text(input.rules ?? '', 'Kurallar', 10000),
    registrationOpenDate,
    registrationCloseDate,
    settings: parseSettings(input.settings),
    theme: parseTheme(input.theme),
  };
}

function canCreateEvent(principal: AuthenticatedPrincipal): boolean {
  return principal.globalRoles.includes('system_admin') || principal.eventMemberships.some(
    (membership) => membership.status === 'active' && EVENT_ROLES.has(membership.roleCode),
  );
}

function assertTransition(from: EventStatus, to: EventStatus): void {
  const allowed: Record<EventStatus, EventStatus[]> = {
    draft: ['draft', 'published'],
    published: ['published', 'draft', 'archived'],
    archived: ['archived', 'draft'],
  };
  if (!allowed[from].includes(to)) {
    throw new AppError('CONFLICT', `Etkinlik ${from} durumundan ${to} durumuna geçirilemez.`);
  }
}

function mapDatabaseError(error: unknown, fallback: string): AppError {
  const code = (error as { code?: string } | null)?.code;
  if (code === '23505') return new AppError('CONFLICT', 'Bu etkinlik adı/yılı veya bağlantı adı zaten kullanılıyor.');
  if (code === '23514' || code === '22007' || code === '22P02') {
    return new AppError('VALIDATION_ERROR', 'Etkinlik ayarları veritabanı kurallarıyla uyuşmuyor.');
  }
  return toAppError(error, 'EVENTS_UNAVAILABLE', fallback);
}

export async function listOrganizerEvents(principal: AuthenticatedPrincipal): Promise<GameJamEvent[]> {
  try {
    return await listManagedEvents(principal.userId, principal.globalRoles.includes('system_admin'));
  } catch (error) {
    throw mapDatabaseError(error, 'Etkinlik yönetim listesi yüklenemedi.');
  }
}

export async function getOrganizerEvent(
  principal: AuthenticatedPrincipal,
  slug: string,
): Promise<GameJamEvent> {
  await authorizeEventAction(principal, slug, 'event:manage_settings');
  try {
    const event = await findManagedEventBySlug(slug);
    if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
    return event;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw mapDatabaseError(error, 'Etkinlik ayarları yüklenemedi.');
  }
}

export async function createOrganizerEvent(
  principal: AuthenticatedPrincipal,
  payload: unknown,
): Promise<GameJamEvent> {
  if (!canCreateEvent(principal)) {
    throw new AppError('FORBIDDEN', 'Yeni etkinlik oluşturmak için aktif organizatör yetkisi gereklidir.');
  }
  const input = parseDraft(payload);
  try {
    return await createManagedEvent(input, principal.userId, input.settings);
  } catch (error) {
    throw mapDatabaseError(error, 'Etkinlik oluşturulamadı.');
  }
}

export async function updateOrganizerEvent(
  principal: AuthenticatedPrincipal,
  slug: string,
  payload: unknown,
): Promise<GameJamEvent> {
  const { event } = await authorizeEventAction(principal, slug, 'event:manage_settings');
  const input = parseDraft(payload);
  input.slug = event.slug;
  const inputObject = asObject(payload, 'Etkinlik');
  if (!isContentRevision(inputObject.expectedRevision)) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik kaydı için geçerli bir başlangıç bilgisi gereklidir. Sayfayı yenileyip yeniden dene.');
  }
  const statusValue = inputObject.status ?? event.status;
  if (!['draft', 'published', 'archived'].includes(String(statusValue))) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik durumu geçersiz.');
  }
  const status = statusValue as EventStatus;
  assertTransition(event.status as EventStatus, status);
  try {
    return await updateManagedEvent(
      slug,
      input,
      principal.userId,
      status,
      'event:update_settings',
      inputObject.expectedRevision,
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw mapDatabaseError(error, 'Etkinlik ayarları kaydedilemedi.');
  }
}

export async function copyOrganizerEvent(
  principal: AuthenticatedPrincipal,
  slug: string,
  payload: unknown,
): Promise<GameJamEvent> {
  await authorizeEventAction(principal, slug, 'event:manage_settings');
  const input = asObject(payload, 'Kopya etkinlik');
  const name = text(input.name, 'Etkinlik adı', 180, false);
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik yılı 1900 ile 9999 arasında olmalıdır.');
  }
  const eventDate = validDate(input.eventDate, 'Etkinlik tarihi')!;
  if (Number(eventDate.slice(0, 4)) !== year) {
    throw new AppError('VALIDATION_ERROR', 'Etkinlik yılı, etkinlik tarihinin yılıyla eşleşmelidir.');
  }
  const copy = {
    name,
    year,
    eventDate,
    slug: parseSlug(input.slug, name, year),
  };
  try {
    return await copyManagedEvent(slug, copy, principal.userId);
  } catch (error) {
    throw mapDatabaseError(error, 'Etkinlik ayarları kopyalanamadı.');
  }
}
