'use strict';

if (location.pathname === '/') {
  document.title = 'Medistra Therapeutics | Wound Care, Home Care & Medical Equipment in Kenya';
  for (const meta of document.querySelectorAll('meta[content]')) {
    meta.content = meta.content.replaceAll('Eldoret','Kenya');
  }
}

for (const form of document.querySelectorAll('[data-whatsapp]')) {
  let requestId;
  form.addEventListener('input', () => { requestId = undefined; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = Array.from(new FormData(form), ([label, value]) => [label, value.trim()]);
    const blankRequired = Array.from(form.querySelectorAll('[required]')).find(field => !field.value.trim());
    if (blankRequired) {
      blankRequired.value = '';
      blankRequired.reportValidity();
      return;
    }
    const data = Object.fromEntries(fields);
    const status = form.querySelector('[role="status"]');
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    status.textContent = 'Sending request…';
    try {
      requestId ||= crypto.randomUUID();
      const response = await fetch('/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:requestId,kind:data['Care type'] ? 'visit' : 'quote',name:data.Name,
          phone:data['Phone number'],organization:data['Organization / facility'],email:data.Email,
          subject:data['Care type'] || data['Equipment needed'],date:data['Preferred date'],notes:data['Scheduling notes']})});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Could not send your request.');
      form.reset();
      requestId = undefined;
      status.textContent = 'Request received by Medistra.';
    } catch(error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}

const catalogue = document.querySelector('#public-product-grid');
let products = [...catalogue.querySelectorAll('[data-public-product]')].filter(product => {
  if (product.querySelector('img')) return true;
  product.remove();
  return false;
});
const filters = [...document.querySelectorAll('[data-public-filter]')];

const categoryMenu = document.querySelector('#catalogue-menu');
for (const trigger of document.querySelectorAll('[aria-controls="catalogue-menu"]')) {
  trigger.addEventListener('click', () => {
    categoryOptions.hidden = !workspace.hidden;
    categoryMenu.showModal();
  });
}
const categoryOptions = categoryMenu.querySelector('.catalogue-menu-options');
const workspace = document.querySelector('.shell');
for (const link of categoryMenu.querySelectorAll('nav a')) {
  link.addEventListener('click', () => categoryMenu.close());
}
categoryMenu.addEventListener('click', event => {
  if (event.target === categoryMenu) categoryMenu.close();
});

function filterProducts(category) {
  for (const product of products) {
    product.hidden = category !== 'all' && product.dataset.category !== category;
  }
  for (const filter of filters) {
    const selected = filter.dataset.publicFilter === category;
    filter.classList.toggle('is-active', selected);
    filter.setAttribute('aria-pressed', String(selected));
  }
}

for (const filter of filters) {
  filter.addEventListener('click', () => {
    filterProducts(filter.dataset.publicFilter);
    if (categoryMenu.open) {
      categoryMenu.close();
      const heading = document.querySelector('#catalogue-title');
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start'});
    }
  });
}
filterProducts('all');

function publicEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

fetch('/api/catalogue').then(response => response.ok ? response.json() : []).then(items => {
  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'public-product-card';
    card.dataset.publicProduct = '';
    card.dataset.category = item.category;
    card.dataset.search = `${item.name} ${item.variant} ${item.category}`.toLowerCase();
    card.innerHTML = `<img src="${publicEscape(item.image)}" alt="${publicEscape(item.name)}" loading="lazy"><div><p class="public-product-category">${publicEscape(item.category)}</p><h3>${publicEscape(item.name)}${item.variant ? ' · ' + publicEscape(item.variant) : ''}</h3><p>${publicEscape(item.description)}</p><a href="#contact">Ask about availability</a></div>`;
    catalogue.append(card);
  }
  products = [...catalogue.querySelectorAll('[data-public-product]')];
  filterProducts('all');
}).catch(() => {});

const quoteDrawer = document.querySelector('#quote-drawer');
const equipment = quoteDrawer.querySelector('select');
for (const trigger of document.querySelectorAll('[data-open-quote]')) {
  trigger.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const product = trigger.closest('[data-public-product]')?.querySelector('h3')?.textContent.trim();
    if (product) {
      if (!Array.from(equipment.options).some(option => option.value === product)) {
        equipment.add(new Option(product, product));
      }
      equipment.value = product;
    }
    quoteDrawer.showModal();
  });
}
const blog = document.querySelector('#blog');
for (const link of document.querySelectorAll('[data-open-blog]')) {
  link.addEventListener('click', event => {
    if (location.pathname === '/staff' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    blog.showModal();
  });
}
if (location.pathname === '/' && location.hash === '#blog') blog.showModal();
for (const close of document.querySelectorAll('[data-close-panel]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

const heroSlides = [...document.querySelectorAll('[data-hero-slide]')];
let heroIndex = 0;

function moveHero(direction) {
  heroIndex = (heroIndex + direction + heroSlides.length) % heroSlides.length;
  heroSlides.forEach((slide, index) => { slide.hidden = index !== heroIndex; });

}
document.querySelector('#hero-previous').addEventListener('click', () => { stopHero(); moveHero(-1); });
document.querySelector('#hero-next').addEventListener('click', () => { stopHero(); moveHero(1); });
document.querySelector('.hero-slide-controls').hidden = false;

const visitDrawer = document.querySelector('#visit-drawer');
document.querySelector('#open-visit').addEventListener('click', () => visitDrawer.showModal());

const hero = document.querySelector('.hero-slideshow');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let heroTimer;
function stopHero() {
  clearInterval(heroTimer);
}

if (!reducedMotion.matches) {
  let remaining = heroSlides.length;
  heroTimer = setInterval(() => {
    if (document.hidden) return;
    moveHero(1);
    if (--remaining === 0) stopHero();
  }, 5000);
}
hero.addEventListener('focusin', stopHero);
hero.addEventListener('pointerdown', stopHero);
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) stopHero();
});

const privacy = document.querySelector('#privacy');
document.querySelector('#open-privacy').addEventListener('click', event => {
  event.preventDefault();
  privacy.showModal();
});
