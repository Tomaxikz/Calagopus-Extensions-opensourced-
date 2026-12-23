import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { httpErrorToHuman } from '@/api/axios.ts';
import { useToast } from '@/providers/ToastProvider.tsx';
import type { ConnState, SymlinkMode } from '../types/importer.ts';
import { api, keys, type Profile } from '../api/importer.ts';
import { applyConnPatch, connFromProfile, emptyConn, toConnection } from '../lib/connection.ts';
import { normalizePath } from '../lib/paths.ts';

interface FormState {
  conn: ConnState;
  name: string;
  editing: string | null;
  sourcePath: string;
  destinationPath: string;
  selected: string[];
  wipe: boolean;
  startAfter: boolean;
  symlinkMode: SymlinkMode;
  verification: 'size' | 'checksum';
}

const initialForm = (): FormState => ({
  conn: emptyConn(),
  name: '',
  editing: null,
  sourcePath: '/',
  destinationPath: '/',
  selected: [],
  wipe: false,
  startAfter: false,
  symlinkMode: 'follow',
  verification: 'size',
});

const FTP_IMPORT_OPTIONS = { symlinkMode: 'skip', verification: 'size', wipe: false } as const;

export function useImportForm(server: string) {
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(initialForm);

  const profilesKey = [...keys(server), 'profiles'];
  const profiles = useQuery({
    queryKey: profilesKey,
    queryFn: ({ signal }) => api.profiles(server, signal),
    retry: false,
  });

  const resetForm = () => setForm(initialForm());
  const patch = (partial: Partial<FormState>) => setForm((current) => ({ ...current, ...partial }));

  const patchConnection = (partial: Partial<ConnState>) =>
    setForm((current) => {
      const conn = applyConnPatch(current.conn, partial);

      return { ...current, conn, ...(conn.protocol === 'ftp' && FTP_IMPORT_OPTIONS) };
    });

  const selectProfile = (profile: Profile) => {
    setForm((current) => ({
      ...current,
      conn: connFromProfile(profile),
      name: profile.name,
      editing: profile.uuid,
      sourcePath: profile.source_path,
      destinationPath: profile.destination_path,
      selected: [],
      wipe: false,
      ...(profile.protocol === 'ftp' && FTP_IMPORT_OPTIONS),
    }));
  };

  const saveProfile = useMutation({
    mutationFn: ({ asNew, name }: { asNew: boolean; name: string }) => {
      const body = {
        name: name.trim(),
        connection: toConnection(form.conn),
        source_path: normalizePath(form.sourcePath),
        destination_path: normalizePath(form.destinationPath),
      };

      if (form.editing && !asNew) {
        return api.updateProfile(server, form.editing, body);
      }

      return api.createProfile(server, body);
    },

    onSuccess: async (saved) => {
      setForm((current) => ({
        ...current,
        editing: saved.uuid,
        name: saved.name,
        conn: connFromProfile(saved),
      }));
      addToast('Profile saved', 'success');
      await queryClient.invalidateQueries({ queryKey: profilesKey });
    },

    onError: (error) => addToast(httpErrorToHuman(error), 'error'),
  });

  const removeProfile = async (profile: Profile) => {
    await api.deleteProfile(server, profile.uuid);
    addToast('Profile deleted', 'success');
    setForm((current) => {
      if (current.editing !== profile.uuid) {
        return current;
      }

      return {
        ...current,
        editing: null,
        conn: applyConnPatch(current.conn, { profile: null }),
      };
    });

    await queryClient.invalidateQueries({ queryKey: profilesKey });
  };

  return { form, resetForm, patch, patchConnection, profiles, selectProfile, saveProfile, removeProfile };
}
