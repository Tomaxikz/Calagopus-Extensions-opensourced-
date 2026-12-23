import getFileContent from '@/api/server/files/getFileContent.ts';

export default async function readFileText(serverUuid: string, file: string): Promise<string> {
  const content = await getFileContent(serverUuid, file);

  return content.text();
}
