import {defineConfig} from 'vite';import react from '@vitejs/plugin-react';
// Two pages: the staff app (index.html) and the separate Administrator Console (admin.html).
export default defineConfig({plugins:[react()],build:{rollupOptions:{input:{main:'index.html',admin:'admin.html'}}}});
