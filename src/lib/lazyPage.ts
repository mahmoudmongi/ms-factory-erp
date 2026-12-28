import { lazy, type ComponentType } from "react";

type PageModule = { default: ComponentType<any> };

function hasComponent(value: unknown) {
  return typeof value === "function" || (typeof value === "object" && value !== null);
}

// A page chunk can resolve to a module without a usable component when the
// browser or the service worker hands back a stale or partial asset. React then
// throws "Cannot read properties of undefined (reading 'default')", the boundary
// retries the same cached payload and the section stays broken until a manual
// reload. Turning it into a chunk-load failure gives the boundary the reload
// path and records the module that failed. The module type is kept so every page
// still type-checks against its own props.
export function lazyPage<M extends PageModule>(loader: () => Promise<M>) {
  return lazy<M["default"]>(async () => {
    const module = await loader();
    if (!hasComponent(module?.default)) {
      throw new Error(`Page module is empty or has no default export (${loader.toString().slice(0, 120)})`);
    }
    return module as { default: M["default"] };
  });
}
