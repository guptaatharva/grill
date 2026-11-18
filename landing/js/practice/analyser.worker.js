/*
 * Web Worker: analyses a repo off the main thread.
 *
 * Messages in:
 *   { type: 'analyse', jobId, source: 'sample', repo, files: <number> }
 *   { type: 'analyse', jobId, source: 'files',  repo, files: File[] }
 * Messages out:
 *   { type: 'progress', jobId, done, total, phase }
 *   { type: 'result',   jobId, result, ms }
 *   { type: 'error',    jobId, message }
 * Cancelling is done by the page calling worker.terminate().
 */
/* global GrillAnalyser */
'use strict';

importScripts('analyser-core.js');

var CODE_FILE = /\.(m?js|cjs|jsx|ts|tsx)$/i;
var SKIP_DIR = /(^|\/)(node_modules|dist|build|coverage|\.git)\//;
var MAX_FILE_BYTES = 2 * 1024 * 1024;

self.onmessage = function (e) {
  var msg = e.data || {};
  if (msg.type !== 'analyse') return;
  var started = performance.now();
  var jobId = msg.jobId;

  function progress(done, total, phase) {
    self.postMessage({ type: 'progress', jobId: jobId, done: done, total: total, phase: phase });
  }

  try {
    if (msg.source === 'sample') {
      var n = Math.max(1, Math.min(20000, msg.files | 0));
      var result = GrillAnalyser.analyseSample(msg.repo, n, function (d, t) { progress(d, t, 'Generating and analysing sample files'); });
      self.postMessage({ type: 'result', jobId: jobId, result: result, ms: Math.round(performance.now() - started) });
      return;
    }

    if (msg.source === 'files') {
      var files = (msg.files || []).filter(function (f) {
        var p = f.webkitRelativePath || f.name;
        return CODE_FILE.test(p) && !SKIP_DIR.test(p) && f.size <= MAX_FILE_BYTES;
      });
      if (!files.length) {
        self.postMessage({ type: 'error', jobId: jobId, message: 'No JavaScript or TypeScript files found in that folder (node_modules, dist and files over 2 MB are skipped).' });
        return;
      }
      // FileReaderSync is only available inside workers: reading here keeps
      // file I/O off the main thread too.
      var reader = new FileReaderSync();
      var a = GrillAnalyser.createAnalysis();
      var skipped = 0;
      for (var i = 0; i < files.length; i++) {
        var path = files[i].webkitRelativePath || files[i].name;
        path = path.split('/').slice(1).join('/') || path; // drop the top folder name
        try {
          a.addFile(path, reader.readAsText(files[i]));
        } catch (err) {
          skipped++; // unreadable file: skip it, keep going
        }
        if (i % 20 === 0 || i === files.length - 1) progress(i + 1, files.length, 'Reading and analysing your files');
      }
      var res = a.finish(msg.repo);
      res.stats.skipped = skipped;
      self.postMessage({ type: 'result', jobId: jobId, result: res, ms: Math.round(performance.now() - started) });
      return;
    }

    throw new Error('Unknown source: ' + msg.source);
  } catch (err) {
    self.postMessage({ type: 'error', jobId: jobId, message: err && err.message ? err.message : String(err) });
  }
};
