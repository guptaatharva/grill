/*
 * Grill repo analyser (shared core).
 *
 * Turns JavaScript source files into "hotspots" an examiner is likely to ask
 * about (complex functions, long functions, awaits without try/catch, TODOs,
 * routes, copy-pasted blocks) and writes a grounded viva question for each,
 * citing file and line.
 *
 * This file has no DOM access. It is loaded two ways:
 *   - inside the Web Worker with importScripts() (normal path), and
 *   - on the main thread with a <script> tag, only for the "run on main
 *     thread" comparison that shows why the worker is needed.
 */
(function (root) {
  'use strict';

  /* ---------- Seeded random numbers, so the same repo name gives the same sample ---------- */
  function hashString(s) {
    var h = 2166136261 >>> 0; // FNV-1a
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Sample repo generator (large dataset for the worker test) ---------- */
  var VERBS = ['get', 'create', 'update', 'delete', 'validate', 'parse', 'format', 'find', 'load', 'save',
    'apply', 'compute', 'sync', 'check', 'build', 'refresh', 'merge', 'resolve', 'send', 'cache'];
  var NOUNS = ['User', 'Order', 'Cart', 'Token', 'Session', 'Invoice', 'Product', 'Payment', 'Report',
    'Coupon', 'Review', 'Address', 'Shipment', 'Refund', 'Profile', 'Stock'];
  var FOLDERS = ['routes', 'controllers', 'services', 'models', 'middleware', 'utils'];
  var TODOS = ['TODO: handle the empty cart case', 'FIXME: race condition when two requests update stock',
    'TODO: validate the coupon expiry date', 'HACK: retry until the payment gateway answers',
    'TODO: move this secret to an environment variable', 'FIXME: pagination skips the last page',
    'TODO: add an index on email', 'TODO: log failed logins'];
  // Copy-paste blocks: the kind of thing students paste between controllers.
  var PASTED = [
    ['if (!req.user) {', '  return res.status(401).json({ error: \'Not logged in\' });', '}',
      'const page = Number(req.query.page) || 1;', 'const limit = Math.min(Number(req.query.limit) || 20, 100);',
      'const offset = (page - 1) * limit;'],
    ['const errors = [];', 'if (!body.email) errors.push(\'email is required\');',
      'if (!body.password) errors.push(\'password is required\');',
      'if (body.password && body.password.length < 8) errors.push(\'password too short\');',
      'if (errors.length) {', '  return res.status(400).json({ errors });', '}'],
    ['const conn = await pool.getConnection();', 'await conn.beginTransaction();',
      'const [rows] = await conn.query(sql, params);', 'await conn.commit();', 'conn.release();',
      'return rows;']
  ];

  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

  var FIELDS = ['email', 'name', 'status', 'price', 'quantity', 'currency', 'city', 'phone', 'sku', 'note', 'rating', 'channel'];
  // Ordinary statements that make up most of a function body.
  function filler(rng, l) {
    var f = pick(rng, FIELDS), n = pick(rng, NOUNS);
    switch (Math.floor(rng() * 6)) {
      case 0: return 'const ' + f + l + ' = String(body.' + f + ').trim();';
      case 1: return 'logger.debug(\'' + pick(rng, VERBS) + n + '\', { id: body.id, ' + f + ': body.' + f + ' });';
      case 2: return 'res.locals.' + f + ' = body.' + f + ';';
      case 3: return 'const ' + n.toLowerCase() + l + ' = await ' + pick(rng, VERBS) + n + 'Row(body.id);';
      case 4: return 'body.' + f + ' = normalise' + n + '(body.' + f + ');';
      default: return 'const ' + f + 'Key' + l + ' = `' + n.toLowerCase() + ':${body.id}:' + f + '`;';
    }
  }

  function sampleFile(index, rng) {
    var folder = FOLDERS[index % FOLDERS.length];
    var noun = pick(rng, NOUNS);
    var path = folder + '/' + noun.toLowerCase() + '-' + index + '.js';
    var out = ['\'use strict\';', 'const pool = require(\'../db/pool\');', ''];
    var nFns = 3 + Math.floor(rng() * 8);
    for (var f = 0; f < nFns; f++) {
      var name = pick(rng, VERBS) + pick(rng, NOUNS) + (f ? f : '');
      var isAsync = rng() < 0.55;
      out.push((isAsync ? 'async ' : '') + 'function ' + name + '(req, res, body) {');
      var useTry = isAsync && rng() < 0.45;
      var pad = '  ';
      if (useTry) { out.push('  try {'); pad = '    '; }
      var bodyLen = 4 + Math.floor(Math.pow(rng(), 2.2) * 90);
      var depth = 0;
      for (var l = 0; l < bodyLen; l++) {
        var r = rng();
        var ind = pad + '  '.repeat(depth);
        if (r < 0.05 && depth < 3) {
          out.push(ind + 'if (body.' + pick(rng, NOUNS).toLowerCase() + 'Id) {'); depth++;
        } else if (r < 0.065 && depth < 3) {
          out.push(ind + 'for (const item of body.items || []) {'); depth++;
        } else if (r < 0.11 && depth > 0) {
          depth--; out.push(pad + '  '.repeat(depth) + '}');
        } else if (r < 0.17 && isAsync) {
          out.push(ind + 'const r' + l + ' = await pool.query(\'SELECT * FROM ' + noun.toLowerCase() + 's WHERE id = ?\', [body.id]);');
        } else if (r < 0.18) {
          out.push(ind + 'const ok' + l + ' = body.active && (body.role === \'admin\' || body.owner === req.user.id);');
        } else if (r < 0.19) {
          out.push(ind + 'const label' + l + ' = body.total > 1000 ? \'large\' : \'small\';');
        } else if (r < 0.2) {
          out.push(ind + '// ' + pick(rng, TODOS));
        } else if (r < 0.21 && depth === 0) {
          var block = pick(rng, PASTED);
          for (var b = 0; b < block.length; b++) out.push(ind + block[b]);
        } else {
          out.push(ind + filler(rng, l));
        }
      }
      while (depth > 0) { depth--; out.push(pad + '  '.repeat(depth) + '}'); }
      out.push(pad + 'return res.json({ ok: true });');
      if (useTry) { out.push('  } catch (err) {', '    return res.status(500).json({ error: err.message });', '  }'); }
      out.push('}', '');
    }
    if (folder === 'routes') {
      out.push('const router = require(\'express\').Router();');
      var nRoutes = 1 + Math.floor(rng() * 4);
      for (var k = 0; k < nRoutes; k++) {
        var method = pick(rng, ['get', 'post', 'put', 'delete']);
        out.push('router.' + method + '(\'/' + noun.toLowerCase() + 's' + (method === 'post' ? '' : '/:id') + (k ? '/' + pick(rng, VERBS) : '') + '\', ' + pick(rng, VERBS) + noun + ');');
      }
      out.push('module.exports = router;');
    }
    return { path: path, text: out.join('\n') };
  }

  /* ---------- Analysis ---------- */
  var RE_FN_DECL = /\b(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/;
  var RE_FN_EXPR = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
  var RE_METHOD = /^\s*(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/;
  var NOT_METHODS = { 'if': 1, 'for': 1, 'while': 1, 'switch': 1, 'catch': 1, 'function': 1, 'return': 1, 'with': 1 };
  var RE_BRANCH = /\b(?:if|for|while|case|catch)\b|&&|\|\||\?(?![.?:])/g;
  var RE_TODO = /\/\/.*?\b(TODO|FIXME|HACK)\b:?\s*(.*)$/;
  var RE_ROUTE = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]\s*,\s*([^)]*)\)/;
  var WINDOW = 6;
  var MAX_SNIPPET = 30; // longest code block shown with a question

  // A "/" starts a regex (not a division) after an operator, an opening
  // bracket, a comma, or keywords like return.
  function regexCanStart(before) {
    var t = before.replace(/\s+$/, '');
    if (!t) return true;
    if ('(,=:[!&|?{};+-*%<>~^'.indexOf(t[t.length - 1]) >= 0) return true;
    return /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|void|yield|await|delete|new)$/.test(t);
  }

  // Remove string contents, regex literals and comments so braces inside them are not counted.
  function stripLine(line, state) {
    var out = '';
    for (var i = 0; i < line.length; i++) {
      var c = line[i], n = line[i + 1];
      if (state.block) {
        if (c === '*' && n === '/') { state.block = false; i++; }
        continue;
      }
      if (state.quote) {
        if (c === '\\') { i++; continue; }
        if (c === state.quote) { state.quote = null; out += c; }
        continue;
      }
      if (c === '/' && n === '/') break;
      if (c === '/' && n === '*') { state.block = true; i++; continue; }
      if (c === '/' && regexCanStart(out)) {
        // Skip a regex literal such as /`([^`]+)`/g so its quotes and braces
        // are not mistaken for strings or blocks.
        var inClass = false;
        for (i++; i < line.length; i++) {
          var r = line[i];
          if (r === '\\') { i++; continue; }
          if (inClass) { if (r === ']') inClass = false; continue; }
          if (r === '[') inClass = true;
          else if (r === '/') break;
        }
        out += '/re/';
        continue;
      }
      if (c === '"' || c === '\'' || c === '`') { state.quote = c; out += c; continue; }
      out += c;
    }
    if (state.quote !== '`') state.quote = null; // only template literals span lines
    return out;
  }

  function createAnalysis() {
    var stats = { files: 0, lines: 0, functions: 0, complexitySum: 0, maxComplexity: 0, bytes: 0 };
    var histogram = [0, 0, 0, 0, 0]; // 1-2, 3-5, 6-10, 11-20, 21+
    var fns = [];      // kept small: only notable functions
    var todos = [];
    var routes = [];
    var windows = new Map(); // hash -> { count, path, line }
    var dupes = [];

    var curLines = null; // lines of the file being analysed, for code snippets

    // Cuts lines [from, to] (1-based) out of the current file, at most MAX_SNIPPET lines.
    function snippet(from, to) {
      from = Math.max(1, from);
      to = Math.min(curLines.length, to);
      var end = Math.min(to, from + MAX_SNIPPET - 1);
      return { start: from, code: curLines.slice(from - 1, end).join('\n'), more: to - end };
    }

    function closeFn(fn, endLine) {
      var complexity = 1 + fn.branches;
      var length = endLine - fn.line + 1;
      stats.functions++;
      stats.complexitySum += complexity;
      if (complexity > stats.maxComplexity) stats.maxComplexity = complexity;
      histogram[complexity <= 2 ? 0 : complexity <= 5 ? 1 : complexity <= 10 ? 2 : complexity <= 20 ? 3 : 4]++;
      if (complexity >= 8 || length >= 60 || (fn.awaits >= 2 && !fn.hasTry)) {
        fns.push({ name: fn.name, path: fn.path, line: fn.line, complexity: complexity, length: length,
          awaits: fn.awaits, hasTry: fn.hasTry, calls: fn.calls.slice(0, 4), snippet: snippet(fn.line, endLine) });
        if (fns.length > 4000) { // keep memory flat on huge repos
          fns.sort(function (a, b) { return b.complexity - a.complexity; });
          fns.length = 2000;
        }
      }
    }

    function addFile(path, text) {
      stats.files++;
      stats.bytes += text.length;
      var lines = text.split(/\r?\n/);
      curLines = lines;
      stats.lines += lines.length;
      var state = { block: false, quote: null };
      var depth = 0;
      var stack = [];
      var recent = []; // last WINDOW significant normalised lines with their line numbers
      for (var i = 0; i < lines.length; i++) {
        var raw = lines[i];
        var lineNo = i + 1;

        var todo = RE_TODO.exec(raw);
        if (todo && todos.length < 500) todos.push({ path: path, line: lineNo, tag: todo[1], text: todo[2].trim(), snippet: snippet(lineNo - 3, lineNo + 6) });

        var code = stripLine(raw, state);
        var route = RE_ROUTE.exec(raw);
        if (route && routes.length < 500) {
          routes.push({ path: path, line: lineNo, method: route[1].toUpperCase(), url: route[2], handler: route[3].split(',').pop().trim(), snippet: snippet(lineNo - 2, lineNo + 2) });
        }

        var m = RE_FN_DECL.exec(code) || RE_FN_EXPR.exec(code);
        var name = m && m[1];
        if (!name) {
          var mm = RE_METHOD.exec(code);
          if (mm && !NOT_METHODS[mm[1]]) name = mm[1];
        }
        var top = stack[stack.length - 1];
        if (top) {
          var br = code.match(RE_BRANCH);
          if (br) top.branches += br.length;
          if (/\bawait\b/.test(code)) top.awaits++;
          if (/\btry\s*\{/.test(code)) top.hasTry = true;
          var call = /\b([a-z][A-Za-z0-9_$]{3,})\(/.exec(code);
          if (call && top.calls.length < 8 && top.calls.indexOf(call[1]) < 0 && call[1] !== top.name) top.calls.push(call[1]);
        }
        var depthBefore = depth;
        for (var j = 0; j < code.length; j++) {
          if (code[j] === '{') depth++;
          else if (code[j] === '}') depth--;
        }
        if (name && code.indexOf('{') >= 0) {
          var fn = { name: name, path: path, line: lineNo, depth: depthBefore, branches: 0, awaits: 0,
            hasTry: /\btry\s*\{/.test(code), calls: [] };
          if (depth > depthBefore) stack.push(fn);
          else closeFn(fn, lineNo); // one-line function
        }
        while (stack.length && depth <= stack[stack.length - 1].depth) closeFn(stack.pop(), lineNo);

        // Copy-paste detection: hash each run of WINDOW significant lines.
        var norm = raw.trim().replace(/\s+/g, ' ');
        if (norm.length >= 8 && !/^\/\//.test(norm)) {
          recent.push([norm, lineNo]);
          if (recent.length > WINDOW) recent.shift();
          if (recent.length === WINDOW) {
            var key = '';
            for (var w = 0; w < WINDOW; w++) key += recent[w][0] + '\n';
            var h = hashString(key);
            var seen = windows.get(h);
            var startLine = recent[0][1];
            if (!seen) windows.set(h, { count: 1, path: path, line: startLine });
            else {
              seen.count++;
              if (seen.count === 2 && dupes.length < 200 && !(seen.path === path && Math.abs(seen.line - startLine) < WINDOW)) {
                dupes.push({ a: { path: seen.path, line: seen.line }, b: { path: path, line: startLine }, ref: seen, snippet: snippet(startLine, lineNo) });
              }
            }
          }
        }
      }
      while (stack.length) closeFn(stack.pop(), lines.length);
    }

    function finish(repoName, poolSize) {
      poolSize = poolSize || 20;
      var byComplexity = fns.filter(function (f) { return f.complexity >= 8; }).sort(function (a, b) { return b.complexity - a.complexity; });
      var byLength = fns.filter(function (f) { return f.length >= 60; }).sort(function (a, b) { return b.length - a.length; });
      var unguarded = fns.filter(function (f) { return f.awaits >= 2 && !f.hasTry; }).sort(function (a, b) { return b.awaits - a.awaits; });
      // Keep one duplicate per pasted block, most-copied first.
      var dupeSeen = new Set();
      var dupeList = dupes.sort(function (x, y) { return y.ref.count - x.ref.count; }).filter(function (d) {
        var k = d.ref.path + ':' + Math.floor(d.ref.line / 10);
        if (dupeSeen.has(k)) return false;
        dupeSeen.add(k); return true;
      });

      var q = {
        complex: byComplexity.slice(0, 8).map(function (f) {
          return { kind: 'complex', file: f.path, line: f.line, snippet: f.snippet, expect: [f.name].concat(f.calls.slice(0, 2)),
            prompt: '`' + f.name + '` has ' + f.complexity + ' decision points. Walk through its branches: which input reaches the deepest one, and what test would prove it works?',
            hint: 'Name each condition in order, give one concrete input per branch, and describe the test (input, expected output). Mention the functions it calls.' };
        }),
        long: byLength.slice(0, 6).map(function (f) {
          return { kind: 'long', file: f.path, line: f.line, snippet: f.snippet, expect: [f.name],
            prompt: '`' + f.name + '` is ' + f.length + ' lines long. How would you split it, and what would you call each part?',
            hint: 'Examiners want 2–4 smaller functions with clear names, what each one returns, and why the split makes testing easier.' };
        }),
        unguarded: unguarded.slice(0, 6).map(function (f) {
          return { kind: 'unguarded', file: f.path, line: f.line, snippet: f.snippet, expect: [f.name, 'catch', 'reject'],
            prompt: '`' + f.name + '` awaits ' + f.awaits + ' times with no try/catch. What happens to the request if one of those promises rejects?',
            hint: 'Say what the client receives (hang, 500 or crash), where the error ends up, and where you would add try/catch or error middleware.' };
        }),
        todo: todos.slice(0, 6).map(function (t) {
          return { kind: 'todo', file: t.path, line: t.line, snippet: t.snippet, expect: [],
            prompt: 'Your code says “' + t.tag + ': ' + t.text + '”. What is missing, and how would you finish it?',
            hint: 'Describe the bug or gap it causes today, the exact change, and how you would check it is fixed.' };
        }),
        route: routes.slice(0, 6).map(function (r) {
          return { kind: 'route', file: r.path, line: r.line, snippet: r.snippet, expect: [r.handler],
            prompt: 'Trace a ' + r.method + ' ' + r.url + ' request from the router to the response. Which functions run, in order?',
            hint: 'Start at the route, name the middleware and `' + r.handler + '`, the database call, and the status code returned for success and for failure.' };
        }),
        dupe: dupeList.slice(0, 4).map(function (d) {
          return { kind: 'dupe', file: d.b.path, line: d.b.line, snippet: d.snippet, expect: ['function', 'middleware'],
            prompt: 'The same ' + WINDOW + '-line block appears in ' + d.a.path + ':' + d.a.line + ' and here (' + (d.ref.count) + ' copies in total). Why is it copied, and how would you remove the copies safely?',
            hint: 'Propose one shared function or middleware, where it lives, and how you would check every caller still behaves the same.' };
        })
      };

      // Interleave kinds so a short practice session gets a mix.
      var order = ['complex', 'unguarded', 'route', 'todo', 'long', 'dupe'];
      var pool = [];
      for (var round = 0; pool.length < poolSize && round < 8; round++) {
        for (var o = 0; o < order.length && pool.length < poolSize; o++) {
          var item = q[order[o]][round];
          if (item) pool.push(item);
        }
      }

      return {
        repo: repoName,
        stats: {
          files: stats.files, lines: stats.lines, bytes: stats.bytes, functions: stats.functions,
          avgComplexity: stats.functions ? +(stats.complexitySum / stats.functions).toFixed(2) : 0,
          maxComplexity: stats.maxComplexity, todos: todos.length, routes: routes.length,
          duplicateBlocks: dupeList.length, windowsHashed: windows.size
        },
        histogram: histogram,
        questions: pool
      };
    }

    return { addFile: addFile, finish: finish };
  }

  /* Runs the whole sample analysis synchronously (used by the worker, and by the
     main-thread comparison button, which freezes the page on purpose). */
  function analyseSample(repoName, nFiles, onProgress) {
    var rng = mulberry32(hashString(repoName || 'sample'));
    var a = createAnalysis();
    var lastReport = 0;
    for (var i = 0; i < nFiles; i++) {
      var f = sampleFile(i, rng);
      a.addFile(f.path, f.text);
      if (onProgress && (i - lastReport >= 50 || i === nFiles - 1)) {
        lastReport = i;
        onProgress(i + 1, nFiles);
      }
    }
    return a.finish(repoName);
  }

  root.GrillAnalyser = {
    createAnalysis: createAnalysis,
    analyseSample: analyseSample,
    sampleFile: sampleFile,
    hashString: hashString,
    mulberry32: mulberry32
  };
})(typeof self !== 'undefined' ? self : this);
