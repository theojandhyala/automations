import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';
import './command-center.css';
import './command-center-v2.css';
import './command-center-mark.css';
import './arc-reactor.css';
import './operations.css';
import './mission-control.css';
import './jarvis-system.css';
import './protocol-forge.css';
import './system-views.css';
import './sovereign-system.css';
import './agent.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
