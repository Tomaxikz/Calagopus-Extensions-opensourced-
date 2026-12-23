import type { ExtensionContext } from 'shared';
import GithubAccountCard from './components/GithubAccountCard.tsx';
import GitModal from './components/GitModal.tsx';
import { CloneMenuItem, GitToolbarButton } from './components/GitToolbar.tsx';

export function registerGit(ctx: ExtensionContext) {
  ctx.extensionRegistry.pages.server.appendComponent(GitModal);
  ctx.extensionRegistry.pages.dashboard.account.accountContainers.appendComponent(GithubAccountCard);

  ctx.extensionRegistry.pages.server.files
    .enterFileToolbar((registry) => registry.appendComponent(GitToolbarButton))
    .enterNewFileContextMenu((registry) => registry.addComponentItemInterceptor(CloneMenuItem));
}
