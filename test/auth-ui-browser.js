import decorate from '../blocks/authentication/authentication.js';

const selected = window.location.pathname.slice(1)
  || new URL(window.location.href).searchParams.get('mode');
const mode = ['login', 'register', 'forgot-password', 'reset-password'].includes(selected) ? selected : 'login';
const block = document.querySelector('.authentication');
block.querySelector(':scope > div > div:last-child').textContent = mode;
decorate(block);
