import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import * as THREE from 'three';
import { initPhysics, createWorld, addMap, measure, Vehicle, STEP, LOW_SPEED } from './physics.js';
import { buildCar, disposeSource, DEFAULT_ADJUST } from './car-model.js';
import { Stage } from './stage.js';
import { HOURS } from './air.js';
import { QUALITY } from './quality.js';
import { createInput } from './input.js';
import { CarAudio } from './audio.js';
import { MouseLook } from './mouse-look.js';
import { MAPS } from './maps/index.js';
import { Wild } from './wild.js';
import { WildView } from './wild-view.js';
import { resolveSpecs } from './specs.js';
import { Minimap } from './minimap.js';
import { StartPicker } from './start-picker.js';
import { SpecPanel } from './spec-panel.js';
import * as library from './library.js';

const $ = (id) => document.getElementById(id);
function saved(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* sem armazenamento */ }
}
let quality = QUALITY[saved('quality')] ?? QUALITY.bonito;
let hour = HOURS[saved('hour')] ?? HOURS.dia;
const stage = new Stage($('view'), quality);
library.initLoader(stage.renderer);
const input = createInput();
const audio = new CarAudio();
const look = new MouseLook($('view'), (active) => {
  document.body.classList.toggle('looking', active);
  $('look-label').textContent = active ? 'soltar o mouse' : 'ou arraste para olhar em volta';
}, () => mode === 'drive');

const minimap = new Minimap($('minimap'), $('minimap').querySelector('canvas'));
function zoomMinimap(near) {
  minimap.setNear(near);
  $('minimap-label').textContent = near ? 'Perto' : 'Mapa inteiro';
  remember('minimap-near', near ? '1' : '');
}
zoomMinimap(Boolean(saved('minimap-near')));
$('minimap').addEventListener('click', (e) => {
  zoomMinimap(!minimap.near);
  e.currentTarget.blur(); // senão o Espaço aciona o botão em vez do freio de mão
});

let cars = [];
let current = null; // carro selecionado na lista
let source = null; // modelo original carregado
let built = null; // modelo pronto para dirigir
let vehicle = null;
let props = []; // objetos soltos do mapa, com os dois últimos estados de cada um
let map = MAPS.find((m) => m.id === saved('last-map')) ?? MAPS[0];
let mode = 'garage';
let request = 0;

// --- Garagem ---------------------------------------------------------------

function renderList() {
  $('car-list').replaceChildren(
    ...cars.map((car) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = car.name;
      button.setAttribute('aria-current', String(car === current));
      button.addEventListener('click', () => select(car));
      const item = document.createElement('li');
      item.append(button);
      return item;
    }),
  );
}

async function select(car, { reframe = true } = {}) {
  const ticket = ++request;
  current = car;
  renderList();
  $('car-name').textContent = car.name;
  $('car-info').textContent = 'Carregando…';
  $('car-credit').textContent = '';
  $('drive').disabled = true;
  try {
    const loaded = await library.loadSource(car);
    if (ticket !== request) return disposeSource(loaded.source);
    const candidate = buildCar(loaded.source, car.adjust);
    const previous = source;
    source = loaded.source;
    place(candidate);
    if (previous) disposeSource(previous);
    showCredit(loaded);
    if (reframe) stage.enterGarage(built.dims);
    remember('last-car', car.id);
    return true;
  } catch (error) {
    if (ticket !== request) return;
    console.error(error);
    if (built) stage.scene.remove(built.group);
    built = null;
    $('car-info').textContent = `Não consegui abrir este modelo. ${error.message}`;
    showAdjust();
    return false;
  }
}

function showCredit({ credit, link }) {
  if (!credit) return;
  const text = document.createElement(link ? 'a' : 'span');
  text.textContent = credit;
  if (link) Object.assign(text, { href: link, target: '_blank', rel: 'noopener noreferrer' });
  $('car-credit').replaceChildren('Modelo: ', text);
}

