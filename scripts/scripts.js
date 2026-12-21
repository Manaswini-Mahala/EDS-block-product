import {
  loadHeader,
  loadFooter,
  decorateIcons,
  decorateSections,
  decorateBlocks,
  decorateTemplateAndTheme,
  waitForFirstImage,
  loadSection,
  loadSections,
  loadCSS,
  buildBlock,
  sampleRUM,
} from './aem.js';
import getProtectedNavigation from './controllers/protected-navigation.js';
import createAccessStatus from '../components/access-status/access-status.js';
import { authState } from './state/auth-state.js';
import prepareAccountLayout from './utils/account-layout.js';
import createCommerceLifecycle from './controllers/commerce-lifecycle.js';
import { commerceLifecycleEnabled } from './config/commerce.js';
import { initializeAuthentication as initializeCommerceAuthentication } from './controllers/auth-controller.js';

let headerRequest;
function loadPageHeader(doc) {
  headerRequest ??= loadHeader(doc.querySelector('body > header'));
  return headerRequest;
}

if (window.trustedTypes && window.trustedTypes.createPolicy) {
  const innerTT = window.trustedTypes.createPolicy('tt-inner', {
    createHTML: (s) => s, // avoid stack overflow
  });

  window.trustedTypes.createPolicy('default', {
    createHTML: (input, type, sink) => {
      let processedInput = input;
      if (/srcdoc\s*=/i.test(processedInput)) {
        const doc = new DOMParser().parseFromString(innerTT.createHTML(processedInput), 'text/html');
        doc.querySelectorAll('iframe[srcdoc]').forEach((el) => el.removeAttribute('srcdoc'));
        processedInput = doc.body.innerHTML;
      }
      if (sink.includes('createContextualFragment') || sink.includes('Document write')) {
        const doc = new DOMParser().parseFromString(innerTT.createHTML(processedInput), 'text/html');
        doc.querySelectorAll('script').forEach((el) => el.remove());
        processedInput = doc.body.innerHTML;
      }
      return processedInput;
    },
    createScriptURL: (input) => input,
    createScript: (input) => input,
  });
}

/**
 * load fonts.css and set a session storage flag
 */
async function loadFonts() {
  await loadCSS(`${window.hlx.codeBasePath}/styles/fonts.css`);
  try {
    if (!window.location.hostname.includes('localhost')) sessionStorage.setItem('fonts-loaded', 'true');
  } catch (e) {
    // do nothing
  }
}

/**
 * Turns `/widgets/...` links into widget blocks.
 * @param {Element} main The container element
 */
function buildWidgetAutoBlocks(main) {
  const widgetLinks = [...main.querySelectorAll('a[href*="/widgets/"]')];
  widgetLinks.forEach((link) => {
    if (link.closest('.widget')) return;
    const newLink = link.cloneNode(true);
    const widgetBlock = buildBlock('widget', { elems: [newLink] });
    const p = link.closest('p');
    if (
      p
      && p.querySelectorAll('a').length === 1
      && p.querySelector('a') === link
      && p.textContent.trim() === link.textContent.trim()
    ) {
      p.replaceWith(widgetBlock);
    } else {
      link.replaceWith(widgetBlock);
    }
  });
}

/**
 * Builds all synthetic blocks in a container element.
 * @param {Element} main The container element
 */
function buildAutoBlocks(main) {
  try {
    // auto load `*/fragments/*` references
    const fragments = [...main.querySelectorAll('a[href*="/fragments/"]')].filter((f) => !f.closest('.fragment'));
    if (fragments.length > 0) {
      // eslint-disable-next-line import/no-cycle
      import('../blocks/fragment/fragment.js').then(({ loadFragment }) => {
        fragments.forEach(async (fragment) => {
          try {
            const { pathname } = new URL(fragment.href);
            const frag = await loadFragment(pathname);
            fragment.parentElement.replaceWith(...frag.children);
          } catch (error) {
            // eslint-disable-next-line no-console
            console.error('Fragment loading failed', error);
          }
        });
      });
    }
    buildWidgetAutoBlocks(main);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Auto Blocking failed', error);
  }
}

