import { gt, valid } from 'semver';
import { z } from 'zod';
import { CORE_ARCHIVE, CORE_REPOSITORY } from './contract.ts';

const options = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache' } as const;

const stableRelease = z.object({
  tag_name: z.string(),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(
    z.object({
      name: z.string(),
      browser_download_url: z.string(),
      digest: z.string().nullish(),
    }),
  ),
});

export async function latestCore(signal?: AbortSignal) {
  const response = await fetch(`https://api.github.com/repos/${CORE_REPOSITORY}/releases/latest`, {
    ...options,
    signal,
  });
  if (!response.ok) {
    throw new Error(`GitHub release check failed (HTTP ${response.status})`);
  }

  const result = stableRelease.safeParse(await response.json());
  if (!result.success) {
    throw new Error('GitHub returned an invalid stable Core release.');
  }

  const release = result.data;
  const version = valid(release.tag_name);
  const asset = release.assets.find((item) => item.name === CORE_ARCHIVE);
  const tag = encodeURIComponent(release.tag_name);
  const url = `https://github.com/${CORE_REPOSITORY}/releases/download/${tag}/${CORE_ARCHIVE}`;
  if (!version || asset?.browser_download_url !== url || !asset.digest || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
    throw new Error('The latest Core release has no verifiable extension archive.');
  }

  return { version, url, tag, digest: asset.digest };
}

export function newerCore(installed: string | undefined, latest: string | undefined) {
  const installedVersion = valid(installed);
  const latestVersion = valid(latest);
  if (!installedVersion || !latestVersion) {
    return false;
  }

  return gt(latestVersion, installedVersion);
}

async function archiveDigest(bytes: ArrayBuffer) {
  // Plain HTTP panels on a LAN may not have Web Crypto.
  if (!globalThis.crypto?.subtle) {
    const { sha256 } = await import('js-sha256');

    return `sha256:${sha256(bytes)}`;
  }

  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');

  return `sha256:${hex}`;
}

export async function downloadCore(release: Awaited<ReturnType<typeof latestCore>>) {
  let response: Response;

  try {
    response = await fetch(release.url, options);
    if (!response.ok) {
      throw new Error('Asset download failed');
    }
  } catch {
    // GitHub release redirects can block browser CORS. The workflow publishes this exact tagged file.
    response = await fetch(
      `https://raw.githubusercontent.com/${CORE_REPOSITORY}/${release.tag}/Exported/${CORE_ARCHIVE}`,
      options,
    );
  }

  if (!response.ok) {
    throw new Error(`Core archive download failed (HTTP ${response.status})`);
  }

  const bytes = await response.arrayBuffer();
  const digest = await archiveDigest(bytes);
  if (digest !== release.digest) {
    throw new Error('Core archive checksum does not match the GitHub release.');
  }

  return new File([bytes], CORE_ARCHIVE, { type: 'application/zip' });
}
