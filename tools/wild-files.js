// Lê os pedaços do mapa real direto do disco, para rodar o jogo no Node.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

export const files = (folder) => async (name) => {
  const data = await readFile(new URL(`../public/mapas/${folder}/${name}`, import.meta.url));
  return new Uint8Array(name.endsWith('.bin') ? gunzipSync(data) : data);
};
