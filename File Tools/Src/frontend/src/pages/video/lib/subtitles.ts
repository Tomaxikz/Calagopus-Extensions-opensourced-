export function srtToVtt(source: string) {
  const body = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .trim();
  return `WEBVTT\n\n${body}\n`;
}

export function toVtt(source: string, extension: string) {
  if (extension === 'vtt' || source.replace(/^\uFEFF/, '').startsWith('WEBVTT')) {
    return source;
  }

  return srtToVtt(source);
}