function place(next) {
  if (built) {
    stage.scene.remove(built.group);
    built.group.traverse((o) => o.geometry?.dispose()); // as peças recortadas para este carro
  }
  built = next;
  stage.scene.add(built.group);
  stage.follow(built.group.position);
  const { length, width, height } = built.dims;
  const meters = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('car-info').textContent = `${meters(length)} m de comprimento, ${meters(width)} m de largura, ${meters(height)} m de altura`;
  $('wheel-note').hidden = Boolean(built.wheels);
  $('drive').disabled = false;
  showAdjust();
}

function showAdjust() {
  $('delete-car').hidden = current.origin !== 'imported';
  if (!built) return;
  $('length').value = built.length;
  $('length-value').textContent = `${built.length.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m`;
  $('lift').value = current.adjust.lift ?? 0;
  $('lift-value').textContent = `${Math.round((current.adjust.lift ?? 0) * 100)} cm`;
  showSpecs();
}

function adjust(change) {
  if (!source) return;
  current.adjust = { ...DEFAULT_ADJUST, ...current.adjust, ...change };
  library.saveAdjust(current.id, current.adjust);
  place(buildCar(source, current.adjust));
}

const currentSpecs = () => resolveSpecs(current.tuning, built.dims, current.specs);

const specPanel = new SpecPanel($('specs'), (key, value) => {
  if (!built) return;
  const { [key]: _, ...others } = current.specs;
  setSpecs(value === undefined ? others : { ...others, [key]: value });
});

function setSpecs(changes) {
  current.specs = changes;
  library.saveSpecs(current.id, changes);
  showSpecs();
}

