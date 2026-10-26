import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({root:'src',plugins:[react()],build:{outDir:'../dist',emptyOutDir:true},server:{port:4310,proxy:{'^/api/':'http://127.0.0.1:4311','/socket.io':{target:'http://127.0.0.1:4311',ws:true}}}});
