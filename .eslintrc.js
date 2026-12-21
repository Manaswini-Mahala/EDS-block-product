module.exports = {
  root: true,
  extends: 'airbnb-base',
  env: {
    browser: true,
  },
  parser: '@babel/eslint-parser',
  parserOptions: {
    allowImportExportEverywhere: true,
    sourceType: 'module',
    requireConfigFile: false,
  },
  rules: {
    'import/extensions': ['error', { js: 'always' }], // require js file extensions in imports
    'linebreak-style': ['error', 'unix'], // enforce unix linebreaks
    'no-param-reassign': [2, { props: false }], // allow modifying properties of param
  },
  overrides: [{
    files: [
      'scripts/events/event-bus.js',
      'scripts/controllers/product-discovery-context.js',
      'scripts/controllers/order-context.js',
      'scripts/services/product-pricing-service.js',
      'scripts/state/app-state.js',
      'scripts/controllers/discovery-subscriptions.js',
      'scripts/controllers/commerce-subscriptions.js',
      'scripts/controllers/auth-controller.js',
      'scripts/state/auth-state.js',
      'scripts/controllers/account-controller.js',
      'scripts/state/account-state.js',
      'scripts/controllers/commerce-controller.js',
      'scripts/controllers/commerce-lifecycle.js',
      'scripts/controllers/internal/commerce-consumer-commands.js',
      'scripts/utils/commerce-interaction.js',
      'scripts/controllers/order-controller.js',
      'scripts/controllers/return-controller.js',
      'scripts/state/return-state.js',
      'blocks/order-details/order-details.js',
      'blocks/ai-product-recommendation/ai-product-recommendation.js',
    ],
    rules: { 'no-console': ['error', { allow: ['error'] }] },
  }, {
    files: ['blocks/wishlist/wishlist.js', 'scripts/services/product-pricing-service.js',
      'scripts/controllers/return-controller.js',
      'scripts/controllers/order-controller.js', 'blocks/order-history/order-history.js',
      'blocks/order-details/order-details.js', 'blocks/return-request/return-request.js',
      'blocks/return-history/return-history.js'],
    rules: { 'no-use-before-define': ['error', { functions: false }] },
  }, {
    files: [
      'test/auth-*.mjs', 'test/commerce-*.mjs',
      'test/account-cart-payment*.mjs',
      'test/account-navigation.test.mjs',
      'test/order-history*.mjs',
      'test/return-*.mjs',
      'test/order-context.test.mjs',
      'test/payment-billing.test.mjs',
      'test/commerce-events.browser.js',
    ],
    rules: { 'import/extensions': ['error', { js: 'always', mjs: 'always' }] },
  }, {
    files: [
      'test/auth-integration.test.mjs',
      'test/commerce-service-producers.test.mjs',
      'test/account-cart-payment-producers.test.mjs',
      'test/return-service-producers.test.mjs',
    ],
    rules: {
      'import/no-relative-packages': 'off',
      'import/no-unresolved': ['error', { ignore: ['^\\.\\./\\.\\./EDS-payment-backend/'] }],
    },
  }, {
    files: ['test/commerce-*.mjs', 'test/account-cart-payment*.mjs', 'test/account-navigation.test.mjs'],
    rules: {
      'no-restricted-syntax': 'off',
      'no-await-in-loop': 'off',
    },
  }, {
    files: ['scripts/controllers/order-controller.js', 'test/order-history*.mjs', 'test/return-*.mjs'],
    rules: { 'no-restricted-syntax': 'off', 'no-await-in-loop': 'off' },
  }, {
    files: [
      'scripts/config/returns.js', 'scripts/services/return-*.js',
      'scripts/state/return-state.js', 'scripts/selectors/return-selectors.js',
      'scripts/controllers/return-controller.js',
    ],
    env: { es2021: true },
  }],
};
