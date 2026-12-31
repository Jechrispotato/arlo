type Props = Record<string, unknown>;
type Child = Node | string | null | undefined | false;

/** Tiny element builder. Text is always set as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value as EventListener);
    else if (name in el && !name.includes('-') && name !== 'list') (el as unknown as Props)[name] = value;
    else el.setAttribute(name, value === true ? '' : String(value));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

// One stroke weight throughout.
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9v.01',
  adjust: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4',
  text: 'M5 7V5h14v2M12 5v14M9 19h6',
  style: 'M5 4h14v16H5zM5 14h14M8 17h6',
  add: 'M12 5v14M5 12h14',
};
export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

/** Rating as text for lists and screen readers. */
export const stars = (n: number) => '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '');
