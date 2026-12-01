const contracts = new WeakMap();

export function serverContract(ctx) {
  if (!contracts.has(ctx)) {
    contracts.set(ctx, ctx.api('/openapi.json', { rawJson: true }).catch(error => {
      if (error.status === 403 || error.status === 404) return null;
      throw error;
    }));
  }
  return contracts.get(ctx);
}

export const supplemental = Object.freeze({
  prices: '/prices', priceAlarms: '/prices/alarms', weather: '/weather/current', traffic: '/traffic/routes',
  rooms: '/storage-rooms'
});

export function supports(contract, method, path, { query = [], body = [], permission } = {}) {
  const operation = contract?.paths?.[`/api${path}`]?.[method];
  if (!['implemented', 'readonly'].includes(operation?.['x-implementation'])) return false;
  if (method !== 'get' && operation['x-implementation'] !== 'implemented') return false;
  if (permission && operation['x-permission'] !== permission) return false;
  if (!query.every(name => operation.parameters?.some(field => field.in === 'query' && field.name === name))) return false;
  if (!body.length) return true;
  const schema = operation.requestBody?.content?.['application/json']?.schema;
  const properties = (schema?.$ref?.startsWith('#/components/schemas/')
    ? contract.components?.schemas?.[schema.$ref.split('/').at(-1)] : schema)?.properties;
  return body.every(name => Object.hasOwn(properties ?? {}, name));
}

export function hasRoomDirectory(contract) {
  return supports(contract, 'get', supplemental.rooms, { query: ['page', 'page_size'], permission: 'data:read' });
}
