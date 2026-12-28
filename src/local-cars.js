// Carros de cars/local/: modelos cuja licença não deixa publicar o arquivo.
// Na build, vite.config.js troca este módulo por listas vazias, e nada daqui vai para o deploy.
export const files = import.meta.glob('../cars/local/*.glb', { eager: true, query: '?url', import: 'default' });
export const configs = import.meta.glob('../cars/local/*.json', { eager: true, import: 'default' });
