const UNREACHABLE = -1073741824;
const NO_NEWLINE = 1073741824;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

function tokenize(text, intern, previous) {
  const parts = text.split('\n');
  const endsWithNewline = text.endsWith('\n');
  const count = text === '' ? 0 : parts.length - (endsWithNewline ? 1 : 0);
  // One spare slot lets each middle end at a distinct integer sentinel.
  const ids = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) {
    const part = parts[i];
    const previousId = previous === undefined ? 0 : previous.ids[i];
    // An equal part at the same position already has its shared Map ID.
    let id = previousId > 0 && part === previous.parts[i] ?
      previousId & (NO_NEWLINE - 1) : intern.get(part);
    if (id === undefined) {
      id = intern.size + 1;
      intern.set(part, id);
    }
    ids[i] = id;
  }
  if (count !== 0 && !endsWithNewline) ids[count - 1] += NO_NEWLINE;
  return { parts, ids, count, newlineLimit: endsWithNewline ? count : count - 1 };
}

function appendRun(runs, kind, count) {
  if (count === 0) return;
  const length = runs.length;
  if (length !== 0 && runs[length - 2] === kind) {
    runs[length - 1] += count;
  } else {
    runs.push(kind, count);
  }
}

function middleRuns(a, b, offset, oldLength, newLength, runs, uniqueCount) {
  if (oldLength === 0) {
    appendRun(runs, INSERT, newLength);
    return;
  }
  if (newLength === 0) {
    appendRun(runs, DELETE, oldLength);
    return;
  }

  // Unmatched line multiplicities give a lower bound on edit distance.
  // Reserve those necessarily visited rows up front, avoiding large copies.
  // Ignoring the final-newline bit can only weaken this lower bound.
  const frequencies = new Int32Array(uniqueCount + 1);
  let lowerBound = oldLength + newLength;
  for (let i = offset; i < offset + oldLength; i++) {
    frequencies[a[i] & (NO_NEWLINE - 1)]++;
  }
  for (let i = offset; i < offset + newLength; i++) {
    const id = b[i] & (NO_NEWLINE - 1);
    if (frequencies[id] > 0) {
      frequencies[id]--;
      lowerBound -= 2;
    }
  }
  // Trimming is complete; suffix IDs are no longer needed. Distinct end
  // sentinels make each forward snake stop without inner-loop bounds tests.
  a[offset + oldLength] = 0;
  b[offset + newLength] = -1;
  const maxDepth = oldLength + newLength;
  const oldLast = oldLength - 1;
  const newLast = newLength - 1;
  const maxEntries = (maxDepth + 1) * (maxDepth + 2) / 2;
  const initialEntries = Math.max(Math.min(4096, maxEntries),
    (lowerBound + 1) * (lowerBound + 2) / 2);
  let triangle = new Int32Array(initialEntries);
  let triangleLength = initialEntries;
  let previousRow = new Int32Array(maxDepth + 2);
  let currentRow = new Int32Array(maxDepth + 2);
  previousRow.fill(UNREACHABLE);
  currentRow.fill(UNREACHABLE);
  let x = -1;
  let y = -1;
  while (a[offset + x + 1] === b[offset + y + 1]) {
    x++;
    y++;
  }
  triangle[0] = previousRow[1] = x;
  let terminalDepth = 0;
  let terminalDiagonal = 0;
  let rowStart = 1;

  if (x + 1 < oldLength || y + 1 < newLength) {
    search: for (let d = 1; d <= maxDepth; d++) {
      const rowLength = d + 1;
      const required = rowStart + rowLength;
      if (required > triangleLength) {
        let largerLength = triangleLength * 2;
        if (largerLength < required) largerLength = required;
        if (largerLength > maxEntries) largerLength = maxEntries;
        const larger = new Int32Array(largerLength);
        larger.set(triangle);
        triangle = larger;
        triangleLength = largerLength;
      }

      const kMin = -d;
      const kMax = d;
      let historyIndex = rowStart;
      for (let j = 0, k = kMin; k <= kMax; j++, k += 2, historyIndex++) {
        const addPrevious = previousRow[j + 1];
        const removePrevious = previousRow[j];
        const remove = removePrevious !== UNREACHABLE &&
          removePrevious + 1 < oldLength ? removePrevious + 1 : UNREACHABLE;
        // An insertion only wins with a strictly larger oldPos; ties delete.
        x = addPrevious > remove && addPrevious - k < newLength ? addPrevious : remove;
        if (x === UNREACHABLE) {
          currentRow[j + 1] = triangle[historyIndex] = UNREACHABLE;
          continue;
        }
        y = x - k;
        while (a[offset + x + 1] === b[offset + y + 1]) {
          x++;
          y++;
        }
        currentRow[j + 1] = triangle[historyIndex] = x;
        if (x === oldLast && y === newLast) {
          terminalDepth = d;
          terminalDiagonal = k;
          break search;
        }
      }
      const swap = previousRow;
      previousRow = currentRow;
      currentRow = swap;
      rowStart += rowLength;
    }
  }

  const reverse = [];
  let k = terminalDiagonal;
  for (let d = terminalDepth; d > 0; d--) {
    const previousStart = d * (d - 1) / 2;
    const j = (k + d) / 2;
    const removePrevious = j > 0 ? triangle[previousStart + j - 1] : UNREACHABLE;
    const addPrevious = j < d ? triangle[previousStart + j] : UNREACHABLE;
    const remove = removePrevious !== UNREACHABLE &&
      removePrevious + 1 < oldLength ? removePrevious + 1 : UNREACHABLE;
    const add = addPrevious !== UNREACHABLE &&
      addPrevious - k < newLength ? addPrevious : UNREACHABLE;
    const deletion = remove >= add;
    const snakeStart = deletion ? remove : add;
    let kept = 0;
    // Bound the reverse snake at its chosen edit: repeated lines may also
    // match across that edit, but those matches belong to the predecessor.
    while (x > snakeStart && a[offset + x] === b[offset + y]) {
      x--;
      y--;
      kept++;
    }
    appendRun(reverse, KEEP, kept);
    appendRun(reverse, deletion ? DELETE : INSERT, 1);
    x = deletion ? removePrevious : addPrevious;
    k += deletion ? -1 : 1;
    y = x - k;
  }
  appendRun(reverse, KEEP, x + 1);
  for (let i = reverse.length - 2; i >= 0; i -= 2) {
    appendRun(runs, reverse[i], reverse[i + 1]);
  }
}

