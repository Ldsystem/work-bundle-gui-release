import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { applyTheme } from './theme.ts';
import './styles.css';
applyTheme();
const root=createRoot(document.getElementById('root')!);
if(import.meta.env.DEV&&location.hash.startsWith('#/preview/repository'))import('./preview/RepositoryPreview.tsx').then(({default:Preview})=>root.render(<React.StrictMode><Preview/></React.StrictMode>));
else root.render(<React.StrictMode><App/></React.StrictMode>);
