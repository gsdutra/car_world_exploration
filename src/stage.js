// Renderização: chão quadriculado, mapa, luz, sombras e as duas câmeras (garagem e perseguição).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAir, setHour } from './air.js';
import { MapView, shadedMaterial } from './map-view.js';
import { Spray } from './spray.js';

const PAPER = 0xf4f6f8;
const TILE = 10; // metros por repetição da textura: linhas finas a cada 1 m, grossas a cada 10 m
const GROUND = 1600;
const STUDIO_SUN = new THREE.Vector3(6, 14, 4).normalize(); // de onde vem a luz fora do mapa real
const SUN_DISTANCE = 70;
// Metade do lado da área com sombra em volta do carro, em metros. Na garagem, menor e mais nítida.
const GARAGE_SHADOW = 8;
const DRIVE_SHADOW = 24;
const FAR_SHADOW = 190; // no mapa real, até onde relevo e árvores fazem sombra
const FAR_SHADOW_STEP = 32; // refaz essa sombra a cada tantos metros andados
const UP = new THREE.Vector3(0, 1, 0);
// Se o computador não dá conta do mapa real, a imagem perde um pouco de nitidez até ficar fluida.
const SLOW = 18; // ms por quadro; a 60 quadros por segundo são 16,7
const SHARPNESS = [1, 0.85, 0.72];

function sun(intensity, bias, normalBias) {
  const light = new THREE.DirectionalLight(0xffffff, intensity);
  light.castShadow = true;
  // Raio pequeno: o filtro do Three usa 5 amostras com ruído, e um raio maior deixa a borda granulada.
  Object.assign(light.shadow, { bias, normalBias, radius: 2 });
  return light;
}

export class Stage {
  /** quality: ver quality.js. */
  constructor(canvas, quality) {
    // Sem transparência na tela: a borda das folhas sai meio transparente, e o branco da página vazaria por ela.
    const context = canvas.getContext('webgl2', { alpha: false, antialias: true });
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PAPER);
    this.scene.fog = new THREE.Fog(PAPER, 60, 420);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.studio = this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();

    // Dois sóis na mesma direção. O primeiro ilumina e faz a sombra de tudo em volta do carro.
    // O segundo guarda a sombra das peças fixas do mapa inteiro, calculada uma vez por mapa; quase não
    // tem intensidade, e o chão e as pistas (shadedMaterial, em map-view.js) multiplicam as duas sombras.
    // A ordem importa: shadedMaterial usa o índice 1 para a sombra do mapa.
    this.sun = sun(2.2, -0.00015, 0.02);
    Object.assign(this.sun.shadow.camera, { near: 1, far: SUN_DISTANCE * 2 });
    this.mapSun = sun(0.001, -0.0005, 0.12);
    this.mapSun.shadow.autoUpdate = false;
    this.scene.add(this.sun, this.sun.target, this.mapSun, this.mapSun.target);
    this.#setSun(STUDIO_SUN);
    this.setQuality(quality);
    this.#shadowArea(GARAGE_SHADOW);