/**
 * Decorates formatted links to style them as buttons.
 * @param {HTMLElement} main The main container element
 */
function decorateButtons(main) {
  main.querySelectorAll('p a[href]').forEach((a) => {
    a.title = a.title || a.textContent;
    const p = a.closest('p');
    const text = a.textContent.trim();

    // quick structural checks
    if (a.querySelector('img') || p.textContent.trim() !== text) return;

    // skip URL display links
    try {
      if (new URL(a.href).href === new URL(text, window.location).href) return;
    } catch { /* continue */ }

    // require authored formatting for buttonization
    const strong = a.closest('strong');
    const em = a.closest('em');
    if (!strong && !em) return;

    p.className = 'button-wrapper';
    a.className = 'button';
    if (strong && em) { // high-impact call-to-action
      a.classList.add('accent');
      const outer = strong.contains(em) ? strong : em;
      outer.replaceWith(a);
    } else if (strong) {
      a.classList.add('primary');
      strong.replaceWith(a);
    } else {
      a.classList.add('secondary');
      em.replaceWith(a);
    }
  });
}

/**
 * Decorates the main element.
 * @param {Element} main The main element
 */
// eslint-disable-next-line import/prefer-default-export
export function decorateMain(main) {
  decorateIcons(main);
  buildAutoBlocks(main);
  decorateSections(main);
  decorateBlocks(main);
  prepareAccountLayout(main);
  decorateButtons(main);
}

/**
 * Loads everything needed to get to LCP.
 * @param {Element} doc The container element
 */
async function loadEager(doc) {
  document.documentElement.lang = 'en';
  decorateTemplateAndTheme();
  const main = doc.querySelector('main');
  if (main) {
    decorateMain(main);
    const firstSection = main.querySelector('.section');
    let productReady;
    let releaseProduct;
    if (firstSection?.matches('.product-image-gallery-container.product-information-container.product-actions-container')) {
      const { getProductDetailContext } = await import('./controllers/product-discovery-context.js');
      productReady = new Promise((resolve) => {
        releaseProduct = getProductDetailContext(doc).subscribe((snapshot) => {
          if (snapshot.status !== 'loading') resolve();
        });
      });
    }
    document.body.classList.add('appear');
    try {
      await loadSection(firstSection, async (section) => {
        // Reveal the real PDP geometry, not loading rows that expand or relocate its title.
        await productReady;
        await waitForFirstImage(section);
      });
    } finally {
      releaseProduct?.();
    }
  }

  try {
    /* if desktop (proxy for fast connection) or fonts already loaded, load fonts.css */
    if (window.innerWidth >= 900 || sessionStorage.getItem('fonts-loaded')) {
      loadFonts();
    }
  } catch (e) {
    // do nothing
  }
}

/**
 * Loads everything that doesn't need to be delayed.
 * @param {Element} doc The container element
 */
async function loadLazy(doc, admit = () => true) {
  import('./controllers/auth-controller.js')
    .then(({ initializeAuthentication }) => initializeAuthentication(document))
    // eslint-disable-next-line no-console
    .catch(() => { console.error('Authentication initialization unavailable.'); });
  loadPageHeader(doc);

  const main = doc.querySelector('main');
  if (getProtectedNavigation(doc).policy.kind === 'public') await loadSections(main);
  else {
    const sections = [...main.querySelectorAll('.section')];
    for (let index = 0; index < sections.length && admit(); index += 1) {
      // eslint-disable-next-line no-await-in-loop
      await loadSection(sections[index]);
      if (index === 0 && sampleRUM.enhance) sampleRUM.enhance();
    }
  }
  if (!admit()) return;

  const { hash } = window.location;
  const element = hash ? doc.getElementById(hash.substring(1)) : false;
  if (hash && element) element.scrollIntoView();

  loadFooter(doc.querySelector('body > footer'));

  loadCSS(`${window.hlx.codeBasePath}/styles/lazy-styles.css`);
  loadFonts();
}

