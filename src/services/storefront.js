import { storefrontCatalog, storefrontPoints } from '../utils/storefrontCatalog';

async function read(path, signal) {
  const response = await fetch(path, { signal, credentials: 'same-origin' });
  if (!response.ok) throw new Error("Ma'lumotlarni yuklab bo'lmadi");
  return response.json();
}

export const storefrontAPI = {
  async getCatalog(signal) {
    return storefrontCatalog(await read('/api/catalog', signal));
  },
  getSettings(signal) {
    return read('/api/settings/public', signal);
  },
  async getPoints(signal) {
    return storefrontPoints((await read('/api/delivery/points', signal)).points);
  },
  async getRates(signal) {
    return (await read('/api/delivery/rates', signal)).rates;
  }
};