    this.ground = this.#createGround();
    this.scene.add(this.ground);
    this.spray = new Spray(this.scene);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.2, 1200);
    this.camera.position.set(5.2, 2.1, 5.6);
    this.orbit = new OrbitControls(this.camera, canvas);
    Object.assign(this.orbit, {
      enableDamping: true, enablePan: false, autoRotate: !matchMedia('(prefers-reduced-motion: reduce)').matches, autoRotateSpeed: 0.7,
      minDistance: 3, maxDistance: 16, maxPolarAngle: Math.PI / 2 - 0.04,
    });
    this.look = new THREE.Vector3();
    this.up = UP.clone(); // "para cima" da câmera: acompanha o carro nos loops
    this.forward = new THREE.Vector3(0, 0, 1);
    this.follow(new THREE.Vector3());
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  #setSun(direction, color = 0xffffff, intensity = 2.2) {
    this.sunFrom = direction;
    this.sun.color.set(color);
    this.sun.intensity = intensity;
    // Os mesmos eixos que a câmera de sombra usa.
    this.fromSun = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(direction, new THREE.Vector3(), UP));
    this.toSun = this.fromSun.clone().invert();
  }

  /** Nitidez e sombra valem na hora; as texturas do mapa real, na próxima entrada. */
  setQuality(quality) {
    this.quality = quality;
    this.wildSharpness = 0;
    this.#setSharpness(0);
    for (const { shadow } of [this.sun, this.mapSun]) {
      shadow.mapSize.setScalar(quality.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.bakeShadow = Boolean(this.map);
    if (this.camera) this.resize();
  }

  #setSharpness(level) {
    this.sharpness = level;
    this.pace = [];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality.pixels) * SHARPNESS[level]);
  }

  /**
   * Olha o ritmo dos últimos quadros. Só abaixa, e de uma vez: cada troca trava a imagem por um instante.
   * O nível achado vale até mudar os gráficos ou recarregar a página.
   */
  #keepPace() {
    const now = performance.now();
    const took = now - this.lastRender;
    this.lastRender = now;
    if (!(took < 200)) return; // aba parada ou carregando
    this.pace.push(took);
    if (this.pace.length < 90) return;
    const middle = this.pace.sort((a, b) => a - b)[45];
    this.pace = [];
    const last = SHARPNESS.length - 1;
    if (middle > SLOW && this.sharpness < last) this.#setSharpness(this.wildSharpness = middle > SLOW * 1.15 ? last : this.sharpness + 1);
  }

  #createGround() {
    const size = 2048;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    c.fillStyle = '#f4f6f8';
    c.fillRect(0, 0, size, size);
    const line = (at, width, color) => {
      c.fillStyle = color;
      c.fillRect(at - width / 2, 0, width, size);
      c.fillRect(0, at - width / 2, size, width);
    };
    for (let i = 1; i < 10; i++) line((i * size) / 10, 5, '#cfd6de');
    line(0, 12, '#9aa6b4');
    line(size, 12, '#9aa6b4');
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.setScalar(GROUND / TILE);
    map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.grid = map;

    // Onde há terreno que cede o chão liso some, senão taparia os sulcos.
    this.holes = { value: Array.from({ length: 4 }, () => new THREE.Vector4()) };
    // Dividido em quadrados: triângulos de 1,6 km perdem precisão e brigam com o que está rente ao chão.
    const geometry = new THREE.PlaneGeometry(GROUND, GROUND, 40, 40).rotateX(-Math.PI / 2);
    return new THREE.Mesh(geometry, shadedMaterial({ map, flat: true, side: THREE.FrontSide, holes: this.holes }));
  }

  setMap(map) {
    if (this.map) {
      this.scene.remove(this.map.group);
      this.map.dispose();
    }
    this.map = new MapView(map, this.grid);
    this.scene.add(this.map.group);
    this.holes.value.forEach((hole, i) => {
      const area = map.terrains?.[i];
      if (area) hole.set(area.x0, area.z0, area.x0 + area.width, area.z0 + area.length);
      else hole.set(0, 0, 0, 0);
    });

    this.#aimMapSun();
  }

  /** O segundo sol cobre todas as peças da pista. */
  #aimMapSun() {
    const bounds = new THREE.Box3();
    for (const mesh of this.map.solids) bounds.expandByObject(mesh);
    if (bounds.isEmpty()) bounds.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
    const { center, radius } = bounds.getBoundingSphere(new THREE.Sphere());
    this.mapSun.target.position.copy(center);
    this.mapSun.position.copy(center).addScaledVector(this.sunFrom, radius + 10);
    Object.assign(this.mapSun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 1, far: radius * 2 + 20 });
    this.mapSun.shadow.camera.updateProjectionMatrix();
    this.bakeShadow = true;
  }

  #shadowArea(half) {
    this.shadowHalf = half;
    Object.assign(this.sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  /** Entra ou sai de um mapa real: relevo próprio, céu e horizonte longe. */
  setWild(view) {
    this.wild?.dispose();
    this.wild = view;
    this.ground.visible = !view;
    this.map.group.visible = !view;
    this.renderer.toneMapping = view ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;
    this.#setSharpness(view ? this.wildSharpness : 0);
    if (view) {
      Object.assign(this.mapSun.shadow.camera, { left: -FAR_SHADOW, right: FAR_SHADOW, top: FAR_SHADOW, bottom: -FAR_SHADOW, near: 1, far: 1600 });
      this.mapSun.shadow.bias = -0.0001;
      this.mapSun.shadow.camera.updateProjectionMatrix();
    } else {
      this.scene.background = new THREE.Color(PAPER);
      this.scene.fog = new THREE.Fog(PAPER, 60, 420);
      this.#setReflection(this.studio, 0.75);
      this.renderer.toneMappingExposure = 1;
      this.#setSun(STUDIO_SUN);
      this.mapSun.shadow.bias = -0.0005;
      this.#aimMapSun();
    }
    Object.assign(this.camera, view ? { near: 0.35, far: 30000 } : { near: 0.2, far: 1200 });
    this.camera.updateProjectionMatrix();
    if (view) {
      this.#setDaylight();
      this.scene.add(view.group);
    }
  }

  #setReflection(texture, strength, owner = null) {
    this.reflection?.dispose();
    this.reflection = owner;
    this.scene.environment = texture;
    this.scene.environmentIntensity = strength;
  }

  /** Céu, névoa e luz do horário em que o mapa real está. */
  #setDaylight() {
    const { hour, sky, wild } = this.wild;
    setHour(hour);
    this.scene.background = sky.value;
    this.scene.fog = createAir(wild.level, hour);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const reflection = pmrem.fromEquirectangular(sky.value);
    pmrem.dispose();
    this.#setReflection(reflection.texture, hour.ambient, reflection);
    this.renderer.toneMappingExposure = hour.exposure;
    this.#setSun(hour.from, hour.sun, hour.strength);
    this.farShadowAt = null;
  }

  /** Muda o horário sem sair do mapa. */
  async setHour(hour) {
    const view = this.wild;
    const old = await view.setHour(hour);
    if (!old) return;
    this.#setDaylight();
    old.dispose();
  }

  /**
   * No mapa real, o segundo sol guarda a sombra do relevo e das árvores em volta. Refaz só de vez em quando,
   * num quadro à parte, sem o carro: a dele fica com o primeiro sol, que é refeito sempre.
   */
  #updateFarShadow() {
    const at = this.sun.target.position;
    const { wild } = this;
    const now = performance.now();
    const version = wild.shadeVersion;
    const grew = version !== this.farShadowVersion && now - this.farShadowTime > 500;
    const moved = this.farShadowAt?.distanceTo(at) ?? Infinity;
    if (!grew && moved < FAR_SHADOW_STEP) return;
    if (wild.heavy && moved < FAR_SHADOW_STEP * 1.5) return; // uma coisa pesada por quadro
    this.farShadowAt = at.clone();
    this.farShadowVersion = version;
    this.farShadowTime = now;
    this.mapSun.target.position.copy(at);
    this.mapSun.position.copy(at).addScaledVector(this.sunFrom, 800);
    const before = [];
    this.scene.traverse((o) => {
      if (!o.isMesh || !o.castShadow) return;
      before.push(o);
      o.castShadow = false;
    });
    const { casters } = wild;
    for (const o of casters) o.castShadow = true;
    this.sun.shadow.autoUpdate = false;
    this.mapSun.shadow.needsUpdate = true;
    // Uma câmera que não vê nada: só interessa a sombra, e o quadro de verdade vem em seguida.
    this.blind ??= new THREE.PerspectiveCamera(1, 1, 0.01, 0.02);
    this.blind.position.set(0, 1e5, 0);
    this.renderer.render(this.scene, this.blind);
    this.sun.shadow.autoUpdate = true;
    for (const o of casters) o.castShadow = false;
    for (const o of before) o.castShadow = true;
  }

  /** Um quadro em que só as peças fixas fazem sombra. */
  #bakeMapShadow() {
    const casters = [];
    this.scene.traverse((o) => {
      if (o.castShadow && o.isMesh && !this.map.solids.includes(o)) casters.push(o);
    });
    for (const o of casters) o.castShadow = false;
    this.mapSun.shadow.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    for (const o of casters) o.castShadow = true;
    this.bakeShadow = false;
  }

  resize() {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Chão e luz andam junto com o carro; o chão anda em passos de um ladrilho, então parece infinito. */
  follow(position) {
    this.ground.position.x = Math.round(position.x / TILE) * TILE;
    this.ground.position.z = Math.round(position.z / TILE) * TILE;
    // A área da sombra anda em passos de um ponto do mapa de sombra; sem isso a borda treme.
    const texel = (this.shadowHalf * 2) / this.quality.shadow;
    const target = position.clone().applyQuaternion(this.toSun);
    target.x = Math.round(target.x / texel) * texel;
    target.y = Math.round(target.y / texel) * texel;
    target.applyQuaternion(this.fromSun);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(this.sunFrom, SUN_DISTANCE);
  }

  enterGarage(dims) {
    this.orbit.enabled = true;
    this.#shadowArea(GARAGE_SHADOW);
    this.camera.up.copy(UP);
    const distance = Math.max(dims.length * 1.65, 5.5) * Math.max(1, 1.35 / this.camera.aspect);
    this.camera.fov = 38;
    this.camera.updateProjectionMatrix();
    this.orbit.target.set(0, dims.height * 0.42, 0);
    this.camera.position.set(0.62, 0.26, 0.74).normalize().multiplyScalar(distance).add(this.orbit.target);
    this.orbit.maxDistance = distance * 1.8;
    this.orbit.update();
  }

  enterDrive(dims, car) {
    this.orbit.enabled = false;
    this.#shadowArea(DRIVE_SHADOW);
    this.chase = { back: dims.length * 0.95 + 2.2, up: dims.height * 0.85 + 1.2, middle: dims.height * 0.4 };
    this.snapChase(car);
  }

  snapChase(car) {
    this.up.copy(UP);
    this.forward.set(0, 0, 1).applyQuaternion(car.quaternion).setY(0).normalize();
    this.airtime = 0;
    this.attached = 0;
    this.reach = Infinity;
    this.updateChase(car, { speed: 0 }, 1);
  }

  /**
   * look: desvio { yaw, pitch } do mouse; pitch é limitado aqui.
   * clearance(from, direction, max): até onde a câmera pode recuar sem atravessar a pista.
   */
  updateChase(car, { speed, surface, clearance, glued }, dt, look = { yaw: 0, pitch: 0 }) {
    this.#turnWithCar(car, surface, glued, dt);
    const { up, forward } = this;
    const rush = Math.min(Math.abs(speed) / 60, 1);
    // O alvo fica um pouco à frente do carro na câmera padrão e no próprio carro ao olhar de frente.
    const ahead = 1.5 * Math.cos(look.yaw / 2) ** 2;
    // Mira a partir do meio da carroceria: tombando, a base do carro dá voltas em torno dele.
    const { middle } = this.chase;
    const center = car.position.clone().addScaledVector(this.carUp, middle);
    const aim = forward.clone().multiplyScalar(ahead).addScaledVector(this.lift, this.chase.up * 0.33 - middle);
    // Na entrada de um loop a pista sobe na frente do carro: o alvo não pode passar para baixo dela.
    const span = aim.length();
    if (clearance && span) aim.multiplyScalar(Math.max(0, Math.min(1, (clearance(center, aim.clone().divideScalar(span), span + 0.4) - 0.4) / span)));
    this.look.copy(center).add(aim);

    const distance = this.chase.back + rush * 1.2 + ahead;
    const height = this.chase.up * 0.67;
    const radius = Math.hypot(distance, height);
    const base = Math.atan2(height, distance);
    // Não atravessa o chão. De lado ou de cabeça para baixo, quem cuida disso é clearance.
    const lowest = this.wild ? -0.5 : up.y > 0.95 ? Math.asin(Math.max(-1, Math.min(0, (0.35 - this.look.y) / radius))) : -1.2;
    look.pitch = Math.max(lowest - base, Math.min(1.35 - base, look.pitch));
    const elevation = base + look.pitch;
    const direction = forward.clone().applyAxisAngle(up, look.yaw)
      .multiplyScalar(-Math.cos(elevation)).addScaledVector(up, Math.sin(elevation));

    // Chega perto na hora quando algo tapa a visão, e se afasta aos poucos depois.
    const free = clearance ? Math.max(this.chase.back * 0.65, clearance(this.look, direction, radius + 0.4) - 0.4) : radius;
    const wanted = Math.min(radius, free);
    this.reach = wanted < this.reach ? wanted : this.reach + (wanted - this.reach) * (1 - Math.exp(-dt * 4));
    this.camera.position.copy(this.look).addScaledVector(direction, this.reach);
    if (this.wild) {
      const floor = this.wild.wild.heightAt(this.camera.position.x, this.camera.position.z) + 0.6;
      this.camera.position.y = Math.max(this.camera.position.y, floor);
    }
    this.camera.up.copy(up);
    this.camera.lookAt(this.look);
    const fov = 52 + rush * 18;
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 3));
    this.camera.updateProjectionMatrix();
  }

  /**
   * Em rampas a câmera fica nivelada; em paredes e loops, gira junto. O que manda é a inclinação da
   * pista, não a do carro: no ar ou capotando, a câmera fica (ou volta a ficar) nivelada.
   */
  #turnWithCar(car, surface, glued, dt) {
    const { up, forward } = this;
    const carUp = this.carUp = UP.clone().applyQuaternion(car.quaternion);
    this.airtime = surface ? 0 : this.airtime + dt;
    // Com hiperglue, nivelada até uns 35° e presa ao carro dos 60° em diante.
    if (glued) this.steep = THREE.MathUtils.smoothstep(1 - surface.y, 0.18, 0.5);
    else if (this.wild) this.steep = 0; // no relevo real a câmera fica sempre nivelada
    else if (surface) this.steep = THREE.MathUtils.smoothstep(-surface.y, -0.97, -0.8);
    const attached = this.airtime < 0.4 ? this.steep ?? 0 : 0; // um pulinho no meio do loop não solta
    // Prende na hora, para não atrasar na entrada do loop; solta aos poucos.
    this.attached = Math.max(attached, this.attached * Math.exp(-dt * 12));
    const target = UP.clone().lerp(carUp, this.attached).normalize();
    this.lift = target; // o alvo sobe na direção do carro agora, sem o atraso da câmera
    const rate = attached ? 11 : 5;
    const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(up, target), 1 - Math.exp(-dt * rate));
    up.applyQuaternion(turn).normalize();
    forward.applyQuaternion(turn).addScaledVector(up, -forward.dot(up)).normalize();

    // Tombado, a frente do carro aponta para qualquer lado: a câmera fica onde está.
    if (!surface && carUp.dot(up) < 0.6) return;

    // Em ré, continua atrás do carro; em curvas, a câmera chega um pouco depois.
    const heading = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion);
    heading.addScaledVector(up, -heading.dot(up));
    if (heading.length() < 0.2) return;
    const angle = Math.atan2(forward.clone().cross(heading).dot(up), forward.dot(heading));
    forward.applyAxisAngle(up, angle * (1 - Math.exp(-dt * 4.5)));
  }

  /** Foto de cima das peças do mapa, para o minimapa. Devolve null se o mapa não tem peças. */
  overview(size = 1024) {
    const { renderer, scene, map } = this;
    const box = new THREE.Box3();
    for (const mesh of map.solids) box.expandByObject(mesh);
    for (const { group } of map.terrains) box.expandByObject(group);
    if (box.isEmpty()) return null;
    box.expandByPoint(new THREE.Vector3()).expandByVector(new THREE.Vector3(12, 0, 12)); // a largada cabe sempre
    // Nem muito fino nem muito largo, para caber bem no canto da tela.
    const [w, l] = [box.max.x - box.min.x, box.max.z - box.min.z];
    box.expandByVector(new THREE.Vector3(Math.max(0, l * 0.7 - w) / 2, 0, Math.max(0, w - l) / 2));
    const area = { x0: box.min.x, z0: box.min.z, width: box.max.x - box.min.x, length: box.max.z - box.min.z };
    const camera = new THREE.OrthographicCamera(-area.width / 2, area.width / 2, area.length / 2, -area.length / 2, 1, box.max.y - box.min.y + 60);
    camera.position.set((box.min.x + box.max.x) / 2, box.max.y + 30, (box.min.z + box.max.z) / 2);
    camera.up.set(0, 0, -1);
    camera.lookAt(camera.position.x, box.min.y, camera.position.z);

    // Usa a própria tela do jogo: copia antes de o navegador mostrar, e o próximo quadro cobre.
    const image = document.createElement('canvas');
    const fit = Math.min(size, renderer.domElement.width, renderer.domElement.height) / Math.max(area.width, area.length);
    image.width = Math.round(area.width * fit);
    image.height = Math.round(area.length * fit);
    const ratio = renderer.getPixelRatio();
    const others = scene.children.filter((o) => o.visible && !o.isLight && o !== map.group && o !== this.ground);
    const { fog } = scene;
    for (const o of others) o.visible = false;
    scene.fog = null;
    renderer.setViewport(0, 0, image.width / ratio, image.height / ratio);
    renderer.render(scene, camera);
    image.getContext('2d').drawImage(renderer.domElement, 0, renderer.domElement.height - image.height, image.width, image.height, 0, 0, image.width, image.height);
    renderer.setViewport(0, 0, renderer.domElement.width / ratio, renderer.domElement.height / ratio);
    scene.fog = fog;
    for (const o of others) o.visible = true;
    return { ...area, image };
  }

  render() {
    if (this.orbit.enabled) this.orbit.update();
    if (this.wild) {
      this.#keepPace();
      this.#updateFarShadow();
    }
    else if (this.bakeShadow) this.#bakeMapShadow();
    this.renderer.render(this.scene, this.camera);
  }
}
