/*! NetSpeedCheck contact form. Uses a form-backend endpoint if configured, otherwise opens the visitor's email app. */
(function () {
  'use strict';

  var form = document.querySelector('[data-contact-form]');
  if (!form) return;
  var CFG = window.NSC_CONFIG || {};
  var status = form.querySelector('[data-form-status]');
  var btn = form.querySelector('button[type="submit"]');

  function say(text, err) { status.textContent = text; status.classList.toggle('is-error', !!err); }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    var data = new FormData(form);
    if (data.get('website')) return; // honeypot: bots fill this hidden field

    if (CFG.contactFormEndpoint) {
      btn.disabled = true; say('Sending…');
      try {
        var res = await fetch(CFG.contactFormEndpoint, {
          method: 'POST', body: data, headers: { Accept: 'application/json' }, credentials: 'omit'
        });
        if (!res.ok) throw new Error('http ' + res.status);
        form.reset();
        say('Thank you! Your message has been sent.');
      } catch (_) {
        say('Sorry, we could not send your message. Please email us directly at ' + CFG.contactEmail + '.', true);
      }
      btn.disabled = false;
    } else {
      var subject = encodeURIComponent('[' + (CFG.name || 'Website') + '] ' + (data.get('subject') || 'Message'));
      var body = encodeURIComponent(data.get('message') + '\n\n— ' + data.get('name') + ' (' + data.get('email') + ')');
      say('Opening your email app… If nothing opens, email us at ' + CFG.contactEmail + '.');
      window.location.href = 'mailto:' + CFG.contactEmail + '?subject=' + subject + '&body=' + body;
    }
  });
})();
