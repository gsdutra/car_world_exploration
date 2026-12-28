import { defineConfig } from 'vite';

const withoutLocalCars = {
  name: 'without-local-cars',
  apply: 'build',
  enforce: 'pre',
  load(id) {
    if (id.endsWith('/src/local-cars.js')) return 'export const files = {}; export const configs = {};';
  },
};

export default defineConfig({
  plugins: [withoutLocalCars],
  // O pré-empacotamento do Vite quebraria os caminhos dos decodificadores Draco e KTX2 do Three.
  optimizeDeps: { exclude: ['three'] },
  build: { target: 'esnext', chunkSizeWarningLimit: 4000 },
});
