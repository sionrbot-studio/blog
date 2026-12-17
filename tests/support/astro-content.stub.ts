// Only the unit test project aliases astro:content here. Publishing must use real Astro builds.
const message = 'astro:content is unavailable in unit tests; use a real Astro build instead.';

export function getCollection(): never {
  throw new Error(message);
}

export function getEntry(): never {
  throw new Error(message);
}

export function render(): never {
  throw new Error(message);
}
