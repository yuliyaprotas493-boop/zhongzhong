export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.css')) return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.endsWith('.vue')) return { url: 'data:text/javascript,export default {}', shortCircuit: true };
  try { return await nextResolve(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.') && !/\.(ts|js|json|mjs)$/.test(specifier)) {
      for(const suffix of ['.ts','/index.ts']) {
        try { return await nextResolve(specifier+suffix,context); } catch {}
      }
    }
    throw error;
  }
}
