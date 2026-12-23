import { defineTranslations } from 'shared';

const translations = defineTranslations({
  items: {},
  translations: {
    pages: {
      admin: {
        settings: {
          title: 'Subway Surfers Overlay',
          description: 'Turn the gameplay window on or off for everyone on the panel.',
          enabledLabel: 'Enable overlay',
          enabledDescription: 'The overlay is on by default. After changing this setting, select Save.',
          readOnly: 'You need permission to manage extensions to change this setting.',
          loadFailed: 'Could not load the overlay settings. {reason}\nReload the page to try again.',
        },
      },
    },

    button: {
      save: 'Save',
      saving: 'Saving…',
    },

    toast: {
      saved: 'Settings saved.',
      saveFailed: 'Could not save the overlay settings. {reason}\nSelect Save to try again.',
    },

    window: {
      title: 'Subway Surfers',
    },
  },
});

export const useExtTranslations = translations.useTranslations.bind(translations);

export default translations;
