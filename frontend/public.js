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

const catalogue = document.querySelector('#public-product-grid');
const products = [...catalogue.querySelectorAll('[data-public-product]')];
const filters = [...document.querySelectorAll('[data-public-filter]')];

let slides = products;
let activeSlide = 0;
const slideStatus = document.querySelector('#public-search-status');
const previous = document.querySelector('#catalogue-prev');
const next = document.querySelector('#catalogue-next');

function showSlide(index) {
  activeSlide = slides.length ? (index + slides.length) % slides.length : 0;
  const current = slides[activeSlide];
  for (const product of products) product.hidden = product !== current;
  slideStatus.textContent = current
    ? `${activeSlide + 1} of ${slides.length} · ${current.querySelector('h3').textContent}`
    : 'No products in this category.';
  previous.disabled = next.disabled = slides.length < 2;
}

for (const filter of filters) {
  filter.setAttribute('aria-pressed', String(filter.dataset.publicFilter === 'all'));
  filter.addEventListener('click', () => {
    const category = filter.dataset.publicFilter;
    slides = products.filter(product => category === 'all' || product.dataset.category === category);
    for (const item of filters) {
      item.classList.toggle('is-active', item === filter);
      item.setAttribute('aria-pressed', String(item === filter));
    }
    showSlide(0);
  });
}

previous.addEventListener('click', () => showSlide(activeSlide - 1));
next.addEventListener('click', () => showSlide(activeSlide + 1));
catalogue.addEventListener('keydown', event => {
  if (event.target !== catalogue || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  showSlide(activeSlide + (event.key === 'ArrowRight' ? 1 : -1));
});
showSlide(0);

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
document.querySelector('[data-open-blog]').addEventListener('click', event => {
  event.preventDefault();
  blog.showModal();
});
for (const close of document.querySelectorAll('[data-close-panel]')) {
  close.addEventListener('click', () => close.closest('dialog').close());
}

const heroSlides = [...document.querySelectorAll('[data-hero-slide]')];
let heroIndex = 0;

function moveHero(direction) {
  heroIndex = (heroIndex + direction + heroSlides.length) % heroSlides.length;
  heroSlides.forEach((slide, index) => { slide.hidden = index !== heroIndex; });
  const label = heroSlides[heroIndex].querySelector('figcaption a').textContent;
  document.querySelector('#hero-slide-status').textContent = `${heroIndex + 1} of ${heroSlides.length} · ${label}`;
}
document.querySelector('#hero-previous').addEventListener('click', () => moveHero(-1));
document.querySelector('#hero-next').addEventListener('click', () => moveHero(1));
document.querySelector('.hero-slide-controls').hidden = false;

const visitDrawer = document.querySelector('#visit-drawer');
document.querySelector('#open-visit').addEventListener('click', () => visitDrawer.showModal());

const hero = document.querySelector('.hero-slideshow');
const heroPlay = document.querySelector('#hero-play');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let heroPlaying = !reducedMotion.matches;
let heroTimer;
function updateHeroPlayback() {
  clearInterval(heroTimer);
  heroPlay.textContent = heroPlaying ? 'Pause' : 'Play';
  document.querySelector('#hero-slide-status').setAttribute('aria-live', heroPlaying ? 'off' : 'polite');
  if (heroPlaying && !document.hidden) heroTimer = setInterval(() => moveHero(1), 5000);
}
heroPlay.addEventListener('click', () => {
  heroPlaying = !heroPlaying;
  updateHeroPlayback();
});
hero.addEventListener('focusin', event => {
  if (event.target === heroPlay) return;
  heroPlaying = false;
  updateHeroPlayback();
});
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) {
    heroPlaying = false;
    updateHeroPlayback();
  }
});
document.addEventListener('visibilitychange', updateHeroPlayback);
updateHeroPlayback();
