'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const menu = $('.menu');
const nav = $('#site-nav');
function toggleMenu(open) {
  nav.classList.toggle('open',open);
  menu.setAttribute('aria-expanded',String(open));
}
menu.addEventListener('click',()=>toggleMenu(!nav.classList.contains('open')));
nav.addEventListener('click',event=>{ if (event.target.closest('a')) toggleMenu(false); });
document.addEventListener('keydown',event=>{ if (event.key === 'Escape') toggleMenu(false); });

function filterProducts(category) {
  for (const group of $$('[data-category]')) group.hidden = Boolean(category) && group.dataset.category !== category;
  for (const button of $$('[data-filter]')) button.setAttribute('aria-pressed',String(button.dataset.filter === category));
}
for (const button of $$('[data-filter]')) button.addEventListener('click',()=>filterProducts(button.dataset.filter));

const form = $('#enquiry');

function setKind(kind) {
  form.elements.kind.value = kind;
  for (const part of form.querySelectorAll('[data-for]')) {
    part.hidden = part.dataset.for !== kind;
    for (const field of part.querySelectorAll('input,select')) field.disabled = part.hidden;
  }
}

function chooseProduct(name) {
  const select = form.elements.product;
  if (name && ![...select.options].some(option=>option.value === name)) select.add(new Option(name,name));
  select.value = name;
}

function setStatus(text, bad = false) {
  const status = form.querySelector('.status');
  status.textContent = text;
  status.classList.toggle('bad',bad);
  return status;
}

// Products that staff add with a photo in the workspace appear alongside the standard catalogue.
function staffCard(item) {
  const card = document.createElement('li');
  card.className = 'card';
  const name = item.name + (item.variant ? ', ' + item.variant : '');
  const image = Object.assign(document.createElement('img'),{src:item.image,alt:name,loading:'lazy'});
  const title = Object.assign(document.createElement('h4'),{textContent:name});
  const text = Object.assign(document.createElement('p'),{textContent:item.description});
  const link = Object.assign(document.createElement('a'),{className:'button outline',href:'#contact',textContent:'Request quote'});
  link.dataset.quote = name;
  card.append(image,title,text,link);
  return card;
}

function staffGroup(category) {
  let group = $$('[data-category]').find(element=>element.dataset.category.toLowerCase() === category.toLowerCase());
  if (group) return group;
  group = document.createElement('section');
  group.className = 'group';
  group.dataset.category = category;
  const list = document.createElement('ul');
  list.className = 'cards';
  group.append(Object.assign(document.createElement('h3'),{textContent:category}),list);
  $('.import').before(group);
  const button = Object.assign(document.createElement('button'),{type:'button',textContent:category});
  button.dataset.filter = category;
  button.setAttribute('aria-pressed','false');
  button.addEventListener('click',()=>filterProducts(category));
  $('.filters').append(button);
  return group;
}

if (form) {
  form.addEventListener('change',event=>{ if (event.target.name === 'kind') setKind(event.target.value); });
  document.addEventListener('click',event=>{
    const link = event.target.closest('[data-quote],[data-visit]');
    if (!link) return;
    const visit = 'visit' in link.dataset;
    setKind(visit ? 'visit' : 'quote');
    if (link.dataset.quote) chooseProduct(link.dataset.quote);
    setStatus('');
  });
  if (new URLSearchParams(location.search).get('request') === 'visit') setKind('visit');
  else setKind(form.elements.kind.value);

  let requestId;
  form.addEventListener('input',event=>{
    requestId = undefined;
    event.target.removeAttribute('aria-invalid');
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const invalid = [...form.elements].filter(field=>field.willValidate && (!field.checkValidity() || (field.required && !field.value.trim())));
    if (invalid.length) {
      for (const field of invalid) field.setAttribute('aria-invalid','true');
      setStatus('Please complete the highlighted ' + (invalid.length > 1 ? 'fields.' : 'field.'),true);
      invalid[0].focus();
      return;
    }
    const data = Object.fromEntries(new FormData(form));
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    setStatus('Sending…');
    try {
      requestId ||= crypto.randomUUID();
      const subject = data.product || data.care;
      const response = await fetch('/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:requestId,kind:data.kind,name:data.name,phone:data.phone,organization:data.organization,
          email:data.email,subject,date:data.date,notes:data.notes,website:data.website})});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'We could not send your request. Please call or WhatsApp us.');
      const message = `Hello Medistra Therapeutics, I have sent a ${data.kind === 'visit' ? 'home visit' : 'quote'} request on your website.\n` +
        [subject,data.notes,data.date,data.name,data.organization].filter(Boolean).join('\n');
      const status = setStatus('Thank you. We have your request and will call you during working hours. For a faster reply, ');
      const link = Object.assign(document.createElement('a'),{textContent:'send it on WhatsApp too',
        href:'https://wa.me/254716548182?text=' + encodeURIComponent(message)});
      status.append(link,'.');
      const kind = data.kind;
      form.reset();
      setKind(kind);
      requestId = undefined;
    } catch (error) {
      setStatus(error instanceof TypeError ? 'No connection. Check your internet and try again.' : error.message,true);
    } finally {
      submit.disabled = false;
    }
  });

  fetch('/api/catalogue').then(response=>response.ok ? response.json() : []).then(items=>{
    for (const item of items) {
      const group = staffGroup(item.category);
      group.classList.remove('solo');
      group.querySelector('.cards').append(staffCard(item));
    }
  }).catch(()=>{});
}
