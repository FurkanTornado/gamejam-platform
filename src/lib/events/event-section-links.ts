export type EventSectionKey =
  | 'apply'
  | 'participation'
  | 'training'
  | 'payouts'
  | 'team'
  | 'support'
  | 'announcements'
  | 'social'
  | 'jury'
  | 'vote'
  | 'results'
  | 'certificates';

export type EventSectionStatus = 'draft' | 'published' | 'archived';
export type EventSectionRole =
  | 'organizer'
  | 'instructor'
  | 'assistant'
  | 'jury'
  | 'participant'
  | 'applicant';

export type EventSectionLink = {
  key: EventSectionKey;
  href: string;
  label: string;
};

export type EventSectionPolicyInput = {
  slug: string;
  status: EventSectionStatus;
  roles: readonly EventSectionRole[];
  authenticated: boolean;
};

export function getEventSectionLinks({ slug, status, roles, authenticated }: EventSectionPolicyInput): EventSectionLink[] {
  const activeRoles = new Set(roles);
  const canManageDraft = activeRoles.has('organizer');
  const publicEvent = status !== 'draft';
  const availableForRole = publicEvent || canManageDraft;
  const baseHref = `/events/${encodeURIComponent(slug)}`;
  const items: EventSectionLink[] = [];

  if (status === 'published') {
    items.push({ key: 'apply', href: `${baseHref}/apply`, label: 'Başvuru' });
  }
  if (publicEvent) {
    items.push({ key: 'participation', href: `${baseHref}/participation`, label: 'Katılım' });
  }
  if (
    availableForRole &&
    [...activeRoles].some((role) =>
      ['organizer', 'instructor', 'assistant', 'participant'].includes(role),
    )
  ) {
    items.push({ key: 'training', href: `${baseHref}/training`, label: 'Eğitimler' });
  }
  if (
    availableForRole &&
    [...activeRoles].some((role) => ['organizer', 'instructor', 'assistant'].includes(role))
  ) {
    items.push({ key: 'payouts', href: `${baseHref}/payouts`, label: 'Kişisel hakediş' });
  }
  if (availableForRole && activeRoles.has('participant')) {
    items.push({ key: 'team', href: `${baseHref}/team`, label: 'Takımım' });
  }
  if (
    availableForRole &&
    [...activeRoles].some((role) =>
      ['organizer', 'instructor', 'assistant', 'participant'].includes(role),
    )
  ) {
    items.push({ key: 'support', href: `${baseHref}/support`, label: 'Destek' });
  }
  if (publicEvent && activeRoles.size > 0) {
    items.push({ key: 'announcements', href: `${baseHref}/announcements`, label: 'Duyurular' });
  }
  if (publicEvent || canManageDraft) {
    items.push({ key: 'social', href: `${baseHref}/social`, label: 'Sosyal alan' });
  }
  if (publicEvent && activeRoles.has('jury')) {
    items.push({ key: 'jury', href: `${baseHref}/jury`, label: 'Jüri' });
  }
  if (publicEvent) {
    items.push({ key: 'vote', href: `${baseHref}/vote`, label: 'Oylama' });
    items.push({ key: 'results', href: `${baseHref}/results`, label: 'Sonuçlar' });
  }
  if (publicEvent && authenticated) {
    items.push({ key: 'certificates', href: `${baseHref}/certificates`, label: 'Belgelerim' });
  }

  return items;
}

export function getEventSectionNavigation(
  input: EventSectionPolicyInput & { current: EventSectionKey | null },
) {
  const links = getEventSectionLinks(input);
  return {
    links,
    activeKey: input.current && links.some((link) => link.key === input.current) ? input.current : null,
  };
}
