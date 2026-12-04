const VI_DIGIT_WORDS: Record<string, number> = {
  không: 0,
  linh: 0,
  lẻ: 0,
  một: 1,
  mốt: 1,
  hai: 2,
  ba: 3,
  bốn: 4,
  tư: 4,
  năm: 5,
  lăm: 5,
  nhăm: 5,
  sáu: 6,
  bảy: 7,
  bẩy: 7,
  tám: 8,
  chín: 9,
};

function parseVietnameseUnderThousand(phrase: string): number | null {
  const tokens = phrase
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let i = 0;
  let matched = false;

  // Handle "trăm" (hundreds)
  const tramIdx = tokens.indexOf('trăm');
  if (tramIdx !== -1) {
    const hVal = tramIdx === 0 ? 1 : VI_DIGIT_WORDS[tokens[tramIdx - 1]];
    if (hVal === undefined) return null;
    total += hVal * 100;
    matched = true;
    i = tramIdx + 1;
    if (tokens[i] === 'rưỡi') {
      total += 50;
      return total;
    }
  }

  // Handle "mười" / "mươi" / "chục"
  if (i < tokens.length) {
    if (tokens[i] === 'mười') {
      total += 10;
      matched = true;
      i += 1;
      if (i < tokens.length && VI_DIGIT_WORDS[tokens[i]] !== undefined) {
        total += VI_DIGIT_WORDS[tokens[i]];
        i += 1;
      }
    } else if (
      i + 1 < tokens.length &&
      (tokens[i + 1] === 'mươi' || tokens[i + 1] === 'chục') &&
      VI_DIGIT_WORDS[tokens[i]] !== undefined
    ) {
      total += VI_DIGIT_WORDS[tokens[i]] * 10;
      matched = true;
      i += 2;
      if (i < tokens.length && VI_DIGIT_WORDS[tokens[i]] !== undefined) {
        total += VI_DIGIT_WORDS[tokens[i]];
        i += 1;
      }
    } else if (
      (tokens[i] === 'linh' || tokens[i] === 'lẻ') &&
      i + 1 < tokens.length &&
      VI_DIGIT_WORDS[tokens[i + 1]] !== undefined
    ) {
      total += VI_DIGIT_WORDS[tokens[i + 1]];
      matched = true;
      i += 2;
    } else if (VI_DIGIT_WORDS[tokens[i]] !== undefined) {
      const first = VI_DIGIT_WORDS[tokens[i]];
      if (i + 1 < tokens.length && VI_DIGIT_WORDS[tokens[i + 1]] !== undefined && tramIdx === -1) {
        // Spoken shorthand like "hai lăm" = 25, "ba lăm" = 35
        total += first * 10 + VI_DIGIT_WORDS[tokens[i + 1]];
        matched = true;
        i += 2;
      } else {
        total += first;
        matched = true;
        i += 1;
      }
    }
  }

  return matched && i === tokens.length && total > 0 ? total : null;
}

export function normalizeSpokenVietnameseAmounts(input: string): string {
  let text = input.trim().replace(/[.,!?]+$/g, '');

  text = text.replace(/\bnửa\s+triệu\b/gi, '500k');
  text = text.replace(/\b(\d+)\s*(?:tr|triệu|m)\s*rưỡi\b/gi, (_, d) => `${d}tr5`);
  text = text.replace(/\b(một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín)\s+(?:triệu|củ)\s+rưỡi\b/gi, (_, w) => {
    const n = VI_DIGIT_WORDS[w.toLowerCase()];
    return n !== undefined ? `${n}tr5` : _;
  });
  text = text.replace(
    /\b(một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín)\s+(?:triệu|củ)\s+(một|hai|ba|bốn|tư|năm|sáu|bảy|bẩy|tám|chín|\d+)\b(?!\s*(?:mươi|chục|trăm|nghìn|ngàn|k)\b)/gi,
    (full, w1, w2) => {
      const n1 = VI_DIGIT_WORDS[w1.toLowerCase()];
      const n2 = /^\d+$/.test(w2) ? w2 : VI_DIGIT_WORDS[w2.toLowerCase()];
      return n1 !== undefined && n2 !== undefined ? `${n1}tr${n2}` : full;
    },
  );

  const wordNumPattern =
    /\b((?:(?:một|hai|ba|bốn|tư|năm|sáu|bảy|bẩy|tám|chín)\s+)?(?:trăm(?:\s+rưỡi)?(?:\s+(?:linh|lẻ))?|(?:mười|(?:hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín)\s+(?:mươi|chục))|một|hai|ba|bốn|năm|sáu|bảy|bẩy|tám|chín)(?:\s+(?:mười|mươi|chục|linh|lẻ|một|mốt|hai|ba|bốn|tư|năm|lăm|nhăm|sáu|bảy|bẩy|tám|chín)){0,4})\s*(nghìn|ngàn|k|triệu|củ)\b/gi;

  text = text.replace(wordNumPattern, (full, numWords: string, unit: string) => {
    const val = parseVietnameseUnderThousand(numWords);
    if (val === null) return full;
    const u = unit.toLowerCase();
    return u === 'triệu' || u === 'củ' ? `${val}tr` : `${val}k`;
  });

  text = text.replace(/\b(\d+)\s*chục\b/gi, (_, d) => `${parseInt(d, 10) * 10}k`);
  text = text.replace(/\b(\d+)tr\s+(\d+)k\b/gi, (_, m, k) => `${parseInt(m, 10) * 1_000_000 + parseInt(k, 10) * 1_000}`);

  return text;
}

