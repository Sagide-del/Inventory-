'use strict';

for (const form of document.querySelectorAll('[data-whatsapp]')) {
  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = Array.from(new FormData(form), ([label, value]) => [label, value.trim()]);
    const blankRequired = Array.from(form.querySelectorAll('[required]')).find(field => !field.value.trim());
    if (blankRequired) {
      blankRequired.value = '';
      blankRequired.reportValidity();
      return;
    }
    const message = ['Hello Medistra Therapeutics,', form.dataset.whatsapp,
      ...fields.filter(([, value]) => value).map(([label, value]) => label + ': ' + value)].join('\n');
    const url = new URL('https://wa.me/254716548182');
    url.searchParams.set('text', message);
    window.location.assign(url.href);
  });
}
