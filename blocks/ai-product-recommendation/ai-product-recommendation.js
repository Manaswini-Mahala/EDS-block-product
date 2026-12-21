import {
  getState, getProductSourceSelection, initialize, subscribe,
} from '../../scripts/state/app-state.js';
import { getDiscoveryPricing } from '../../scripts/controllers/product-discovery-context.js';
import createProductCard from '../../components/product-card/product-card.js';
import { selectRecommendedProducts } from '../../scripts/selectors/product-selectors.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';

const instances = new WeakMap();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderRecommendations(container, query, matches, pricing) {
  container.replaceChildren();

  if (!matches.length) {
    container.append(element('p', 'ai-product-recommendation-empty', `No matching products found for "${query}". Try searching for beauty, fragrances, furniture, or groceries.`));
    return [];
  }

  const summary = element(
    'p',
    'ai-product-recommendation-summary',
    `Top ${matches.length} recommendation${matches.length > 1 ? 's' : ''} for "${query}":`,
  );
  container.append(summary);

  const grid = element('div', 'ai-product-recommendation-grid');
  const cards = [];
  const snapshot = pricing.getSnapshot();
  const locale = container.ownerDocument.documentElement.lang || undefined;

  matches.forEach((item) => {
    const priceText = pricing.formatPrice(item.id, locale)
      ?? (snapshot.status === 'error' || !Number.isFinite(item.price)
        ? PRODUCT_PRICE_UNAVAILABLE_TEXT : PRODUCT_PRICE_LOADING_TEXT);
    const card = createProductCard(item, {
      document: container.ownerDocument,
      source: getProductSourceSelection().source,
      presentation: 'recommendation',
      priceText,
    });
    cards.push(card);
    grid.append(card.element);
  });

  container.append(grid);
  return cards;
}

export default function decorate(block) {
  const previous = instances.get(block);
  if (previous && block.contains(previous.content)) { previous.connect(); return; }
  previous?.disconnect();
  const doc = block.ownerDocument;
  const win = doc.defaultView;

  const rows = [...block.children];
  const values = rows.map((row) => (row.children.length
    ? [...row.children].map((cell) => cell.textContent.trim()).join(' ')
    : row.textContent).trim());

  const [headingText = '', placeholder = '', buttonText = '', suggestionsLabel = ''] = values;
  const suggestions = values.slice(4).filter(Boolean);
  const content = element('div', 'ai-product-recommendation-content');

  if (headingText) {
    const header = element('div', 'ai-product-recommendation-heading');
    const icon = element('span', 'ai-product-recommendation-sparkles');
    icon.setAttribute('aria-hidden', 'true');
    const heading = rows[0].querySelector('h1, h2, h3, h4, h5, h6')
      || element('h2', '', headingText);
    header.append(icon, heading);
    content.append(header);
  }

  const layout = element('div', 'ai-product-recommendation-layout');
  const controls = element('div', 'ai-product-recommendation-controls');

  let input;
  if (placeholder || headingText) {
    const field = element('div', 'ai-product-recommendation-field');
    const icon = element('span', 'ai-product-recommendation-wand');
    icon.setAttribute('aria-hidden', 'true');
    input = element('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', placeholder || headingText);
    field.append(icon, input);
    controls.append(field);
  }

  let button;
  if (buttonText) {
    button = element('button', 'ai-product-recommendation-action', buttonText);
    button.type = 'button';
    button.disabled = true;
    controls.append(button);
  }

  if (controls.children.length) layout.append(controls);

  const suggestionItems = [];
  if (suggestionsLabel || suggestions.length) {
    const group = element('div', 'ai-product-recommendation-suggestions');
    if (suggestionsLabel) group.append(element('p', '', suggestionsLabel));
    if (suggestions.length) {
      const list = element('ul');
      suggestions.forEach((text) => {
        const li = element('li', '', text);
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        suggestionItems.push(li);
        list.append(li);
      });
      group.append(list);
    }
    layout.append(group);
  }

  const resultsContainer = element('div', 'ai-product-recommendation-results');
  resultsContainer.setAttribute('aria-live', 'polite');
  layout.append(resultsContainer);

  if (layout.children.length) content.append(layout);
  block.replaceChildren(content);
  const pricing = getDiscoveryPricing(doc);
  let connected = false;
  let generation = 0;
  let offState;
  let offPricing;
  let observer;
  let lastQuery = '';
  let renderedProducts;
  let renderedPricing;
  let renderedQuery;
  let cards = [];
  let hide;

  function isCurrent(current) {
    return connected && generation === current && block.isConnected && block.contains(content);
  }
  function renderResults() {
    if (!isCurrent(generation) || !lastQuery) return;
    const app = getState();
    if (app.status === 'error') {
      cards.forEach((card) => card.disconnect());
      cards = [];
      renderedProducts = undefined;
      resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-error', 'Unable to fetch recommendations right now.'));
    } else if (app.status === 'ready') {
      const priceSnapshot = pricing.getSnapshot();
      if (renderedProducts === app.products && renderedPricing === priceSnapshot
        && renderedQuery === lastQuery) return;
      const matches = selectRecommendedProducts(app.products, lastQuery);
      cards.forEach((card) => card.disconnect());
      cards = renderRecommendations(resultsContainer, lastQuery, matches, pricing);
      renderedProducts = app.products;
      renderedPricing = priceSnapshot;
      renderedQuery = lastQuery;
    }
  }
  function watchCatalogue() {
    offPricing ??= pricing.subscribe(renderResults);
    offState ??= subscribe(renderResults);
  }
  async function runSearch(rawQuery) {
    generation += 1;
    const current = generation;
    if (!isCurrent(current)) return;
    const query = rawQuery.trim();
    if (!query) return;
    lastQuery = query;
    renderedProducts = undefined;
    cards.forEach((card) => card.disconnect());
    cards = [];

    resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-loading', 'Finding recommendations...'));

    try {
      watchCatalogue();
      await initialize();
      if (isCurrent(current)) renderResults();
    } catch {
      if (!isCurrent(current)) return;
      resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-error', 'Unable to fetch recommendations right now.'));
      console.error('AI recommendation catalogue unavailable.');
    }
  }

  if (input && button) {
    input.addEventListener('input', () => {
      button.disabled = !input.value.trim();
      button.setAttribute('aria-disabled', String(!input.value.trim()));
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSearch(input.value);
    });

    button.addEventListener('click', () => runSearch(input.value));
  }

  suggestionItems.forEach((li) => {
    const triggerSuggestion = () => {
      if (!isCurrent(generation)) return;
      if (input) {
        input.value = li.textContent;
        input.dispatchEvent(new Event('input'));
      }
      runSearch(li.textContent);
    };
    li.addEventListener('click', triggerSuggestion);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerSuggestion();
      }
    });
  });

  function disconnect() {
    if (!connected) return;
    connected = false;
    generation += 1;
    cards.forEach((card) => card.disconnect());
    renderedProducts = undefined;
    offState?.(); offPricing?.(); observer?.disconnect();
    offState = null; offPricing = null;
    win.removeEventListener('pagehide', hide);
  }
  hide = (event) => {
    if (!event.persisted) disconnect();
  };
  function connect() {
    if (connected) return;
    connected = true;
    if (lastQuery) { watchCatalogue(); renderResults(); }
    observer = new win.MutationObserver(() => {
      if (!block.isConnected || !block.contains(content)) disconnect();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    win.addEventListener('pagehide', hide);
  }
  instances.set(block, { content, connect, disconnect });
  connect();
}
