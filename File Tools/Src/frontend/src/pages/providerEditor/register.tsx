import type { ExtensionContext } from 'shared';
import { join } from 'pathe';
import { cloneElement } from 'react';
import Group from '@/elements/layout/Group.tsx';
import { FILE_EDITOR } from '../../parts/fileTools.ts';
import { CORE } from '../../sdk/contract.ts';
import { declarePartUse } from '../../sdk/parts.tsx';
import { HeaderSwitch } from './components/HeaderSwitch.tsx';
import { ProviderEditor } from './components/ProviderEditor.tsx';
import { registerEditorScope } from './editorScope.tsx';
import { action, forcedOpen } from './providers.ts';

export function registerProviderEditor(ctx: ExtensionContext) {
  const core = ctx.extensions.find((extension) => extension.packageName === CORE);
  const declared = declarePartUse(ctx, FILE_EDITOR, 'dev.tomaxikz.filetools');
  if (declared || (core && 'getCapabilitiesV1' in core && typeof core.getCapabilitiesV1 === 'function')) {
    registerEditorScope(ctx);
    Group.addRenderInterceptor((element, props) =>
      props.wrap === 'nowrap' && props.gap === 'xs' && props.className === 'shrink-0'
        ? cloneElement(element, undefined, <HeaderSwitch key='ft-header-switch' ctx={ctx} />, element.props.children)
        : element,
    );
  }

  ctx.extensionRegistry.pages.server.files
    .addFileOpenableHandler((file, manager) => {
      const choice = forcedOpen(join('/', manager.browsingDirectory, file.name));
      if (!choice) {
        return { openable: false };
      }

      return {
        openable: true,
        handleOpen: ({ handleFileOpen }) => handleFileOpen(file.name, choice.action, choice.params),
      };
    })
    .addFileEditorAction({
      name: action,
      title: (file) => file,
      header: {},
      contentType: 'string',
      content: (props) => <ProviderEditor ctx={ctx} editorProps={props} />,
    });
}
