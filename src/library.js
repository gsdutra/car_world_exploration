// De onde vêm os carros: placeholders, a pasta cars/ (vai junto no deploy) e os
// importados pelo jogador (ficam no IndexedDB do navegador dele).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { specularGlossinessPlugin } from './specgloss.js';
import * as local from './local-cars.js';
import { PLACEHOLDERS, createPlaceholder } from './placeholders.js';

const files = {
  ...import.meta.glob('../cars/*.glb', { eager: true, query: '?url', import: 'default' }),
  ...local.files,
};
const configs = {
  ...import.meta.glob('../cars/*.json', { eager: true, import: 'default' }),
  ...local.configs,
};

const prettyName = (file) => {
  const base = file.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim();
  return base.charAt(0).toUpperCase() + base.slice(1);
};

let loader;
export function initLoader(renderer) {
  loader = new GLTFLoader()
    .setDRACOLoader(new DRACOLoader())
    .setKTX2Loader(new KTX2Loader().detectSupport(renderer))
    .setMeshoptDecoder(MeshoptDecoder)
    .register(specularGlossinessPlugin);
}

function folderCars() {
  return Object.entries(files).map(([path, url]) => {
    const file = path.split('/').pop();
    const { name, credit, link, tuning, ...adjust } = configs[path.replace(/\.glb$/i, '.json')] ?? {};
    return { id: `folder:${file}`, origin: 'folder', file, folder: path.includes('/local/') ? 'cars/local' : 'cars', name: name ?? prettyName(file), url, credit, link, tuning, adjust };
  });
}

export async function listCars() {
  const placeholders = PLACEHOLDERS.map((p) => ({ ...p, origin: 'placeholder', adjust: {} }));
  let imported = [];
  try {
    imported = await store('readonly', (s) => s.getAll());
  } catch (error) {
    console.warn('Carros importados indisponíveis neste navegador:', error);
  }
  const cars = [...folderCars(), ...imported.sort((a, b) => b.added - a.added), ...placeholders];
  for (const car of cars) {
    car.adjust = { ...car.adjust, ...readSaved(adjustKey(car.id)) };
    car.specs = readSaved(specsKey(car.id));
  }
  return cars;
}

/** Carrega o modelo e devolve { source, credit, link }. */
export async function loadSource(car) {
  if (car.kind) return { source: createPlaceholder(car.kind) };
  const gltf = car.blob
    ? await loader.parseAsync(await car.blob.arrayBuffer(), '')
    : await loader.loadAsync(car.url);
  return { source: gltf.scene ?? gltf.scenes[0], credit: car.credit ?? embeddedCredit(gltf.asset), link: car.link ?? safeLink(gltf.asset?.extras?.source) };
}

/** O endereço vem de dentro de um arquivo de terceiros: só aceita https. */
const safeLink = (url) => (/^https:\/\//i.test(url) ? url : undefined);

/** O Sketchfab grava autor e licença dentro do GLB. */
function embeddedCredit(asset) {
  const { author, license, title } = asset?.extras ?? {};
  if (!author) return undefined;
  const clean = (t) => String(t).replace(/\s*\(https?:[^)]*\)/g, '');
  return [title && `"${clean(title)}"`, `por ${clean(author)}`, license && clean(license)].filter(Boolean).join(', ');
}

export async function readCarFile(file) {
  const magic = new TextDecoder().decode(await file.slice(0, 4).arrayBuffer());
  if (magic !== 'glTF') {
    const ext = file.name.split('.').pop().toLowerCase();
    throw new Error(
      ext === 'gltf'
        ? 'Arquivos .gltf dependem de outros arquivos separados. Baixe a versão .glb do mesmo modelo.'
        : `"${file.name}" não é um GLB. Se o modelo for FBX, OBJ ou Blender, abra no Blender e exporte como glTF Binary (.glb).`,
    );
  }
  return {
    id: `imported:${crypto.randomUUID()}`, origin: 'imported', file: file.name, name: prettyName(file.name),
    blob: new Blob([file], { type: 'model/gltf-binary' }), added: Date.now(), adjust: {}, specs: {},
  };
}

export const saveCar = (car) => store('readwrite', (s) => s.put(car));
export async function deleteCar(car) {
  await store('readwrite', (s) => s.delete(car.id));
  localStorage.removeItem(adjustKey(car.id));
  localStorage.removeItem(specsKey(car.id));
}

const adjustKey = (id) => `adjust:${id}`;
const specsKey = (id) => `specs:${id}`;
function readSaved(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {
    return {};
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* navegação privada: vale só nesta visita */ }
}
export const saveAdjust = (id, adjust) => save(adjustKey(id), adjust);
/** specs: só o que o jogador mudou, por exemplo { 'mass': 900, 'engine.gears': 6 }. */
export const saveSpecs = (id, specs) => save(specsKey(id), specs);

let database;
function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('car-game', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('cars', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
async function store(mode, run) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('cars', mode);
    const request = run(tx.objectStore('cars'));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
