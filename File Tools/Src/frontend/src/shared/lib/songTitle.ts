export interface SongGuess {
  title: string;
  artist: string | null;
}

const UPLOAD_WORDS =
  /\b(?:official|video|audio|lyrics?|visuali[sz]er|hq|hd|uhd|4k|\d{3,4}p|m\/?v|music video|color coded|full song|explicit|out now|free download|ncs|release|prod)\b/i;
const BRACKETS = /\s*[([{【「]([^()[\]{}【】「」]*)[)\]}】」]/g;
const YOUTUBE_ID = /^(?=[\w-]*[\d_-]|[\w-]*[a-z][A-Z])[\w-]{11}$/;
const TRAILING_WORDS =
  /\s+(?:official\s+(?:music\s+|lyric\s+)?(?:video|audio|visuali[sz]er)|(?:music|lyric)\s+video|lyrics|hd|hq|4k)\s*$/i;
const SEPARATOR = /\s+[-–—]\s+/;

export function cleanSongTitle(text: string) {
  const first = text.split(/\s+[|｜]\s+/)[0];
  return first
    .replace(BRACKETS, (group, inside: string) =>
      UPLOAD_WORDS.test(inside) || YOUTUBE_ID.test(inside.trim()) ? ' ' : group,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

const stripTrailing = (title: string) => title.replace(TRAILING_WORDS, '').trim() || title;

export function splitSongName(name: string): SongGuess {
  let base = name.trim();
  if (!base.includes(' ')) {
    base = base.replace(/_+/g, ' ').trim();
  }
  base = cleanSongTitle(base);

  const separator = SEPARATOR.exec(base);
  if (separator?.index) {
    const left = base.slice(0, separator.index).trim();
    const right = stripTrailing(base.slice(separator.index + separator[0].length).trim());
    if (/^\d{1,3}$/.test(left)) {
      return { title: right, artist: null };
    }

    return { title: right, artist: left };
  }

  return { title: stripTrailing(base.replace(/^\d{1,3}[.)]\s+/, '')) || name, artist: null };
}

export function cleanArtist(artist: string | null | undefined) {
  const value = artist
    ?.replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s+official$/i, '')
    .trim();
  return value || null;
}

const artistKey = (artist: string) =>
  artist
    .toLowerCase()
    .replace(/vevo|- topic|official/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');

export function sameArtist(a: string, b: string) {
  const left = artistKey(a);
  const right = artistKey(b);
  return !!left && !!right && (left.includes(right) || right.includes(left));
}

export function songForSearch(
  tagTitle: string | null | undefined,
  tagArtist: string | null | undefined,
  fromFileName: SongGuess,
): SongGuess {
  const artist = cleanArtist(tagArtist);
  if (!tagTitle?.trim()) {
    return { title: fromFileName.title, artist: artist ?? fromFileName.artist };
  }

  const parsed = splitSongName(tagTitle);
  if (parsed.artist && (!artist || sameArtist(parsed.artist, artist))) {
    return parsed;
  }

  return { title: stripTrailing(cleanSongTitle(tagTitle)) || tagTitle.trim(), artist: artist ?? fromFileName.artist };
}
