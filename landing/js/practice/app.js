/*
 * Grill · Practice room — page logic.
 *
 * How the APIs work together:
 *   Web Worker      analyses the repo and writes the question pool
 *   Local storage   keeps the question pool, settings, viva slot and last location
 *   Session storage keeps the practice in progress for this tab (questions, answers, timer)
 *   IndexedDB       stores each finished practice as a record (with the nearest centre)
 *   Geolocation     finds the nearest centre, used for "leave by" and to tag records
 * Local storage also signals other tabs ("storage" event) when settings, the
 * question pool or the IndexedDB log change, so every tab stays in sync.
 */
(function (G) {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Backticks in question text become <code>.
  function rich(s) { return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>'); }
  function num(n) { return Number(n).toLocaleString(); }

  function ago(ts) {
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    var m = Math.round(s / 60);
    if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' h ago';
    var d = Math.round(h / 24);
    return d === 1 ? 'yesterday' : d + ' days ago';
  }
  function clock(d) {
    return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function timeOnly(d) { return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }
  function mmss(sec) {
    sec = Math.max(0, sec | 0);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }
  function ms(n) { return n >= 1000 ? (n / 1000).toFixed(1) + ' s' : Math.round(n) + ' ms'; }

  /* ================= Feedback: toast, banners, chips ================= */
  var toastTimer;
  function toast(text, tone) {
    var t = $('#toast');
    t.textContent = text;
    if (tone) t.dataset.tone = tone; else delete t.dataset.tone;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 4200);
  }

  function banner(id, html, tone) {
    var box = $('#banners');
    var el = document.getElementById('banner-' + id);
    if (!el) {
      el = document.createElement('div');
      el.id = 'banner-' + id;
      el.className = 'banner';
      el.setAttribute('role', 'alert');
      box.appendChild(el);
    }
    if (tone) el.dataset.tone = tone;
    el.innerHTML = html;
  }

  function chip(id, tone, text) {
    var c = document.getElementById('chip-' + id);
    c.dataset.tone = tone;
    $('.chip-state', c).textContent = text;
  }

  // Called by storage.js whenever a storage call fails.
  G.onStorageError = function (kind, op, err) {
    var label = kind === 'localStorage' ? 'Local storage' : 'Session storage';
    if (op === 'quota') {
      banner('quota-' + kind, '<strong>' + label + ' is full.</strong> The latest change is kept until you close this page but was not saved. Free space with Settings → Diagnostics → Forget everything, or clear site data.', 'bad');
      toast(label + ' is full: change not saved (' + err.name + ')', 'bad');
    } else if (op === 'parse') {
      toast('A saved value was damaged and has been reset.', 'bad');
    } else {
      banner('err-' + kind, '<strong>' + label + ' failed:</strong> ' + esc(err && err.message), 'bad');
    }
  };

  /* ================= Preferences (local storage) ================= */
  var prefs = G.prefs.get();

  function applyTheme() {
    if (prefs.theme === 'light' || prefs.theme === 'dark') document.documentElement.dataset.theme = prefs.theme;
    else delete document.documentElement.dataset.theme;
  }

  function renderLocalChip() {
    if (!G.local.available) { chip('local', 'bad', 'blocked · memory only'); return; }
    chip('local', 'ok', 'saved · ' + (G.local.usageBytes() / 1024).toFixed(1) + ' KB');
  }

  // Counts visits once per tab, so a reload is not a new visit.
  var visits = G.local.get('visits', null);
  var previousVisit = visits && visits.last;
  if (G.tab.isNew) {
    visits = { count: (visits ? visits.count : 0) + 1, last: Date.now() };
    G.local.set('visits', visits);
  }

  function renderGreeting() {
    var who = prefs.name ? ', ' + prefs.name : '';
    var text;
    if (!previousVisit) text = 'Welcome' + who + '. Your first visit.';
    else text = 'Welcome back' + who + '. Visit ' + visits.count + ' · last here ' + ago(previousVisit) + '.';
    $('#greeting').textContent = text;
  }

  function applyAll() {
    applyTheme();
    renderGreeting();
    renderPractice();
    renderGeo();
    renderLocalChip();
  }

  /* ---------- Settings dialog ---------- */
  var settings = $('#settings');
  var sform = $('#settings-form');

  $('#open-settings').addEventListener('click', function () {
    prefs = G.prefs.get();
    sform.name.value = prefs.name;
    sform.theme.value = prefs.theme;
    sform.secondsPerQuestion.value = String(prefs.secondsPerQuestion);
    sform.questionsPerSession.value = String(prefs.questionsPerSession);
    sform.extraTime.checked = !!prefs.extraTime;
    sform.tagLocation.checked = !!prefs.tagLocation;
    $('#diag-usage').textContent = (G.local.usageBytes() / 1024).toFixed(1) + ' KB';
    settings.returnValue = '';
    settings.showModal();
  });

  settings.addEventListener('close', function () {
    if (settings.returnValue !== 'save') return;
    prefs = G.prefs.save({
      name: sform.name.value.trim(),
      theme: sform.theme.value,
      secondsPerQuestion: Number(sform.secondsPerQuestion.value),
      questionsPerSession: Number(sform.questionsPerSession.value),
      extraTime: sform.extraTime.checked,
      tagLocation: sform.tagLocation.checked
    });
    applyAll();
    G.activity.add('Saved settings (' + limitText(G.prefs.secondsPerQuestion(prefs)) + ', ' + prefs.theme + ' theme)');
    toast('Settings saved. Other open Grill tabs update too.');
  });

  /* ================= Web Worker: repo analysis ================= */
  var worker = null;
  var job = null;
  var jobSeq = 0;

  function makeWorker() {
    if (!('Worker' in window)) {
      chip('worker', 'bad', 'not supported');
      banner('worker', 'This browser has no Web Workers, so analysis would freeze the page. Use a current Chrome, Edge, Firefox or Safari.', 'bad');
      $('#an-run').disabled = true;
      return null;
    }
    try {
      var w = new Worker('js/practice/analyser.worker.js');
      w.onmessage = onWorkerMessage;
      w.onerror = function (e) {
        e.preventDefault();
        failJob('The background worker crashed' + (e.message ? ': ' + e.message : '. Check that the page is served over http://localhost, not opened as a file.'));
      };
      w.onmessageerror = function () { failJob('The worker sent data the page could not read.'); };
      chip('worker', 'ok', 'ready');
      return w;
    } catch (err) {
      // Chrome refuses workers on file:// pages with a SecurityError.
      chip('worker', 'bad', 'blocked');
      banner('worker', '<strong>The background worker could not start</strong> (' + esc(err.name) + '). Pages opened from <code>file://</code> cannot start workers. Run <code>python3 -m http.server 5173 --directory landing</code> and open <code>http://localhost:5173/practice.html</code>.', 'bad');
      $('#an-run').disabled = true;
      return null;
    }
  }

  /* Heartbeat: a requestAnimationFrame loop. If the main thread is blocked,
     frames stop and the gap between them grows: that is the "freeze". */
  var hb = { last: performance.now(), max: 0, running: false, clicks: 0, shownAt: 0 };
  (function beat(now) {
    var gap = now - hb.last;
    hb.last = now;
    if (hb.running && gap > hb.max) hb.max = gap;
    var x = (Math.sin(now / 420) + 1) / 2; // 0..1
    $('#hb-dot').style.transform = 'translateX(' + (x * 355) + '%)';
    if (now - hb.shownAt > 250) {
      hb.shownAt = now;
      var el = $('#hb-now');
      el.textContent = Math.round(gap) + ' ms';
      el.dataset.tone = gap > 100 ? 'bad' : 'ok';
    }
    requestAnimationFrame(beat);
  })(performance.now());

  $('#hb-tap').addEventListener('click', function () {
    if (!hb.running) { toast('Start an analysis first, then tap this while it runs.'); return; }
    hb.clicks++;
    $('#hb-clicks').textContent = hb.clicks;
  });

  function sourceKind() { return $('input[name="source"]:checked').value; }
  $$('input[name="source"]').forEach(function (r) {
    r.addEventListener('change', function () {
      var k = sourceKind();
      $$('[data-source]').forEach(function (el) { el.hidden = el.dataset.source !== k; });
      $('#an-main').hidden = k !== 'sample';
    });
  });

  function setRunning(on, label) {
    $('#an-run').disabled = on;
    $('#an-main').disabled = on;
    $('#an-cancel').hidden = !on;
    $('#an-progress-wrap').hidden = !on && !label;
    if (label) $('#an-progress-label').textContent = label;
    if (on) {
      hb.running = true; hb.max = 0; hb.clicks = 0;
      $('#hb-clicks').textContent = '0';
      $('#hb-max').textContent = '…';
      delete $('#hb-max').dataset.tone;
    }
  }

  function startJob(payload, label) {
    if (!worker) worker = makeWorker();
    if (!worker) return;
    job = { id: ++jobSeq, repo: payload.repo, started: performance.now() };
    payload.type = 'analyse';
    payload.jobId = job.id;
    $('#an-progress').value = 0;
    setRunning(true, 'Starting…');
    chip('worker', 'live', 'working');
    G.activity.add(label);
    try {
      worker.postMessage(payload);
    } catch (err) {
      failJob('Could not send the job to the worker: ' + err.message);
    }
  }

  function onWorkerMessage(e) {
    var m = e.data;
    if (!job || m.jobId !== job.id) return; // stale message from a cancelled job
    if (m.type === 'progress') {
      $('#an-progress').value = Math.round(m.done / m.total * 100);
      $('#an-progress-label').textContent = m.phase + ': ' + num(m.done) + ' of ' + num(m.total) + ' files';
    } else if (m.type === 'result') {
      finishJob(m.result, m.ms, 'worker', hb.max);
    } else if (m.type === 'error') {
      failJob(m.message);
    }
  }

  function finishJob(result, took, where, maxGap) {
    hb.running = false;
    job = null;
    var tone = maxGap > 100 ? 'bad' : 'ok';
    $('#hb-max').textContent = Math.round(maxGap) + ' ms';
    $('#hb-max').dataset.tone = tone;
    setRunning(false, (where === 'worker' ? 'Done in the worker' : 'Done on the main thread') + ' in ' + ms(took) + '. Longest freeze: ' + Math.round(maxGap) + ' ms.');
    $('#an-progress').value = 100;
    chip('worker', 'ok', 'done · ' + ms(took));

    var analysis = { repo: result.repo, at: Date.now(), took: took, where: where, maxGap: Math.round(maxGap),
      stats: result.stats, histogram: result.histogram, questions: result.questions };
    G.local.set('lastAnalysis', analysis);
    renderLocalChip();
    renderAnalysis();
    renderPractice();
    G.activity.add('Analysed ' + result.repo + ' on the ' + (where === 'worker' ? 'worker' : 'main thread') + ': ' + num(result.stats.lines) + ' lines in ' + ms(took) + ', longest freeze ' + Math.round(maxGap) + ' ms');
    toast(result.questions.length + ' viva questions ready from ' + result.repo + '.');
  }

  function failJob(message) {
    hb.running = false;
    job = null;
    setRunning(false, 'Stopped.');
    chip('worker', 'bad', 'error');
    banner('worker-job', '<strong>Analysis failed:</strong> ' + esc(message), 'bad');
    G.activity.add('Analysis failed: ' + message);
    // A crashed worker cannot be reused.
    if (worker) { worker.terminate(); worker = makeWorker(); }
  }

  $('#an-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var old = document.getElementById('banner-worker-job');
    if (old) old.remove();
    if (sourceKind() === 'sample') {
      var repo = $('#an-repo').value.trim() || 'sample';
      var n = Number($('#an-size').value);
      prefs = G.prefs.save({ sampleFiles: n });
      startJob({ source: 'sample', repo: repo, files: n }, 'Started worker analysis of ' + repo + ' (' + num(n) + ' sample files)');
    } else {
      var files = Array.prototype.slice.call($('#an-folder').files || []);
      if (!files.length) { toast('Choose a project folder first.', 'bad'); $('#an-folder').focus(); return; }
      var top = (files[0].webkitRelativePath || '').split('/')[0] || 'my-repo';
      startJob({ source: 'files', repo: top, files: files }, 'Started worker analysis of folder ' + top + ' (' + num(files.length) + ' files)');
    }
  });

  $('#an-cancel').addEventListener('click', function () {
    if (!job) return;
    worker.terminate(); // stops the worker immediately, mid-loop
    worker = makeWorker();
    job = null;
    hb.running = false;
    setRunning(false, 'Cancelled. Nothing was saved.');
    G.activity.add('Cancelled the analysis');
    toast('Analysis cancelled.');
  });

  // Same analysis without the worker, to show the difference. The page freezes on purpose.
  $('#an-main').addEventListener('click', function () {
    var repo = $('#an-repo').value.trim() || 'sample';
    var n = Number($('#an-size').value);
    setRunning(true, 'Running on the main thread: the page is frozen until it finishes…');
    $('#an-cancel').hidden = true;
    chip('worker', 'warn', 'main thread');
    G.activity.add('Started main-thread analysis of ' + repo + ' (' + num(n) + ' files) for comparison');
    // Wait two frames so the label paints before the freeze.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var t0 = performance.now();
        var result;
        try {
          result = GrillAnalyser.analyseSample(repo, n);
        } catch (err) {
          failJob(err.message); return;
        }
        var took = performance.now() - t0;
        finishJob(result, took, 'main', Math.max(hb.max, took)); // the whole run was one long frame
      });
    });
  });

  function renderAnalysis() {
    var a = G.local.get('lastAnalysis', null);
    $('#an-result').hidden = !a;
    if (!a) return;
    $('#an-when').textContent = a.repo + ' · analysed ' + ago(a.at) + ' ' + (a.where === 'worker' ? 'in the worker' : 'on the main thread') + ' (' + ms(a.took) + ', longest freeze ' + a.maxGap + ' ms). Restored from local storage.';
    var s = a.stats;
    var items = [['Files', num(s.files)], ['Lines', num(s.lines)], ['Functions', num(s.functions)],
      ['Avg complexity', s.avgComplexity], ['Max complexity', s.maxComplexity], ['TODO / FIXME', num(s.todos)],
      ['Routes', num(s.routes)], ['Copied blocks', num(s.duplicateBlocks)]];
    $('#an-stats').innerHTML = items.map(function (it) { return '<div><dt>' + it[0] + '</dt><dd>' + it[1] + '</dd></div>'; }).join('');
    var labels = ['1–2', '3–5', '6–10', '11–20', '21+'];
    var max = Math.max.apply(null, a.histogram.concat(1));
    $('#an-histo').setAttribute('aria-label', 'Functions by complexity: ' + labels.map(function (l, i) { return l + ': ' + a.histogram[i]; }).join(', '));
    $('#an-histo').innerHTML = a.histogram.map(function (v, i) {
      return '<div class="col"><span class="lbl">' + num(v) + '</span><span class="bar-v" style="height:' + Math.max(2, v / max * 60) + 'px"></span><span class="lbl">' + labels[i] + '</span></div>';
    }).join('');
    $('#an-questions').innerHTML = a.questions.slice(0, 6).map(function (q) {
      return '<li><span class="kind">' + q.kind + '</span><code>' + esc(q.file + ':' + q.line) + '</code><br>' + rich(q.prompt) + '</li>';
    }).join('') || '<li>No hotspots found. Try a bigger repo.</li>';
  }

  /* ================= Practice (session storage) ================= */
  var timerId = null;
  var saveTimer = null;

  function practice() { return G.session.get('practice', null); }
  function savePractice(st) { G.session.set('practice', st); }

  function show(id) {
    ['#pr-empty', '#pr-ready', '#pr-run', '#pr-summary'].forEach(function (s) { $(s).hidden = s !== id; });
  }

  function limitText(sec) {
    return sec ? mmss(sec) + ' per question' : 'no time limit';
  }

  function renderPractice() {
    var st = practice();
    var a = G.local.get('lastAnalysis', null);
    if (st && st.status === 'running') { show('#pr-run'); renderQuestion(st); return; }
    stopTimer();
    if (st && st.status === 'done') { show('#pr-summary'); renderSummary(st); return; }
    if (!a || !a.questions.length) { show('#pr-empty'); return; }
    show('#pr-ready');
    var n = Math.min(prefs.questionsPerSession, a.questions.length);
    $('#pr-ready-text').innerHTML = '<strong>' + n + ' questions</strong> from <code>' + esc(a.repo) + '</code>. Each one shows the code it is about.';
    $('#pr-limit').value = String(prefs.secondsPerQuestion);
    var sec = G.prefs.secondsPerQuestion(prefs);
    $('#pr-limit-note').textContent = sec
      ? 'You get ' + mmss(sec) + ' per question' + (prefs.extraTime ? ' (extra time 1.5× applied)' : '') + '. It is a soft limit: when it runs out you can still finish typing, and the overtime is noted.'
      : 'Take as long as you need. The clock only counts up so you can see how long each answer took.';
  }

  // The time limit is picked right on the start screen and remembered (local storage).
  $('#pr-limit').addEventListener('change', function () {
    prefs = G.prefs.save({ secondsPerQuestion: Number(this.value) });
    renderPractice();
    G.activity.add('Set time per question: ' + limitText(G.prefs.secondsPerQuestion(prefs)));
  });

  $('#pr-start').addEventListener('click', function () {
    var a = G.local.get('lastAnalysis', null);
    if (!a) return;
    var pool = a.questions.slice();
    for (var i = pool.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    var n = Math.min(prefs.questionsPerSession, pool.length);
    // Use exactly what the menu shows (0 = no limit), and remember it.
    prefs = G.prefs.save({ secondsPerQuestion: Number($('#pr-limit').value) || 0 });
    var per = G.prefs.secondsPerQuestion(prefs);
    var st = { status: 'running', repo: a.repo, questions: pool.slice(0, n), index: 0, answers: [], ratings: [],
      spent: [], revealed: false, perQuestion: per, startedAt: Date.now() };
    savePractice(st);
    G.activity.add('Started a ' + n + '-question practice on ' + a.repo + ' (' + limitText(per) + ')');
    renderPractice();
    $('#pr-answer').focus();
  });

  // Code block with line numbers; the cited line is highlighted.
  function renderCode(q) {
    var snip = q.snippet;
    var pre = $('#pr-code');
    $('#pr-cite').textContent = q.file + ':' + q.line;
    if (!snip || !snip.code) {
      pre.hidden = true;
      $('#pr-code-note').textContent = 'Open this line in your editor.';
      return;
    }
    pre.hidden = false;
    var to = snip.start + snip.code.split('\n').length - 1;
    $('#pr-code-note').textContent = 'lines ' + snip.start + '–' + to + (snip.more ? ' of ' + (to + snip.more) : '');
    pre.setAttribute('aria-label', 'Code from ' + q.file + ', lines ' + snip.start + ' to ' + to);
    pre.innerHTML = snip.code.split('\n').map(function (text, i) {
      var n = snip.start + i;
      return '<span class="ln' + (n === q.line ? ' hit' : '') + '"><span class="no">' + n + '</span>' + esc(text) + '</span>';
    }).join('') + (snip.more ? '<span class="ln more">… ' + snip.more + ' more lines in the function</span>' : '');
    pre.scrollTop = 0;
  }

  function renderQuestion(st) {
    var q = st.questions[st.index];
    var validLimit = st.perQuestion === 0 || G.TIME_LIMITS.some(function (v) { return v && (st.perQuestion === v || st.perQuestion === Math.round(v * 1.5)); });
    if (!st.spent || !validLimit) {
      // Practice started by an older version (e.g. a fixed 90 s countdown): switch it to the current setting.
      st.spent = st.spent || [];
      st.perQuestion = G.prefs.secondsPerQuestion(prefs);
      delete st.remaining;
      savePractice(st);
    }
    $('#pr-count').textContent = 'Question ' + (st.index + 1) + ' of ' + st.questions.length;
    $('#pr-question').innerHTML = rich(q.prompt);
    renderCode(q);
    var ta = $('#pr-answer');
    if (document.activeElement !== ta) ta.value = st.answers[st.index] || '';
    ta.readOnly = st.revealed;
    $('#pr-reveal').hidden = !st.revealed;
    $('#pr-done').hidden = st.revealed;
    if (st.revealed) renderReveal(st);
    renderTimer(st);
    if (st.revealed) stopTimer(); else startTimer();
  }

  function renderTimer(st) {
    var t = $('#pr-timer');
    var spent = st.spent[st.index] || 0;
    var per = st.perQuestion || 0;
    $('#pr-bar-wrap').hidden = !per;
    $('#pr-nolimit').hidden = !per || st.revealed;
    if (!per) {
      // No limit: count up.
      $('#pr-timer-label').textContent = 'Time spent';
      t.textContent = mmss(spent);
      t.dataset.tone = '';
      t.setAttribute('aria-label', mmss(spent) + ' spent');
      return;
    }
    var left = per - spent;
    if (left >= 0) {
      $('#pr-timer-label').textContent = 'Time left';
      t.textContent = mmss(left);
      t.dataset.tone = left <= 10 ? 'bad' : left <= 30 ? 'warn' : '';
      t.setAttribute('aria-label', mmss(left) + ' left');
      $('#pr-bar').style.width = (left / per * 100) + '%';
    } else {
      $('#pr-timer-label').textContent = 'Over time';
      t.textContent = '+' + mmss(-left);
      t.dataset.tone = 'bad';
      t.setAttribute('aria-label', mmss(-left) + ' over the limit');
      $('#pr-bar').style.width = '0%';
    }
  }

  function startTimer() {
    if (timerId) return;
    timerId = setInterval(function () {
      var st = practice();
      if (!st || st.status !== 'running' || st.revealed) { stopTimer(); return; }
      st.spent = st.spent || [];
      st.spent[st.index] = (st.spent[st.index] || 0) + 1;
      st.answers[st.index] = $('#pr-answer').value;
      if (st.perQuestion && st.spent[st.index] === st.perQuestion) {
        // Soft limit: never lock the answer, just say so once.
        toast('Time is up. Finish your sentence; the overtime is noted.');
        G.activity.add('Went over the time limit on question ' + (st.index + 1));
      }
      savePractice(st); // every second, so a reload resumes with the right time
      renderTimer(st);
    }, 1000);
  }
  function stopTimer() { clearInterval(timerId); timerId = null; }

  // Drop the limit mid-practice if typing is taking longer than planned.
  $('#pr-nolimit').addEventListener('click', function () {
    var st = practice();
    if (!st) return;
    st.perQuestion = 0;
    savePractice(st);
    prefs = G.prefs.save({ secondsPerQuestion: 0 });
    renderTimer(st);
    G.activity.add('Removed the time limit during question ' + (st.index + 1));
    toast('Time limit removed. Take as long as you need.');
    $('#pr-answer').focus();
  });

  $('#pr-answer').addEventListener('input', function () {
    clearTimeout(saveTimer);
    var value = this.value;
    saveTimer = setTimeout(function () {
      var st = practice();
      if (!st || st.status !== 'running') return;
      st.answers[st.index] = value;
      savePractice(st);
    }, 300);
  });

  function grounded(q, answer) {
    var lower = (answer || '').toLowerCase();
    var expect = (q.expect || []).filter(Boolean);
    var found = expect.filter(function (w) { return lower.indexOf(w.toLowerCase()) >= 0; });
    var fileName = q.file.split('/').pop().replace(/\.\w+$/, '').toLowerCase();
    if (fileName && lower.indexOf(fileName) >= 0) found.push(q.file.split('/').pop());
    if (String(q.line) && new RegExp('\\b' + q.line + '\\b').test(lower)) found.push('line ' + q.line);
    return { found: found, missing: expect.filter(function (w) { return found.indexOf(w) < 0; }) };
  }

  function renderReveal(st) {
    var q = st.questions[st.index];
    var ans = st.answers[st.index] || '';
    $('#pr-hint').textContent = q.hint;
    var g = grounded(q, ans);
    var html;
    if (!ans.trim()) html = '<span style="color:var(--bad)">No answer written.</span>';
    else if (g.found.length) html = '✓ Grounded: you named ' + g.found.map(function (w) { return '<code>' + esc(w) + '</code>'; }).join(', ') + '.';
    else html = 'Not grounded yet: examiners want specifics. Try naming ' + (g.missing.length ? g.missing.map(function (w) { return '<code>' + esc(w) + '</code>'; }).join(' or ') : 'the file and line') + '.';
    $('#pr-grounded').innerHTML = html;
  }

  $('#pr-done').addEventListener('click', function () {
    var st = practice();
    if (!st) return;
    st.answers[st.index] = $('#pr-answer').value;
    st.revealed = true;
    savePractice(st);
    renderQuestion(st);
    $('[data-rate="2"]').focus();
  });

  $$('[data-rate]').forEach(function (b) {
    b.addEventListener('click', function () {
      var st = practice();
      if (!st || !st.revealed) return;
      st.ratings[st.index] = Number(b.dataset.rate);
      st.index++;
      st.revealed = false;
      if (st.index >= st.questions.length) { finishPractice(st); return; }
      savePractice(st);
      $('#pr-answer').value = '';
      renderQuestion(st);
      $('#pr-answer').focus();
    });
  });

  $('#pr-quit').addEventListener('click', function () {
    if (!confirm('Abandon this practice? Your answers in this tab will be lost.')) return;
    stopTimer();
    G.session.remove('practice');
    G.activity.add('Abandoned a practice');
    renderPractice();
  });

  function currentCentre() {
    var last = G.local.get('lastLocation', null);
    if (last) {
      var c = G.geo.rankCentres(last.lat, last.lon)[0];
      return { id: c.id, name: c.name, km: +c.km.toFixed(1), from: 'location' };
    }
    var m = G.geo.centre(prefs.manualCentre);
    return m ? { id: m.id, name: m.name, km: null, from: 'manual' } : null;
  }

  function finishPractice(st) {
    stopTimer();
    var n = st.questions.length;
    var points = st.ratings.reduce(function (a, b) { return a + b; }, 0);
    st.status = 'done';
    st.score = Math.round(points / (n * 2) * 100);
    st.finishedAt = Date.now();
    savePractice(st);
    G.activity.add('Finished practice on ' + st.repo + ': ' + st.score + '%');
    saveRecord(st);
  }

  // Interaction: session storage (answers) + geolocation/local storage (centre) -> IndexedDB.
  function saveRecord(st) {
    var rec = {
      repo: st.repo,
      source: 'practice',
      score: st.score,
      durationSec: Math.round((st.finishedAt - st.startedAt) / 1000),
      perQuestion: st.perQuestion,
      notes: '',
      tabId: G.tab.id,
      centre: prefs.tagLocation ? currentCentre() : null,
      questions: st.questions.map(function (q, i) {
        return { kind: q.kind, file: q.file, line: q.line, prompt: q.prompt, answer: st.answers[i] || '',
          rating: st.ratings[i], seconds: (st.spent || [])[i] || 0, grounded: grounded(q, st.answers[i]).found.length > 0 };
      })
    };
    G.db.add(rec).then(function (saved) {
      st.savedId = saved.id;
      st.saveError = null;
      savePractice(st);
      signalDbChange();
      G.activity.add('Saved practice as log record #' + saved.id);
      loadLog(saved.id);
      renderPractice();
    }, function (err) {
      st.saveError = err.message;
      savePractice(st);
      renderPractice();
      toast('Could not save to the practice log.', 'bad');
    });
  }

  function renderSummary(st) {
    $('#pr-score').textContent = st.score + '%';
    var saved = $('#pr-saved');
    if (st.savedId) saved.innerHTML = 'Saved to your practice log as record <a href="#rec-' + st.savedId + '">#' + st.savedId + '</a>.';
    else if (st.saveError) saved.innerHTML = '<span style="color:var(--bad)">Not saved: ' + esc(st.saveError) + '</span> <button class="btn btn-small" type="button" id="pr-retry">Try again</button>';
    else saved.textContent = 'Saving…';
    var retry = $('#pr-retry');
    if (retry) retry.addEventListener('click', function () { saveRecord(practice()); });
    var names = { 2: 'Nailed', 1: 'Partly', 0: 'Missed' };
    $('#pr-review').innerHTML = st.questions.map(function (q, i) {
      var r = st.ratings[i];
      var sec = (st.spent || [])[i] || 0;
      var over = st.perQuestion && sec > st.perQuestion ? ' (+' + mmss(sec - st.perQuestion) + ' over)' : '';
      return '<li><span class="pill" data-r="' + r + '">' + names[r] + '</span><span><code>' + esc(q.file + ':' + q.line) + '</code> ' + rich(q.prompt) +
        ' <span class="muted">· ' + mmss(sec) + over + '</span></span></li>';
    }).join('');
  }

  $('#pr-again').addEventListener('click', function () {
    G.session.remove('practice');
    renderPractice();
    $('#pr-start').focus();
  });

  window.addEventListener('pagehide', function () {
    var st = practice();
    if (st && st.status === 'running' && !st.revealed) {
      st.answers[st.index] = $('#pr-answer').value;
      savePractice(st);
    }
  });

  /* ================= Viva day (geolocation) ================= */
  var centreSelect = $('#geo-pick');
  G.CENTRES.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c.id; o.textContent = c.name;
    centreSelect.appendChild(o);
  });

  function renderLeave(km) {
    var travel = G.geo.travelMinutes(km);
    $('#geo-travel').textContent = '~' + travel + ' min';
    var lb = G.geo.leaveBy(prefs.vivaSlot, km);
    var el = $('#geo-leave');
    if (!lb) el.textContent = 'Set your slot';
    else if (new Date(prefs.vivaSlot) < new Date()) el.textContent = 'Slot passed';
    else el.textContent = timeOnly(lb) + (lb.toDateString() !== new Date().toDateString() ? ', ' + lb.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
  }

  function renderGeo() {
    $('#viva-slot').value = prefs.vivaSlot || '';
    var last = G.local.get('lastLocation', null);
    $('#geo-result').hidden = !last;
    if (last) {
      var ranked = G.geo.rankCentres(last.lat, last.lon);
      var c = ranked[0];
      $('#geo-when').textContent = 'Your location from ' + ago(last.at) + ' (accurate to ±' + num(last.accuracy) + ' m), restored from local storage.';
      $('#geo-centre').textContent = c.name;
      $('#geo-room').textContent = c.room + ' · check-in opens ' + G.geo.bufferMinutes + ' min before your slot';
      $('#geo-km').textContent = c.km < 10 ? c.km.toFixed(1) + ' km' : num(Math.round(c.km)) + ' km';
      renderLeave(c.km);
      $('#geo-others').textContent = 'Next nearest: ' + ranked.slice(1, 3).map(function (r) { return r.name + ' (' + num(Math.round(r.km)) + ' km)'; }).join(', ') + '.';
    }
    var m = G.geo.centre(prefs.manualCentre);
    centreSelect.value = prefs.manualCentre || '';
    if (m) {
      var slot = prefs.vivaSlot ? new Date(prefs.vivaSlot) : null;
      $('#geo-manual-info').textContent = m.name + ' · ' + m.room + '. Without your location Grill cannot estimate travel, so plan to arrive ' +
        (slot && !isNaN(slot) ? 'by ' + timeOnly(new Date(slot.getTime() - G.geo.bufferMinutes * 60000)) : G.geo.bufferMinutes + ' min before your slot') + '.';
    } else {
      $('#geo-manual-info').textContent = '';
    }
    if (m && !last) $('#geo-manual').hidden = false;
  }

  function renderPermission(state) {
    var labels = { granted: 'Permission: allowed', denied: 'Permission: blocked', prompt: 'Permission: not asked yet', unknown: '' };
    $('#geo-perm').textContent = labels[state] || '';
    var last = G.local.get('lastLocation', null);
    if (state === 'denied') {
      chip('geo', 'bad', 'denied');
      $('#geo-manual').hidden = false;
    } else if (last) {
      chip('geo', 'ok', 'located ' + ago(last.at));
    } else {
      chip('geo', state === 'granted' ? 'ok' : 'warn', state === 'granted' ? 'allowed' : 'not asked');
    }
  }

  $('#geo-find').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    btn.textContent = 'Finding you…';
    chip('geo', 'live', 'asking');
    $('#geo-error').hidden = true;
    G.geo.locate().then(function (pos) {
      G.local.set('lastLocation', pos);
      renderGeo();
      var c = G.geo.rankCentres(pos.lat, pos.lon)[0];
      chip('geo', 'ok', 'located just now');
      G.activity.add('Located: nearest centre is ' + c.name + ' (' + c.km.toFixed(1) + ' km)');
      $('#geo-manual').hidden = true;
    }, function (err) {
      var box = $('#geo-error');
      box.textContent = err.message;
      box.dataset.tone = 'bad';
      box.hidden = false;
      $('#geo-manual').hidden = false;
      chip('geo', 'bad', err.code === 1 ? 'denied' : err.code === 3 ? 'timed out' : err.code === 2 ? 'unavailable' : 'unavailable');
      G.activity.add('Location request failed (' + (err.code === 1 ? 'permission denied' : err.code === 2 ? 'position unavailable' : err.code === 3 ? 'timeout' : err.code) + ')');
      // An old position is still useful; keep showing it but say so.
      if (G.local.get('lastLocation', null)) $('#geo-when').textContent += ' Could not refresh it just now.';
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Find my nearest centre';
    });
  });

  centreSelect.addEventListener('change', function () {
    prefs = G.prefs.save({ manualCentre: centreSelect.value });
    renderGeo();
    if (centreSelect.value) G.activity.add('Picked ' + G.geo.centre(centreSelect.value).name + ' by hand');
  });

  $('#viva-slot').addEventListener('change', function () {
    prefs = G.prefs.save({ vivaSlot: this.value });
    renderGeo();
    if (this.value) {
      G.activity.add('Set viva slot to ' + clock(new Date(this.value)));
      toast('Viva slot saved. It will still be here after you close the browser.');
    }
  });

  /* ================= Practice log (IndexedDB) ================= */
  var records = [];
  var ui = G.session.get('ui', { search: '' });
  $('#log-search').value = ui.search || '';

  function logError(message) {
    var box = $('#log-error');
    box.textContent = message;
    box.dataset.tone = 'bad';
    box.hidden = !message;
  }

  // Tells other tabs the log changed (they get a "storage" event and reload it).
  function signalDbChange() { G.local.set('dbStamp', Date.now()); }

  function loadLog(flashId) {
    return G.db.getAll().then(function (list) {
      records = list;
      logError('');
      chip('idb', 'ok', list.length + (list.length === 1 ? ' record' : ' records'));
      renderLog(flashId);
    }, function (err) {
      chip('idb', 'bad', 'unavailable');
      logError(err.message);
      $('#log-add').disabled = true;
      $('#log-empty').hidden = true;
    });
  }

  function renderLog(flashId) {
    var q = (ui.search || '').toLowerCase();
    var shown = records.filter(function (r) {
      return !q || (r.repo + ' ' + (r.notes || '')).toLowerCase().indexOf(q) >= 0;
    });
    var scores = records.map(function (r) { return r.score; });
    $('#log-count').textContent = records.length;
    $('#log-avg').textContent = scores.length ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / scores.length) + '%' : '–';
    $('#log-best').textContent = scores.length ? Math.max.apply(null, scores) + '%' : '–';

    var chron = records.slice(0, 12).reverse().map(function (r) { return r.score; });
    var spark = $('#log-spark');
    if (chron.length > 1) {
      var pts = chron.map(function (s, i) { return (i / (chron.length - 1) * 100).toFixed(1) + ',' + (26 - s / 100 * 24).toFixed(1); }).join(' ');
      spark.innerHTML = '<polyline points="' + pts + '"/>';
      spark.setAttribute('aria-label', 'Last ' + chron.length + ' scores, oldest first: ' + chron.join(', '));
    } else {
      spark.innerHTML = '';
    }

    $('#log-empty').hidden = records.length > 0;
    if (records.length && !shown.length) {
      $('#log-list').innerHTML = '<li class="empty">Nothing matches “' + esc(ui.search) + '”.</li>';
      return;
    }
    $('#log-list').innerHTML = shown.map(function (r) {
      var date = new Date(r.createdAt);
      var meta = [date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })];
      if (r.source === 'practice') {
        var g = (r.questions || []).filter(function (x) { return x.grounded; }).length;
        meta.push('Grill practice · ' + (r.questions || []).length + ' Q · ' + g + ' grounded · ' + mmss(r.durationSec));
      } else {
        meta.push('Logged by hand');
      }
      if (r.centre) meta.push('📍 ' + r.centre.name + (r.centre.km != null ? ' (' + r.centre.km + ' km)' : ''));
      return '<li class="rec' + (r.id === flashId ? ' flash' : '') + '" id="rec-' + r.id + '" data-id="' + r.id + '">' +
        '<div class="rec-head"><span class="rec-repo">' + esc(r.repo) + '</span><span class="rec-score">' + r.score + '%</span></div>' +
        '<div class="rec-meta">#' + r.id + ' · ' + meta.map(esc).join(' · ') + '</div>' +
        (r.notes ? '<p class="rec-notes">' + esc(r.notes) + '</p>' : '') +
        '<div class="actions"><button class="btn btn-small" type="button" data-act="edit">Edit</button>' +
        '<button class="btn btn-small btn-danger" type="button" data-act="delete">Delete</button></div></li>';
    }).join('');
  }

  $('#log-search').addEventListener('input', function () {
    ui.search = this.value;
    G.session.set('ui', ui); // the filter survives a reload, in this tab only
    renderLog();
  });

  var recDialog = $('#record');
  var rform = $('#record-form');

  function openRecord(rec) {
    rform.reset();
    $('#record-error').hidden = true;
    $('#h-record').textContent = rec ? 'Edit record #' + rec.id : 'Log a viva';
    rform.id.value = rec ? rec.id : '';
    rform.repo.value = rec ? rec.repo : (G.local.get('lastAnalysis', {}) || {}).repo || '';
    var d = rec ? new Date(rec.createdAt) : new Date();
    rform.date.value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    rform.score.value = rec ? rec.score : '';
    rform.notes.value = rec ? rec.notes || '' : '';
    recDialog.returnValue = '';
    recDialog.showModal();
  }

  $('#log-add').addEventListener('click', function () { openRecord(null); });

  $('#log-list').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var id = Number(btn.closest('[data-id]').dataset.id);
    var rec = records.find(function (r) { return r.id === id; });
    if (!rec) return;
    if (btn.dataset.act === 'edit') openRecord(rec);
    if (btn.dataset.act === 'delete') {
      if (!confirm('Delete the ' + rec.repo + ' record (#' + id + ', ' + rec.score + '%)? This cannot be undone.')) return;
      G.db.remove(id).then(function () {
        signalDbChange();
        G.activity.add('Deleted log record #' + id + ' (' + rec.repo + ')');
        toast('Record #' + id + ' deleted.');
        return loadLog();
      }, function (err) { logError(err.message); toast('Delete failed.', 'bad'); });
    }
  });

  recDialog.addEventListener('close', function () {
    if (recDialog.returnValue !== 'save') return;
    var id = rform.id.value ? Number(rform.id.value) : null;
    var score = Math.round(Number(rform.score.value));
    var existing = id ? records.find(function (r) { return r.id === id; }) : null;
    // Keep the original time of day when only the date changes.
    var base = existing ? new Date(existing.createdAt) : new Date();
    var parts = rform.date.value.split('-').map(Number);
    var created = new Date(parts[0], parts[1] - 1, parts[2], base.getHours(), base.getMinutes(), base.getSeconds());
    var data = { repo: rform.repo.value.trim(), score: Math.min(100, Math.max(0, score)), notes: rform.notes.value.trim(), createdAt: created.toISOString() };

    var op = id ? G.db.update(id, data) : G.db.add(Object.assign({ source: 'manual', centre: prefs.tagLocation ? currentCentre() : null, tabId: G.tab.id }, data));
    op.then(function (saved) {
      signalDbChange();
      G.activity.add((id ? 'Updated' : 'Added') + ' log record #' + saved.id + ' (' + saved.repo + ', ' + saved.score + '%)');
      toast(id ? 'Record #' + saved.id + ' updated.' : 'Saved as record #' + saved.id + '.');
      return loadLog(saved.id);
    }, function (err) {
      logError(err.message);
      toast(id ? 'Update failed.' : 'Save failed.', 'bad');
      if (id) loadLog();
    });
  });

  /* ================= This tab's activity (session storage) ================= */
  function renderActivity() {
    $('#tab-id').textContent = G.tab.id;
    $('#tab-opened').textContent = timeOnly(new Date(G.tab.openedAt));
    var items = G.activity.list();
    $('#activity').innerHTML = items.length ? items.map(function (a) {
      return '<li><time datetime="' + new Date(a.at).toISOString() + '">' + timeOnly(new Date(a.at)) + '</time><span>' + esc(a.text) + '</span></li>';
    }).join('') : '<li class="muted">Nothing yet in this tab. Open the page in a second tab: it gets its own list.</li>';
    chip('session', G.session.available ? 'ok' : 'bad', G.session.available ? 'tab ' + G.tab.id : 'blocked · memory only');
  }
  document.addEventListener('grill:activity', renderActivity);

  /* ================= Other tabs (storage event) ================= */
  window.addEventListener('storage', function (e) {
    if (e.storageArea !== window.localStorage) return; // sessionStorage never fires across tabs
    if (e.key === null) { location.reload(); return; } // cleared elsewhere
    if (e.key === 'grill.prefs') {
      prefs = G.prefs.get();
      applyAll();
      toast('Settings changed in another tab and were applied here.');
    } else if (e.key === 'grill.lastAnalysis') {
      renderAnalysis();
      renderPractice();
      toast('A new analysis finished in another tab.');
    } else if (e.key === 'grill.dbStamp') {
      loadLog();
    } else if (e.key === 'grill.lastLocation') {
      renderGeo();
    }
  });

  /* ================= Diagnostics (Settings) ================= */
  $('#diag-quota').addEventListener('click', function () {
    if (!G.local.available) { toast('Local storage is already blocked in this browser.', 'bad'); return; }
    var chunk = new Array(512 * 1024 + 1).join('x'); // 512K chars ≈ 1 MB
    var written = 0;
    try {
      for (var i = 0; i < 200; i++) {
        localStorage.setItem('grill.__fill' + i, chunk);
        written++;
      }
      toast('Wrote ' + written + ' MB without hitting the limit.');
    } catch (err) {
      G.onStorageError('localStorage', G.isQuotaError(err) ? 'quota' : 'write', err);
      toast('Hit the limit after ~' + written + ' MB: ' + err.name + '. Caught; test data removed, settings kept.', 'bad');
    } finally {
      for (var k = 0; k <= written; k++) localStorage.removeItem('grill.__fill' + k);
      $('#diag-usage').textContent = (G.local.usageBytes() / 1024).toFixed(1) + ' KB';
    }
  });

  $('#diag-idb').addEventListener('click', function () {
    G.db.simulateBadWrite().then(function () {
      toast('The browser accepted it (unexpected).');
    }, function (err) {
      logError(err.message + ' (test from Diagnostics; nothing was written)');
      toast('IndexedDB refused the write and the error was handled.', 'bad');
    });
  });

  $('#diag-worker').addEventListener('click', function () {
    settings.close();
    startJob({ source: 'nonsense', repo: 'test' }, 'Sent the worker a job it cannot do (error test)');
  });

  $('#diag-reset').addEventListener('click', function () {
    if (!confirm('Delete your settings, viva slot, question pool, this tab\'s practice and the whole practice log?')) return;
    G.local.clear();
    G.session.clear();
    G.db.clear().catch(function () {}).then(function () { location.reload(); });
  });

  /* ================= Start-up: restore everything ================= */
  function init() {
    if (!G.local.available) {
      banner('local', '<strong>Local storage is blocked</strong> (' + esc(G.local.initError && G.local.initError.name) + '). Settings will work until you close this page but will not be remembered. Allow site data for this page to keep them.', 'bad');
    }
    if (!G.session.available) {
      banner('session', '<strong>Session storage is blocked.</strong> A practice in progress will not survive a reload.', 'bad');
    }
    applyTheme();
    renderGreeting();
    renderLocalChip();
    renderActivity();

    worker = makeWorker();
    $('#an-size').value = String(prefs.sampleFiles);
    renderAnalysis();

    var st = practice();
    renderPractice();
    if (st && st.status === 'running') {
      toast('Resumed your practice at question ' + (st.index + 1) + ' (' + mmss((st.spent || [])[st.index] || 0) + ' spent so far).');
      G.activity.add('Reloaded: resumed practice at question ' + (st.index + 1));
    }

    renderGeo();
    G.geo.permissionState(function (state) {
      renderPermission(state);
      G.activity.add('Location permission changed to ' + state);
    }).then(renderPermission);

    chip('idb', 'warn', 'opening…');
    loadLog();

    if (G.tab.isNew) G.activity.add('Opened Grill in this tab' + (previousVisit ? ' (last visit ' + ago(previousVisit) + ')' : ''));
  }

  init();
})(window.Grill = window.Grill || {});
