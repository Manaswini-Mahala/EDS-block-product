/* eslint no-console: ["error", { "allow": ["error"] }] */
const upstream = window.fetch.bind(window);
const customerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let profile = {
  customerId,
  fullName: 'Synthetic Customer',
  email: 'synthetic@example.test',
  createdAt: 0,
  mobile: '+12125550100',
  dateOfBirth: '2000-02-29',
};
let authenticated = true;
const fixture = { nextWrite: 'committed', failRead: false, requests: [] };
const mode = new URL(window.location.href).searchParams.get('mode');
let addresses = [{
  addressId: '00000000-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  label: 'Home',
  isDefault: true,
  createdAt: 0,
  updatedAt: 0,
  deliveryAddress: {
    line1: '123 Synthetic Avenue',
    line2: 'Apt 4B',
    city: 'San Francisco',
    region: 'California',
    postalCode: '94105',
    countryCode: 'US',
  },
}, {
  addressId: '00000001-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  label: 'Office',
  isDefault: false,
  createdAt: 1,
  updatedAt: 1,
  deliveryAddress: {
    line1: '500 Synthetic Drive',
    line2: '',
    city: 'San Francisco',
    region: 'California',
    postalCode: '94105',
    countryCode: 'US',
  },
}];
let addressSequence = 2;
fixture.failAddressesRead = false;
window.accountFixture = fixture;
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json', 'X-EDS-Customer-Id': customerId,
    },
  });
}
window.fetch = async (input, options = {}) => {
  const url = new URL(input instanceof Request ? input.url : input, window.location.href);
  const method = options.method ?? (input instanceof Request ? input.method : 'GET');
  if (url.pathname.startsWith('/v1/')) {
    fixture.requests.push({ path: url.pathname, method });
    if (url.pathname === '/v1/customer/auth/csrf') {
      return json({ csrfToken: 'a'.repeat(43), expiresAt: Date.now() + 600000 });
    }
    if (url.pathname === '/v1/customer/auth/session') {
      if (method === 'DELETE') {
        authenticated = false;
        return new Response(null, { status: 204 });
      }
      if (!authenticated) return json({ code: 'INVALID_SESSION' }, 401);
      const now = Date.now();
      return json({
        authenticated: true,
        customer: {
          customerId,
          fullName: profile.fullName,
          email: profile.email,
          createdAt: profile.createdAt,
        },
        session: {
          rememberMe: false,
          createdAt: 1000,
          lastSeenAt: now,
          idleExpiresAt: now + 600000,
          absoluteExpiresAt: now + 1200000,
        },
      });
    }
    if (url.pathname === '/v1/customer/profile') {
      if (method === 'PATCH') {
        if (fixture.nextWrite === 'rejected') {
          return json({ code: 'INVALID_MOBILE' }, 400);
        }
        if (fixture.nextWrite === 'uncertain') throw new TypeError('Synthetic network interruption');
        profile = { ...profile, ...JSON.parse(options.body) };
      } else if (fixture.failRead) throw new TypeError('Synthetic profile interruption');
      return json({ profile });
    }
    if (url.pathname.startsWith('/v1/customer/addresses')) {
      if (method === 'GET') {
        if (fixture.failAddressesRead) throw new TypeError('Synthetic address interruption');
        return json({ addresses });
      }
      if (fixture.nextWrite === 'rejected') return json({ code: 'INVALID_ADDRESS' }, 400);
      if (fixture.nextWrite === 'uncertain') throw new TypeError('Synthetic address interruption');
      const id = url.pathname.split('/')[4];
      let address;
      if (method === 'POST') {
        const nextId = addressSequence;
        addressSequence += 1;
        address = {
          ...JSON.parse(options.body),
          addressId: `${nextId.toString(16).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
          isDefault: addresses.length === 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        addresses = [...addresses, address];
      } else if (method === 'DELETE') {
        const wasDefault = addresses.find((item) => item.addressId === id)?.isDefault;
        addresses = addresses.filter((item) => item.addressId !== id);
        if (wasDefault && addresses.length) addresses[0] = { ...addresses[0], isDefault: true };
        return new Response(null, { status: 204, headers: { 'X-EDS-Customer-Id': customerId } });
      } else if (method === 'PUT') {
        addresses = addresses.map((item) => ({
          ...item, isDefault: item.addressId === id, updatedAt: Date.now(),
        }));
        address = addresses.find((item) => item.addressId === id);
      } else {
        addresses = addresses.map((item) => (item.addressId === id
          ? { ...item, ...JSON.parse(options.body), updatedAt: Date.now() } : item));
        address = addresses.find((item) => item.addressId === id);
      }
      return json({ address }, method === 'POST' ? 201 : 200);
    }
    return json({ code: 'NOT_FOUND' }, 404);
  }
  if (url.pathname === '/data/account-navigation.json') {
    return json({
      ':type': 'sheet',
      data: [
        { Label: 'Profile', 'Route ID': 'profile', Enabled: 'true' },
        { Label: 'Addresses', 'Route ID': 'addresses', Enabled: 'true' },
      ],
      total: 2,
      offset: 0,
      limit: 2,
    });
  }
  if (url.pathname === '/nav.plain.html') {
    return new Response('<div><p><a href="/">TechStore</a></p></div>'
      + '<div><ul><li><a href="/">Home</a></li><li>Products</li></ul></div>'
      + '<div><p><a href="/login">Sign in</a></p></div>', {
      headers: { 'Content-Type': 'text/html' },
    });
  }
  if (url.pathname === '/footer.plain.html') return new Response('<div></div>');
  if (url.hostname === 'countriesnow.space') {
    const { locationResponse } = await import('./fixtures/location-options.js');
    return locationResponse(url);
  }
  if (url.origin !== window.location.origin) return json({ code: 'SYNTHETIC_PROVIDER_UNAVAILABLE' }, 503);
  return upstream(input, options);
};
if (mode === 'addresses') {
  const section = document.querySelector('main > div');
  section.querySelector('h1').textContent = 'My Addresses';
  section.querySelector(':scope > p').textContent = 'Manage your saved delivery addresses';
  const block = section.querySelector('.user-profile');
  block.className = 'saved-addresses';
  block.replaceChildren();
  [['Card Heading', 'Saved Delivery Addresses'], ['Schema version', '1'],
    ['Fields', '/data/forms/address-fields.json']].forEach(([key, value]) => {
    const row = document.createElement('div');
    const label = document.createElement('div');
    label.textContent = key;
    const cell = document.createElement('div');
    if (key === 'Fields') {
      const link = document.createElement('a');
      link.href = value;
      link.textContent = 'Address fields';
      cell.append(link);
    } else cell.textContent = value;
    row.append(label, cell);
    block.append(row);
  });
  window.history.replaceState(null, '', '/account/addresses');
} else if (mode === 'checkout') {
  const metadata = document.createElement('meta');
  metadata.name = 'custom-meta-key';
  metadata.content = 'product-source';
  const source = document.createElement('meta');
  source.name = 'custom-meta-value';
  source.content = 'dummyjson';
  document.head.append(metadata, source);
  const section = document.querySelector('main > div');
  section.className = '';
  section.replaceChildren();
  const block = document.createElement('div');
  block.className = 'delivery-address';
  [['Heading', 'Delivery Address'], ['Description', 'Where should we deliver your order?'],
    ['Schema version', '1'], ['Fields', '/data/forms/address-fields.json']].forEach(([key, value]) => {
    const row = document.createElement('div');
    const label = document.createElement('div');
    label.textContent = key;
    const cell = document.createElement('div');
    if (key === 'Fields') {
      const link = document.createElement('a');
      link.href = value;
      link.textContent = 'Address fields';
      cell.append(link);
    } else cell.textContent = value;
    row.append(label, cell);
    block.append(row);
  });
  section.append(block);
  window.history.replaceState(null, '', '/checkout');
}
await import('../scripts/scripts.js');
