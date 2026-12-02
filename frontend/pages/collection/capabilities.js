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
  prices: '/market/prices', risks: '/risks', weather: '/external/weather', traffic: '/external/traffic',
  warehouses: '/warehouses', samples: '/warehouses/{id}/iot', monitoring: '/warehouses/{id}/monitoring',
  thresholds: '/warehouses/{id}/thresholds'
});

export const warehousePath = (path, id) => path.replace('{id}', encodeURIComponent(id));

export function responseFields(contract, path, names, { list = false } = {}) {
  const resolve = schema => schema?.$ref?.startsWith('#/components/schemas/')
    ? contract.components?.schemas?.[schema.$ref.split('/').at(-1)] : schema;
  const envelope = resolve(contract?.paths?.[`/api${path}`]?.get?.responses?.['200']?.content?.['application/json']?.schema);
  const data = resolve(envelope?.properties?.data);
  const record = list ? resolve(data?.properties?.items?.items) : data;
  return names.every(name => Object.hasOwn(record?.properties ?? {}, name));
}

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

export function hasWarehouseDirectory(contract) {
  return supports(contract, 'get', supplemental.warehouses, { query: ['page', 'page_size', 'depot_id'], permission: 'data:read' });
}
