import { defineConfig } from 'vite';

export default defineConfig({
  // Mixamo .glb/.fbx assets imported with ?url (see src/player/mixamo.ts).
  assetsInclude: ['**/*.glb', '**/*.fbx'],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
});