/**
 * Loads everything that happens a lot later,
 * without impacting the user experience.
 */
function loadDelayed() {
  import('./consent-check.js');
  // load anything that can be postponed to the latest here
}

async function loadProtectedPage(navigation) {
  const main = document.querySelector('main');
  if (!main) return;
  const { display } = main.style;
  const host = document.createElement('div');
  main.before(host);
  let activated = false;
  let retired = false;
  let loading = false;
  let navigating = false;
  let activationEpoch;
  let activationIdentityEpoch;
  let eagerLoaded = false;
  const view = createAccessStatus(host, {
    onRetry() { navigation.verify(); },
    onSignIn() { if (!navigating) { navigating = true; navigation.login(); } },
  });
  async function activate() {
    if (loading || navigating || navigation.getSnapshot().kind !== 'allowed') return;
    if (retired) {
      navigating = true;
      window.location.replace(window.location.href);
      return;
    }
    if (activated) {
      main.hidden = false;
      main.inert = false;
      main.style.display = display;
      view.update(navigation.getSnapshot());
      return;
    }
    loading = true;
    const epoch = navigation.getEpoch();
    activationEpoch = epoch;
    activationIdentityEpoch = authState.getIdentityEpoch();
    const admit = () => navigation.getSnapshot().kind === 'allowed' && navigation.getEpoch() === epoch;
    if (!eagerLoaded) { await loadEager(document); eagerLoaded = true; }
    if (admit()) {
      main.hidden = false;
      main.inert = false;
      main.style.display = display;
      activated = true;
      view.update(navigation.getSnapshot());
      await loadLazy(document, admit);
      if (admit()) loadDelayed();
    }
    loading = false;
    if (retired && navigation.getSnapshot().kind === 'allowed') await activate();
  }
  navigation.subscribe((decision) => {
    if ((loading && activationEpoch !== decision.epoch)
      || (activated && activationIdentityEpoch !== authState.getIdentityEpoch())) retired = true;
    if (decision.kind !== 'allowed') {
      main.hidden = true;
      main.inert = true;
      main.style.display = 'none';
    }
    view.update(decision);
    if (decision.kind === 'allowed') {
      activate().catch(() => {
        loading = false;
        retired = true;
        main.hidden = true;
        main.inert = true;
        main.style.display = 'none';
        // eslint-disable-next-line no-console
        console.error('Protected content initialization failed.');
        view.update({ kind: 'unavailable', reason: 'configuration', epoch: navigation.getEpoch() });
      });
    } else if (decision.kind === 'signin-required' && !navigating) {
      navigating = true;
      if (navigation.policy.step === 'checkout'
        && navigation.getSnapshot().reason !== 'privacy'
        && navigation.isConfirmedLogout()) navigation.leaveCheckout();
      else navigation.login();
    }
  });
  document.body.classList.add('appear');
  loadCSS(`${window.hlx.codeBasePath}/components/access-status/access-status.css`);
  loadPageHeader(document);
  await navigation.initialize();
}

async function loadPage() {
  const commerce = commerceLifecycleEnabled ? createCommerceLifecycle({ doc: document }) : null;
  await commerce?.start();
  if (commerce) {
    initializeCommerceAuthentication(document).catch(() => {
    // eslint-disable-next-line no-console
      console.error('Authentication initialization unavailable.');
    });
  }
  const navigation = getProtectedNavigation(document);
  if (navigation.policy.kind !== 'public') {
    await loadProtectedPage(navigation);
    return;
  }
  if (commerce) {
    await navigation.initialize();
    await commerce.reconcile();
  } else navigation.initialize();
  await loadEager(document);
  await loadLazy(document);
  loadDelayed();
}

loadPage();
