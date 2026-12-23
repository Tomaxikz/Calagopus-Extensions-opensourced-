import { getHttpStatus } from '@/api/axios.ts';
import createDirectory from '@/api/server/files/createDirectory.ts';
import loadDirectory, { type DirectoryResponse } from '@/api/server/files/loadDirectory.ts';
import saveFileContent from '@/api/server/files/saveFileContent.ts';
import { fileLabel, parentDirectory } from '../lib/configEditor.ts';

async function openDirectory(serverUuid: string, directory: string): Promise<DirectoryResponse> {
  try {
    return await loadDirectory(serverUuid, directory, 1, 'name_asc');
  } catch (error) {
    if (getHttpStatus(error) !== 404 || directory === '/') {
      throw error;
    }
  }

  const parent = parentDirectory(directory);
  await openDirectory(serverUuid, parent);
  await createDirectory(serverUuid, parent, fileLabel(directory));

  return loadDirectory(serverUuid, directory, 1, 'name_asc');
}

export default async function createMenuFile(serverUuid: string, directory: string, name: string, text: string) {
  let response = await openDirectory(serverUuid, directory);
  const target = name.toLowerCase();
  let requestedPage = 1;
  for (;;) {
    if (!response.isFilesystemWritable) {
      throw new Error('This folder is read-only. Choose a writable folder.');
    }

    const { data, page, perPage, total } = response.entries;
    if (data.some((entry) => entry.name.toLowerCase() === target)) {
      throw new Error('A file or folder with this name already exists. Choose another name.');
    }
    if (page !== requestedPage || perPage <= 0 || (data.length === 0 && total > 0)) {
      throw new Error('The folder listing is incomplete. Reload the folder and try again.');
    }
    if (page * perPage >= total) {
      break;
    }

    requestedPage++;
    response = await loadDirectory(serverUuid, directory, requestedPage, 'name_asc');
  }

  const path = `${directory}/${name}`;
  await saveFileContent(serverUuid, path, text);

  return path;
}
