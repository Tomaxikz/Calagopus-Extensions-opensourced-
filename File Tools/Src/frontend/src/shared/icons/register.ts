import type { ExtensionContext } from 'shared';
import { faMarkdown } from '@fortawesome/free-brands-svg-icons';
import {
  faCube,
  faFileAudio,
  faFileExcel,
  faFileImage,
  faFileLines,
  faFilePdf,
  faFileVideo,
  faFileWord,
} from '@fortawesome/free-solid-svg-icons';
import {
  isAudioFile,
  isEditableImageFile,
  isLogFile,
  isMarkdownFile,
  isNbtFile,
  isPdfFile,
  isSpreadsheetFile,
  isVideoFile,
  isWordFile,
} from '../lib/formats.ts';
import { featureOn } from '../stores/settings.ts';
import { resolveIcon } from './resolve.ts';

export function registerIcons(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.files.addFileIconHandler((file) => {
    if (!featureOn('icons')) {
      return undefined;
    }

    const icon = resolveIcon(file);
    if (icon) {
      return icon;
    }
    if (isAudioFile(file)) {
      return faFileAudio;
    }
    if (isVideoFile(file)) {
      return faFileVideo;
    }
    if (isEditableImageFile(file)) {
      return faFileImage;
    }
    if (isNbtFile(file)) {
      return faCube;
    }
    if (isSpreadsheetFile(file)) {
      return faFileExcel;
    }
    if (isWordFile(file)) {
      return faFileWord;
    }
    if (isPdfFile(file)) {
      return faFilePdf;
    }
    if (isMarkdownFile(file)) {
      return faMarkdown;
    }
    if (isLogFile(file)) {
      return faFileLines;
    }

    return undefined;
  });
}
