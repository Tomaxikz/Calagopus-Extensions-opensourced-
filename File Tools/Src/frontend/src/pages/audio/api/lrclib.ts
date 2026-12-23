import { sameArtist } from '../../../shared/lib/songTitle.ts';

export interface LrclibRecord {
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration?: number | null;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export interface LyricsQuery {
  title: string;
  artist?: string | null;
  album?: string | null;
  duration?: number | null;
}

const API = 'https://lrclib.net/api';

function usable(record: LrclibRecord | null | undefined): record is LrclibRecord {
  return !!record && !record.instrumental && !!(record.syncedLyrics?.trim() || record.plainLyrics?.trim());
}

function score(record: LrclibRecord, query: LyricsQuery) {
  let value = record.syncedLyrics?.trim() ? 0 : 50;
  const gap = durationGap(record, query);
  value += gap === null ? 20 : Math.min(40, gap);

  if (query.artist && !sameArtist(record.artistName, query.artist)) {
    value += 15;
  }

  return value;
}

async function request(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit' });
  if (response.status !== 503 && response.status !== 429) {
    return response;
  }

  await new Promise((resolve) => setTimeout(resolve, 900));

  return fetch(url, { signal, credentials: 'omit' });
}

async function search(params: Record<string, string>, query: LyricsQuery, signal?: AbortSignal) {
  const response = await request(`${API}/search?${new URLSearchParams(params)}`, signal);
  if (!response.ok) {
    return null;
  }

  const records = ((await response.json()) as LrclibRecord[]).filter(usable);
  records.sort((a, b) => score(a, query) - score(b, query));

  return records[0] ?? null;
}

function durationGap(record: LrclibRecord, query: LyricsQuery) {
  if (!query.duration || !record.duration) {
    return null;
  }

  return Math.abs(record.duration - query.duration);
}

export async function findLyrics(query: LyricsQuery, signal?: AbortSignal): Promise<LrclibRecord | null> {
  const title = query.title.trim();
  const artist = query.artist?.trim();
  if (!title) {
    return null;
  }

  if (artist) {
    const params = new URLSearchParams({ track_name: title, artist_name: artist });
    if (query.album?.trim()) {
      params.set('album_name', query.album.trim());
    }
    if (query.duration) {
      params.set('duration', String(Math.round(query.duration)));
    }
    const response = await request(`${API}/get?${params}`, signal);
    if (response.ok) {
      const record = (await response.json()) as LrclibRecord;
      if (usable(record) && record.syncedLyrics?.trim()) {
        return record;
      }
    }

    const exact = await search({ track_name: title, artist_name: artist }, query, signal);
    if (exact) {
      return exact;
    }

    const loose = await search({ q: `${artist} ${title}` }, query, signal);
    if (loose && sameArtist(loose.artistName, artist)) {
      return loose;
    }
  }

  const byTitle = await search({ q: title }, query, signal);
  if (!byTitle) {
    return null;
  }

  const gap = durationGap(byTitle, query);
  if (artist && sameArtist(byTitle.artistName, artist)) {
    return byTitle;
  }
  if (gap === null) {
    return artist ? null : byTitle;
  }

  if (artist) {
    return gap <= 3 ? byTitle : null;
  }

  return gap > 15 ? null : byTitle;
}