function parseAmountToken(rawToken: string): number | null {
  const s = rawToken.trim().toLowerCase().replace(/\s*(?:đồng|vnd|đ)$/, '');

  const trSplit = s.match(/^(\d+)\s*(?:tr|triệu|m|củ)\s*(\d+)$/);
  if (trSplit) {
    const major = parseInt(trSplit[1], 10);
    const minorStr = trSplit[2];
    const minor = parseInt(minorStr, 10) * Math.pow(10, Math.max(0, 6 - minorStr.length));
    return major * 1_000_000 + minor;
  }

  const unitMatch = s.match(/^(\d+(?:[.,]\d+)?)\s*(k|ng|nghìn|ngàn|tr|triệu|m|củ)$/);
  if (unitMatch) {
    const numStr = unitMatch[1];
    const unit = unitMatch[2];
    const mult = unit === 'tr' || unit === 'triệu' || unit === 'm' || unit === 'củ' ? 1_000_000 : 1_000;
    const normalized = /^\d{1,3}(?:[.,]\d{3})+$/.test(numStr)
      ? parseInt(numStr.replace(/[.,]/g, ''), 10)
      : parseFloat(numStr.replace(',', '.'));
    return Math.round(normalized * mult);
  }

  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d{4,}$/.test(s)) {
    const val = parseInt(s.replace(/[.,]/g, ''), 10);
    return val >= 1000 ? val : null;
  }

  return null;
}

export function parseQuickEntry(input: string): {
  amount: number | null;
  title: string;
  detectedType?: 'EXPENSE' | 'CONTRIBUTION';
} {
  const normalized = normalizeSpokenVietnameseAmounts(input);
  if (!normalized) return { amount: null, title: '' };

  let detectedType: 'EXPENSE' | 'CONTRIBUTION' | undefined;
  if (/^(?:thu\s+quỹ|đóng\s+quỹ|nộp\s+quỹ|thu\s+tiền|contribute)(?=\s|$)/i.test(normalized)) {
    detectedType = 'CONTRIBUTION';
  } else if (/^(?:chi\s+tiêu|chi\s+|trả\s+|mua\s+|expense\s+)/i.test(normalized)) {
    detectedType = 'EXPENSE';
  }

  const explicitTokenPattern =
    '(?:\\d+\\s*(?:tr|triệu|m|củ)\\s*\\d+(?:\\s*(?:đồng|vnd|đ))?|\\d+(?:[.,]\\d+)?\\s*(?:k|ng|nghìn|ngàn|tr|triệu|m|củ)(?:\\s*(?:đồng|vnd|đ))?|\\d{1,3}(?:[.,]\\d{3})+(?:\\s*(?:đồng|vnd|đ))?|\\d{4,}\\s*(?:đồng|vnd|đ))';
  const bareNumberPattern = '\\d{4,}';

  const cleanTitle = (raw: string) => raw.replace(/\s+/g, ' ').replace(/^[\s,-]+|[\s,-]+$/g, '').trim();

  const tryExtractWithPattern = (pattern: string) => {
    const startRegex = new RegExp(`^(${pattern})(?:\\s+(.*))?$`, 'i');
    const startMatch = normalized.match(startRegex);
    if (startMatch) {
      const amt = parseAmountToken(startMatch[1]);
      if (amt !== null) {
        return { amount: amt, title: cleanTitle(startMatch[2] || ''), detectedType };
      }
    }

    const endRegex = new RegExp(`^(.*?)\\s+(${pattern})$`, 'i');
    const endMatch = normalized.match(endRegex);
    if (endMatch) {
      const amt = parseAmountToken(endMatch[2]);
      if (amt !== null) {
        return { amount: amt, title: cleanTitle(endMatch[1] || ''), detectedType };
      }
    }

    const midRegex = new RegExp(`(^|\\s)(${pattern})(?=\\s|$)`, 'i');
    const midMatch = normalized.match(midRegex);
    if (midMatch && midMatch.index !== undefined) {
      const amt = parseAmountToken(midMatch[2]);
      if (amt !== null) {
        const before = normalized.slice(0, midMatch.index);
        const after = normalized.slice(midMatch.index + midMatch[0].length);
        return { amount: amt, title: cleanTitle(`${before} ${after}`), detectedType };
      }
    }
    return null;
  };

  return (
    tryExtractWithPattern(explicitTokenPattern) ||
    tryExtractWithPattern(bareNumberPattern) || {
      amount: null,
      title: cleanTitle(normalized),
      detectedType,
    }
  );
}
