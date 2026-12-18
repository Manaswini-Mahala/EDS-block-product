import { getState, initialize, subscribe } from '../../scripts/state/app-state.js';
import { getDiscoveryPricing } from '../../scripts/controllers/product-discovery-context.js';
import createCurrencyService from '../../scripts/services/currency-service.js';
import {
  PRODUCT_PRICE_LOADING_TEXT, PRODUCT_PRICE_UNAVAILABLE_TEXT,
} from '../../scripts/constants/product-constants.js';

const RECOMMENDATION_LIMIT = 4;
const RECOMMENDATION_SCORE_WEIGHTS = Object.freeze({
  name: 5, tags: 4, category: 3, searchable: 1, rating: 0.1,
});
const RECOMMENDATION_TERM_LENGTH_THRESHOLD = 2;
const RECOMMENDATION_SCORE_THRESHOLD = 0.5;
const instances = new WeakMap();
const currency = createCurrencyService();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// --- 1. RETRIEVAL: Score products against the user's natural-language query ---
function retrieveProducts(products, query, topK = RECOMMENDATION_LIMIT) {
  const stopWords = new Set(['for', 'the', 'and', 'with', 'that', 'have', 'want', 'need', 'best', 'good', 'some', 'under']);
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > RECOMMENDATION_TERM_LENGTH_THRESHOLD && !stopWords.has(w));

  // Optional price filter detection (e.g., "under $20" or "below 50")
  const priceMatch = query.match(/(?:under|below|less than)\s*\$?(\d+)/i);
  const maxPrice = priceMatch ? Number(priceMatch[1]) : Infinity;

  return products
    .filter((p) => p.price <= maxPrice)
    .map((product) => {
      const searchableText = [
        product.name,
        product.category,
        product.brand || '',
        ...(product.tags || []),
        product.description,
        ...(product.reviews || []).map((r) => r.comment),
      ].join(' ').toLowerCase();

      let score = 0;
      terms.forEach((term) => {
        if (product.name.toLowerCase().includes(term)) score += RECOMMENDATION_SCORE_WEIGHTS.name;
        if ((product.tags || []).some((t) => t.toLowerCase().includes(term))) {
          score += RECOMMENDATION_SCORE_WEIGHTS.tags;
        }
        if ((product.category || '').toLowerCase().includes(term)) {
          score += RECOMMENDATION_SCORE_WEIGHTS.category;
        }
        if (searchableText.includes(term)) score += RECOMMENDATION_SCORE_WEIGHTS.searchable;
      });

      // Boost higher-rated items slightly when tied
      score += (product.rating || 0) * RECOMMENDATION_SCORE_WEIGHTS.rating;
      return { product, score };
    })
    .filter((item) => item.score > RECOMMENDATION_SCORE_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => item.product);
}

// --- 2. AUGMENTED RESPONSE: Build summary + product cards ---
function renderRecommendations(container, query, matches, pricing) {
  container.replaceChildren();

  if (!matches.length) {
    container.append(element('p', 'ai-product-recommendation-empty', `No matching products found for "${query}". Try searching for beauty, fragrances, furniture, or groceries.`));
    return;
  }

  const summary = element(
    'p',
    'ai-product-recommendation-summary',
    `Top ${matches.length} recommendation${matches.length > 1 ? 's' : ''} for "${query}":`,
  );
  container.append(summary);

  const grid = element('div', 'ai-product-recommendation-grid');

  matches.forEach((item) => {
    const card = element('article', 'ai-product-recommendation-card');

    if (item.image) {
      const img = element('img', 'ai-product-recommendation-thumb');
      img.src = item.image;
      img.alt = item.name;
      img.loading = 'lazy';
      card.append(img);
    }

    const info = element('div', 'ai-product-recommendation-info');
    const title = element('h3', '', item.name);
    const amount = pricing.status === 'ready' ? pricing.amounts[item.id] : null;
    let price = PRODUCT_PRICE_LOADING_TEXT;
    if (amount) {
      const locale = container.ownerDocument.documentElement.lang || undefined;
      price = currency.formatMoney(amount, locale);
    } else if (pricing.status === 'error' || !Number.isFinite(item.price)) {
      price = PRODUCT_PRICE_UNAVAILABLE_TEXT;
    }
    const meta = element('p', 'ai-product-recommendation-meta', [
      price, ...(Number.isFinite(item.rating) ? [`★ ${item.rating}`] : []), item.category,
    ].filter(Boolean).join(' • '));
    const desc = element('p', 'ai-product-recommendation-desc', item.description || '');

    info.append(title, meta, desc);
    card.append(info);
    grid.append(card);
  });

  container.append(grid);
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
  let hide;

  function isCurrent(current) {
    return connected && generation === current && block.isConnected && block.contains(content);
  }
  function renderResults() {
    if (!isCurrent(generation) || !lastQuery) return;
    const app = getState();
    if (app.status === 'error') {
      resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-error', 'Unable to fetch recommendations right now.'));
    } else if (app.status === 'ready') {
      const matches = retrieveProducts(app.products, lastQuery);
      renderRecommendations(resultsContainer, lastQuery, matches, pricing.getSnapshot());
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

    resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-loading', 'Finding recommendations...'));

    try {
      watchCatalogue();
      await initialize();
      if (isCurrent(current)) renderResults();
    } catch (err) {
      if (!isCurrent(current)) return;
      resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-error', 'Unable to fetch recommendations right now.'));
      // eslint-disable-next-line no-console
      console.error('AI Product Recommendation error:', err);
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
