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

// ---------- Build node list with paths (elements AND their text children) ----------
function buildNodeList(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const list = [];
  walk(doc.documentElement, '', list);
  return list;
}

function walk(node, path, list) {
  if (node.nodeType !== 1) return;

  const tag = node.tagName.toLowerCase();
  const attrs = {};
  for (const a of node.attributes) {
    const name = a.name.toLowerCase();
    let val = a.value.trim().replace(/\s+/g, ' ');
    if (name === 'style') val = normalizeStyleValue(val);
    attrs[name] = val;
  }
  list.push({ path, tag, attrs, type: 'element' });

  const childCount = {};
  for (const child of node.childNodes) {
    if (child.nodeType === 1) {
      const childTag = child.tagName.toLowerCase();
      const idx = childCount[childTag] || 0;
      childCount[childTag] = idx + 1;
      const childPath = `${path}/${childTag}[${idx}]`;
      walk(child, childPath, list);
    } else if (child.nodeType === 3) {
      const t = child.textContent.replace(/\s+/g, ' ').trim();
      if (t) {
        const idx = childCount['#text'] || 0;
        childCount['#text'] = idx + 1;
        list.push({ path: `${path}/#text[${idx}]`, text: t, type: 'text' });
      }
    }
  }
}

// ---------- Diff by path ----------
function diffByPath(listA, listB) {
  const mapA = {}, mapB = {};
  for (const n of listA) mapA[n.path] = n;
  for (const n of listB) mapB[n.path] = n;

  const allPaths = new Set([...Object.keys(mapA), ...Object.keys(mapB)]);
  const diffs = [];

  for (const p of allPaths) {
    const a = mapA[p], b = mapB[p];
    if (!a || !b) {
      diffs.push({ path: p, a, b, changedAttrs: null });
      continue;
    }
    if (a.type === 'element' && b.type === 'element') {
      if (a.tag !== b.tag) {
        diffs.push({ path: p, a, b, changedAttrs: null });
      } else {
        const keys = new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)]);
        const changed = [];
        for (const k of keys) {
          if (a.attrs[k] !== b.attrs[k]) changed.push(k);
        }
        if (changed.length) {
          diffs.push({ path: p, a, b, changedAttrs: changed });
        }
      }
    } else if (a.type === 'text' && b.type === 'text') {
      if (a.text !== b.text) {
        diffs.push({ path: p, a, b, changedAttrs: null });
      }
    } else {
      diffs.push({ path: p, a, b, changedAttrs: null });
    }
  }
  return diffs;
}

function renderElement(node, changedAttrs) {
  if (!node) return '<span style="color:#94a3b8;font-style:italic">(missing)</span>';

  if (node.type === 'text') {
    return `<span class="diff-text">"${escapeHtml(node.text)}"</span>`;
  }

  const changedSet = new Set(changedAttrs || []);
  const attrHtml = Object.keys(node.attrs).map(k => {
    const val = escapeHtml(node.attrs[k]);
    if (changedSet.has(k)) {
      return `<mark class="diff-attr">${escapeHtml(k)}="${val}"</mark>`;
    }
    return `<span class="attr-plain">${escapeHtml(k)}="${val}"</span>`;
  }).join(' ');

  return `<span class="tag-open">&lt;${escapeHtml(node.tag)}</span>` +
    (attrHtml ? ' ' + attrHtml : '') +
    `<span class="tag-open">&gt;</span>`;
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
    const listA = buildNodeList(a);
    const listB = buildNodeList(b);
    const diffs = diffByPath(listA, listB);

    detailHtml += `<div class="diff-list">`;
    diffs.forEach((d, i) => {
      const num = i + 1;
      const friendly = describePath(d.path);
      detailHtml += `
        <div class="diff-card">
          <div class="diff-header">
            <span class="diff-num">${num}</span>
            <span class="diff-where">${escapeHtml(friendly)}</span>
          </div>
          <div class="diff-pair">
            <div class="diff-side">
              <div class="diff-side-label">A</div>
              <div class="diff-value">${renderElement(d.a, d.changedAttrs)}</div>
            </div>
            <div class="diff-side">
              <div class="diff-side-label">B</div>
              <div class="diff-value">${renderElement(d.b, d.changedAttrs)}</div>
            </div>
          </div>
        </div>
      `;
    });
    detailHtml += `</div>`;
  }

  if (!straySame) {
    detailHtml += `<div class="diff-list"><div class="diff-card">
      <div class="diff-header"><span class="diff-num">!</span><span class="diff-where">Stray closing tag mismatch</span></div>
      <div class="diff-pair">
        <div class="diff-side"><div class="diff-side-label">A</div><div class="diff-value">${strayA.length ? '<mark class="diff-attr">' + escapeHtml(strayA.join(', ')) + '</mark>' : '<span style="color:#94a3b8">none</span>'}</div></div>
        <div class="diff-side"><div class="diff-side-label">B</div><div class="diff-value">${strayB.length ? '<mark class="diff-attr">' + escapeHtml(strayB.join(', ')) + '</mark>' : '<span style="color:#94a3b8">none</span>'}</div></div>
      </div>
    </div></div>`;
  }

  return { className: 'no', text: 'NO — different result', detailHtml };
}

function describePath(path) {
  if (!path) return '(root)';
  const parts = path.split('/').filter(Boolean);
  return parts.map(p => p.replace(/\[\d+\]$/, '')).join(' > ');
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

  const out = document.getElementById('result');
  if (out) renderInto(out, res);

  const content = document.getElementById('modal-content');
  content.className = res.className;
  content.innerHTML = res.text + res.detailHtml;

  renderPreview(document.getElementById('preview-a'), taA.value);
  renderPreview(document.getElementById('preview-b'), taB.value);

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

document.getElementById('btn-compare').addEventListener('click', compare);
document.getElementById('btn-result').addEventListener('click', showResult);

const elA = document.getElementById('a');
const elB = document.getElementById('b');

let compareTimer = null;
function scheduleCompare() {
  clearTimeout(compareTimer);
  compareTimer = setTimeout(compare, 150);
}

elA.addEventListener('input', scheduleCompare);
elB.addEventListener('input', scheduleCompare);

console.log('HTML Compare loaded — v18 (tag + text path tracking)');