let measureTimer;
function showSpecs() {
  const specs = currentSpecs();
  specPanel.show(specs, resolveSpecs(current.tuning, built.dims));
  $('reset-specs').hidden = !Object.keys(current.specs).length;
  clearTimeout(measureTimer);
  measureTimer = setTimeout(() => {
    if (!built || mode !== 'garage') return;
    const { zeroTo100, topSpeed, braking } = measure(built.dims, built.wheelSpecs, currentSpecs());
    $('zero-to-100').textContent = zeroTo100 === null ? 'não chega' : `${zeroTo100.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
    $('top-speed').textContent = `${Math.round(topSpeed)} km/h`;
    $('braking').textContent = `${Math.round(braking)} m`;
  }, 120);
}

async function importFiles(fileList) {
  const list = [...fileList];
  if (!list.length || mode !== 'garage') return;
  for (const file of list) {
    try {
      say(`Importando ${file.name}…`);
      const car = await library.readCarFile(file);
      cars.unshift(car);
      if (!(await select(car))) {
        const reason = $('car-info').textContent;
        cars = cars.filter((c) => c !== car);
        await select(cars[0]);
        say(reason);
        continue;
      }
      try {
        await library.saveCar(car);
        say(`${car.name} importado e salvo neste navegador.`);
      } catch {
        say(`${car.name} importado, mas sem espaço para salvar. Ele some quando você fechar a página.`);
      }
    } catch (error) {
      say(error.message);
    }
  }
}

let sayTimer;
function say(text) {
  $('message').textContent = text;
  $('message').hidden = false;
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => ($('message').hidden = true), 7000);
}

$('file').addEventListener('change', (e) => {
  importFiles(e.target.files);
  e.target.value = '';
});
$('import').addEventListener('click', () => $('file').click());
$('drive').addEventListener('click', drive);
$('back').addEventListener('click', garage);
const showMute = () => ($('mute-label').textContent = audio.muted ? 'Ligar som' : 'Desligar som');
const toggleMute = () => {
  audio.toggleMute();
  showMute();
  $('mute').blur(); // senão o Espaço do freio de mão aciona o botão
};
$('mute').addEventListener('click', toggleMute);
showMute();

const TRACTIONS = { rwd: 'traseira', fwd: 'dianteira', awd: '4x4', low: '4x4 reduzida' };
function showTraction() {
  $('traction-label').textContent = TRACTIONS[vehicle.low ? 'low' : vehicle.tuning.drive];
  $('lock-label').textContent = vehicle.locked ? 'ligado' : 'desligado';
  $('lock').setAttribute('aria-pressed', String(vehicle.locked));
}
/**
 * Troca a tração com o carro andando. Dianteira, traseira ou 4x4 é a mesma especificação do painel, então
 * fica salva no carro. A reduzida e o bloqueio valem só para esta saída.
 */
function nextTraction() {
  const order = Object.keys(TRACTIONS);
  const now = vehicle.low ? 'low' : vehicle.tuning.drive;
  let next = order[(order.indexOf(now) + 1) % order.length];
  if (next === 'low' && Math.abs(vehicle.speed) > LOW_SPEED) {
    next = order[0];
    say('A reduzida só engata abaixo de 40 km/h.');
  }
  vehicle.low = next === 'low';
  vehicle.tuning.drive = vehicle.low ? 'awd' : next;
  const { drive: _, ...others } = current.specs;
  const original = resolveSpecs(current.tuning, built.dims).drive;
  setSpecs(vehicle.tuning.drive === original ? others : { ...others, drive: vehicle.tuning.drive });
  showTraction();
  stuckFor = 0;
  warned = 0;
  $('traction').blur(); // senão o Espaço do freio de mão aciona o botão
}
function toggleLock() {
  vehicle.locked = !vehicle.locked;
  stuckFor = 0;
  warned = 0;
  showTraction();
  $('lock').blur();
}

/** Gruda o carro em qualquer superfície (glue.js). Desligar no meio da parede faz ele cair. */
function setGlue(on) {
  vehicle.glue.on = on;
  $('glue').setAttribute('aria-pressed', String(on));
  $('glue-label').textContent = on ? 'ligado' : 'desligado';
  $('glue').blur(); // senão o Espaço do freio de mão aciona o botão
}
$('glue').addEventListener('click', () => setGlue(!vehicle.glue.on));

/** Atolou: rodas girando e o carro parado. Avisa uma vez, com o que dá para tentar. */
let stuckFor = 0;
let warned = 0; // 1: já deu uma dica, 2: já avisou que a barriga encostou
function watchStuck(dt) {
  const spinning = vehicle.contacts.some((c) => c && c.soft > 0.3 && c.slip > 1.5);
  const stuck = vehicle.throttle && spinning && Math.abs(vehicle.speed) < 0.6;
  stuckFor = stuck ? stuckFor + dt : 0;
  if (Math.abs(vehicle.speed) > 4) warned = 0;
  // No 4x2 só avisa se a barriga encostou. No 4x4 o carro leva uns segundos para sair do buraco, então espera mais.
  const awd = vehicle.tuning.drive === 'awd';
  const level = vehicle.bellied ? 2 : awd ? 1 : 0;
  if (warned >= level || stuckFor < (awd ? 3.5 : 1.2)) return;
  warned = level;
  if (vehicle.bellied) say('Cavou demais: o carro encostou a barriga no chão. Aperte R para sair.');
  else if (!vehicle.low || !vehicle.locked) say('Ainda preso. Tente a reduzida (T) e o bloqueio (B).');
  else say('Vá para trás e para a frente para pegar embalo, ou aperte R para sair.');
}
$('lock').addEventListener('click', toggleLock);
$('traction').addEventListener('click', nextTraction);
$('turn').addEventListener('click', () => adjust({ yaw: ((current.adjust.yaw ?? 0) + 1) % 4 }));
$('tilt').addEventListener('click', () => adjust({ pitch: ((current.adjust.pitch ?? 0) + 1) % 4 }));
$('length').addEventListener('input', (e) => adjust({ length: Number(e.target.value) }));
$('lift').addEventListener('input', (e) => adjust({ lift: Number(e.target.value) }));
$('reset-adjust').addEventListener('click', () => adjust(DEFAULT_ADJUST));
$('reset-specs').addEventListener('click', () => built && setSpecs({}));
const tidy = (specs) => JSON.parse(JSON.stringify(specs, (_, v) => (typeof v === 'number' ? Number(v.toFixed(3)) : v)));
$('copy-adjust').addEventListener('click', async () => {
  const text = JSON.stringify({ name: current.name, credit: current.credit, link: current.link, ...DEFAULT_ADJUST, ...current.adjust, tuning: tidy(currentSpecs()) }, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    say(`Ajuste copiado. Salve em ${current.folder ?? 'cars'}/${current.file.replace(/\.glb$/i, '.json')} para valer para todo mundo.`);
  } catch {
    say('O navegador bloqueou a cópia.');
  }
});
$('delete-car').addEventListener('click', async () => {
  if (!confirm(`Remover ${current.name} deste navegador?`)) return;
  await library.deleteCar(current);
  cars = cars.filter((c) => c !== current);
  select(cars[0]);
});

// --- Horário (só nos mapas reais) ------------------------------------------

function showHour() {
  $('time').value = Object.keys(HOURS).find((id) => HOURS[id] === hour);
  $('hour-label').textContent = hour.name;
}

let turning = false;
async function nextHour() {
  $('hour').blur(); // senão o Espaço do freio de mão aciona o botão
  if (!stage.wild || turning) return;
  turning = true;
  const all = Object.keys(HOURS);
  const id = all[(all.findIndex((k) => HOURS[k] === hour) + 1) % all.length];
  try {
    await stage.setHour(HOURS[id]);
    hour = HOURS[id];
    remember('hour', id);
    showHour();
  } catch (error) {
    console.error(error);
    say('Não deu para baixar o céu. Confira a internet e tente de novo.');
  } finally {
    turning = false;
  }
}

$('time').append(...Object.entries(HOURS).map(([id, { name }]) => new Option(name, id)));
$('time').addEventListener('change', (e) => {
  hour = HOURS[e.target.value];
  remember('hour', e.target.value);
  showHour();
});
$('hour').addEventListener('click', nextHour);
showHour();

$('quality').append(...Object.entries(QUALITY).map(([id, q]) => new Option(q.name, id, false, q === quality)));
$('quality').addEventListener('change', (e) => {
  quality = QUALITY[e.target.value];
  remember('quality', e.target.value);
  stage.setQuality(quality);
});
$('map').append(...MAPS.map(({ id, name }) => new Option(name, id, false, id === map.id)));
$('map').addEventListener('change', (e) => {
  map = MAPS.find((m) => m.id === e.target.value);
  remember('last-map', map.id);
  stage.setMap(map);
  showMapCredit();
});
stage.setMap(map);
showMapCredit();

let dragDepth = 0;
const dragging = (on) => document.body.classList.toggle('dragging', on && mode === 'garage');
addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; dragging(true); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dragging(false); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragging(false);
  importFiles(e.dataTransfer.files);
});

// --- Direção ---------------------------------------------------------------

function showMapCredit() {
  $('map-credit').hidden = !map.wild;
  for (const o of document.querySelectorAll('[data-hour]')) o.hidden = !map.wild;
  if (!map.wild) return;
  const parts = () => map.wild.credits.flatMap(([name, href, license], k) => {
    const link = Object.assign(document.createElement('a'), { textContent: name, href, target: '_blank', rel: 'noopener' });
    return [k ? ', ' : 'Mapa: ', link, license ? ` (${license})` : ''];
  });
  $('map-credit').replaceChildren(...parts());
  $('picker-credit').replaceChildren(...parts());
}

/** Baixa e abre um arquivo do mapa real. */
const readFrom = (url) => async (name) => {
  const response = await fetch(url + name);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  if (!name.endsWith('.bin')) return new Uint8Array(await response.arrayBuffer());
  return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};

const picker = new StartPicker($('picker'));
/** Mostra o mapa para a pessoa escolher onde começa. A última escolha de cada mapa já vem marcada. */
async function pickStart(map) {
  const url = import.meta.env.BASE_URL + map.wild.url;
  const key = `start-${map.id}`;
  let last = null;
  try { last = JSON.parse(saved(key)); } catch { /* guardado por outra versão */ }
  if (![last?.x, last?.z, last?.yaw].every(Number.isFinite)) last = null;
  const start = await picker.open({ url, read: readFrom(url), places: map.wild.places, last });
  if (start) remember(key, JSON.stringify(start));
  return start;
}

let opening = false;
async function openWild(map, start) {
  const url = import.meta.env.BASE_URL + map.wild.url;
  const wild = await Wild.open(readFrom(url), start);
  const view = await WildView.open(wild, url, stage.renderer, quality, hour);
  // Espera o que está em volta da largada; o resto chega enquanto o carro anda.
  await wild.prepare(0, 0, 600);
  return { wild, view };
}

async function drive() {
  if (!built || opening || mode === 'drive') return;
  let real = null;
  if (map.wild) {
    opening = $('map').disabled = true;
    try {
      const start = await pickStart(map);
      if (!start) return;
      $('drive').textContent = 'Carregando o mapa…';
      real = await openWild(map, start);
    } catch (error) {
      console.error(error);
      return say('Não deu para baixar o mapa. Confira a internet e tente de novo.');
    } finally {
      opening = $('map').disabled = false;
      $('drive').textContent = 'Dirigir';
    }
  }
  if (real && !built) return real.view.dispose(); // trocou de carro no meio do carregamento
  if (real) stage.setWild(real.view);
  document.body.toggleAttribute('data-wild', Boolean(real));
  $('hour').hidden = $('altitude-line').hidden = !real;
  mode = 'drive';
  document.body.dataset.mode = mode;
  minimap.show(real ? real.view.overview : stage.overview());
  document.activeElement?.blur();
  input.clear();
  const world = createWorld(real?.wild);
  const bodies = addMap(world, map);
  vehicle = new Vehicle(world, built.dims, built.wheelSpecs, currentSpecs());
  for (let i = 0; i < 1 / STEP; i++) vehicle.step(input.read()); // assenta a suspensão
  props = bodies.map((body, i) => ({ body, object: stage.map.props[i], before: state(body), after: state(body) }));
  snapshot(before);
  snapshot(after);
  syncCar(1);
  if (real) for (let i = 0; i < 40; i++) real.view.update(built.group.position, 4);
  stage.enterDrive(built.dims, built.group);
  audio.start(vehicle.tuning.engine, vehicle.topSpeed);
  showTraction();
  setGlue(false);
  stuckFor = 0;
  warned = 0;
}

function garage() {
  if (mode === 'garage') return;
  mode = 'garage';
  document.body.dataset.mode = mode;
  audio.stop();
  look.release();
  look.reset();
  vehicle.dispose();
  vehicle = null;
  props = [];
  if (stage.wild) stage.setWild(null);
  stage.map.resetProps();
  stage.map.resetSoils();
  stage.spray.clear();
  place(buildCar(source, current.adjust));
  stage.enterGarage(built.dims);
}

addEventListener('keydown', (e) => {
  if (mode === 'drive') {
    if (e.code === 'Escape') {
      if (look.active) look.release();
      else if (!look.justReleased) garage();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat && !e.metaKey && !e.ctrlKey) look.toggle();
    if (e.code === 'KeyM' && !e.repeat) toggleMute();
    if (e.code === 'KeyT' && !e.repeat && !e.metaKey && !e.ctrlKey) nextTraction();
    if (e.code === 'KeyH' && !e.repeat && !e.metaKey && !e.ctrlKey) nextHour();
    if (e.code === 'KeyN' && !e.repeat && !e.metaKey && !e.ctrlKey) zoomMinimap(!minimap.near);
    if (e.code === 'KeyG' && !e.repeat && !e.metaKey && !e.ctrlKey) setGlue(!vehicle.glue.on);
    if (e.code === 'KeyB' && !e.repeat && !e.metaKey && !e.ctrlKey) toggleLock();
    if (e.code === 'KeyR' && !e.repeat) {
      vehicle.recover();
      snapshot(before);
      snapshot(after);
      syncCar(1);
      stage.snapChase(built.group);
    }
  } else if (e.code === 'Enter' && e.target === document.body) drive();
});

// Dois últimos estados da física, para desenhar o meio-termo e não tremer em telas de 60/120/144 Hz.
const before = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
const after = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
const snapshot = (s, body = vehicle.body) => { s.p.copy(body.translation()); s.q.copy(body.rotation()); };
function state(body) {
  const s = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  snapshot(s, body);
  return s;
}

function syncProps(alpha) {
  for (const { object, before, after } of props) {
    object.position.lerpVectors(before.p, after.p, alpha);
    object.quaternion.slerpQuaternions(before.q, after.q, alpha);
  }
}

function syncCar(alpha) {
  built.group.position.lerpVectors(before.p, after.p, alpha);
  built.group.quaternion.slerpQuaternions(before.q, after.q, alpha);
  built.wheels?.forEach((wheel, i) => {
    wheel.position.y = vehicle.wheelY(i);
    wheel.rotation.y = i < 2 ? vehicle.steer : 0;
    wheel.children[0].rotation.x = vehicle.spin[i];
  });
}

let last = performance.now();
let debt = 0;
let shownSpeed = null;
let shownAltitude = null;
let [frames, framesFrom] = [0, last];
/** Quadros por segundo de verdade: conta quantos foram desenhados em cada meio segundo. */
function countFrame(now) {
  frames++;
  if (now - framesFrom < 500) return;
  $('fps').textContent = Math.round((frames * 1000) / (now - framesFrom));
  [frames, framesFrom] = [0, now];
}
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  // No mapa real, espera se o pedaço à frente ainda não chegou.
  const waiting = mode === 'drive' && stage.wild && !stage.wild.wild.ready(built.group.position.x, built.group.position.z, 90);
  if (waiting) stage.wild.wild.prepare(built.group.position.x, built.group.position.z, 90).catch(() => {});
  if (mode === 'drive') {
    if (!waiting) debt += dt;
    while (debt >= STEP) {
      before.p.copy(after.p);
      before.q.copy(after.q);
      vehicle.step(input.read());
      snapshot(after);
      for (const prop of props) {
        prop.before.p.copy(prop.after.p);
        prop.before.q.copy(prop.after.q);
        if (!prop.body.isSleeping()) snapshot(prop.after, prop.body);
      }
      debt -= STEP;
    }
    syncCar(debt / STEP);
    syncProps(debt / STEP);
    if (stage.wild) {
      stage.wild.update(built.group.position);
      stage.wild.updateSoil(vehicle.world.wild.soil);
    } else stage.map.updateSoils(vehicle.world.soils);
    stage.spray.update(dt, vehicle, stage.wild?.wild);
    watchStuck(dt);
    stage.follow(built.group.position);
    look.update(dt);
    stage.updateChase(built.group, vehicle, dt, look);
    audio.update(dt, {
      speed: vehicle.speed, engineSpeed: vehicle.engineSpeed, throttle: vehicle.throttle, skid: vehicle.skid, churn: vehicle.churn, grounded: vehicle.grounded,
      clutch: input.read().handbrake && Math.abs(vehicle.speed) < 1,
    });
    minimap.update(built.group.position.x, built.group.position.z, vehicle.yaw);
    const speed = Math.round(Math.abs(vehicle.speed) * 3.6);
    if (speed !== shownSpeed) $('speed').textContent = shownSpeed = speed;
    $('reverse').hidden = vehicle.speed > -0.6;
    if (stage.wild) {
      const altitude = Math.round(built.group.position.y + stage.wild.wild.level);
      if (altitude !== shownAltitude) $('altitude').textContent = (shownAltitude = altitude).toLocaleString('pt-BR');
    }
    countFrame(now);
  }
  stage.render();
}

if (import.meta.env.DEV) window.game = { get vehicle() { return vehicle; }, get built() { return built; }, get cars() { return cars; }, stage, audio, look };

await initPhysics();
cars = await library.listCars();
const lastCar = saved('last-car');
const ok = await select(cars.find((c) => c.id === lastCar) ?? cars[0]);
// O último carro usado pode ter sumido ou estar com defeito: abre o próximo que funcionar.
for (const car of ok ? [] : cars.filter((c) => c !== current)) if (await select(car)) break;
stage.renderer.setAnimationLoop(frame);
