/*
 * SendMe password reset page (public/reset-password.html).
 *
 * Flow: the reset email links to
 *   https://sendmeafrica.com/reset-password#token=<64 hex>[&app=customer|runner]
 * (the API puts the token in the URL fragment, which browsers never send to
 * a server; ?token= is accepted too). This script reads the token into
 * memory, immediately removes it from the address bar/history with
 * history.replaceState, and posts it with the new password to the SendMe
 * API's existing POST /api/v1/auth/reset-password. The `app` value is only a
 * cosmetic hint for which "Open SendMe ..." button to show — it is never sent
 * for authorization.
 *
 * Without a token, the page shows a "request a reset link" form that calls
 * POST /api/v1/auth/forgot-password (the response is always neutral).
 *
 * Password rules mirror sendme-api handleResetPassword: at least 8 and at
 * most 72 bytes (UTF-8; 72 is bcrypt's input limit), and both fields match.
 *
 * The pure helpers are exported for tests (scripts/reset-password.test.mjs)
 * when loaded outside a browser.
 */
(function (root) {
  'use strict';

  var MIN_PASSWORD_BYTES = 8;
  var MAX_PASSWORD_BYTES = 72;
  var TOKEN_RE = /^[0-9a-fA-F]{64}$/;

  var APPS = {
    customer: {
      label: 'Open SendMe Customer',
      scheme: 'sendme-customer',
      androidPackage: 'com.sendmeafrica.customer',
    },
    runner: {
      label: 'Open SendMe Runner',
      scheme: 'sendme-runner',
      androidPackage: 'com.sendmeafrica.runner',
    },
  };

  function apiBaseFor(hostname) {
    // Local development only: a loopback page talks to a local API. No
    // URL parameter can change the API host (that would let a crafted link
    // send someone's token and new password elsewhere).
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://' + hostname + ':8091';
    }
    return 'https://api.sendmeafrica.com';
  }

  function normalizeApp(value) {
    var v = String(value || '').trim().toLowerCase();
    return v === 'customer' || v === 'runner' ? v : '';
  }

  // Reads token/app from the fragment first, then the query string.
  function parseResetParams(search, hash) {
    var fromHash = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    var fromQuery = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    var token = (fromHash.get('token') || fromQuery.get('token') || '').trim();
    var app = normalizeApp(fromHash.get('app') || fromQuery.get('app'));
    var hadToken = fromHash.has('token') || fromQuery.has('token');
    return {
      hadToken: hadToken,
      token: TOKEN_RE.test(token) ? token : '',
      app: app,
    };
  }

  function utf8Length(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }

  // Returns '' when valid, otherwise a user-facing message.
  function validatePasswords(password, confirm) {
    if (!password) return 'Enter a new password.';
    var bytes = utf8Length(password);
    if (bytes < MIN_PASSWORD_BYTES) return 'Your password must be at least 8 characters.';
    if (bytes > MAX_PASSWORD_BYTES) return 'Your password is too long. Please use 72 characters or fewer.';
    if (password !== confirm) return "The two passwords don't match.";
    return '';
  }

  // Android: an intent:// URL opens the installed app, or Google Play if it
  // isn't installed (S.browser_fallback_url). Elsewhere: the custom scheme.
  function appLaunchUrl(app, isAndroid) {
    var cfg = APPS[app];
    if (!cfg) return '';
    if (isAndroid) {
      var store = 'https://play.google.com/store/apps/details?id=' + cfg.androidPackage;
      return (
        'intent://login#Intent;scheme=' + cfg.scheme +
        ';package=' + cfg.androidPackage +
        ';S.browser_fallback_url=' + encodeURIComponent(store) +
        ';end'
      );
    }
    return cfg.scheme + '://login';
  }

  // Which "open app" buttons to show after success: the account's roles
  // (returned by the API to the token holder), else the link's hint, else
  // both. The hinted app, when present, is listed first.
  function appsToOffer(roles, hint) {
    var list = [];
    (Array.isArray(roles) ? roles : []).forEach(function (r) {
      var n = normalizeApp(r);
      if (n && list.indexOf(n) === -1) list.push(n);
    });
    if (list.length === 0) list = hint ? [hint] : ['customer', 'runner'];
    if (hint && list.indexOf(hint) > 0) {
      list.splice(list.indexOf(hint), 1);
      list.unshift(hint);
    }
    return list;
  }

  // Maps an API error response to a page state.
  function classifyResetFailure(status, body) {
    var code = body && body.code;
    if (code === 'token_expired') return 'expired';
    if (code === 'token_used') return 'used';
    if (code === 'token_invalid') return 'invalid';
    if (code === 'password_mismatch' || code === 'password_too_short' || code === 'password_too_long') return 'password';
    if (code === 'rate_limited' || status === 429) return 'rate_limited';
    // Older API without codes: 400 means the link itself was rejected.
    if (status === 400) return 'invalid';
    return 'server';
  }

  var helpers = {
    apiBaseFor: apiBaseFor,
    parseResetParams: parseResetParams,
    validatePasswords: validatePasswords,
    appLaunchUrl: appLaunchUrl,
    appsToOffer: appsToOffer,
    classifyResetFailure: classifyResetFailure,
    normalizeApp: normalizeApp,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = helpers;
  }
  if (typeof document === 'undefined') return;

  // ── Browser wiring ───────────────────────────────────────────────────────

  var loc = root.location;
  var params = parseResetParams(loc.search, loc.hash);
  // Scrub the token (and hint) out of the URL right away; both stay in memory.
  if ((loc.search || loc.hash) && root.history && root.history.replaceState) {
    root.history.replaceState(null, '', loc.pathname);
  }

  var API = apiBaseFor(loc.hostname);
  var isAndroid = /Android/i.test(root.navigator.userAgent || '');
  var token = params.token;
  var appHint = params.app;

  function $(id) { return document.getElementById(id); }
  function show(el) { el.hidden = false; }
  function hide(el) { el.hidden = true; }
  function setStatus(el, kind, text) {
    el.className = 'status ' + kind;
    el.textContent = text;
    el.hidden = false;
  }

  function postJSON(path, payload) {
    return fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body || {} };
      });
    });
  }

  var LINK_PROBLEMS = {
    expired: ['warn', 'This reset link has expired', 'Reset links work for 60 minutes. Enter your email below and we\'ll send you a fresh one.'],
    used: ['warn', 'This reset link has already been used', 'If you just changed your password, open the SendMe app and sign in with it. Otherwise, request a new link below.'],
    invalid: ['error', 'This reset link isn\'t valid', 'It may be incomplete, or replaced by a newer reset email — always use the most recent one. You can request a new link below.'],
  };

  function showRequest(problem) {
    hide($('set-section'));
    hide($('done-section'));
    show($('request-section'));
    var box = $('link-problem');
    if (problem && LINK_PROBLEMS[problem]) {
      var p = LINK_PROBLEMS[problem];
      $('request-title').textContent = p[1];
      setStatus(box, p[0], p[2]);
    } else {
      hide(box);
    }
  }

  function renderOpenAppButtons(roles) {
    var wrap = $('open-app-buttons');
    wrap.textContent = '';
    appsToOffer(roles, appHint).forEach(function (app, i) {
      var a = document.createElement('a');
      a.className = i === 0 ? 'btn' : 'btn secondary';
      a.href = appLaunchUrl(app, isAndroid);
      a.textContent = APPS[app].label;
      a.setAttribute('data-app', app);
      wrap.appendChild(a);
    });
    if (!isAndroid) {
      $('open-app-note').textContent = "If the button doesn't open the app, open SendMe from your home screen and sign in with your new password.";
    }
  }

  function showDone(roles) {
    hide($('set-section'));
    hide($('request-section'));
    show($('done-section'));
    renderOpenAppButtons(roles);
  }

  // ── Set-password form ──
  var setForm = $('set-form');
  var setBtn = $('set-submit');
  var fieldErr = $('set-field-error');
  var setStatusEl = $('set-status');

  $('show-password').addEventListener('change', function () {
    var type = this.checked ? 'text' : 'password';
    $('new-password').type = type;
    $('confirm-password').type = type;
  });

  setForm.addEventListener('submit', function (e) {
    e.preventDefault();
    hide(setStatusEl);
    var pw = $('new-password').value;
    var confirm = $('confirm-password').value;
    var problem = validatePasswords(pw, confirm);
    if (problem) {
      fieldErr.textContent = problem;
      show(fieldErr);
      return;
    }
    hide(fieldErr);
    setBtn.disabled = true;
    setBtn.textContent = 'Saving…';

    postJSON('/api/v1/auth/reset-password', { token: token, new_password: pw, confirm_password: confirm })
      .then(function (r) {
        if (r.ok) {
          token = '';
          $('new-password').value = '';
          $('confirm-password').value = '';
          showDone(r.body.roles);
          return;
        }
        var state = classifyResetFailure(r.status, r.body);
        if (state === 'expired' || state === 'used' || state === 'invalid') {
          token = '';
          showRequest(state);
        } else if (state === 'password') {
          fieldErr.textContent = r.body.error ? capitalize(r.body.error) + '.' : 'Please check your new password.';
          show(fieldErr);
        } else if (state === 'rate_limited') {
          setStatus(setStatusEl, 'warn', 'Too many attempts from this network. Please wait a few minutes and try again.');
        } else {
          setStatus(setStatusEl, 'error', 'Something went wrong on our side. Your password was not changed. Please try again in a moment.');
        }
      })
      .catch(function () {
        setStatus(setStatusEl, 'error', "We couldn't reach SendMe. Check your internet connection and try again — your link is still valid until it expires.");
      })
      .then(function () {
        setBtn.disabled = false;
        setBtn.textContent = 'Save new password';
      });
  });

  function capitalize(s) {
    s = String(s).replace(/\.$/, '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // ── Request-a-link form ──
  $('request-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('request-submit');
    var statusEl = $('request-status');
    var email = $('email').value.trim();
    if (!email || email.indexOf('@') < 1) {
      setStatus(statusEl, 'error', 'Enter the email address on your SendMe account.');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Sending…';
    var payload = { email: email };
    if (appHint) payload.app = appHint;
    postJSON('/api/v1/auth/forgot-password', payload)
      .then(function (r) {
        if (r.ok) {
          setStatus(statusEl, 'success', 'If a SendMe account uses that email, a reset link is on its way. Check your inbox and spam folder, and use the newest email — it works for 60 minutes.');
        } else if (r.status === 429) {
          setStatus(statusEl, 'warn', 'Too many requests. Please wait a few minutes before trying again.');
        } else {
          setStatus(statusEl, 'error', 'Something went wrong. Please try again in a moment.');
        }
      })
      .catch(function () {
        setStatus(statusEl, 'error', "We couldn't reach SendMe. Check your internet connection and try again.");
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = 'Email me a reset link';
      });
  });

  // A second reset link opened in this same tab is only a fragment change
  // (the path is already /reset-password), which doesn't re-run this
  // script — reload so the new token is read and scrubbed like the first.
  root.addEventListener('hashchange', function () {
    if (/token=/.test(root.location.hash)) root.location.reload();
  });

  // ── Initial state ──
  if (token) {
    show($('set-section'));
    $('new-password').focus();
  } else {
    showRequest(params.hadToken ? 'invalid' : '');
  }
})(typeof window !== 'undefined' ? window : globalThis);
