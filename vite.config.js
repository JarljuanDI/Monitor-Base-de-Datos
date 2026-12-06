import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    // En desarrollo el backend vive en otro puerto. Con este proxy el
    // frontend llama a /api relativo igual que en producción, así que no
    // hay CORS ni una URL distinta por ambiente.
    // El backend vive en ./api, dentro de la raíz que Vite vigila: sin esto,
    // cada cambio en el servidor recarga el navegador sin motivo.
    watch: { ignored: ['**/api/**', '**/dist/**'] },
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 4173,
  },
})
