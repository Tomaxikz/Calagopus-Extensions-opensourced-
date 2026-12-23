import { gt, satisfies, valid, validRange } from 'semver';
import { z } from 'zod';
import { CORE_REPOSITORY } from '../sdk/contract.ts';

export const feedUrl = `https://raw.githubusercontent.com/${CORE_REPOSITORY}/main/releases.json`;

const range = z
  .string()
  .min(1)
  .refine((value) => validRange(value) !== null);

const version = z.string().refine((value) => valid(value) !== null);

const release = z.object({
  version,
  panel: range,
  core: range,
  changelog: z.string().min(1),
  url: z
    .string()
    .url()
    .refine((url) => url.startsWith('https://')),
});
export type Release = z.infer<typeof release>;

export const feedSchema = z.object({ packages: z.record(z.string(), z.array(release)) });

export async function getReleaseFeed(signal: AbortSignal) {
  const response = await fetch(feedUrl, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) {
    throw new Error('Unable to download release feed.');
  }

  return feedSchema.parse(await response.json());
}

export function newestCompatibleRelease(
  releases: Release[] | undefined,
  installed?: string,
  panel?: string,
  core?: string,
) {
  if (!releases?.length || !installed || !panel || !core) {
    return undefined;
  }
  if (!valid(installed) || !valid(panel) || !valid(core)) {
    return undefined;
  }

  let newest: Release | undefined;
  for (const candidate of releases) {
    if (!gt(candidate.version, newest?.version ?? installed)) {
      continue;
    }
    if (!satisfies(panel, candidate.panel) || !satisfies(core, candidate.core)) {
      continue;
    }

    newest = candidate;
  }

  return newest;
}
