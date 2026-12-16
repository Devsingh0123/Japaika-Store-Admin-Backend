import { AppError } from './http.js';

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ul',
  'ol',
  'li',
  'blockquote',
  'hr',
  'a',
  'code',
  'pre',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'sub',
  'sup',
]);

const VOID_HTML_TAGS = new Set(['br', 'hr']);

const DANGEROUS_HTML_PATTERNS = [
  /<\s*script\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /<\s*svg\b/i,
  /<\s*math\b/i,
  /<\s*form\b/i,
  /<\s*input\b/i,
  /<\s*button\b/i,
  /<\s*textarea\b/i,
  /<\s*select\b/i,
  /<\s*meta\b/i,
  /<\s*link\b/i,
  /<\s*base\b/i,
  /\bon[a-z]+\s*=/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
  /expression\s*\(/i,
];

function escapeHtmlAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeBasicEntities(value) {
  return String(value)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractRawAttribute(attrsText, attrName) {
  const quotedDouble = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i').exec(attrsText);
  if (quotedDouble) return quotedDouble[1];

  const quotedSingle = new RegExp(`\\b${attrName}\\s*=\\s*'([^']*)'`, 'i').exec(attrsText);
  if (quotedSingle) return quotedSingle[1];

  const unquoted = new RegExp(`\\b${attrName}\\s*=\\s*([^\\s"'>]+)`, 'i').exec(attrsText);
  return unquoted ? unquoted[1] : null;
}

export function validateSafeHref(rawHref) {
  if (typeof rawHref !== 'string') return null;
  const decoded = decodeBasicEntities(rawHref).trim();
  if (!decoded) return null;

  if (/[\x00-\x1F\x7F]/.test(decoded)) {
    return null;
  }

  if (
    (decoded.startsWith('/') && !decoded.startsWith('//')) ||
    decoded.startsWith('#')
  ) {
    return decoded;
  }

  try {
    const parsed = new URL(decoded);
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(parsed.protocol)) {
      return decoded;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Sanitizes rich-text HTML using a strict tag allowlist and active-content rejection.
 * Shared across Legal Pages, FAQs, and Product detail sections.
 */
export function sanitizeRichTextHtml(
  rawContent,
  {
    maxLength = 50000,
    field = 'content',
    label = 'Rich text content',
  } = {}
) {
  if (typeof rawContent !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', `${label} must be a string.`, [
      { field, message: `${field} must be a string.` },
    ]);
  }

  const normalized = rawContent.replace(/\r\n?/g, '\n').trim();

  if (normalized.length > maxLength) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${label} must not exceed ${maxLength} characters.`,
      [{ field, message: `${field} exceeds maximum allowed length.` }]
    );
  }

  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(normalized)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${label} contains unsupported control characters.`,
      [{ field, message: `Unsupported control characters in ${field}.` }]
    );
  }

  for (const pattern of DANGEROUS_HTML_PATTERNS) {
    if (pattern.test(normalized)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${label} contains unsafe HTML tags, scripts, or event handlers.`,
        [{ field, message: 'Unsafe HTML or script payload detected.' }]
      );
    }
  }

  // Strip benign HTML comments and pasted Word/Docs style/xml blocks cleanly
  const withoutComments = normalized
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<xml\b[^>]*>[\s\S]*?<\/xml>/gi, '');

  const sanitized = withoutComments.replace(
    /<\s*(\/?)\s*([a-zA-Z0-9:-]+)([^>]*)>/g,
    (_match, slash, rawTagName, attrsText = '') => {
      const isClosing = slash === '/';
      let tag = String(rawTagName).toLowerCase();

      if (tag === 'div') {
        tag = 'p';
      }

      if (!ALLOWED_HTML_TAGS.has(tag)) {
        return '';
      }

      if (VOID_HTML_TAGS.has(tag)) {
        return isClosing ? '' : `<${tag}>`;
      }

      if (isClosing) {
        return `</${tag}>`;
      }

      if (tag === 'a') {
        const rawHref = extractRawAttribute(attrsText, 'href');
        if (rawHref === null) {
          return '<a>';
        }
        const safeHref = validateSafeHref(rawHref);
        if (!safeHref) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `Links inside ${label.toLowerCase()} must use relative paths (/...), anchors (#...), http(s)://, mailto:, or tel:.`,
            [{ field, message: 'Unsafe link href protocol detected.' }]
          );
        }
        const target = extractRawAttribute(attrsText, 'target');
        const targetAttr =
          target && target.toLowerCase() === '_blank'
            ? ' target="_blank" rel="noopener noreferrer"'
            : '';
        return `<a href="${escapeHtmlAttribute(safeHref)}"${targetAttr}>`;
      }

      if (tag === 'th' || tag === 'td') {
        const parts = [];
        for (const spanAttr of ['colspan', 'rowspan']) {
          const rawVal = extractRawAttribute(attrsText, spanAttr);
          if (rawVal && /^\d+$/.test(rawVal)) {
            const num = Number(rawVal);
            if (num >= 1 && num <= 20) {
              parts.push(`${spanAttr}="${num}"`);
            }
          }
        }
        return parts.length > 0 ? `<${tag} ${parts.join(' ')}>` : `<${tag}>`;
      }

      return `<${tag}>`;
    }
  );

  return sanitized.trim();
}

export function extractPlainTextFromHtml(html) {
  if (!html) return '';
  const withBreaks = String(html)
    .replace(/<\s*br\s*\/?>/gi, ' ')
    .replace(/<\/\s*(p|h[1-6]|li|blockquote|pre|tr|th|td)\s*>/gi, ' ');
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(stripped).replace(/\s+/g, ' ').trim();
}

export function buildExcerpt(plainText, maxLength = 180) {
  if (!plainText) return '';
  if (plainText.length <= maxLength) return plainText;
  return `${plainText.slice(0, maxLength - 1).trimEnd()}…`;
}
