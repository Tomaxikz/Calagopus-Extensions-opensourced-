import type { ExtensionContext } from 'shared';
import { CHAT_SUGGESTION, providePart } from '../../sdk/parts';

export function offerOverlayHelp(ctx: ExtensionContext, packageName: string) {
  return providePart(ctx, CHAT_SUGGESTION, {
    id: packageName + '/overlay-help',
    label: 'Hide the gameplay overlay',
    value: {
      label: 'How do I hide the gameplay overlay?',
      prompt:
        'Explain the difference between closing the Subway Surfers window for myself and turning off Enable overlay and selecting Save for everyone as a panel admin.',
    },
  });
}
