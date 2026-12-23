import type { ExtensionContext } from 'shared';
import { CHAT_SUGGESTION, providePart } from '../sdk/parts.tsx';

const logHelp = {
  id: 'dev.tomaxikz.filetools/log-help',
  label: 'Troubleshoot a server log',
  value: {
    label: 'Troubleshoot a server log',
    prompt:
      'Help me understand a server log. Ask me for the relevant error lines with secrets removed, then explain the likely cause and what to check next.',
  },
};

export function registerLogHelp(ctx: ExtensionContext) {
  providePart(ctx, CHAT_SUGGESTION, logHelp);
}
