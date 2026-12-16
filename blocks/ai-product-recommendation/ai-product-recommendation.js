const instances = new WeakMap();
const API_URL = 'https://dummyjson.com/products?utm_source=chatgpt.com';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// --- 1. RETRIEVAL: Score products against the user's natural-language query ---
function retrieveProducts(products, query, topK = 4) {
  const stopWords = new Set(['for', 'the', 'and', 'with', 'that', 'have', 'want', 'need', 'best', 'good', 'some', 'under']);
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));

  // Optional price filter detection (e.g., "under $20" or "below 50")
  const priceMatch = query.match(/(?:under|below|less than)\s*\$?(\d+)/i);
  const maxPrice = priceMatch ? Number(priceMatch[1]) : Infinity;

  return products
    .filter((p) => p.price <= maxPrice)
    .map((product) => {
      const searchableText = [
        product.title,
        product.category,
        product.brand || '',
        ...(product.tags || []),
        product.description,
        ...(product.reviews || []).map((r) => r.comment),
      ].join(' ').toLowerCase();

      let score = 0;
      terms.forEach((term) => {
        if (product.title.toLowerCase().includes(term)) score += 5;
        if ((product.tags || []).some((t) => t.toLowerCase().includes(term))) score += 4;
        if (product.category.toLowerCase().includes(term)) score += 3;
        if (searchableText.includes(term)) score += 1;
      });

      // Boost higher-rated items slightly when tied
      score += (product.rating || 0) * 0.1;
      return { product, score };
    })
    .filter((item) => item.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => item.product);
}

// --- 2. AUGMENTED RESPONSE: Build summary + product cards ---
function renderRecommendations(container, query, matches) {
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

    const img = element('img', 'ai-product-recommendation-thumb');
    img.src = item.thumbnail;
    img.alt = item.title;
    img.loading = 'lazy';

    const info = element('div', 'ai-product-recommendation-info');
    const title = element('h3', '', item.title);
    const meta = element('p', 'ai-product-recommendation-meta', `$${item.price.toFixed(2)} • ★ ${item.rating} • ${item.category}`);
    const desc = element('p', 'ai-product-recommendation-desc', item.description);

    info.append(title, meta, desc);
    card.append(img, info);
    grid.append(card);
  });

  container.append(grid);
}

export default function decorate(block) {
  if (instances.get(block)?.parentElement === block) return;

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
  instances.set(block, content);

  // --- 3. WIRE UP INTERACTIVITY & API CACHING ---
  let cachedProducts = null;

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    if (!query) return;

    resultsContainer.replaceChildren(element('p', 'ai-product-recommendation-loading', 'Finding recommendations...'));

    try {
      if (!cachedProducts) {
        const res = await fetch(API_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        cachedProducts = data.products || [];
      }
      const matches = retrieveProducts(cachedProducts, query);
      renderRecommendations(resultsContainer, query, matches);
    } catch (err) {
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
}
