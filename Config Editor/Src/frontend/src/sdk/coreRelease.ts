import { gt, valid } from 'semver';

const repository = 'Tomaxikz/Exensions-Core';
const assetName = 'dev_tomaxikz_extensioncore.c7s.zip';
const options = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache' } as const;
type Asset = { name: string; digest: string; browser_download_url: string };

export async function latestCore(signal?: AbortSignal) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/releases/latest', {
    ...options,
    signal,
  });
  if (!response.ok) {
    throw new Error('GitHub release check failed (' + response.status + ').');
  }

  const release = (await response.json()) as {
    tag_name: string;
    draft: boolean;
    prerelease: boolean;
    assets: Asset[];
  };
  const version = valid(release.tag_name);
  const asset = release.assets.find((item) => item.name === assetName);
  const tag = encodeURIComponent(release.tag_name);
  const url = 'https://github.com/' + repository + '/releases/download/' + tag + '/' + assetName;
  if (
    !version ||
    release.draft ||
    release.prerelease ||
    asset?.browser_download_url !== url ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
  ) {
    throw new Error('The latest Core release has no verifiable extension archive.');
  }

  return { version, url, tag, digest: asset.digest };
}

export function newerCore(installed: string, latest: string) {
  return !!valid(installed) && !!valid(latest) && gt(latest, installed);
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
      'https://raw.githubusercontent.com/' + repository + '/' + release.tag + '/Exported/' + assetName,
      options,
    );
  }

  if (!response.ok) {
    throw new Error('Core archive download failed (' + response.status + ').');
  }

  const bytes = await response.arrayBuffer();
  // Web Crypto is unavailable on plain HTTP LAN panel origins.
  const hex = globalThis.crypto?.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('')
    : (await import('js-sha256')).sha256(bytes);
  const digest = 'sha256:' + hex;
  if (digest !== release.digest) {
    throw new Error('Downloaded Core archive differs from the GitHub release asset.');
  }

  return new File([bytes], assetName, { type: 'application/zip' });
}
