import saveFileContent from '@/api/server/files/saveFileContent.ts';
import readFileText from './readFileText.ts';

export default async function saveEditedText(serverUuid: string, file: string, original: string, edited: string) {
  const current = await readFileText(serverUuid, file);
  if (current === edited) {
    return;
  }
  if (current !== original) {
    throw new Error('The file changed on the server. Copy your edits, then reload the file before saving.');
  }

  await saveFileContent(serverUuid, file, edited);
}
