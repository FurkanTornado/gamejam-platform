import { getPublicResultsForEvent } from '@/lib/jury/jury-service';
import { getSocialWall } from '@/lib/social/social-service';
import { ARCHIVE_PAGE_SIZE, listPublicArchivedEvents } from './archive-list-repository';
import {
  findPublicArchiveId,
  getArchiveStats,
  listArchiveGames,
  listArchiveJuryNames,
  listArchiveTeamNames,
  listArchiveTrainingSessions,
} from './archive-repository';

export type ArchiveSearch = { year: number | null; query: string; page: number };
export type ArchiveListResult = {
  events: Awaited<ReturnType<typeof import('@/lib/events/event-service').listArchivedEvents>>;
  years: number[];
  total: number;
  page: number;
  pageCount: number;
};

function trFold(value: string): string {
  return value.trim().slice(0, 120).replace(/\u0000/g, '').toLocaleLowerCase('tr-TR');
}

function readYear(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d{4}$/.test(raw)) return null;
  const year = Number(raw);
  return year >= 1900 && year <= 2200 ? year : null;
}

function readPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d{1,9}$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function parseArchiveSearch(input: Record<string, string | string[] | undefined>): ArchiveSearch {
  const rawQuery = Array.isArray(input.q) ? input.q[0] : input.q;
  return { year: readYear(input.year), query: trFold(rawQuery ?? ''), page: readPage(input.page) };
}

export async function listArchiveEvents(search: ArchiveSearch): Promise<ArchiveListResult> {
  const result = await listPublicArchivedEvents(search);
  const pageCount = Math.max(1, Math.ceil(result.total / ARCHIVE_PAGE_SIZE));
  const page = Math.min(search.page, pageCount);
  return { ...result, page, pageCount };
}

export async function getArchiveDetails(slug: string) {
  const eventId = await findPublicArchiveId(slug.trim());
  if (!eventId) return null;
  const [stats, teams, games, training, publicResults, social] = await Promise.all([
    getArchiveStats(eventId),
    listArchiveTeamNames(eventId),
    listArchiveGames(eventId),
    listArchiveTrainingSessions(eventId),
    getPublicResultsForEvent(slug),
    getSocialWall(null, slug, { page: '1', pageSize: '30' }),
  ]);
  const snapshot = publicResults && publicResults.published ? publicResults.snapshot : null;
  const jury = snapshot ? await listArchiveJuryNames(eventId) : [];
  const photos = [...new Map(
    social.posts.flatMap((post) => post.photos).map((photo) => [photo.url, photo]),
  ).values()].slice(0, 12).map(({ url }) => url);

  return {
    stats,
    teams,
    games,
    training,
    jury,
    photos,
    results: snapshot ? {
      rows: snapshot.results.map((row) => ({
        title: row.title,
        teamName: row.teamName,
        score: row.score,
        rank: row.rank,
        tied: row.tied,
      })),
      awards: snapshot.awards.map((award) => ({
        categoryLabel: award.categoryLabel,
        gameTitle: award.gameTitle,
        teamName: award.teamName,
        kind: award.kind,
      })),
    } : null,
  };
}
