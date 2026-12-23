import { defineTranslations } from 'shared';

const translations = defineTranslations({
  items: {},
  translations: {
    pages: {
      server: {
        configEditor: {
          title: 'Config Editor',
          noFileOpen: 'No file open',
          noFileSelected: 'Search for a config file above, or press Browse to look through folders.',
          noFavorites: 'No favorite config files.',
          noFields: 'No editable fields found.',
          unsupported: 'The form could not load this file.',
          dirty: 'Unsaved changes',
        },
      },
    },

    search: {
      placeholder: 'Open a config file',
      hint: 'Type part of a file name, for example config.yml.',
      recent: 'Recently opened',
      searching: 'Searching…',
      noResults: 'No config files match.',
    },

    mode: {
      form: 'Form',
      text: 'Text',
      menu: 'Menu',
      menuPlugin: 'Menu plugin',
      notMenu: 'Config Editor could not identify the menu plugin. Select it under Menu plugin.',
    },

    form: {
      search: 'Search settings',
      noMatches: 'No settings match your search.',
    },

    newMenu: {
      title: 'New menu',
      plugin: 'Plugin',
      folder: 'Folder',
      fileName: 'File name',
    },

    menu: {
      preview: 'Preview',
      settings: 'Menu settings',
      item: 'Item',
      selectItem: 'Click an item in the preview to edit it, or click an empty slot to add one.',
      previewHint: 'Click a slot to edit it. Drag items to move them. Press Delete to remove the selected item.',
      emptySlot: 'Slot {slot} is empty',
      noFreeSlot: 'No free slot available',
      undo: 'Undo (Ctrl+Z)',
      redo: 'Redo (Ctrl+Shift+Z)',
    },

    button: {
      addItem: 'Add item',
      cancel: 'Cancel',
      close: 'Close',
      create: 'Create',
      discard: 'Discard changes',
      editAsText: 'Edit as text',
      browse: 'Browse',
      favorite: 'Favorite',
      newMenu: 'New menu',
      removeItem: 'Remove item',
      save: 'Save',
      reload: 'Reload',
      unfavorite: 'Unfavorite',
    },

    toast: {
      saved: 'Config saved.',
    },

    modal: {
      discardChanges: {
        title: 'Discard unsaved changes?',
        content: 'Your unsaved changes to {file} will be lost.',
      },
    },

    label: {
      allFiles: 'All files',
      array: 'Array',
      favorites: 'Favorites',
      null: 'Null',
      object: 'Object',
      root: 'Root',
    },
  },
});

export const useExtTranslations = translations.useTranslations.bind(translations);
export const getExtTranslations = translations.getTranslations.bind(translations);

export default translations;
