/* eslint-env es2021 */
import { isProductSource } from '../config/product-sources.js';
import { CommerceServiceError } from './commerce-service.js';

/** @param {{getLocks?: () => LockManager | undefined}} [options]
 * @returns {import('../models/commerce').CommerceCoordinationService} */
export default function createCommerceCoordinationService({
  getLocks = () => globalThis.navigator?.locks,
} = {}) {
  function locks() {
    const manager = getLocks();
    if (!manager) throw new CommerceServiceError('COMMERCE_COORDINATION_UNAVAILABLE');
    return manager;
  }
  /** @type {import('../models/commerce').CommerceCoordinationService} */
  const service = {
    /** @param {import('../models/product').ProductSource} source */
    acquireGuest(source) {
      if (!isProductSource(source)) return Promise.reject(new CommerceServiceError('INVALID_REQUEST'));
      return new Promise((resolve, reject) => {
        locks().request(
          `product-discovery.commerce-writer.v1.${source}`,
          { mode: 'exclusive', ifAvailable: true },
          async (lock) => {
            if (!lock) throw new CommerceServiceError('COMMERCE_COORDINATION_BUSY');
            let active = true;
            let release = () => {};
            const held = new Promise((done) => { release = () => done(undefined); });
            resolve(Object.freeze({
              source,
              isCurrent: () => active,
              release() { active = false; release(); },
            }));
            await held;
          },
        ).catch(reject);
      });
    },
    updateRegistry(action) {
      return locks().request(
        'product-discovery.commerce-recovery.v1',
        { mode: 'exclusive', ifAvailable: true },
        async (lock) => {
          if (!lock) throw new CommerceServiceError('COMMERCE_COORDINATION_BUSY');
          return action();
        },
      ).then((result) => result);
    },
  };
  return Object.freeze(service);
}