export function run(input) {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Expected an object with string old and new properties');
  }
  const oldText = input.old;
  const newText = input.new;
  if (typeof oldText !== 'string' || typeof newText !== 'string') {
    throw new TypeError('Expected an object with string old and new properties');
  }
  if (oldText === newText) {
    const count = oldText === '' ? 0 :
      oldText.split('\n').length - (oldText.endsWith('\n') ? 1 : 0);
    return 'makefun-diff/1 old=' + count + ' new=' + count +
      ' hunks=0 deleted=0 inserted=0\n';
  }

  const intern = new Map();
  const oldLines = tokenize(oldText, intern);
  const newLines = tokenize(newText, intern, oldLines);
  const a = oldLines.ids;
  const b = newLines.ids;
  const oldCount = oldLines.count;
  const newCount = newLines.count;
  let prefix = 0;
  const shorter = Math.min(oldCount, newCount);
  while (prefix < shorter && a[prefix] === b[prefix]) prefix++;
  let oldEnd = oldCount;
  let newEnd = newCount;
  while (oldEnd > prefix && newEnd > prefix && a[oldEnd - 1] === b[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  const runs = [];
  appendRun(runs, KEEP, prefix);
  middleRuns(a, b, prefix, oldEnd - prefix, newEnd - prefix, runs, intern.size);
  appendRun(runs, KEEP, oldCount - oldEnd);

  const changes = [];
  let oldCursor = 0;
  let newCursor = 0;
  let deleted = 0;
  let inserted = 0;
  let current;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const count = runs[i + 1];
    if (kind === KEEP) {
      oldCursor += count;
      newCursor += count;
      continue;
    }
    if (current === undefined || current.o + current.dels !== oldCursor ||
        current.p + current.ins !== newCursor) {
      current = { o: oldCursor, p: newCursor, dels: 0, ins: 0 };
      changes.push(current);
    }
    if (kind === DELETE) {
      current.dels += count;
      oldCursor += count;
      deleted += count;
    } else {
      current.ins += count;
      newCursor += count;
      inserted += count;
    }
  }

  const output = new Array(oldCount + newCount + changes.length + 1);
  let outputLength = 1;
  const oldParts = oldLines.parts;
  const newParts = newLines.parts;
  const oldNewlineLimit = oldLines.newlineLimit;
  const newNewlineLimit = newLines.newlineLimit;
  let hunks = 0;
  for (let first = 0; first < changes.length;) {
    let last = first;
    while (last + 1 < changes.length &&
           changes[last + 1].o - changes[last].o - changes[last].dels <= 6) last++;
    const firstChange = changes[first];
    const lastChange = changes[last];
    const hunkOldStart = Math.max(0, firstChange.o - 3);
    const hunkNewStart = firstChange.p - (firstChange.o - hunkOldStart);
    const hunkOldEnd = Math.min(oldCount, lastChange.o + lastChange.dels + 3);
    const hunkNewEnd = lastChange.p + lastChange.ins +
      (hunkOldEnd - lastChange.o - lastChange.dels);
    output[outputLength++] = '@ ' + (hunkOldStart + 1) + ' ' + (hunkOldEnd - hunkOldStart) +
      ' ' + (hunkNewStart + 1) + ' ' + (hunkNewEnd - hunkNewStart) + '\n';
    hunks++;
    oldCursor = hunkOldStart;
    for (let c = first; c <= last; c++) {
      const change = changes[c];
      while (oldCursor < change.o) {
        output[outputLength++] = '=' + oldParts[oldCursor] +
          (oldCursor < oldNewlineLimit ? '\n' : '\n%\n');
        oldCursor++;
      }
      const deleteEnd = change.o + change.dels;
      while (oldCursor < deleteEnd) {
        output[outputLength++] = '-' + oldParts[oldCursor] +
          (oldCursor < oldNewlineLimit ? '\n' : '\n%\n');
        oldCursor++;
      }
      const insertEnd = change.p + change.ins;
      for (let p = change.p; p < insertEnd; p++) {
        output[outputLength++] = '+' + newParts[p] + (p < newNewlineLimit ? '\n' : '\n%\n');
      }
    }
    while (oldCursor < hunkOldEnd) {
      output[outputLength++] = '=' + oldParts[oldCursor] +
        (oldCursor < oldNewlineLimit ? '\n' : '\n%\n');
      oldCursor++;
    }
    first = last + 1;
  }
  output[0] = 'makefun-diff/1 old=' + oldCount + ' new=' + newCount +
    ' hunks=' + hunks + ' deleted=' + deleted + ' inserted=' + inserted + '\n';
  output.length = outputLength;
  return output.join('');
}
