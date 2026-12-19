import { createInput } from './schema';
import { ipc } from '@/ipc/manager';

export const diagnosis = {
  skillPath() {
    return ipc.client.diagnosis.skillPath();
  },
  preview(input: { details: string; source: 'settings' | 'error' | 'accounts' }) {
    return ipc.client.diagnosis.preview({ ...input, details: input.details.slice(0, 65536) });
  },
  create(input: { id: string; keys: string[]; reproduction: string }) {
    return ipc.client.diagnosis.create(createInput.parse(input));
  },
  list() {
    return ipc.client.diagnosis.list();
  },
  open(id: string) {
    return ipc.client.diagnosis.open(id);
  },
  remove(id: string) {
    return ipc.client.diagnosis.remove(id);
  },
  exportZip(id: string) {
    return ipc.client.diagnosis.exportZip(id);
  },
};
