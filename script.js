const VOID_TAGS = new Set([
  'area','base','br','col','embed','hr','img','input',
  'link','meta','param','source','track','wbr'
]);

function normalize(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return serialize(doc.documentElement);
}

function normalizeStyleValue(v) {
  return v.split(';').map(s => s.trim()).filter(Boolean).sort().join(';');
}

function serialize(node) {
  if (node.nodeType === 3) {
    const t = node.textContent.replace(/\s+/g, ' ').trim();
    return t ? `T(${t})` : '';
  }
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();
  const attrs = Array.from(node.attributes).map(a => {
    const name = a.name.toLowerCase();
    let val = a.value.trim().replace(/\s+/g, ' ');
    if (name === 'style') val = normalizeStyleValue(val);
    return `${name}="${val}"`;
  }).sort().join(' ');
  const kids = Array.from(node.childNodes).map(serialize).filter(Boolean).join('');
  return `<${tag}${attrs ? ' ' + attrs : ''}>${kids}</${tag}>`;
}

function strayClosingTags(html) {
  const openCount = {};
  const stray = [];
  const re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
  let m;
  while ((m = re.exec(html))) {
    const isClose = m[1] === '/';
    const name = m[2].toLowerCase();
    if (VOID_TAGS.has(name)) continue;
    if (!isClose) openCount[name] = (openCount[name] || 0) + 1;
    else {
      if ((openCount[name] || 0) > 0) openCount[name]--;
      else stray.push(name);
    }
  }
  return stray;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[c]);
}

function tokenize(s) {
  return s.match(/<[^>]+>|[A-Za-z0-9]+|[^\sA-Za-z0-9]+|\s+/g) || [];
}

function tokenDiff(aTokens, bTokens) {
  const n = aTokens.length, m = bTokens.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aTokens[i] === bTokens[j]
        ? 1 + dp[i + 1][j + 1]
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const aDiff = new Array(n).fill(true);
  const bDiff = new Array(m).fill(true);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (aTokens[i] === bTokens[j]) {
      aDiff[i] = false; bDiff[j] = false; i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }

  const aRuns = [], bRuns = [];
  let k = 0;
  while (k < n) {
    if (aDiff[k]) {
      const start = k;
      while (k < n && aDiff[k]) k++;
      aRuns.push([start, k - 1]);
    } else k++;
  }
  k = 0;
  while (k < m) {
    if (bDiff[k]) {
      const start = k;
      while (k < m && bDiff[k]) k++;
      bRuns.push([start, k - 1]);
    } else k++;
  }

  const aNum = new Array(n).fill(0);
  const bNum = new Array(m).fill(0);
  const maxRuns = Math.max(aRuns.length, bRuns.length);
  for (let r = 0; r < maxRuns; r++) {
    const num = r + 1;
    if (aRuns[r]) for (let t = aRuns[r][0]; t <= aRuns[r][1]; t++) aNum[t] = num;
    if (bRuns[r]) for (let t = bRuns[r][0]; t <= bRuns[r][1]; t++) bNum[t] = num;
  }

  return { aDiff, bDiff, aNum, bNum };
}

function renderDiff(tokens, flags, nums, windowRadius = 8) {
  const firstDiffIdx = flags.indexOf(true);
  if (firstDiffIdx === -1) return escapeHtml(tokens.join(''));

  const start = Math.max(0, firstDiffIdx - windowRadius);
  const lastDiffIdx = flags.lastIndexOf(true);
  const end = Math.min(tokens.length, lastDiffIdx + windowRadius + 1);

  let outHtml = start > 0 ? '…' : '';
  let currentRun = 0;
  for (let k = start; k < end; k++) {
    if (flags[k]) {
      if (nums[k] !== currentRun) {
        currentRun = nums[k];
        outHtml += `<sup>${currentRun}</sup>`;
      }
      outHtml += `<mark>${escapeHtml(tokens[k])}</mark>`;
    } else {
      outHtml += escapeHtml(tokens[k]);
      currentRun = 0;
    }
  }
  if (end < tokens.length) outHtml += '…';
  return outHtml;
}

function computeResult() {
  const taA = document.getElementById('a');
  const taB = document.getElementById('b');
  if (!taA || !taB) return null;

  const a = taA.value;
  const b = taB.value;

  if (!a.trim() || !b.trim()) {
    return { className: 'warn', text: 'Please paste HTML into both boxes.', detailHtml: '' };
  }

  const na = normalize(a);
  const nb = normalize(b);
  const domSame = na === nb;

  const strayA = strayClosingTags(a);
  const strayB = strayClosingTags(b);
  const straySame = JSON.stringify(strayA) === JSON.stringify(strayB);

  if (domSame && straySame) {
    return { className: 'yes', text: 'YES — same result', detailHtml: '' };
  }

  let detailHtml = '';

  if (!domSame) {
    const ta = tokenize(na);
    const tb = tokenize(nb);
    const { aDiff, bDiff, aNum, bNum } = tokenDiff(ta, tb);
    detailHtml += `<span class="detail">
      <b>A:</b> <code>${renderDiff(ta, aDiff, aNum)}</code><br>
      <b>B:</b> <code>${renderDiff(tb, bDiff, bNum)}</code>
    </span>`;
  }

  if (!straySame) {
    detailHtml += `<span class="detail">
      Stray closing tag in A: <b>${strayA.length ? '<mark>' + escapeHtml(strayA.join(', ')) + '</mark>' : 'none'}</b><br>
      Stray closing tag in B: <b>${strayB.length ? '<mark>' + escapeHtml(strayB.join(', ')) + '</mark>' : 'none'}</b>
    </span>`;
  }

  return { className: 'no', text: 'NO — different result', detailHtml };
}

function renderInto(target, res) {
  target.className = res.className;
  target.innerHTML = res.text + res.detailHtml;
}

function compare() {
  const out = document.getElementById('result');
  const res = computeResult();
  if (!out || !res) return;
  renderInto(out, res);
}

function renderPreview(iframe, html) {
  iframe.srcdoc = html || '<!DOCTYPE html><html><body></body></html>';
}

function showResult() {
  const taA = document.getElementById('a');
  const taB = document.getElementById('b');
  const res = computeResult();
  if (!res) return;

  // Update inline result too
  const out = document.getElementById('result');
  if (out) renderInto(out, res);

  // Fill popup header
  const content = document.getElementById('modal-content');
  content.className = res.className;
  content.innerHTML = res.text + res.detailHtml;

  // Render both snippets live
  renderPreview(document.getElementById('preview-a'), taA.value);
  renderPreview(document.getElementById('preview-b'), taB.value);

  // Open popup
  document.getElementById('modal-backdrop').classList.add('open');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.remove('open');
}

document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

// ---------- Button wiring ----------
document.getElementById('btn-compare').addEventListener('click', compare);
document.getElementById('btn-result').addEventListener('click', showResult);

// ---------- Auto-compare on edit (no reload) ----------
const elA = document.getElementById('a');
const elB = document.getElementById('b');

let compareTimer = null;
function scheduleCompare() {
  clearTimeout(compareTimer);
  compareTimer = setTimeout(compare, 150);
}

elA.addEventListener('input', scheduleCompare);
elB.addEventListener('input', scheduleCompare);

console.log('HTML Compare loaded — two buttons (Compare + Show Result)');