// Strict allowlist HTML sanitizer for SiMantri rich-text editors.
// Blocks <script>, <iframe>, <object>, <embed>, inline event handlers (on*),
// and dangerous URL schemes (javascript:, vbscript:, non-image data:).

const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
]);

const ALLOWED_URL_ATTRS = new Set(['href', 'src']);

function isSafeUrl(val: string, attrName: string): boolean {
  const trimmed = String(val || '').trim().toLowerCase();
  if (!trimmed) return true;
  if (trimmed.startsWith('javascript:') || trimmed.startsWith('vbscript:')) return false;
  if (trimmed.startsWith('data:')) {
    return attrName === 'src' && /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(trimmed);
  }
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('mailto:')
  );
}

export function sanitizeSafeHtml(dirtyHtml: string): string {
  if (!dirtyHtml || typeof dirtyHtml !== 'string') return '';
  if (typeof DOMParser === 'undefined') {
    return dirtyHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(dirtyHtml, 'text/html');

  const cleanNode = (node: Node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        const tag = el.tagName.toLowerCase();
        if (FORBIDDEN_TAGS.has(tag)) {
          el.remove();
          continue;
        }
        // Remove all inline event handlers and unsafe URLs
        const attrs = Array.from(el.attributes);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
            el.removeAttribute(attr.name);
            continue;
          }
          if (ALLOWED_URL_ATTRS.has(name) && !isSafeUrl(attr.value, name)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'style' && /expression\s*\(|javascript\s*:|url\s*\(\s*['"]?javascript/i.test(attr.value)) {
            el.removeAttribute(attr.name);
          }
        }
        cleanNode(el);
      } else if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
      }
    }
  };

  cleanNode(doc.body);
  return doc.body.innerHTML;
}
