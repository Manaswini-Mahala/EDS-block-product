export default Object.freeze({
  mode: 'mock',
  backendOrigin: 'http://localhost:3002',
  allowedOrigins: Object.freeze(['http://localhost:3000', 'http://localhost:4191']),
  timeoutMs: 45000,
  maximumBytes: 1048576,
});
