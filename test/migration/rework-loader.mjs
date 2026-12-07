export async function resolve(specifier, context, next) {
  if (specifier === 'cross-spawn' || specifier === '@larksuiteoapi/node-sdk') {
    return { url: new URL('./rework-fixtures.mjs', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
